import { clearResponseDisplayForTab } from '../response/responseView.js';
import { app } from '../core/appContext.js';
import { resolveTlsOptions } from '../core/tlsOptions.js';
import { updateStatusDisplay } from '../response/statusDisplay.js';
import { toast } from '../ui/Toast.js';
import {
    StreamSession,
    createBackendEventListener,
    getActiveTabId,
    transcriptResponseMeta
} from './streamSession.js';
import { isLiveEntry, isStaleEvent } from './streamState.js';

const session = new StreamSession({
    protocol: 'SSE',
    newestFirst: true,
    buildResponseMeta: transcriptResponseMeta({ status: 200, statusText: 'OK', key: 'sse' })
});

function formatMessage(payload) {
    const parts = [];
    if (payload.event) {
        parts.push(`event: ${payload.event}`);
    }
    if (payload.id) {
        parts.push(`id: ${payload.id}`);
    }
    if (payload.data !== null && payload.data !== undefined) {
        parts.push(payload.data);
    }
    return parts.join('\n');
}

async function handleBackendEvent(event) {
    const payload = event.payload || {};
    const { tabId, url = '' } = payload;
    if (!tabId) {
        return;
    }
    const current = session.get(tabId);

    if (!current || current.connectionId !== payload.connectionId) {
        return;
    }

    if (isStaleEvent(current, url, payload.eventType)) {
        return;
    }

    if (payload.eventType === 'open') {
        session.transition(tabId, current, { url, state: 'open' });
        await session.updateStatus(tabId, 'SSE connected', payload.status || 200);
        await session.append(tabId, `CONNECTED ${url}`);
        return;
    }

    if (payload.eventType === 'reopen') {
        await session.updateStatus(tabId, 'SSE reconnected', payload.status || 200);
        await session.append(tabId, `RECONNECTED ${url}`);
        return;
    }

    if (payload.eventType === 'reconnecting') {
        await session.updateStatus(tabId, 'SSE reconnecting...', null);
        const retry = payload.retry ? ` in ${payload.retry}ms` : '';
        await session.append(tabId, `RECONNECTING${retry}`);
        return;
    }

    if (payload.eventType === 'message') {
        if (payload.id !== undefined && payload.id !== null) {
            session.set(tabId, { ...(session.get(tabId) || {}), lastEventId: payload.id });
        }
        await session.updateStatus(tabId, 'SSE event received', 200);
        await session.append(tabId, 'EVENT', formatMessage(payload));
        return;
    }

    if (payload.eventType === 'close') {
        session.transition(tabId, current, { url, state: 'closed' });
        await session.updateStatus(tabId, 'SSE closed', null);
        await session.append(tabId, 'CLOSED');
        return;
    }

    if (payload.eventType === 'error') {
        session.transition(tabId, current, { url, state: current.state || 'closed' });
        const statusInfo = payload.status ? ` (HTTP ${payload.status})` : '';
        await session.updateStatus(
            tabId,
            `SSE error${payload.message ? `: ${payload.message}` : ''}`,
            payload.status || null
        );
        await session.append(tabId, `ERROR${statusInfo}`, payload.message || 'SSE error');
    }
}

export const initSseHandler = createBackendEventListener(
    'sse-event',
    () => !!window.backendAPI?.sse,
    handleBackendEvent
);

/**
 * @param {string} url
 * @param {Object<string, string>} [headers]
 * @param {object} [options]
 * @param {string} [options.method]
 * @param {string|null} [options.body]
 */
export async function handleSseConnect(url, headers = {}, { method, body } = {}) {
    await initSseHandler();

    if (!window.backendAPI?.sse) {
        toast.error('SSE backend is not available');
        return;
    }

    const tabId = await getActiveTabId();
    const trimmed = (url || '').trim();
    if (!trimmed) {
        toast.error('SSE URL is required');
        return;
    }

    const current = session.get(tabId);
    const sameStream = Boolean(current) && current.url === trimmed;
    const lastEventId = (sameStream && current.lastEventId) || null;
    const connectionId = crypto.randomUUID();

    if (sameStream) {
        session.set(tabId, { ...current, connectionId });
    } else {
        session.set(tabId, {
            url: trimmed,
            connectionId,
            state: 'connecting',
            transcript: '',
            lastEventId: null
        });
        clearResponseDisplayForTab(tabId);
    }

    try {
        await window.backendAPI.sse.connect({
            tabId,
            connectionId,
            url: trimmed,
            method,
            body,
            headers,
            lastEventId,
            ...(await resolveTlsOptions(trimmed))
        });
        await session.updateStatus(tabId, 'SSE connecting...', null);
    } catch (error) {
        session.remove(tabId);
        await session.updateStatus(tabId, 'SSE connection failed', null);
        toast.error(`SSE connection failed: ${error.message || error}`);
    }
}

export async function handleSseCancel() {
    const tabId = await getActiveTabId();
    if (!window.backendAPI?.sse) {
        updateStatusDisplay('SSE backend is not available', null);
        return false;
    }
    await window.backendAPI.sse.close(tabId);
    return true;
}

export async function clearSseState(tabId) {
    if (window.backendAPI?.sse && tabId) {
        await window.backendAPI.sse.close(tabId);
    }
    session.remove(tabId);
}

/** Clear live or restored events without interrupting the stream or its resume ID. */
export async function clearSseTranscript(tabId) {
    if (!tabId) { tabId = await getActiveTabId(); }
    if (!tabId) { return; }
    if (session.get(tabId)) {
        await session.clearTranscript(tabId);
    } else {
        clearResponseDisplayForTab(tabId);
        await app.workspaceTabController?.service.updateTab(tabId, { response: null });
    }
}

/**
 * @param {string} tabId
 * @returns {boolean}
 */
export function isSseLive(tabId) {
    return isLiveEntry(session.get(tabId));
}
