import { WorkspaceTabController } from '../../src/modules/controllers/WorkspaceTabController.js';

jest.mock('../../src/modules/state/pendingSaves.js', () => ({
    flushPendingSaves: jest.fn().mockResolvedValue(undefined),
    registerPendingSave: jest.fn(),
    cancelPendingSaves: jest.fn()
}));
jest.mock('../../src/modules/websocket/websocketHandler.js', () => ({
    clearWebSocketState: jest.fn().mockResolvedValue(undefined)
}));
jest.mock('../../src/modules/streaming/sseHandler.js', () => ({
    clearSseState: jest.fn().mockResolvedValue(undefined)
}));
jest.mock('../../src/modules/mqtt/mqttHandler.js', () => ({
    clearMqttState: jest.fn().mockResolvedValue(undefined)
}));
jest.mock('../../src/modules/grpc/grpcStreamHandler.js', () => ({
    clearStreamState: jest.fn().mockResolvedValue(undefined)
}));
jest.mock('../../src/modules/graphql/graphqlSubscriptionHandler.js', () => ({
    clearGraphQLSubscriptionState: jest.fn().mockResolvedValue(undefined),
    handleGraphQLSubscriptionCancel: jest.fn().mockResolvedValue(undefined),
    isSubscriptionActive: jest.fn().mockReturnValue(false)
}));

const mockLoadCurlRequest = jest.fn().mockResolvedValue(true);
jest.mock('../../src/modules/services/WorkspaceTabEndpointLoaderService.js', () => ({
    WorkspaceTabEndpointLoaderService: jest.fn().mockImplementation(() => ({ loadCurlRequest: mockLoadCurlRequest }))
}));

function makeTab(id, extra = {}) {
    return { id, name: id, type: 'request', request: { protocol: 'http', url: `https://example.com/${id}` }, endpoint: null, ...extra };
}

function makeHarness(initialTabs, activeId) {
    let tabs = initialTabs.map(tab => ({ ...tab }));
    let active = activeId;
    let counter = 0;
    const successor = (ids) => tabs.find(tab => !ids.has(tab.id))?.id;
    const service = {
        getAllTabs: jest.fn(async () => tabs.map(tab => ({ ...tab }))),
        getActiveTabId: jest.fn(async () => active),
        getActiveTab: jest.fn(async () => tabs.find(tab => tab.id === active) ?? null),
        updateTab: jest.fn(async (id, patch) => {
            const tab = tabs.find(t => t.id === id);
            return tab ? Object.assign(tab, patch) : null;
        }),
        switchTab: jest.fn(async (id) => {
            active = id;
            return tabs.find(tab => tab.id === id) ?? null;
        }),
        createTab: jest.fn(async (options) => {
            const tab = makeTab(`new-${++counter}`, { request: { protocol: 'http', url: '' }, ...options });
            tabs.push(tab);
            return tab;
        }),
        closeTab: jest.fn(async (id) => {
            const closedTab = tabs.find(tab => tab.id === id);
            const ids = new Set([id]);
            if (active === id) {
                active = successor(ids);
            }
            tabs = tabs.filter(tab => tab.id !== id);
            return { closedTab, newActiveTabId: active };
        }),
        closeTabs: jest.fn(async (list) => {
            const ids = new Set(list);
            const closedTabs = tabs.filter(tab => ids.has(tab.id));
            if (ids.has(active)) {
                active = successor(ids);
            }
            tabs = tabs.filter(tab => !ids.has(tab.id));
            return { closedTabs, newActiveTabId: active };
        }),
        reopenTab: jest.fn(async (tab) => {
            const reopened = { ...tab, id: `re-${++counter}` };
            tabs.push(reopened);
            return reopened;
        })
    };
    const stateManager = {
        captureCurrentState: jest.fn().mockResolvedValue({ captured: true }),
        restoreTabState: jest.fn().mockResolvedValue(undefined)
    };
    const tabBar = { render: jest.fn(), setActiveTab: jest.fn(), updateTab: jest.fn() };
    const controller = new WorkspaceTabController(
        service,
        tabBar,
        stateManager,
        { showContainer: jest.fn(), removeContainer: jest.fn() }
    );
    return { controller, service, stateManager, tabBar, ids: () => tabs.map(tab => tab.id), active: () => active };
}

