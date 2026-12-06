/**
 * @fileoverview SSE send path: request body capture and the protocol handler entry
 * @module streaming/sseSend
 */

import { app } from '../core/appContext.js';
import { methodSelect } from '../core/domElements.js';
import { methodCarriesBody } from '../utils/bodyMethods.js';
import { getRequestBodyContent } from '../request/requestBodyHelper.js';
import { RequestMode } from '../protocols/protocolRegistry.js';
import { handleSseCancel, handleSseConnect, isSseLive } from './sseHandler.js';
import { cancelStreaming, runStreamingSend } from './streamingSend.js';

/**
 * @param {Object<string, string>} headers
 * @param {string} name
 * @param {string} value
 */
function setDefaultHeader(headers, name, value) {
    const existing = Object.keys(headers).find(
        (key) => key.toLowerCase() === name.toLowerCase()
    );
    if (!existing) {
        headers[name] = value;
    }
}

/**
 * @param {string} method
 * @param {Object<string, string>} headers
 * @param {Object} variables
 * @param {Object} processor
 * @returns {string|null}
 */
function buildSseBody(method, headers, variables, processor) {
    if (!methodCarriesBody(method)) {
        return null;
    }

    const bodyMode = document.getElementById('body-mode-select')?.value || 'json';

    if (bodyMode === 'text') {
        const raw = app.requestBodyTextEditor ? app.requestBodyTextEditor.getContent() : '';
        if (!raw.trim()) {
            return null;
        }
        setDefaultHeader(headers, 'Content-Type', 'text/plain');
        return processor.processTemplate(raw, variables);
    }

    const raw = getRequestBodyContent().trim();
    if (!raw) {
        return null;
    }

    const resolved = processor.processTemplate(raw, variables);
    try {
        JSON.parse(resolved);
    } catch (e) {
        throw new Error(`Invalid Body JSON: ${e.message}`, { cause: e });
    }
    setDefaultHeader(headers, 'Content-Type', 'application/json');
    return resolved;
}

/** @type {import('./streamingSend.js').StreamingSend} */
const SSE_STREAM = Object.freeze({
    useAuth: true,
    buildPayload: ({ headers, variables, processor }) => {
        const method = methodSelect?.value || 'GET';
        return { method, body: buildSseBody(method, headers, variables, processor) };
    },
    send: ({ url, headers }, payload) => handleSseConnect(url, headers, payload)
});

/** @type {import('../protocols/protocolRegistry.js').ProtocolHandler} */
export const sseProtocolHandler = Object.freeze({
    send: () => runStreamingSend(RequestMode.SSE, SSE_STREAM),
    cancel: () => cancelStreaming(handleSseCancel),
    isLive: isSseLive
});
