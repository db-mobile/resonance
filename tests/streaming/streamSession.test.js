jest.mock('../../src/modules/response/responseView.js', () => ({
    displayResponseWithLineNumbersForTab: jest.fn()
}));

jest.mock('../../src/modules/response/statusDisplay.js', () => ({
    updateStatusDisplay: jest.fn(),
    updateResponseTime: jest.fn(),
    updateResponseSize: jest.fn()
}));

import { displayResponseWithLineNumbersForTab } from '../../src/modules/response/responseView.js';
import { StreamSession, transcriptResponseMeta } from '../../src/modules/streaming/streamSession.js';
import { isStaleEvent } from '../../src/modules/streaming/streamState.js';
import { bindTabController } from '../helpers/activeTab.js';

let tabController = null;

const TAB = 'tab-1';

describe('StreamSession transcript', () => {
    let session;
    let updateTab;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();

        updateTab = jest.fn().mockResolvedValue({});
        tabController = {
            isRestoringState: false,
            service: {
                updateTab,
                getActiveTabId: jest.fn().mockResolvedValue(TAB)
            }
        };
        bindTabController(tabController);

        session = new StreamSession({
            buildResponseMeta: (entry, transcript, state) => ({ data: transcript, state })
        });
        session.set(TAB, { url: 'https://x/events', state: 'open', transcript: '' });
    });

    afterEach(() => {
        jest.useRealTimers();
        tabController = null;
        bindTabController(null);
    });

    const lastRendered = () => {
        const { calls } = displayResponseWithLineNumbersForTab.mock;
        return calls[calls.length - 1][0];
    };

    test('appends timestamped entries separated by a blank line', async () => {
        await session.append(TAB, 'CONNECTED https://x/events');
        await session.append(TAB, 'EVENT', 'data: hello');
        await jest.advanceTimersByTimeAsync(100);

        const { transcript } = session.get(TAB);
        expect(transcript).toMatch(/CONNECTED https:\/\/x\/events/);
        expect(transcript).toMatch(/EVENT\ndata: hello$/);
        expect(transcript.split('\n\n')).toHaveLength(2);
        expect(lastRendered()).toBe(transcript);
    });

    test('caps the entry count and reports how many were dropped', async () => {
        for (let i = 0; i < 520; i += 1) {
            await session.append(TAB, 'EVENT', `data: ${i}`);
        }

        const { transcript } = session.get(TAB);
        const entries = transcript.split('\n\n');

        expect(entries).toHaveLength(501);
        expect(entries[0]).toBe('[20 earlier entries dropped]');
        expect(transcript).toContain('data: 519');
        expect(transcript).not.toContain('data: 19\n');
    });

    test('caps total size when a few entries are very large', async () => {
        const big = 'x'.repeat(100 * 1024);
        for (let i = 0; i < 5; i += 1) {
            await session.append(TAB, 'EVENT', big);
        }

        const { transcript } = session.get(TAB);
        expect(transcript.length).toBeLessThan(300 * 1024);
        expect(transcript).toContain('earlier entries dropped');
    });

    test('keeps a single oversized entry rather than truncating it', async () => {
        const huge = 'y'.repeat(400 * 1024);
        await session.append(TAB, 'EVENT', huge);

        expect(session.get(TAB).transcript).toContain(huge);
    });

    test('starts a fresh transcript when a handler clears it', async () => {
        await session.append(TAB, 'EVENT', 'first');
        session.set(TAB, { ...session.get(TAB), transcript: '' });
        await session.append(TAB, 'EVENT', 'second');

        const { transcript } = session.get(TAB);
        expect(transcript).toContain('second');
        expect(transcript).not.toContain('first');
        expect(transcript).not.toContain('dropped');
    });

    test('reports dropped counts per tab independently', async () => {
        session.set('tab-2', { state: 'open', transcript: '' });
        for (let i = 0; i < 505; i += 1) {
            await session.append(TAB, 'EVENT', `a${i}`);
        }
        await session.append('tab-2', 'EVENT', 'b');

        expect(session.get(TAB).transcript).toContain('[5 earlier entries dropped]');
        expect(session.get('tab-2').transcript).not.toContain('dropped');
    });

    test('newest-first sessions prepend complete entries, including multiline payloads', async () => {
        const newest = new StreamSession({ newestFirst: true });
        newest.set(TAB, { state: 'open', transcript: '' });
        await newest.append(TAB, 'RECEIVED', 'older\n\nmessage');
        await newest.append(TAB, 'RECEIVED', 'newer\nmessage');
        expect(newest.get(TAB).transcript).toMatch(/^\[[^\]]+\] RECEIVED\nnewer\nmessage\n\n\[[^\]]+\] RECEIVED\nolder\n\nmessage$/);
    });

    test('newest-first sessions trim the oldest entries and put the notice at the end', async () => {
        const newest = new StreamSession({ newestFirst: true });
        newest.set(TAB, { state: 'open', transcript: '' });
        for (let i = 0; i < 505; i += 1) { await newest.append(TAB, 'EVENT', `data: ${i}`); }
        const entries = newest.get(TAB).transcript.split('\n\n');
        expect(entries).toHaveLength(501);
        expect(entries[0]).toMatch(/EVENT\ndata: 504$/);
        expect(entries.at(-2)).toMatch(/EVENT\ndata: 5$/);
        expect(entries.at(-1)).toBe('[5 earlier entries dropped]');
    });

    test('newest-first sessions enforce the byte budget without cutting a message in half', async () => {
        const newest = new StreamSession({ newestFirst: true });
        newest.set(TAB, { state: 'open', transcript: '' });
        const body = 'x'.repeat(100 * 1024);
        for (let i = 0; i < 5; i += 1) { await newest.append(TAB, `MESSAGE ${i}`, body); }
        const { transcript } = newest.get(TAB);
        expect(transcript.length).toBeLessThan(256 * 1024);
        expect(transcript).toMatch(/^\[[^\]]+\] MESSAGE 4/);
        expect(transcript).toContain(`MESSAGE 3\n${body}`);
        expect(transcript).not.toContain('MESSAGE 2');
        expect(transcript).toMatch(/\[3 earlier entries dropped\]$/);
    });

    test('clearing immediately empties the display and persistence while preserving connection state', async () => {
        const connection = { id: 'live' };
        session.set(TAB, { ...session.get(TAB), connection });
        await session.append(TAB, 'EVENT', 'older');
        await session.append(TAB, 'EVENT', 'queued');
        await session.clearTranscript(TAB);
        expect(lastRendered()).toBe('');
        expect(session.get(TAB)).toMatchObject({ state: 'open', connection, transcript: '' });
        expect(updateTab).toHaveBeenLastCalledWith(TAB, { response: { data: '', state: 'open' } });
        await jest.advanceTimersByTimeAsync(500);
        expect(lastRendered()).toBe('');
        await session.append(TAB, 'EVENT', 'fresh');
        await jest.advanceTimersByTimeAsync(500);
        expect(lastRendered()).toMatch(/EVENT\nfresh$/);
        expect(lastRendered()).not.toContain('older');
        expect(lastRendered()).not.toContain('queued');
    });

    test('clearing resets dropped-entry bookkeeping and leaves other tabs intact', async () => {
        session.set('tab-2', { state: 'open', transcript: '' });
        await session.append('tab-2', 'EVENT', 'other tab');
        for (let i = 0; i < 505; i += 1) { await session.append(TAB, 'EVENT', String(i)); }
        await session.clearTranscript(TAB);
        await session.append(TAB, 'EVENT', 'fresh');
        expect(session.get(TAB).transcript).not.toContain('dropped');
        expect(session.get('tab-2').transcript).toContain('other tab');
    });
});

