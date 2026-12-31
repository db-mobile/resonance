/**
 * @fileoverview Builds a cURL command for a saved request without loading it into the form
 * @module request/savedRequestCurl
 */

import { resolveRequestPipeline } from './requestServices.js';
import { generateCode } from './codeGenerator.js';
import { normalizeKeyValueRows, DEFAULT_HTTP_HEADER } from '../utils/keyValueRows.js';
import { normalizeFormRows, processFormRows } from '../utils/formDataRows.js';
import { requestSendsBody } from '../utils/bodyMethods.js';

/**
 * @param {Array|Object|null|undefined} entries
 * @returns {Object<string, string>}
 */
function enabledEntries(entries) {
    return Object.fromEntries(
        normalizeKeyValueRows(entries)
            .filter((row) => row.enabled && row.key)
            .map((row) => [row.key, row.value])
    );
}

/**
 * @param {Object} request
 * @returns {Object<string, string>}
 */
function requestHeaders(request) {
    const rows = normalizeKeyValueRows(request.headers);
    const headers = enabledEntries(rows);
    const [name, value] = DEFAULT_HTTP_HEADER;
    const hasContentType = Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());
    if ((request.protocol === 'graphql' && !hasContentType) || (request.protocol !== 'graphql' && rows.length === 0)) {
        headers[name] = value;
    }
    return headers;
}

/**
 * @param {Object} request
 * @param {(text: string) => string} process
 * @returns {{body: *, bodyType: (string|undefined)}}
 */
function graphqlBody(request, process) {
    const variablesText = (request.variables || '').trim();
    const payload = { query: process(request.query || '') };
    if (variablesText) {
        payload.variables = JSON.parse(process(variablesText));
    }
    if (request.operationName) {
        payload.operationName = request.operationName;
    }
    return { body: payload, bodyType: undefined };
}

/**
 * @param {Object} request
 * @param {(text: string) => string} process
 * @returns {{body: *, bodyType: (string|undefined)}}
 */
function snippetBody(request, process) {
    if (request.protocol === 'graphql') {
        return graphqlBody(request, process);
    }

    const body = request.body || {};
    if (body.mode === 'graphql') {
        return graphqlBody(body, process);
    }
    if (!requestSendsBody(request.method, body.mode)) {
        return { body: undefined, bodyType: undefined };
    }
    if (body.mode === 'formdata' || body.mode === 'urlencoded') {
        const rows = processFormRows(normalizeFormRows(body.fields), process);
        return rows.length > 0 ? { body: rows, bodyType: body.mode } : { body: undefined, bodyType: undefined };
    }

    const content = (body.content || '').trim();
    if (!content) {
        return { body: undefined, bodyType: undefined };
    }
    if (body.mode === 'text') {
        return { body: process(body.content), bodyType: 'text' };
    }
    return { body: JSON.parse(process(content)), bodyType: undefined };
}

/**
 * @param {{request: Object, endpoint: {collectionId: string, endpointId: string}}} tabUpdate
 * @returns {Promise<string>}
 */
export async function buildSavedRequestCurl({ request, endpoint }) {
    const headers = requestHeaders(request);
    const queryParams = enabledEntries(request.queryParams);

    const prepared = await resolveRequestPipeline({
        url: (request.url || '').trim(),
        pathParams: request.pathParams || {},
        headers,
        queryParams,
        refreshOAuth: false,
        endpoint: { collectionId: endpoint.collectionId, endpointId: endpoint.endpointId },
        authConfig: { type: request.authType || 'none', config: request.authConfig || {} }
    });
    if (!prepared.ok) {
        throw new Error(prepared.error);
    }

    const { url, variables, processor } = prepared;
    const { body, bodyType } = snippetBody(request, (text) => processor.processTemplate(text, variables));

    return generateCode('curl', { method: request.method, url, headers, body, bodyType });
}
