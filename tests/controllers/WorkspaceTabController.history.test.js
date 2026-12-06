import { WorkspaceTabController } from '../../src/modules/controllers/WorkspaceTabController.js';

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
jest.mock('../../src/modules/services/WorkspaceTabEndpointLoaderService.js', () => ({
    WorkspaceTabEndpointLoaderService: jest.fn().mockImplementation(() => ({
        loadEndpoint: jest.fn().mockResolvedValue(undefined),
        loadHistoryEntry: jest.fn().mockResolvedValue(undefined)
    }))
}));

describe('WorkspaceTabController history entries', () => {
    let controller;
    let tabs;

    beforeEach(() => {
        jest.clearAllMocks();

        tabs = [{ id: 'tab-http', request: { protocol: 'http' } }];

        const service = {
            getAllTabs: jest.fn(() => Promise.resolve(tabs))
        };

        controller = new WorkspaceTabController(service, {}, {}, {});
        controller._doCreateNewTab = jest.fn(() => Promise.resolve({ id: 'tab-new' }));
        controller._doSwitchTab = jest.fn().mockResolvedValue(undefined);
    });

    test('a gRPC entry opens a new tab seeded with the gRPC protocol', async () => {
        const entry = { id: 'history_1', request: { protocol: 'grpc' } };

        await controller.loadHistoryEntry(entry);

        expect(controller._doCreateNewTab).toHaveBeenCalledWith({ protocol: 'grpc' });
        expect(controller.endpointLoader.loadHistoryEntry).toHaveBeenCalledWith(entry, 'tab-new');
        expect(controller._doSwitchTab).not.toHaveBeenCalled();
    });

    test('an entry without a protocol opens an HTTP tab', async () => {
        await controller.loadHistoryEntry({ id: 'history_2', request: {} });

        expect(controller._doCreateNewTab).toHaveBeenCalledWith({ protocol: 'http' });
    });

    test('clicking the same entry again focuses its tab instead of opening another', async () => {
        tabs.push({ id: 'tab-replay', historyEntryId: 'history_1' });

        await controller.loadHistoryEntry({ id: 'history_1', request: { protocol: 'grpc' } });

        expect(controller._doSwitchTab).toHaveBeenCalledWith('tab-replay');
        expect(controller._doCreateNewTab).not.toHaveBeenCalled();
        expect(controller.endpointLoader.loadHistoryEntry).not.toHaveBeenCalled();
    });
});
