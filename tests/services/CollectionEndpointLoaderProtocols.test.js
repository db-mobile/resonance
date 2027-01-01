import { CollectionEndpointLoaderService } from '../../src/modules/services/CollectionEndpointLoaderService.js';
import { registerPendingSave } from '../../src/modules/state/pendingSaves.js';

describe('CollectionEndpointLoaderService protocol handling', () => {
    let repository;
    let loader;
    let loadEndpoint;

    const storedData = {
        url: 'https://api.example.com/v1/stream',
        authConfig: { type: 'bearer', config: { token: 'abc' } },
        pathParams: [{ key: 'id', value: '1' }],
        queryParams: [{ key: 'model', value: 'sonnet' }],
        headers: [{ key: 'Accept', value: 'text/event-stream' }],
        modifiedBody: '{"prompt":"hi"}',
        graphqlData: { query: 'query { users }' },
        formBodyData: { mode: 'formdata', fields: {} },
        grpcData: { target: 'localhost:50051' },
        mqttData: { clientId: 'resonance-1', qos: 1 },
        websocketData: { protocols: ['chat'], messages: [] },
        responseSchema: null
    };

    const collection = { id: 'c1', baseUrl: 'https://api.example.com', defaultHeaders: {} };

    beforeEach(() => {
        repository = {
            getAllPersistedEndpointData: jest.fn().mockResolvedValue(storedData),
            getById: jest.fn().mockResolvedValue(null)
        };
        loadEndpoint = jest.fn().mockResolvedValue(undefined);
        loader = new CollectionEndpointLoaderService({
            repository,
            collectionService: { generateRequestBody: jest.fn(() => '') },
            schemaProcessor: { setOpenApiSpec: jest.fn() },
            setActiveEndpoint: jest.fn(),
            loadEndpoint
        });
    });

    async function loadedData(endpoint) {
        await loader.loadEndpointIntoWorkspaceTab(collection, endpoint);
        return loadEndpoint.mock.calls[0][0];
    }

    test('a stored SSE endpoint loads back as SSE', async () => {
        const data = await loadedData({
            id: 'e1',
            name: 'Token stream',
            protocol: 'sse',
            method: 'SSE',
            httpMethod: 'POST',
            path: 'https://api.example.com/v1/stream'
        });

        expect(data.protocol).toBe('sse');
    });

    test('an SSE endpoint reports the HTTP verb it was saved with', async () => {
        const data = await loadedData({
            id: 'e1',
            protocol: 'sse',
            method: 'SSE',
            httpMethod: 'POST',
            path: 'https://api.example.com/v1/stream'
        });

        expect(data.method).toBe('POST');
    });

    test('an SSE endpoint keeps its url, auth, query params, headers and body', async () => {
        const data = await loadedData({
            id: 'e1',
            protocol: 'sse',
            method: 'SSE',
            httpMethod: 'GET',
            path: 'https://api.example.com/v1/stream'
        });

        expect(data.persistedUrl).toBe('https://api.example.com/v1/stream');
        expect(data.persistedAuthConfig).toEqual({ type: 'bearer', config: { token: 'abc' } });
        expect(data.persistedQueryParams).toEqual([{ key: 'model', value: 'sonnet' }]);
        expect(data.persistedHeaders).toEqual([{ key: 'Accept', value: 'text/event-stream' }]);
        expect(data.persistedBody).toBe('{"prompt":"hi"}');
    });

    test('an SSE endpoint is not given data it has no UI for', async () => {
        const data = await loadedData({
            id: 'e1',
            protocol: 'sse',
            method: 'SSE',
            path: 'https://api.example.com/v1/stream'
        });

        expect(data.persistedPathParams).toEqual([]);
        expect(data.persistedFormBodyData).toBeNull();
        expect(data.persistedGraphQLData).toBeNull();
        expect(data.grpcData).toBeNull();
    });

    test('an MQTT endpoint receives its broker settings', async () => {
        const data = await loadedData({
            id: 'e1',
            protocol: 'mqtt',
            method: 'MQTT',
            path: 'mqtt://broker.example.com:1883'
        });

        expect(data.protocol).toBe('mqtt');
        expect(data.persistedMqttData).toEqual({ clientId: 'resonance-1', qos: 1 });
        expect(data.persistedWebSocketData).toBeNull();
    });

    test('a grpc endpoint still sees only its own data', async () => {
        const data = await loadedData({
            id: 'e1',
            protocol: 'grpc',
            method: 'GRPC',
            path: '/pkg.UserService/GetUser'
        });

        expect(data.protocol).toBe('grpc');
        expect(data.grpcData).toEqual({ target: 'localhost:50051' });
        expect(data.persistedUrl).toBeNull();
        expect(data.persistedHeaders).toEqual([]);
    });

    test('a WebSocket endpoint loads its saved Text body mode', async () => {
        repository.getAllPersistedEndpointData.mockResolvedValueOnce({
            ...storedData, formBodyData: { mode: 'text', content: '  message\n' }
        });
        const data = await loadedData({ id: 'ws', protocol: 'websocket', path: 'wss://example.test' });
        expect(data.persistedFormBodyData).toEqual({ mode: 'text', content: '  message\n' });
    });

    test('an http endpoint still sees the full HTTP data set', async () => {
        const data = await loadedData({
            id: 'e1',
            protocol: 'http',
            method: 'GET',
            path: '/api/users'
        });

        expect(data.protocol).toBe('http');
        expect(data.persistedPathParams).toEqual([{ key: 'id', value: '1' }]);
        expect(data.persistedFormBodyData).toEqual({ mode: 'formdata', fields: {} });
        expect(data.grpcData).toBeNull();
    });

    test('a websocket endpoint still has auth suppressed', async () => {
        const data = await loadedData({
            id: 'e1',
            protocol: 'websocket',
            method: 'WS',
            path: 'wss://echo.websocket.org'
        });

        expect(data.protocol).toBe('websocket');
        expect(data.persistedAuthConfig).toBeNull();
        expect(data.persistedQueryParams).toEqual([{ key: 'model', value: 'sonnet' }]);
        expect(data.persistedWebSocketData).toEqual({ protocols: ['chat'], messages: [] });
        expect(data.persistedMqttData).toBeNull();
    });

    test('opens the request in a new tab when asked, and in the active tab otherwise', async () => {
        const loadEndpointInNewTab = jest.fn().mockResolvedValue(undefined);
        loader.loadEndpointInNewTab = loadEndpointInNewTab;
        const endpoint = { id: 'e1', protocol: 'http', method: 'GET', path: '/pets' };

        await loader.loadEndpointIntoWorkspaceTab(collection, endpoint, { newTab: true });
        expect(loadEndpointInNewTab).toHaveBeenCalledTimes(1);
        expect(loadEndpointInNewTab.mock.calls[0][0]).toMatchObject({ id: 'e1', collectionId: 'c1' });
        expect(loadEndpoint).not.toHaveBeenCalled();

        await loader.loadEndpointIntoWorkspaceTab(collection, endpoint);
        expect(loadEndpoint).toHaveBeenCalledTimes(1);
    });

    test('building a cURL command loads nothing into a tab and restores the active OpenAPI spec', async () => {
        const activeSpec = { openapi: '3.0.0', info: { title: 'active' } };
        const schemaProcessor = {
            currentOpenApiSpec: activeSpec,
            setOpenApiSpec(spec) { this.currentOpenApiSpec = spec; }
        };
        const buildCurl = jest.fn().mockResolvedValue('curl x');
        loader = new CollectionEndpointLoaderService({
            repository,
            collectionService: { generateRequestBody: jest.fn(() => '') },
            schemaProcessor,
            setActiveEndpoint: jest.fn(),
            loadEndpoint,
            buildCurl
        });

        const command = await loader.buildCurlCommand(
            { ...collection, _openApiSpec: { openapi: '3.0.0', info: { title: 'other' } } },
            { id: 'e1', protocol: 'http', method: 'GET', path: '/pets' }
        );

        expect(command).toBe('curl x');
        expect(buildCurl.mock.calls[0][0]).toMatchObject({ id: 'e1', collectionId: 'c1' });
        expect(loadEndpoint).not.toHaveBeenCalled();
        expect(schemaProcessor.currentOpenApiSpec).toBe(activeSpec);
    });
});

