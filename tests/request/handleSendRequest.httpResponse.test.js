import { installExecutionMock } from '../helpers/coreExecution.js';
/* global document, window */
import { requestBarMarkup, requestFormMarkup } from '../helpers/requestBarMarkup.js';

async function loadApiHandler(sendResult) {
    document.body.innerHTML = requestBarMarkup() + requestFormMarkup();
    jest.resetModules();

    jest.doMock('../../src/modules/editors/editorLoader.js', () => {
        const stub = () => new Proxy({}, {
            get: (target, prop) => {
                if (prop === 'then') {
                    return undefined;
                }
                if (!(prop in target)) {
                    target[prop] = jest.fn();
                }
                return target[prop];
            }
        });
        class FakeEditor {
            constructor() {
                return stub();
            }
        }
        return {
            loadEditor: jest.fn(() => Promise.resolve(FakeEditor)),
            warmEditors: jest.fn(),
            createLazyEditorProxy: jest.fn(() => stub())
        };
    });

    const apiHandler = await import('../../src/modules/request/apiHandler.js');

    (await import('../../src/modules/features/protocols.feature.js')).registerProtocolHandlers();
    const { app } = await import('../../src/modules/core/appContext.js');
    const { AuthManager } = await import('../../src/modules/auth/AuthManager.js');
    const authManager = new AuthManager({ typeSelect: null, fieldsContainer: null });
    app.authManager = authManager;
    const { initTabListeners } = await import('../../src/modules/shell/tabManager.js');
    const { setCurrentEndpoint } = await import('../../src/modules/state/currentEndpoint.js');

    initTabListeners();

    window.backendAPI = {
        store: { get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue(undefined) },
        settings: { get: jest.fn().mockResolvedValue({}) },
        history: { add: jest.fn().mockResolvedValue(undefined) },
        sendApiRequest: jest.fn().mockResolvedValue(sendResult)
    };

    installExecutionMock(window.backendAPI);
    const { installTestRequestPipeline } = await import('../helpers/requestPipeline.js');
    await installTestRequestPipeline(app, window.backendAPI);

    const updateTab = jest.fn().mockResolvedValue(undefined);
    app.workspaceTabController = {
        service: { getActiveTabId: jest.fn().mockResolvedValue('tab-1'), updateTab }
    };

    setCurrentEndpoint(null);
    document.getElementById('url-input').value = 'https://api.example.com/items';

    return { ...apiHandler, app, updateTab };
}

afterEach(() => {
    document.body.innerHTML = '';
    delete window.backendAPI;
});

describe('HTTP responses of every status are treated as responses', () => {
    test('a response arriving after request replacement cannot overwrite the new tab', async () => {
        const { handleSendRequest, updateTab, app } = await loadApiHandler({});
        let resolveResponse;
        let signalStarted;
        const started = new Promise(resolve => { signalStarted = resolve; });
        window.backendAPI.sendApiRequest.mockImplementation(() => {
            signalStarted();
            return new Promise(resolve => { resolveResponse = resolve; });
        });
        const sending = handleSendRequest();
        await started;
        const { invalidateInFlight } = await import('../../src/modules/state/inFlightRequests.js');
        invalidateInFlight('tab-1');
        resolveResponse({ status: 200, success: true, data: 'old response', headers: {} });
        await sending;
        expect(updateTab).not.toHaveBeenCalled();
        delete app.workspaceTabController;
        delete app.cookieController;
    });

    test('retains the complete live inspection source across tab restores when storage caps its body', async () => {
        const data = { value: 'x'.repeat(500100) };
        const { handleSendRequest, app, updateTab } = await loadApiHandler({
            status: 500, success: false, data, isJson: true, headers: { 'content-type': 'application/json' }
        });
        const inspection = { source: null, setSource: jest.fn(source => { inspection.source = source; }) };
        const container = { tabId: 'tab-1', inspection, editor: { setContent: jest.fn(), currentLanguage: 'json' } };
        const savedResponse = { data: '{truncated', truncated: true, isJson: true };
        updateTab.mockResolvedValue({ response: savedResponse });
        app.responseContainerManager = { containers: new Map([['tab-1', container]]), getOrCreateContainer: () => container };
        await handleSendRequest();
        expect(inspection.source).toEqual({ format: 'json', body: JSON.stringify(data) });
        expect(container.renderedResponse).toBe(savedResponse);
        expect(updateTab.mock.calls[0][1].response.isJson).toBe(true);
        const { WorkspaceTabStateManager } = await import('../../src/modules/shell/WorkspaceTabStateManager.js');
        const before = inspection.setSource.mock.calls.length;
        await new WorkspaceTabStateManager({})._restoreResponse(savedResponse, 'tab-1');
        expect(inspection.setSource).toHaveBeenCalledTimes(before);
        expect(inspection.source.body.length).toBeGreaterThan(500000);
        delete app.responseContainerManager;
        delete app.workspaceTabController;
        delete app.cookieController;
    });

    test('a 500 is saved to the tab with its body and every Set-Cookie header', async () => {
        const { handleSendRequest, updateTab, app } = await loadApiHandler({
            success: false,
            status: 500,
            statusText: 'Internal Server Error',
            headers: { 'content-type': 'application/json', 'set-cookie': 'a=1, b=2' },
            setCookies: ['a=1; Path=/', 'b=2; Path=/'],
            data: { error: 'boom' },
            ttfb: 12,
            size: 16
        });

        await handleSendRequest();

        expect(updateTab).toHaveBeenCalledTimes(1);
        const saved = updateTab.mock.calls[0][1].response;
        expect(saved.status).toBe(500);
        expect(saved.data).toEqual({ error: 'boom' });
        expect(saved.cookies.map(c => c.name)).toEqual(['a', 'b']);
        expect(document.getElementById('status-display').textContent).toContain('500');
        delete app.workspaceTabController;
        delete app.cookieController;
    });

    test('a 200 keeps both cookies instead of the last one', async () => {
        const { handleSendRequest, updateTab, app } = await loadApiHandler({
            success: true,
            status: 200,
            statusText: 'OK',
            headers: { 'content-type': 'text/plain' },
            setCookies: ['a=1', 'b=2'],
            data: 'ok'
        });

        await handleSendRequest();

        expect(updateTab.mock.calls[0][1].response.cookies).toHaveLength(2);
        delete app.workspaceTabController;
        delete app.cookieController;
    });

    test('a transport error (no status) is not saved as a response', async () => {
        const { handleSendRequest, updateTab, app } = await loadApiHandler({
            success: false,
            message: 'connection refused'
        });

        await handleSendRequest();

        expect(updateTab).not.toHaveBeenCalled();
        expect(document.getElementById('status-display').textContent).toContain('Request Failed');
        delete app.workspaceTabController;
        delete app.cookieController;
    });
});

