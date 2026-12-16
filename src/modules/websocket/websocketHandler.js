import { getRequestBodyContent, getRequestBodyText } from '../request/requestBodyHelper.js';
import { clearResponseDisplayForTab } from '../response/responseView.js';
import { normalizeWsUrl } from '../graphql/graphqlTransportWs.js';
import { resolveTlsOptions } from '../core/tlsOptions.js';
import { resolveRequestSettings } from '../state/settingsCache.js';
import { toast } from '../ui/Toast.js';
import {
    StreamSession, createBackendEventListener, transcriptResponseMeta
} from '../streaming/streamSession.js';
import { getActiveTabId, updateTab } from '../state/activeTab.js';
import { isLiveEntry, notifyStreamStateChanged } from '../streaming/streamState.js';

const session = new StreamSession({
    protocol: 'WebSocket',
    newestFirst: true,
    buildResponseMeta: transcriptResponseMeta({ status: 101, statusText: 'Switching Protocols', key: 'websocket' })
});

function owns(tabId, attempt) {
    return session.get(tabId)?.attempt === attempt;
}

/**
 * @param {?Object} entry
 * @returns {string}
 */
function transportName(entry) {
    return entry?.transport === 'socketio' ? 'Socket.IO' : 'WebSocket';
}

/**
 * @param {string} tabId
 * @returns {string}
 */
function nameFor(tabId) {
    return transportName(session.get(tabId));
}

/**
 * @param {*} args
 * @returns {string}
 */
export function formatSocketIoArgs(args) {
    let values = args;
    if (typeof args === 'string') {
        try { values = JSON.parse(args); } catch { return args; }
    }
    if (Array.isArray(values) && values.length === 0) { return ''; }
    return JSON.stringify(values, null, 2);
}

async function reportError(tabId, attempt, error, terminal = true, transportFailure = true) {
    if (!owns(tabId, attempt) || attempt.cancelled || (transportFailure && attempt.errorReported)) { return; }
    if (transportFailure) { attempt.errorReported = true; }
    const name = nameFor(tabId);
    const message = error?.message || String(error || `${name} connection failed`);
    const current = session.get(tabId);
    if (terminal) { session.transition(tabId, current, { state: 'closed' }); }
    toast.error(`${name} error: ${message}`);
    await session.append(tabId, 'ERROR', message);
    if (owns(tabId, attempt)) {
        const open = getWebSocketState(tabId) === 'open';
        await session.updateStatus(tabId, open ? `${name} connected` : `${name} disconnected`, open ? 101 : null);
    }
}

async function recordCancellation(tabId, attempt) {
    if (!owns(tabId, attempt) || attempt.cancelRecorded) { return; }
    attempt.cancelRecorded = true;
    session.transition(tabId, session.get(tabId), { state: 'closed' });
    await session.append(tabId, 'CANCELLED');
    if (owns(tabId, attempt)) { await session.updateStatus(tabId, `${nameFor(tabId)} disconnected`, null); }
}

async function handleBackendEvent({ payload = {} }) {
    const { tabId, connectionId, eventType } = payload;
    const current = session.get(tabId);
    if (!current || current.connectionId !== connectionId) { return; }
    const { attempt } = current;
    const name = transportName(current);
    if (eventType === 'open') {
        if (current.state !== 'connecting' || attempt.stopRequested) { return; }
        session.transition(tabId, current, { state: 'open' });
        const detail = current.transport === 'socketio'
            ? ` [Socket.IO${payload.sessionId ? ` sid ${payload.sessionId}` : ''}]`
            : (payload.protocol ? ` [${payload.protocol}]` : '');
        await session.append(tabId, `CONNECTED ${current.url}${detail}`);
        if (owns(tabId, attempt)) { await session.updateStatus(tabId, `${name} connected`, 101); }
    } else if (eventType === 'message' || eventType === 'ack') {
        if (current.state !== 'open' || attempt.stopRequested) { return; }
        if (eventType === 'ack') {
            await session.append(tabId, `ACK #${payload.ackId}`, formatSocketIoArgs(payload.message || '[]'));
        } else if (payload.event !== undefined) {
            const requested = payload.ackId !== undefined ? ` [ack #${payload.ackId} requested]` : '';
            await session.append(tabId, `EVENT ${payload.event}${requested}`, formatSocketIoArgs(payload.message || '[]'));
        } else {
            await session.append(tabId, 'RECEIVED', payload.message || '');
        }
        if (owns(tabId, attempt)) { await session.updateStatus(tabId, `${name} message received`, 101); }
    } else if (eventType === 'cancelled') {
        await recordCancellation(tabId, attempt);
    } else if (eventType === 'error') {
        await reportError(tabId, attempt, payload.message, current.state === 'connecting');
    } else if (eventType === 'close') {
        if (current.state === 'closed') { return; }
        const code = payload.code ?? 1005;
        session.transition(tabId, current, { state: 'closed' });
        if (code === 1006 && !attempt.errorReported) {
            await reportError(tabId, attempt, payload.reason || 'Connection closed abnormally');
        }
        if (!owns(tabId, attempt)) { return; }
        await session.append(tabId, `CLOSED ${code}${payload.reason ? ` ${payload.reason}` : ''}`);
        if (owns(tabId, attempt)) { await session.updateStatus(tabId, `${name} closed (${code})`, null); }
    }
}

