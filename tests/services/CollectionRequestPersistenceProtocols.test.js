/* global document */
import { CollectionRequestPersistenceService } from '../../src/modules/services/CollectionRequestPersistenceService.js';
import { RequestFormReader } from '../../src/modules/request/RequestFormReader.js';
import { app } from '../../src/modules/core/appContext.js';

describe('CollectionRequestPersistenceService protocol routing', () => {
    let repository;
    let service;
    let collection;

    beforeEach(() => {
        collection = {
            id: 'c1',
            endpoints: [
                {
                    id: 'sse1',
                    protocol: 'sse',
                    method: 'SSE',
                    httpMethod: 'GET',
                    path: 'https://api.example.com/v1/stream'
                },
                {
                    id: 'http1',
                    protocol: 'http',
                    method: 'GET',
                    path: '/api/users'
                }
            ],
            folders: []
        };

        repository = {
            readForUpdate: jest.fn().mockResolvedValue(collection),
            saveOne: jest.fn().mockResolvedValue(undefined),
            updateEndpointFields: jest.fn().mockResolvedValue(undefined),
            saveMqttData: jest.fn().mockResolvedValue(undefined)
        };

        service = new CollectionRequestPersistenceService({
            repository,
            collectionService: { saveBodyState: jest.fn() },
            statusDisplay: { update: jest.fn() },
            refreshCollections: jest.fn(),
            formReader: new RequestFormReader({ authManager: { getAuthConfig: () => ({ type: 'none', config: {} }) } })
        });

        document.body.innerHTML = `
            <input id="url-input" value="https://mirrored.example.com/v1/stream" />
            <input id="sse-url-input" value="https://api.example.com/v2/stream" />
            <select id="method-select"><option value="POST" selected>POST</option></select>
            <div id="query-params-list"></div>
            <div id="headers-list"></div>
        `;
    });

    test('an SSE endpoint is saved by the SSE path, reading its own url field', async () => {
        await service.saveAllRequestModifications('c1', 'sse1');

        expect(repository.updateEndpointFields).toHaveBeenCalledWith(
            'c1',
            'sse1',
            expect.objectContaining({ url: 'https://api.example.com/v2/stream' })
        );
    });

    test('an SSE endpoint keeps its absolute path instead of being truncated', async () => {
        await service.saveAllRequestModifications('c1', 'sse1');

        const sseEndpoint = collection.endpoints.find(endpoint => endpoint.id === 'sse1');
        expect(sseEndpoint.path).toBe('https://api.example.com/v1/stream');
    });

    test('WebSocket persists Text mode and clears stale JSON body data', async () => {
        collection.endpoints.push({ id: 'ws1', protocol: 'websocket', path: 'wss://example.test' });
        document.body.insertAdjacentHTML('beforeend', '<select id="body-mode-select"><option value="text" selected>Text</option></select><textarea id="body-input">stale JSON</textarea>');
        app.requestBodyTextEditor = { getContent: () => '  message\n' };
        try {
            await service.saveAllRequestModifications('c1', 'ws1');
            expect(repository.updateEndpointFields).toHaveBeenCalledWith('c1', 'ws1', expect.objectContaining({
                modifiedBody: null, formBodyData: { mode: 'text', content: '  message\n' }, graphqlData: null
            }));
        } finally { delete app.requestBodyTextEditor; }
    });

    test('WebSocket persists its sub-protocols and saved messages in the same write', async () => {
        collection.endpoints.push({ id: 'ws1', protocol: 'websocket', path: 'wss://example.test' });
        document.body.insertAdjacentHTML('beforeend', '<input id="websocket-protocols-input" value="chat, superchat">');
        const messages = [{ id: 'm1', name: 'Ping', mode: 'json', content: '{"type":"ping"}' }];
        app.websocketPresets = { getMessages: () => messages };
        try {
            await service.saveAllRequestModifications('c1', 'ws1');
            expect(repository.updateEndpointFields).toHaveBeenCalledWith('c1', 'ws1', expect.objectContaining({
                websocketData: { protocols: ['chat', 'superchat'], messages }
            }));
            expect(repository.updateEndpointFields).toHaveBeenCalledTimes(1);
        } finally { delete app.websocketPresets; }
    });

    test('an SSE endpoint persists its authentication, unlike a websocket one', async () => {
        collection.endpoints.push({
            id: 'ws1',
            protocol: 'websocket',
            method: 'WS',
            path: 'wss://echo.websocket.org'
        });

        await service.saveAllRequestModifications('c1', 'sse1');
        expect(repository.updateEndpointFields).toHaveBeenCalledWith(
            'c1',
            'sse1',
            expect.objectContaining({ authConfig: expect.any(Object) })
        );

        repository.updateEndpointFields.mockClear();

        await service.saveAllRequestModifications('c1', 'ws1');
        for (const call of repository.updateEndpointFields.mock.calls) {
            expect(call[2]).not.toHaveProperty('authConfig');
        }
    });

    const savedEndpoint = (endpointId) => {
        const saved = repository.saveOne.mock.calls.at(-1)[0];
        return saved.endpoints.find(endpoint => endpoint.id === endpointId);
    };

    test('an SSE endpoint records a changed HTTP verb', async () => {
        await service.saveAllRequestModifications('c1', 'sse1');

        expect(savedEndpoint('sse1').httpMethod).toBe('POST');
    });

    test('an http endpoint still has its path rewritten from the url', async () => {
        await service.saveAllRequestModifications('c1', 'http1');

        expect(savedEndpoint('http1').path).toBe('/v1/stream');
    });

    describe('patchEndpointRecords', () => {
        test('updates every stored copy of an endpoint', async () => {
            collection.folders = [
                { id: 'f1', name: 'sse', endpoints: [collection.endpoints[0]] }
            ];

            await service.patchEndpointRecords('c1', 'sse1', { httpMethod: 'PUT' });

            const saved = repository.saveOne.mock.calls.at(-1)[0];
            expect(saved.endpoints.find(endpoint => endpoint.id === 'sse1').httpMethod).toBe('PUT');
            expect(saved.folders[0].endpoints.find(endpoint => endpoint.id === 'sse1').httpMethod).toBe('PUT');
        });

        test('does not mutate the collection it was handed', async () => {
            await service.patchEndpointRecords('c1', 'sse1', { httpMethod: 'PUT' });

            expect(collection.endpoints[0].httpMethod).toBe('GET');
        });

        test('does not write when nothing changed', async () => {
            await service.patchEndpointRecords('c1', 'sse1', { httpMethod: 'GET' });

            expect(repository.saveOne).not.toHaveBeenCalled();
        });
    });

    describe('saveMqttRequest', () => {
        beforeEach(() => {
            collection.endpoints.push({
                id: 'mqtt1',
                protocol: 'mqtt',
                method: 'MQTT',
                path: 'mqtt://broker.example.com:1883'
            });

            document.body.innerHTML += `
                <input id="mqtt-broker-input" value="mqtt://broker.example.com:8883" />
                <input id="mqtt-client-id-input" value="resonance-1" />
                <input id="mqtt-username-input" value="sensor" />
                <input id="mqtt-password-input" value="hunter2" />
                <input id="mqtt-subscribe-input" value="sensors/#" />
                <input id="mqtt-topic-input" value="sensors/cmd" />
                <select id="mqtt-qos-select"><option value="1" selected>1</option></select>
            `;
        });

        test('stores the broker settings from the MQTT fields', async () => {
            await service.saveAllRequestModifications('c1', 'mqtt1');

            expect(repository.updateEndpointFields).toHaveBeenCalledWith(
                'c1',
                'mqtt1',
                expect.objectContaining({ url: 'mqtt://broker.example.com:8883' })
            );
            expect(repository.saveMqttData).toHaveBeenCalledWith('c1', 'mqtt1', {
                clientId: 'resonance-1',
                username: 'sensor',
                password: 'hunter2',
                subscribeTopic: 'sensors/#',
                publishTopic: 'sensors/cmd',
                qos: 1,
                retain: false,
                keepAlive: 60,
                cleanSession: true,
                willTopic: '',
                willPayload: '',
                willQos: 0,
                willRetain: false
            });
        });

        test('hands the broker password to the repository, which keeps it out of the sidecar', async () => {
            const { CollectionRepository } = await import('../../src/modules/storage/CollectionRepository.js');
            const saveEndpointData = jest.fn().mockResolvedValue(undefined);
            const real = new CollectionRepository({
                collections: { getEndpointData: jest.fn().mockResolvedValue({}), saveEndpointData }
            }, null);

            await service.saveAllRequestModifications('c1', 'mqtt1');
            await real.saveMqttData(...repository.saveMqttData.mock.calls[0]);

            expect(JSON.stringify(saveEndpointData.mock.calls)).not.toContain('hunter2');
        });

        test('keeps the broker address as the endpoint path', async () => {
            await service.saveAllRequestModifications('c1', 'mqtt1');

            const mqttEndpoint = collection.endpoints.find(endpoint => endpoint.id === 'mqtt1');
            expect(mqttEndpoint.path).toBe('mqtt://broker.example.com:1883');
        });
    });
});
