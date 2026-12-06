/**
 * @fileoverview WebSocket connect/send actions for the request form and the protocol handler entry
 * @module websocket/websocketSend
 */

import { app } from '../core/appContext.js';
import { clone } from '../utils/clone.js';
import { getCurrentEndpoint } from '../state/currentEndpoint.js';
import { parseKeyValuePairs } from '../request/keyValueManager.js';
import { getRequestPipeline, resolveRequestPipeline, warnUnresolvedVariables } from '../request/requestServices.js';
import { scheduleEndpointSave } from '../request/endpointSave.js';
import { RequestMode } from '../protocols/protocolRegistry.js';
import { getActiveTabId } from '../streaming/streamSession.js';
import { readSendUrl } from '../streaming/streamingSend.js';
import {
    handleWebSocketConnect, handleWebSocketCancel, handleWebSocketSend, isWebSocketLive,
    getWebSocketState, isWebSocketSending, getWebSocketBodyContent
} from './websocketHandler.js';
import { readWebSocketForm } from './websocketFields.js';

/** Toggle only the connection; the composer is deliberately excluded. */
export async function handleWebSocketConnectionAction() {
    const tab = getActiveTabId();
    const request = {
        url: readSendUrl(RequestMode.WEBSOCKET),
        headers: parseKeyValuePairs(document.getElementById('headers-list')),
        queryParams: parseKeyValuePairs(document.getElementById('query-params-list')),
        endpoint: getCurrentEndpoint() ? { ...getCurrentEndpoint() } : null,
        authConfig: clone(app.authManager?.getAuthConfig?.())
    };
    const { protocols } = readWebSocketForm();
    const tabId = await tab;
    if (getWebSocketState(tabId) !== 'closed') { return handleWebSocketCancel(tabId); }
    scheduleEndpointSave();
    return handleWebSocketConnect({
        tabId, url: request.url, protocols,
        prepare: async () => {
            const prepared = await resolveRequestPipeline({ ...request, useAuth: true });
            if (!prepared.ok) { throw new Error(prepared.error); }
            const resolved = protocols.map((protocol) => prepared.processor.processTemplate(protocol, prepared.variables));
            return { ...prepared, protocols: resolved };
        }
    });
}

/** Send any text on the active tab's open socket with `{{variables}}` resolved; the composer is never read. */
export async function sendWebSocketText(message) {
    const tab = getActiveTabId();
    const endpoint = getCurrentEndpoint() ? { ...getCurrentEndpoint() } : null;
    const tabId = await tab;
    return handleWebSocketSend(message, tabId, async (body) => {
        const { variables, processor } = await getRequestPipeline().requestBuilder.resolveVariables(endpoint, {});
        const processed = processor.processTemplate(body, variables);
        warnUnresolvedVariables(processor, { body: processed });
        return processed;
    });
}

async function sendWebSocketMessage() {
    scheduleEndpointSave();
    return sendWebSocketText(getWebSocketBodyContent() || '');
}

/** @type {import('../protocols/protocolRegistry.js').ProtocolHandler} */
export const websocketProtocolHandler = Object.freeze({
    send: sendWebSocketMessage,
    cancel: handleWebSocketCancel,
    isLive: isWebSocketLive,
    connectionState: getWebSocketState,
    isSending: isWebSocketSending
});