describe('StreamSession persistence', () => {
    let session;
    let updateTab;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();

        updateTab = jest.fn().mockResolvedValue({});
        tabController = {
            isRestoringState: false,
            service: { updateTab, getActiveTabId: jest.fn().mockResolvedValue(TAB) }
        };
        bindTabController(tabController);
        session = new StreamSession({
            buildResponseMeta: (entry, transcript, state) => ({ data: transcript, state })
        });
        session.set(TAB, { state: 'open', transcript: '' });
    });

    afterEach(() => {
        jest.useRealTimers();
        tabController = null;
        bindTabController(null);
    });

    test('coalesces a burst of events into a single write', async () => {
        for (let i = 0; i < 25; i += 1) {
            await session.append(TAB, 'EVENT', `data: ${i}`);
        }
        expect(updateTab).not.toHaveBeenCalled();

        jest.runOnlyPendingTimers();
        await Promise.resolve();

        expect(updateTab).toHaveBeenCalledTimes(1);
        expect(updateTab.mock.calls[0][1].response.data).toContain('data: 24');
    });

    test('persists the state as of the flush, not the queued append', async () => {
        await session.append(TAB, 'EVENT', 'data: 1');
        session.set(TAB, { ...session.get(TAB), state: 'closed' });

        jest.runOnlyPendingTimers();
        await Promise.resolve();

        expect(updateTab.mock.calls[0][1].response.state).toBe('closed');
    });

    test('drops a queued write when the tab is removed', async () => {
        await session.append(TAB, 'EVENT', 'data: 1');
        session.remove(TAB);

        jest.runOnlyPendingTimers();
        await Promise.resolve();

        expect(updateTab).not.toHaveBeenCalled();
    });

    test('does not persist when no response builder was provided', async () => {
        const transient = new StreamSession();
        transient.set(TAB, { state: 'open', transcript: '' });

        await transient.append(TAB, 'EVENT', 'data: 1');
        jest.runOnlyPendingTimers();
        await Promise.resolve();

        expect(updateTab).not.toHaveBeenCalled();
        expect(transient.get(TAB).transcript).toContain('data: 1');
    });
});