export const initWebSocketHandler = createBackendEventListener(
    'websocket-event', () => !!window.backendAPI?.websocket, handleBackendEvent
);

/** Start preparation immediately so Cancel can invalidate work before any IPC call. */
export async function handleWebSocketConnect({ tabId, url, headers = {}, protocols = [], transport = 'raw', prepare }) {
    if (!tabId) { tabId = await getActiveTabId(); }
    if (isWebSocketLive(tabId)) { return; }
    const previous = session.get(tabId);
    const attempt = { stopRequested: false, cancelled: false, registration: null, errorReported: false };
    const connectionId = crypto.randomUUID();
    const socketio = transport === 'socketio';
    session.set(tabId, {
        url, connectionId, attempt, state: 'connecting', transcript: previous?.transcript || '',
        transport: socketio ? 'socketio' : 'raw'
    });
    try {
        await initWebSocketHandler();
        if (!window.backendAPI?.websocket) { throw new Error('WebSocket backend is not available'); }
        const prepared = prepare ? await prepare() : { url, headers, protocols };
        if (!owns(tabId, attempt) || attempt.stopRequested) { return; }
        const normalizedUrl = normalizeWsUrl(prepared.url?.trim());
        if (!normalizedUrl) { throw new Error(`${nameFor(tabId)} URL is required`); }
        const parsed = new URL(normalizedUrl);
        if (!['ws:', 'wss:'].includes(parsed.protocol)) { throw new Error(`${nameFor(tabId)} URL must use ws:// or wss://`); }
        const changedUrl = previous?.url !== normalizedUrl;
        session.transition(tabId, session.get(tabId), { url: normalizedUrl, ...(changedUrl ? { transcript: '' } : {}) });
        if (changedUrl) { clearResponseDisplayForTab(tabId); }
        const [tls, settings] = await Promise.all([resolveTlsOptions(normalizedUrl), resolveRequestSettings()]);
        if (!owns(tabId, attempt) || attempt.stopRequested) { return; }
        await session.updateStatus(tabId, `${nameFor(tabId)} connecting...`, null);
        if (!owns(tabId, attempt) || attempt.stopRequested) { return; }
        const offered = !socketio && Array.isArray(prepared.protocols) ? prepared.protocols.filter(Boolean) : [];
        attempt.registration = window.backendAPI.websocket.connect({
            tabId, connectionId, url: normalizedUrl, headers: prepared.headers || {},
            ...(offered.length ? { protocols: offered } : {}),
            ...(socketio ? { socketio: { auth: prepared.socketio?.auth ?? null } } : {}),
            ...tls, connectTimeoutMs: settings.timeout
        });
        await attempt.registration;
    } catch (error) {
        await reportError(tabId, attempt, error);
    }
}

/** Read either composer verbatim; choosing JSON does not implicitly format the payload. */
export function getWebSocketBodyContent() {
    return document.getElementById('body-mode-select')?.value === 'text'
        ? getRequestBodyText()
        : getRequestBodyContent();
}

/**
 * @param {string} tabId
 * @param {() => Promise<*>} prepare
 * @param {(prepared: *, connectionId: string) => Promise<{label: string, content: string}>} deliver
 * @returns {Promise<void>}
 */
