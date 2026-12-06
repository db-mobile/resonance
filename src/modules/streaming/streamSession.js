import { app } from '../core/appContext.js';
import { displayResponseWithLineNumbersForTab } from '../response/responseView.js';
import { updateResponseSize, updateResponseTime, updateStatusDisplay } from '../response/statusDisplay.js';
import { debounce } from '../utils/debounce.js';
import { notifyStreamStateChanged, registerStreamSource } from './streamState.js';

/** @returns {Promise<string|null>} */
export async function getActiveTabId() {
    return app.workspaceTabController
        ? app.workspaceTabController.service.getActiveTabId()
        : null;
}

/**
 * @param {string} tabId
 * @returns {Promise<boolean>}
 */
export async function isTabCurrentlyActive(tabId) {
    if (!tabId || !app.workspaceTabController) {
        return true;
    }
    const activeTabId = await app.workspaceTabController.service.getActiveTabId();
    return activeTabId === tabId;
}

/**
 * @param {string|null} tabId
 * @param {string} text
 * @param {number|null} [status]
 * @returns {Promise<void>}
 */
export async function showStatusIfActive(tabId, text, status = null) {
    if (await isTabCurrentlyActive(tabId)) {
        updateStatusDisplay(text, status);
        updateResponseTime(null);
        updateResponseSize(null);
    }
}

/**
 * @param {string} eventName
 * @param {() => boolean} isBackendAvailable
 * @param {(event: object) => void} handler
 * @returns {() => Promise<void>}
 */
export function createBackendEventListener(eventName, isBackendAvailable, handler) {
    let listenerPromise = null;
    return () => {
        if (listenerPromise) {
            return listenerPromise;
        }
        listenerPromise = (async () => {
            if (!('__TAURI_INTERNALS__' in window) || !isBackendAvailable()) {
                return;
            }
            const { invoke, transformCallback } = window.__TAURI_INTERNALS__;
            await invoke('plugin:event|listen', {
                event: eventName,
                target: { kind: 'Any' },
                handler: transformCallback(handler)
            });
        })();
        return listenerPromise;
    };
}

/**
 * @param {{status: number, statusText: string, key: string, addressField?: string}} options
 * @returns {(entry: object, transcript: string, state: string) => object}
 */
export function transcriptResponseMeta({ status, statusText, key, addressField = 'url' }) {
    return (entry, transcript, state) => ({
        data: transcript,
        headers: {},
        status: state === 'open' ? status : null,
        statusText: state === 'open' ? statusText : '',
        ttfb: null,
        size: null,
        timings: null,
        cookies: [],
        [key]: { [addressField]: entry[addressField] || '', state }
    });
}

const MAX_TRANSCRIPT_ENTRIES = 500;
const MAX_TRANSCRIPT_CHARS = 256 * 1024;

const PERSIST_DEBOUNCE_MS = 400;

const RENDER_COALESCE_MS = 80;

const ENTRY_SEPARATOR = '\n\n';

function timestamp() {
    return new Date().toLocaleTimeString();
}

function droppedNotice(count) {
    return count === 1
        ? '[1 earlier entry dropped]'
        : `[${count} earlier entries dropped]`;
}

export class StreamSession {
    /**
     * @param {object} [options]
     * @param {string} [options.protocol]
     * @param {boolean} [options.newestFirst]
     * @param {(entry: object, transcript: string, state: string) => (object|null)} [options.buildResponseMeta]
     */
    constructor({ protocol = null, buildResponseMeta = null, newestFirst = false } = {}) {
        this._entries = new Map();
        if (protocol) {
            registerStreamSource(protocol, () => this._entries.entries());
        }
        this._buffers = new Map();
        this._persisters = new Map();
        this._renderStates = new Map();
        this._buildResponseMeta = buildResponseMeta;
        this._newestFirst = newestFirst;
    }

    get(tabId) {
        return this._entries.get(tabId) || null;
    }

    /**
     * @param {string} tabId
     * @param {Object} current
     * @param {Object} patch
     * @returns {void}
     */
    transition(tabId, current, patch) {
        this.set(tabId, { ...current, ...patch, transcript: patch.transcript ?? current.transcript ?? '' });
    }

    set(tabId, entry) {
        const previousState = this._entries.get(tabId)?.state;
        this._entries.set(tabId, entry);
        if (previousState !== entry?.state) {
            notifyStreamStateChanged();
        }
    }

    remove(tabId) {
        const hadEntry = this._entries.has(tabId);
        this._entries.delete(tabId);
        if (hadEntry) {
            notifyStreamStateChanged();
        }
        this._buffers.delete(tabId);
        this._persisters.get(tabId)?.cancel();
        this._persisters.delete(tabId);
        const renderState = this._renderStates.get(tabId);
        if (renderState?.timer) {
            clearTimeout(renderState.timer);
        }
        this._renderStates.delete(tabId);
    }