describe('StreamSession.transition', () => {
    test('merges the patch over the current entry and keeps the transcript', () => {
        const session = new StreamSession();
        session.transition(TAB, { url: 'wss://a', state: 'connecting', transcript: 'log', extra: 1 }, { state: 'open' });
        expect(session.get(TAB)).toEqual({ url: 'wss://a', state: 'open', transcript: 'log', extra: 1 });
    });

    test('lets the patch replace the transcript, including clearing it', () => {
        const session = new StreamSession();
        session.transition(TAB, { url: 'wss://a', transcript: 'log' }, { url: 'wss://b', transcript: '' });
        expect(session.get(TAB)).toEqual({ url: 'wss://b', transcript: '' });
    });

    test('defaults a missing transcript to empty', () => {
        const session = new StreamSession();
        session.transition(TAB, {}, { url: 'wss://a', state: 'closed' });
        expect(session.get(TAB)).toEqual({ url: 'wss://a', state: 'closed', transcript: '' });
    });
});

describe('isStaleEvent', () => {
    test('ignores non-open events for a URL the tab has moved away from', () => {
        expect(isStaleEvent({ url: 'wss://new' }, 'wss://old', 'message')).toBe(true);
    });

    test('accepts open events, matching URLs and entries without a URL', () => {
        expect(isStaleEvent({ url: 'wss://new' }, 'wss://old', 'open')).toBe(false);
        expect(isStaleEvent({ url: 'wss://a' }, 'wss://a', 'close')).toBe(false);
        expect(isStaleEvent({}, 'wss://a', 'close')).toBe(false);
        expect(isStaleEvent({ url: 'wss://a' }, '', 'close')).toBe(false);
    });
});

describe('transcriptResponseMeta', () => {
    const BASE = { headers: {}, ttfb: null, size: null, timings: null, cookies: [] };

    test('reproduces each protocol response shape for an open stream', () => {
        const entry = { url: 'wss://x', broker: 'mqtt://b' };
        expect(transcriptResponseMeta({ status: 101, statusText: 'Switching Protocols', key: 'websocket' })(entry, 'log', 'open'))
            .toEqual({ ...BASE, data: 'log', status: 101, statusText: 'Switching Protocols', websocket: { url: 'wss://x', state: 'open' } });
        expect(transcriptResponseMeta({ status: 200, statusText: 'OK', key: 'sse' })(entry, 'log', 'open'))
            .toEqual({ ...BASE, data: 'log', status: 200, statusText: 'OK', sse: { url: 'wss://x', state: 'open' } });
        expect(transcriptResponseMeta({ status: 101, statusText: 'Connected', key: 'mqtt', addressField: 'broker' })(entry, 'log', 'open'))
            .toEqual({ ...BASE, data: 'log', status: 101, statusText: 'Connected', mqtt: { broker: 'mqtt://b', state: 'open' } });
        expect(transcriptResponseMeta({ status: 101, statusText: 'Subscription Active', key: 'graphqlSubscription' })(entry, 'log', 'open'))
            .toEqual({ ...BASE, data: 'log', status: 101, statusText: 'Subscription Active', graphqlSubscription: { url: 'wss://x', state: 'open' } });
    });

    test('drops the status and defaults the address once the stream is closed', () => {
        expect(transcriptResponseMeta({ status: 101, statusText: 'Connected', key: 'mqtt', addressField: 'broker' })({}, '', 'closed'))
            .toEqual({ ...BASE, data: '', status: null, statusText: '', mqtt: { broker: '', state: 'closed' } });
    });
});
