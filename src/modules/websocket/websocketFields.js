/**
 * @fileoverview WebSocket request extras: transport (raw or Socket.IO), offered sub-protocols, Socket.IO auth/event/ack and saved message presets, with the form read/write shared by every save/restore path
 * @module websocket/websocketFields
 */

import { app } from '../core/appContext.js';

export const PROTOCOLS_INPUT_ID = 'websocket-protocols-input';
export const PROTOCOLS_GROUP_ID = 'websocket-protocols-group';
export const TRANSPORT_SELECT_ID = 'websocket-transport-select';
export const SOCKETIO_FIELDS_ID = 'websocket-socketio-fields';
export const SOCKETIO_AUTH_INPUT_ID = 'websocket-socketio-auth-input';
export const SOCKETIO_ACTIONS_ID = 'websocket-socketio-actions';
export const SOCKETIO_EVENT_INPUT_ID = 'websocket-socketio-event-input';
export const SOCKETIO_ACK_INPUT_ID = 'websocket-socketio-ack-input';

export const TRANSPORT_RAW = 'raw';
export const TRANSPORT_SOCKETIO = 'socketio';

/**
 * @typedef {Object} WebSocketMessagePreset
 * @property {string} id
 * @property {string} name
 * @property {'json'|'text'} mode
 * @property {string} content
 * @property {string} [event]
 * @property {boolean} [ack]
 */

/**
 * @typedef {Object} SocketIoData
 * @property {string} auth
 * @property {string} event
 * @property {boolean} ack
 */

/**
 * @typedef {Object} WebSocketData
 * @property {'socketio'} [transport]
 * @property {string[]} protocols
 * @property {SocketIoData} [socketio]
 * @property {WebSocketMessagePreset[]} messages
 */

/** @type {Readonly<WebSocketData>} */
export const WEBSOCKET_DEFAULTS = Object.freeze({
    protocols: Object.freeze([]),
    messages: Object.freeze([])
});

/** @type {boolean} */
let websocketModeActive = false;

/**
 * @param {*} value
 * @returns {string[]}
 */
export function parseProtocols(value) {
    const entries = Array.isArray(value) ? value : String(value ?? '').split(',');
    const seen = new Set();
    const protocols = [];
    for (const entry of entries) {
        const token = String(entry ?? '').trim();
        if (!token || seen.has(token)) {
            continue;
        }
        seen.add(token);
        protocols.push(token);
    }
    return protocols;
}

/**
 * @param {string[]} protocols
 * @returns {string}
 */
export function formatProtocols(protocols) {
    return parseProtocols(protocols).join(', ');
}

/**
 * @param {*} value
 * @param {Set<string>} seen
 * @returns {WebSocketMessagePreset|null}
 */
function normalizeMessage(value, seen) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null;
    }
    const suppliedId = typeof value.id === 'string' ? value.id : '';
    const id = suppliedId && !seen.has(suppliedId) ? suppliedId : crypto.randomUUID();
    seen.add(id);
    const preset = {
        id,
        name: String(value.name ?? '').trim() || 'Untitled',
        mode: value.mode === 'text' ? 'text' : 'json',
        content: typeof value.content === 'string' ? value.content : String(value.content ?? '')
    };
    const event = typeof value.event === 'string' ? value.event.trim() : '';
    if (event) {
        preset.event = event;
        preset.ack = value.ack === true;
    }
    return preset;
}

/**
 * @param {*} value
 * @returns {'raw'|'socketio'}
 */
export function normalizeTransport(value) {
    return value === TRANSPORT_SOCKETIO ? TRANSPORT_SOCKETIO : TRANSPORT_RAW;
}

/**
 * @param {*} value
 * @returns {SocketIoData}
 */
export function normalizeSocketIo(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return {
        auth: typeof source.auth === 'string' ? source.auth : '',
        event: typeof source.event === 'string' ? source.event.trim() : '',
        ack: source.ack === true
    };
}

/**
 * @param {Object|null|undefined} data
 * @returns {WebSocketData}
 */
export function normalizeWebSocketData(data) {
    const source = data && typeof data === 'object' ? data : {};
    const seen = new Set();
    const messages = Array.isArray(source.messages) ? source.messages : [];
    const socketio = normalizeSocketIo(source.socketio);
    return {
        ...(normalizeTransport(source.transport) === TRANSPORT_SOCKETIO ? { transport: TRANSPORT_SOCKETIO } : {}),
        protocols: parseProtocols(source.protocols),
        ...(socketio.auth || socketio.event || socketio.ack ? { socketio } : {}),
        messages: messages.map((entry) => normalizeMessage(entry, seen)).filter(Boolean)
    };
}

/**
 * @param {string} id
 * @returns {?HTMLInputElement}
 */
function input(id) {
    return /** @type {HTMLInputElement|null} */ (document.getElementById(id));
}

/** @returns {'raw'|'socketio'} */
export function readTransport() {
    return normalizeTransport(input(TRANSPORT_SELECT_ID)?.value);
}

/** @returns {SocketIoData} */
export function readSocketIoForm() {
    return normalizeSocketIo({
        auth: input(SOCKETIO_AUTH_INPUT_ID)?.value ?? '',
        event: input(SOCKETIO_EVENT_INPUT_ID)?.value ?? '',
        ack: Boolean(input(SOCKETIO_ACK_INPUT_ID)?.checked)
    });
}

/**
 * @param {?HTMLElement} element
 * @param {boolean} show
 * @returns {void}
 */
function setHidden(element, show) {
    if (element) {
        element.hidden = !show;
    }
}

/** @returns {void} */
export function applyTransportVisibility() {
    const socketio = readTransport() === TRANSPORT_SOCKETIO;
    setHidden(document.getElementById(PROTOCOLS_GROUP_ID), !socketio);
    setHidden(document.getElementById(SOCKETIO_FIELDS_ID), socketio);
    setHidden(document.getElementById(SOCKETIO_ACTIONS_ID), socketio && websocketModeActive);
}

/**
 * @param {string} mode
 * @returns {void}
 */
export function syncSocketIoControls(mode) {
    websocketModeActive = mode === 'websocket';
    applyTransportVisibility();
}

/** @returns {WebSocketData} */
export function readWebSocketForm() {
    return normalizeWebSocketData({
        transport: readTransport(),
        protocols: input(PROTOCOLS_INPUT_ID)?.value ?? '',
        socketio: readSocketIoForm(),
        messages: app.websocketPresets?.getMessages?.() ?? []
    });
}

/**
 * @param {Object|null|undefined} data
 * @returns {void}
 */
export function writeWebSocketForm(data) {
    const values = normalizeWebSocketData(data);
    const socketio = normalizeSocketIo(values.socketio);
    const fields = {
        [TRANSPORT_SELECT_ID]: normalizeTransport(values.transport),
        [PROTOCOLS_INPUT_ID]: formatProtocols(values.protocols),
        [SOCKETIO_AUTH_INPUT_ID]: socketio.auth,
        [SOCKETIO_EVENT_INPUT_ID]: socketio.event
    };
    for (const [id, value] of Object.entries(fields)) {
        const element = input(id);
        if (element) {
            element.value = value;
        }
    }
    const ack = input(SOCKETIO_ACK_INPUT_ID);
    if (ack) {
        ack.checked = socketio.ack;
    }
    applyTransportVisibility();
    app.websocketPresets?.setMessages?.(values.messages);
}