    async updateStatus(tabId, text, status = null) {
        await showStatusIfActive(tabId, text, status);
    }

    /** Empty the log without changing the connection or allowing queued work to restore old entries. */
    async clearTranscript(tabId) {
        const current = this.get(tabId);
        if (!current) { return; }
        this._buffers.delete(tabId);
        this._persisters.get(tabId)?.cancel();
        const previousRender = this._renderStates.get(tabId);
        if (previousRender?.timer) { clearTimeout(previousRender.timer); }
        const renderState = { timer: null, lastRenderedAt: 0 };
        this._renderStates.set(tabId, renderState);
        this.set(tabId, { ...current, transcript: '' });
        this._renderNow(tabId, renderState);
        await this._persist(tabId);
    }

    /**
     * @param {string} tabId
     * @param {string} label
     * @param {string} [content]
     */
    async append(tabId, label, content = '') {
        const current = this.get(tabId) || {};
        const header = `[${timestamp()}] ${label}`;
        const line = content ? `${header}\n${content}` : header;

        const buffer = this._bufferFor(tabId, current);
        this._push(buffer, line);
        this._trim(buffer);

        const transcript = this._compose(buffer);
        this.set(tabId, { ...current, transcript });
        this._scheduleRender(tabId);
        this._schedulePersist(tabId);
    }

    /**
     * @param {string} tabId
     * @returns {void}
     */
    _scheduleRender(tabId) {
        const activeTabId = app.responseContainerManager?.activeTabId;
        if (activeTabId && activeTabId !== tabId) {
            return;
        }

        let state = this._renderStates.get(tabId);
        if (!state) {
            state = { timer: null, lastRenderedAt: 0 };
            this._renderStates.set(tabId, state);
        }

        if (state.timer) {
            return;
        }

        const elapsed = Date.now() - state.lastRenderedAt;
        if (elapsed >= RENDER_COALESCE_MS) {
            this._renderNow(tabId, state);
            return;
        }

        state.timer = setTimeout(() => {
            state.timer = null;
            this._renderNow(tabId, state);
        }, RENDER_COALESCE_MS - elapsed);
    }

    /**
     * @param {string} tabId
     * @param {{timer: (number|null), lastRenderedAt: number}} state
     * @returns {void}
     */
    _renderNow(tabId, state) {
        const entry = this.get(tabId);
        if (!entry) {
            return;
        }
        state.lastRenderedAt = Date.now();
        displayResponseWithLineNumbersForTab(entry.transcript || '', 'text/plain', tabId);
    }

    _bufferFor(tabId, current) {
        let buffer = this._buffers.get(tabId);
        if (!buffer || !current.transcript) {
            buffer = { sizes: [], dropped: 0, chars: 0, body: '' };
            this._buffers.set(tabId, buffer);
        }
        return buffer;
    }

    _push(buffer, line) {
        buffer.body = buffer.body
            ? (this._newestFirst ? line + ENTRY_SEPARATOR + buffer.body : buffer.body + ENTRY_SEPARATOR + line)
            : line;
        buffer.sizes.push(line.length);
        buffer.chars += line.length + ENTRY_SEPARATOR.length;
    }

    _trim(buffer) {
        while (
            buffer.sizes.length > 1
            && (buffer.sizes.length > MAX_TRANSCRIPT_ENTRIES
                || buffer.chars > MAX_TRANSCRIPT_CHARS)
        ) {
            const size = buffer.sizes.shift();
            buffer.body = this._newestFirst
                ? buffer.body.slice(0, -(size + ENTRY_SEPARATOR.length))
                : buffer.body.slice(size + ENTRY_SEPARATOR.length);
            buffer.chars -= size + ENTRY_SEPARATOR.length;
            buffer.dropped += 1;
        }
    }

    _compose(buffer) {
        if (!buffer.dropped) { return buffer.body; }
        const notice = droppedNotice(buffer.dropped);
        return this._newestFirst
            ? buffer.body + ENTRY_SEPARATOR + notice
            : notice + ENTRY_SEPARATOR + buffer.body;
    }

    _schedulePersist(tabId) {
        if (!this._buildResponseMeta || !tabId) {
            return;
        }
        let persist = this._persisters.get(tabId);
        if (!persist) {
            persist = debounce(() => this._persist(tabId), PERSIST_DEBOUNCE_MS);
            this._persisters.set(tabId, persist);
        }
        persist();
    }

    async _persist(tabId) {
        if (!this._buildResponseMeta || !app.workspaceTabController || !tabId) {
            return;
        }
        const entry = this.get(tabId);
        if (!entry) {
            return;
        }
        const response = this._buildResponseMeta(
            entry,
            entry.transcript || '',
            entry.state || 'closed'
        );
        if (!response) {
            return;
        }
        await app.workspaceTabController.service.updateTab(tabId, { response });
    }
}