describe('cancelling targets the active tab\'s own request', () => {
    async function startPendingSend() {
        let resolveSend;
        const loaded = await loadApiHandler(null);
        window.backendAPI.sendApiRequest = jest.fn(() => new Promise(resolve => { resolveSend = resolve; }));
        window.backendAPI.cancelApiRequest = jest.fn().mockResolvedValue({ success: true });
        const sending = loaded.handleSendRequest();
        for (let i = 0; i < 20 && window.backendAPI.sendApiRequest.mock.calls.length === 0; i++) {
            await new Promise(resolve => setTimeout(resolve, 0));
        }
        return { ...loaded, sending, finish: (value) => resolveSend(value) };
    }

    test('cancel sends the id of the request running in the active tab', async () => {
        const { handleCancelRequest, sending, finish, app } = await startPendingSend();
        const { executionId: requestId } = window.backendAPI.execution.request.mock.calls[0][0];

        await handleCancelRequest();

        expect(requestId).toEqual(expect.any(String));
        expect(window.backendAPI.execution.cancel).toHaveBeenCalledWith(requestId);
        finish({ cancelled: true, success: false });
        await sending;
        delete app.workspaceTabController;
        delete app.cookieController;
    });

    test('cancel in a different tab does not touch the running request', async () => {
        const { handleCancelRequest, sending, finish, app } = await startPendingSend();
        app.workspaceTabController.service.getActiveTabId.mockResolvedValue('tab-2');

        await handleCancelRequest();

        expect(window.backendAPI.execution.cancel).not.toHaveBeenCalled();
        finish({ success: true, status: 200, headers: {}, data: 'ok' });
        await sending;
        delete app.workspaceTabController;
        delete app.cookieController;
    });
});

describe('cancelling a unary gRPC call', () => {
    test('goes to the gRPC cancel command with the tab\'s request id, not the HTTP one', async () => {
        const loaded = await loadApiHandler(null);
        const { setRequestMode } = await import('../../src/modules/request/requestModeManager.js');
        const { trackInFlight } = await import('../../src/modules/state/inFlightRequests.js');
        setRequestMode('grpc');
        const untrack = trackInFlight('tab-1', 'grpc-req-1');
        window.backendAPI.cancelApiRequest = jest.fn();
        window.backendAPI.grpc = { unaryCancel: jest.fn().mockResolvedValue(true) };

        await loaded.handleCancelRequest();

        expect(window.backendAPI.grpc.unaryCancel).toHaveBeenCalledWith('grpc-req-1');
        expect(window.backendAPI.execution.cancel).not.toHaveBeenCalled();
        untrack();
        delete loaded.app.workspaceTabController;
        delete loaded.app.cookieController;
    });
});

