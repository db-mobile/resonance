/**
 * @fileoverview WebSocket and Socket.IO connect/send actions for the request form and the protocol handler entry
 * @module websocket/websocketSend
 */

import { app } from '../core/appContext.js';
import { clone } from '../utils/clone.js';
import { getCurrentEndpoint } from '../state/currentEndpoint.js';
import { parseKeyValuePairs } from '../request/keyValueManager.js';
import { getRequestPipeline, resolveRequestPipeline, warnUnresolvedVariables } from '../request/requestServices.js';
import { scheduleEndpointSave } from '../request/endpointSave.js';
import { RequestMode } from '../protocols/protocolRegistry.js';
import { getActiveTabId } from '../state/activeTab.js';
import { readSendUrl } from '../streaming/streamingSend.js';
import { translate } from '../utils/translate.js';
import {
    handleWebSocketConnect, handleWebSocketCancel, handleWebSocketSend, handleSocketIoEmit, isWebSocketLive,
    getWebSocketState, getWebSocketTransport, isWebSocketSending, getWebSocketBodyContent
} from './websocketHandler.js';
import { TRANSPORT_SOCKETIO, readSocketIoForm, readTransport, readWebSocketForm } from './websocketFields.js';

/**
 * @param {string} body
 * @param {'json'|'text'} mode
 * @returns {Array<*>}
 */
export function toSocketIoArgs(body, mode) {
    if (mode === 'text') { return body === '' ? [] : [body]; }
    if (!body.trim()) { return []; }
    let value;
    try {
        value = JSON.parse(body);
    } catch (error) {
        throw new Error(translate('websocket.socketio_args_invalid', 'The body must be valid JSON to emit it as event arguments: {{error}}', { error: error.message }), { cause: error });
    }
    return Array.isArray(value) ? value : [value];
}

/**
 * @param {string} text
 * @returns {*}
 */
export function parseSocketIoAuth(text) {
    if (!text.trim()) { return null; }
    try {
        return JSON.parse(text);
    } catch (error) {
        throw new Error(translate('websocket.socketio_auth_invalid', 'Socket.IO auth must be valid JSON: {{error}}', { error: error.message }), { cause: error });
    }
}

/** @returns {'json'|'text'} */
function composerMode() {
    return document.getElementById('body-mode-select')?.value === 'text' ? 'text' : 'json';
}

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
    const transport = readTransport();
    const { auth } = readSocketIoForm();
    const tabId = await tab;
    if (getWebSocketState(tabId) !== 'closed') { return handleWebSocketCancel(tabId); }
    scheduleEndpointSave();
    return handleWebSocketConnect({
        tabId, url: request.url, protocols, transport,
        prepare: async () => {
            const prepared = await resolveRequestPipeline({ ...request, useAuth: true });
            if (!prepared.ok) { throw new Error(prepared.error); }
            const { processor, variables } = prepared;
            if (transport === TRANSPORT_SOCKETIO) {
                return { ...prepared, socketio: { auth: parseSocketIoAuth(processor.processTemplate(auth, variables)) } };
            }
            const resolved = protocols.map((protocol) => processor.processTemplate(protocol, variables));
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

/**
 * @param {{event: string, ack: boolean, mode: 'json'|'text', content: string}} message
 * @returns {Promise<void>}
 */
export async function emitSocketIoEvent({ event, ack, mode, content }) {
    const tab = getActiveTabId();
    const endpoint = getCurrentEndpoint() ? { ...getCurrentEndpoint() } : null;
    const tabId = await tab;
    return handleSocketIoEmit(tabId, async () => {
        const { variables, processor } = await getRequestPipeline().requestBuilder.resolveVariables(endpoint, {});
        const name = processor.processTemplate(event, variables).trim();
        const body = processor.processTemplate(content, variables);
        warnUnresolvedVariables(processor, { body });
        if (!name) { throw new Error(translate('websocket.socketio_event_required', 'Enter an event name to emit')); }
        return { event: name, args: toSocketIoArgs(body, mode), ack: Boolean(ack) };
    });
}

/**
 * @param {?string} tabId
 * @returns {boolean}
 */
function usesSocketIo(tabId) {
    const transport = isWebSocketLive(tabId) ? getWebSocketTransport(tabId) : readTransport();
    return transport === TRANSPORT_SOCKETIO;
}

/**
 * @param {import('./websocketFields.js').WebSocketMessagePreset} preset
 * @returns {Promise<void>}
 */
export async function sendWebSocketPreset(preset) {
    const tabId = await getActiveTabId();
    if (!usesSocketIo(tabId)) { return sendWebSocketText(preset.content); }
    const form = readSocketIoForm();
    return emitSocketIoEvent({
        event: preset.event || form.event,
        ack: preset.event ? Boolean(preset.ack) : form.ack,
        mode: preset.mode,
        content: preset.content
    });
}

async function sendWebSocketMessage() {
    scheduleEndpointSave();
    const tabId = await getActiveTabId();
    if (usesSocketIo(tabId)) {
        return emitSocketIoEvent({ ...readSocketIoForm(), mode: composerMode(), content: getWebSocketBodyContent() || '' });
    }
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
