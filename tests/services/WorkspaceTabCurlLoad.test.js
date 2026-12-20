import { WorkspaceTabEndpointLoaderService } from '../../src/modules/services/WorkspaceTabEndpointLoaderService.js';
import { CurlParser } from '../../src/modules/request/CurlParser.js';

jest.mock('../../src/modules/state/inFlightRequests.js', () => ({
    invalidateInFlight: jest.fn()
}));

describe('WorkspaceTabEndpointLoaderService cURL commands', () => {
    let loader;
    let service;

    beforeEach(() => {
        service = {
            generateTabName: (method, url) => `${method} ${url}`,
            updateTab: jest.fn(async (id, update) => ({ id, ...update }))
        };
        loader = new WorkspaceTabEndpointLoaderService({
            service,
            responseContainerManager: { showContainer: jest.fn() },
            tabBar: { updateTab: jest.fn() },
            updateUIForTabType: jest.fn(),
            restoreTabStateSafely: jest.fn().mockResolvedValue(undefined)
        });
    });

    const update = (command) => loader.createCurlTabUpdate(CurlParser.parse(command));

    test('builds an unbound HTTP tab with a JSON body, query rows and headers', () => {
        const result = update('curl -X POST \'https://example.com/api/users?page=2\' -H \'Content-Type: application/json\' -d \'{"k":1}\'');

        expect(result).toMatchObject({
            name: 'POST Users',
            type: 'request',
            endpoint: null,
            historyEntryId: null,
            response: null,
            isModified: false,
            request: {
                protocol: 'http',
                method: 'POST',
                url: 'https://example.com/api/users',
                queryParams: { page: '2' },
                headers: { 'Content-Type': 'application/json' },
                body: { mode: 'json', content: '{"k":1}' },
                authType: 'none',
                authConfig: {}
            }
        });
    });

    test('uses text mode for a non-JSON content type', () => {
        const result = update('curl https://example.com/x -H \'content-type: text/plain\' -d hello');

        expect(result.request.body).toEqual({ mode: 'text', content: 'hello' });
    });

    test('keeps form fields as a multipart body', () => {
        const result = update('curl https://example.com/upload -F name=Ada -F file=@/tmp/a.txt');

        expect(result.request.body.mode).toBe('formdata');
        expect(result.request.body.fields).toEqual([
            expect.objectContaining({ key: 'name', value: 'Ada', type: 'text' }),
            expect.objectContaining({ key: 'file', type: 'file', filePath: '/tmp/a.txt' })
        ]);
    });

    test('maps -u to basic auth and leaves an empty body without data', () => {
        const result = update('curl -u ada:secret https://example.com/me');

        expect(result.request.method).toBe('GET');
        expect(result.request.authType).toBe('basic');
        expect(result.request.authConfig).toEqual({ username: 'ada', password: 'secret' });
        expect(result.request.body).toEqual({ mode: 'json', content: '' });
    });

    test('loadCurlRequest writes the update and activates the tab', async () => {
        const loaded = await loader.loadCurlRequest(CurlParser.parse('curl https://example.com/ping'), 'tab-1');

        expect(loaded).toBe(true);
        expect(service.updateTab).toHaveBeenCalledWith('tab-1', expect.objectContaining({ endpoint: null }));
        expect(loader.restoreTabStateSafely).toHaveBeenCalledWith(expect.objectContaining({ id: 'tab-1' }));
        expect(loader.tabBar.updateTab).toHaveBeenCalledWith('tab-1', { name: 'GET Ping', isModified: false });
    });

    test('loadCurlRequest reports false when the tab is gone', async () => {
        service.updateTab.mockResolvedValue(null);

        expect(await loader.loadCurlRequest(CurlParser.parse('curl https://example.com/ping'), 'gone')).toBe(false);
    });
});
