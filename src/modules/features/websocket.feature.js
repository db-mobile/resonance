/**
 * @fileoverview Feature descriptor wiring the WebSocket request tab: sub-protocols input and saved message presets
 * @module features/websocket.feature
 */

import { app } from '../core/appContext.js';
import { WebSocketPresetList } from '../websocket/websocketPresets.js';
import {
    PROTOCOLS_INPUT_ID, SOCKETIO_ACK_INPUT_ID, SOCKETIO_AUTH_INPUT_ID, SOCKETIO_EVENT_INPUT_ID, TRANSPORT_SELECT_ID,
    TRANSPORT_SOCKETIO, applyTransportVisibility, readSocketIoForm, readTransport
} from '../websocket/websocketFields.js';
import { RenameDialog } from '../ui/RenameDialog.js';
import { toast } from '../ui/Toast.js';
import { translate } from '../utils/translate.js';
import { activateTab } from '../shell/tabManager.js';
import { markTabModified } from '../state/activeTab.js';
import { scheduleEndpointSave } from '../request/endpointSave.js';
import { setRequestBodyContent } from '../request/requestBodyHelper.js';
import { getWebSocketBodyContent } from '../websocket/websocketHandler.js';
import { sendWebSocketPreset } from '../websocket/websocketSend.js';

/**
 * @param {string} defaultName
 * @returns {Promise<string|null>}
 */
function promptName(defaultName) {
    return new RenameDialog().show(defaultName, {
        title: translate('websocket.save_message_title', 'Save message'),
        label: translate('websocket.save_message_label', 'Name:'),
        confirmText: translate('websocket.save_message_confirm', 'Save')
    });
}

/** @returns {{mode: 'json'|'text', content: string, event?: string, ack?: boolean}} */
function readComposer() {
    const select = /** @type {HTMLSelectElement|null} */ (document.getElementById('body-mode-select'));
    const composer = { mode: select?.value === 'text' ? 'text' : 'json', content: getWebSocketBodyContent() || '' };
    if (readTransport() !== TRANSPORT_SOCKETIO) {
        return composer;
    }
    const { event, ack } = readSocketIoForm();
    return event ? { ...composer, event, ack } : composer;
}

/**
 * @param {{mode: 'json'|'text', content: string}} preset
 * @returns {void}
 */
function loadMessage({ mode, content, event, ack }) {
    if (event) {
        const eventInput = /** @type {HTMLInputElement|null} */ (document.getElementById(SOCKETIO_EVENT_INPUT_ID));
        const ackInput = /** @type {HTMLInputElement|null} */ (document.getElementById(SOCKETIO_ACK_INPUT_ID));
        if (eventInput) { eventInput.value = event; }
        if (ackInput) { ackInput.checked = Boolean(ack); }
    }
    app.graphqlBodyManager?.switchMode(mode);
    if (mode === 'text') {
        app.requestBodyTextEditor?.setContent(content);
    } else {
        setRequestBodyContent(content);
    }
    activateTab('request', 'body');
    markTabModified();
}

/** @returns {void} */
function notifyChanged() {
    markTabModified();
    scheduleEndpointSave();
}

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const websocketFeature = {
    name: 'websocket',
    create() {
        const presets = new WebSocketPresetList({
            promptName,
            loadMessage,
            sendMessage: sendWebSocketPreset,
            readComposer,
            notifyChanged,
            warn: (message) => toast.warning(message)
        });
        return { presets };
    },
    globals: { websocketPresets: 'presets' },
    init({ presets }) {
        presets.initialize();
        for (const id of [PROTOCOLS_INPUT_ID, SOCKETIO_AUTH_INPUT_ID, SOCKETIO_EVENT_INPUT_ID]) {
            const input = document.getElementById(id);
            input?.addEventListener('input', () => markTabModified());
            input?.addEventListener('change', () => scheduleEndpointSave());
        }
        for (const id of [TRANSPORT_SELECT_ID, SOCKETIO_ACK_INPUT_ID]) {
            document.getElementById(id)?.addEventListener('change', () => {
                applyTransportVisibility();
                notifyChanged();
            });
        }
    }
};