describe('CollectionEndpointLoaderService OpenAPI spec resolution', () => {
    let repository;
    let schemaProcessor;
    let loader;

    beforeEach(() => {
        repository = {
            getAllPersistedEndpointData: jest.fn().mockResolvedValue({}),
            getById: jest.fn().mockResolvedValue({ id: 'c1', _openApiSpec: { openapi: '3.0.0' } })
        };
        schemaProcessor = { setOpenApiSpec: jest.fn() };
        loader = new CollectionEndpointLoaderService({
            repository,
            collectionService: { generateRequestBody: jest.fn(() => '') },
            schemaProcessor,
            setActiveEndpoint: jest.fn(),
            loadEndpoint: jest.fn().mockResolvedValue(undefined)
        });
    });

    test('uses the spec already on the collection without a lookup', async () => {
        const spec = { openapi: '3.1.0' };

        const resolved = await loader.resolveOpenApiSpec({ id: 'c1', _openApiSpec: spec });

        expect(resolved).toBe(spec);
        expect(repository.getById).not.toHaveBeenCalled();
    });

    test('fetches the spec when the list object omits it', async () => {
        const resolved = await loader.resolveOpenApiSpec({ id: 'c1' });

        expect(repository.getById).toHaveBeenCalledWith('c1');
        expect(resolved).toEqual({ openapi: '3.0.0' });
    });

    test('falls back to null when the collection has no spec at all', async () => {
        repository.getById.mockResolvedValue({ id: 'c1' });

        expect(await loader.resolveOpenApiSpec({ id: 'c1' })).toBeNull();
    });

    test('loading an endpoint feeds the fetched spec to the schema processor', async () => {
        await loader.loadEndpointIntoWorkspaceTab({ id: 'c1' }, { id: 'e1', name: 'Get' });

        expect(schemaProcessor.setOpenApiSpec).toHaveBeenCalledWith({ openapi: '3.0.0' });
    });
});

describe('CollectionEndpointLoaderService reads stored data only after pending saves land', () => {
    test('a debounced body save is flushed before the request is read back', async () => {
        const flush = jest.fn().mockResolvedValue(undefined);
        const unregister = registerPendingSave({ flush, cancel: jest.fn() });
        const repository = {
            getAllPersistedEndpointData: jest.fn().mockResolvedValue({}),
            getById: jest.fn().mockResolvedValue(null)
        };
        const loader = new CollectionEndpointLoaderService({
            repository,
            collectionService: { generateRequestBody: jest.fn(() => '') },
            schemaProcessor: { setOpenApiSpec: jest.fn() },
            setActiveEndpoint: jest.fn(),
            loadEndpoint: jest.fn().mockResolvedValue(undefined)
        });

        try {
            await loader.loadEndpointIntoWorkspaceTab({ id: 'c1', baseUrl: '' }, { id: 'e1', name: 'E', protocol: 'http' });
        } finally {
            unregister();
        }

        expect(flush).toHaveBeenCalled();
        expect(flush.mock.invocationCallOrder[0])
            .toBeLessThan(repository.getAllPersistedEndpointData.mock.invocationCallOrder[0]);
    });
});