async function transmit(tabId, prepare, deliver) {
    const current = session.get(tabId);
    if (!current || current.state !== 'open') {
        toast.error(`${transportName(current)} is not connected`);
        return;
    }
    const { attempt, connectionId } = current;
    if (attempt.sending) { return; }
    attempt.sending = true;
    attempt.errorReported = false;
    notifyStreamStateChanged();
    let preparing = true;
    try {
        const prepared = await prepare();
        preparing = false;
        if (!owns(tabId, attempt) || attempt.stopRequested || getWebSocketState(tabId) !== 'open') { return; }
        const { label, content } = await deliver(prepared, connectionId);
        if (!owns(tabId, attempt) || attempt.stopRequested) { return; }
        await session.append(tabId, label, content);
        if (owns(tabId, attempt)) { await session.updateStatus(tabId, `${transportName(current)} message sent`, 101); }
    } catch (error) {
        await reportError(tabId, attempt, error, false, !preparing);
    } finally {
        attempt.sending = false;
        notifyStreamStateChanged();
    }
}

/** Send only on the captured connection; preparing a message must never reconnect. */
export async function handleWebSocketSend(message = getWebSocketBodyContent(), tabId, prepare) {
    if (!tabId) { tabId = await getActiveTabId(); }
    return transmit(
        tabId,
        async () => (prepare ? prepare(message) : message),
        async (body, connectionId) => {
            await window.backendAPI.websocket.send({ tabId, connectionId, message: body });
            return { label: 'SENT', content: body };
        }
    );
}

/**
 * @param {?string} tabId
 * @param {() => Promise<{event: string, args: Array<*>, ack: boolean}>} prepare
 * @returns {Promise<void>}
 */
export async function handleSocketIoEmit(tabId, prepare) {
    if (!tabId) { tabId = await getActiveTabId(); }
    return transmit(tabId, prepare, async ({ event, args, ack }, connectionId) => {
        const result = await window.backendAPI.websocket.emit({ tabId, connectionId, event, args, ack });
        const ackId = result?.ackId;
        return {
            label: `EMIT ${event}${ackId !== undefined && ackId !== null ? ` [ack #${ackId}]` : ''}`,
            content: formatSocketIoArgs(args)
        };
    });
}

async function stopBackend(tabId, entry) {
    if (!entry.attempt.registration) { return; }
    try { await entry.attempt.registration; } catch { return; }
    await window.backendAPI?.websocket?.close(tabId, entry.connectionId);
}

export async function handleWebSocketCancel(tabId) {
    if (!tabId) { tabId = await getActiveTabId(); }
    const entry = session.get(tabId);
    if (!entry || ['closed', 'closing'].includes(entry.state)) { return false; }
    const { attempt } = entry;
    attempt.cancelled = entry.state === 'connecting';
    attempt.stopRequested = true;
    session.transition(tabId, entry, { state: 'closing' });
    if (!attempt.registration) {
        await recordCancellation(tabId, attempt);
    } else {
        try {
            await stopBackend(tabId, entry);
            // A rejected registration has no lifecycle task to send a terminal event.
            if (attempt.cancelled) { await recordCancellation(tabId, attempt); }
        } catch (error) {
            attempt.cancelled = false;
            await reportError(tabId, attempt, error);
        }
    }
    return true;
}

export async function clearWebSocketState(tabId) {
    const entry = session.get(tabId);
    if (!entry) { return; }
    entry.attempt.stopRequested = true;
    entry.attempt.cancelled = true;
    session.remove(tabId);
    await stopBackend(tabId, entry);
}

/** Clear live or restored messages while leaving the socket and request untouched. */
export async function clearWebSocketTranscript(tabId) {
    if (!tabId) { tabId = await getActiveTabId(); }
    if (!tabId) { return; }
    if (session.get(tabId)) {
        await session.clearTranscript(tabId);
    } else {
        clearResponseDisplayForTab(tabId);
        await updateTab(tabId, { response: null });
    }
}

export function getWebSocketState(tabId) { return session.get(tabId)?.state || 'closed'; }
export function getWebSocketTransport(tabId) { return session.get(tabId)?.transport || 'raw'; }
export function isWebSocketSending(tabId) { return Boolean(session.get(tabId)?.attempt.sending); }
export function isWebSocketLive(tabId) { return isLiveEntry(session.get(tabId)); }
