/**
 * @fileoverview Send/cancel skeleton shared by the streaming protocols: resolve the request, build a payload, hand it to the transport
 * @module streaming/streamingSend
 */

import { urlInput } from '../core/domElements.js';
import { toast } from '../ui/Toast.js';
import { updateStatusDisplay } from '../response/statusDisplay.js';
import { parseKeyValuePairs } from '../request/keyValueManager.js';
import { resolveRequestPipeline } from '../request/requestServices.js';
import { scheduleEndpointSave } from '../request/endpointSave.js';
import { setRequestInProgress, withRequestInProgress } from '../request/sendControls.js';
import { getProtocol } from '../protocols/protocolRegistry.js';

/**
 * @typedef {Object} StreamingSend
 * @property {boolean} useAuth
 * @property {(prepared: Object) => *} [buildPayload]
 * @property {(prepared: Object, payload: *) => Promise<*>} send
 */

/**
 * @param {string} protocolId
 * @returns {string}
 */
export function readSendUrl(protocolId) {
    const mirrorId = getProtocol(protocolId).urlInputId;
    const mirror = mirrorId ? document.getElementById(mirrorId) : null;

    return mirror?.value?.trim()
        || urlInput?.value?.trim()
        || urlInput?.getAttribute('value')
        || '';
}

/**
 * @param {string} protocolId
 * @param {boolean} useAuth
 * @returns {Promise<Object>}
 */
function prepareStreamingSend(protocolId, useAuth) {
    return resolveRequestPipeline({
        url: readSendUrl(protocolId),
        headers: useAuth ? parseKeyValuePairs(document.getElementById('headers-list')) : {},
        queryParams: useAuth ? parseKeyValuePairs(document.getElementById('query-params-list')) : {},
        useAuth
    });
}

/**
 * @param {string} protocolId
 * @param {StreamingSend} config
 * @returns {Promise<void>}
 */
export async function runStreamingSend(protocolId, { useAuth, buildPayload, send }) {
    scheduleEndpointSave();

    const prepared = await prepareStreamingSend(protocolId, useAuth);
    if (!prepared.ok) {
        updateStatusDisplay(prepared.error, null);
        return;
    }

    let payload = null;
    if (buildPayload) {
        try {
            payload = buildPayload(prepared);
        } catch (error) {
            toast.error(error.message);
            updateStatusDisplay(error.message, null);
            return;
        }
    }

    await withRequestInProgress(() => send(prepared, payload));
}

/**
 * @param {function(): Promise<*>} cancel
 * @returns {Promise<void>}
 */
export async function cancelStreaming(cancel) {
    await cancel();
    setRequestInProgress(false);
}