describe('WorkspaceTabController reopen closed tab', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('reopens a closed tab at the end of the tab bar and activates it', async () => {
        const h = makeHarness([makeTab('a'), makeTab('b'), makeTab('c')], 'a');

        await h.controller.closeTab('b');
        expect(h.tabBar.getClosedTabs().map(tab => tab.id)).toEqual(['b']);
        await h.controller.reopenClosedTab();

        expect(h.service.reopenTab).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
        expect(h.ids()).toEqual(['a', 'c', 're-1']);
        expect(h.active()).toBe('re-1');
        expect(h.stateManager.restoreTabState).toHaveBeenLastCalledWith(expect.objectContaining({ id: 're-1' }));
        expect(h.tabBar.getClosedTabs()).toEqual([]);
    });

    test('captures the form of the active tab before it is closed', async () => {
        const h = makeHarness([makeTab('a'), makeTab('b')], 'a');

        await h.controller.closeTab('a');

        expect(h.service.updateTab).toHaveBeenCalledWith('a', { captured: true });
        expect(h.controller._closedTabs[0]).toMatchObject({ id: 'a', captured: true });
    });

    test('does nothing when no tab was closed', async () => {
        const h = makeHarness([makeTab('a')], 'a');

        await h.controller.reopenClosedTab();

        expect(h.service.reopenTab).not.toHaveBeenCalled();
    });

    test('reopens tabs closed together newest first', async () => {
        const h = makeHarness([makeTab('a'), makeTab('b'), makeTab('c')], 'a');

        await h.controller.closeOtherTabs('a');
        await h.controller.reopenClosedTab();
        await h.controller.reopenClosedTab();

        expect(h.service.reopenTab.mock.calls.map(([tab]) => tab.id)).toEqual(['c', 'b']);
    });

    test('reopens a chosen entry of the recently closed list', async () => {
        const h = makeHarness([makeTab('a'), makeTab('b'), makeTab('c'), makeTab('d')], 'a');

        await h.controller.closeOtherTabs('a');
        expect(h.tabBar.getClosedTabs().map(tab => tab.id)).toEqual(['d', 'c', 'b']);
        await h.tabBar.onReopenClosed(2);

        expect(h.service.reopenTab).toHaveBeenCalledWith(expect.objectContaining({ id: 'b' }));
        expect(h.tabBar.getClosedTabs().map(tab => tab.id)).toEqual(['d', 'c']);

        await h.controller.reopenClosedTab(7);
        expect(h.service.reopenTab).toHaveBeenCalledTimes(1);
    });

    test('remembers the last tab when closing it creates a fresh one', async () => {
        const h = makeHarness([makeTab('a')], 'a');

        await h.controller.closeTab('a');

        expect(h.controller._closedTabs.map(tab => tab.id)).toEqual(['a']);
    });

    test('skips runner tabs and untouched empty tabs', async () => {
        const h = makeHarness([
            makeTab('a'),
            makeTab('runner', { type: 'runner' }),
            makeTab('empty', { request: { protocol: 'http', url: '' } })
        ], 'a');

        await h.controller.closeTab('runner');
        await h.controller.closeTab('empty');

        expect(h.controller._closedTabs).toEqual([]);
    });

    test('keeps only the ten most recent tabs', async () => {
        const all = Array.from({ length: 13 }, (_, i) => makeTab(`t${i}`));
        const h = makeHarness(all, 't0');

        await h.controller.closeOtherTabs('t0');

        expect(h.controller._closedTabs).toHaveLength(10);
        expect(h.controller._closedTabs[0].id).toBe('t3');
    });

    test('tabs of a closed collection are not remembered and earlier ones are forgotten', async () => {
        const bound = (id) => makeTab(id, { endpoint: { collectionId: 'c1', endpointId: id } });
        const h = makeHarness([makeTab('a'), bound('b'), bound('c')], 'a');

        await h.controller.closeTab('b');
        await h.controller.closeTabsForCollection('c1');

        expect(h.ids()).toEqual(['a']);
        expect(h.controller._closedTabs).toEqual([]);
    });

    test('a reopened modified tab is tracked as modified', async () => {
        const h = makeHarness([makeTab('a'), makeTab('b', { isModified: true })], 'a');
        jest.spyOn(h.controller, '_confirmUnsavedClose').mockResolvedValue(true);

        await h.controller.closeTab('b');
        await h.controller.reopenClosedTab();

        expect(h.controller._modifiedTabIds.has('re-1')).toBe(true);
    });
});

describe('WorkspaceTabController cURL paste target', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    const parsed = { method: 'GET', url: 'https://example.com' };

    test('fills an unbound HTTP tab in place', async () => {
        const h = makeHarness([makeTab('a')], 'a');

        expect(await h.controller.loadCurlRequest(parsed)).toBe(true);

        expect(mockLoadCurlRequest).toHaveBeenCalledWith(parsed, 'a');
        expect(h.service.createTab).not.toHaveBeenCalled();
    });

    test.each([
        ['a saved request', { endpoint: { collectionId: 'c1', endpointId: 'e1' } }],
        ['another protocol', { request: { protocol: 'graphql', url: 'https://example.com/graphql' } }],
        ['a runner', { type: 'runner' }]
    ])('opens a new tab when the active tab is %s', async (_label, extra) => {
        const h = makeHarness([makeTab('a', extra)], 'a');

        await h.controller.loadCurlRequest(parsed);

        expect(h.service.createTab).toHaveBeenCalledTimes(1);
        expect(mockLoadCurlRequest).toHaveBeenCalledWith(parsed, 'new-1');
    });
});
