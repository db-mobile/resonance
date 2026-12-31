import { buildSavedRequestCurl } from '../../src/modules/request/savedRequestCurl.js';
import { resolveRequestPipeline } from '../../src/modules/request/requestServices.js';

jest.mock('../../src/modules/request/requestServices.js', () => ({
    resolveRequestPipeline: jest.fn()
}));

const processor = {
    processTemplate: (text, variables) => text.replace(/\{\{(\w+)\}\}/g, (_match, name) => variables[name] ?? `{{${name}}}`)
};

function resolveWith(variables = {}) {
    resolveRequestPipeline.mockImplementation(async ({ url, headers, queryParams }) => {
        const query = new URLSearchParams(queryParams).toString();
        return {
            ok: true,
            url: processor.processTemplate(url, variables) + (query ? `?${query}` : ''),
            headers,
            queryParams,
            variables,
            processor
        };
    });
}

const endpoint = { collectionId: 'c1', endpointId: 'e1', protocol: 'http' };

describe('buildSavedRequestCurl', () => {
    beforeEach(() => {
        resolveRequestPipeline.mockReset();
    });

    test('resolves the saved request against its own collection and auth, without refreshing OAuth', async () => {
        resolveWith();
        await buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'GET', url: ' https://x.test/pets/{id} ', pathParams: { id: '7' },
                headers: [], queryParams: [], body: { mode: 'json', content: '' },
                authType: 'bearer', authConfig: { token: 't' }
            }
        });

        expect(resolveRequestPipeline).toHaveBeenCalledWith(expect.objectContaining({
            url: 'https://x.test/pets/{id}',
            pathParams: { id: '7' },
            refreshOAuth: false,
            endpoint: { collectionId: 'c1', endpointId: 'e1' },
            authConfig: { type: 'bearer', config: { token: 't' } }
        }));
    });

    test('leaves out disabled header and query rows', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'GET', url: 'https://x.test/pets',
                headers: [{ key: 'Accept', value: 'application/json' }, { key: 'X-Off', value: '1', enabled: false }],
                queryParams: [{ key: 'limit', value: '5' }, { key: 'skip', value: '9', enabled: false }],
                body: { mode: 'json', content: '' }
            }
        });

        expect(command).toContain("-H 'Accept: application/json'");
        expect(command).not.toContain('X-Off');
        expect(command).toContain('https://x.test/pets?limit=5');
        expect(command).not.toContain('skip');
        expect(command).not.toContain('-X');
    });

    test('adds the default Content-Type the form shows when no headers are saved', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint,
            request: { protocol: 'http', method: 'GET', url: 'https://x.test/pets', headers: {}, queryParams: {} }
        });

        expect(command).toContain("-H 'Content-Type: application/json'");
    });

    test('adds no default Content-Type when headers are saved, even if all are disabled', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'GET', url: 'https://x.test/pets',
                headers: [{ key: 'X-Off', value: '1', enabled: false }], queryParams: {}
            }
        });

        expect(command).not.toContain('Content-Type');
    });

    test('a GraphQL request always carries a JSON Content-Type', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint: { ...endpoint, protocol: 'graphql' },
            request: {
                protocol: 'graphql', method: 'POST', url: 'https://x.test/graphql',
                headers: [{ key: 'X-Trace', value: '1' }], query: '{ me { id } }'
            }
        });

        expect(command).toContain("-H 'Content-Type: application/json'");
        expect(command).toContain("-H 'X-Trace: 1'");
    });

    test('sends a JSON body with variables substituted', async () => {
        resolveWith({ name: 'Rex' });
        const command = await buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'POST', url: 'https://x.test/pets',
                headers: { 'Content-Type': 'application/json' }, queryParams: {},
                body: { mode: 'json', content: '{"name": "{{name}}"}' }
            }
        });

        expect(command).toContain('-X POST');
        expect(command).toContain('-d \'{"name":"Rex"}\'');
    });

    test('sends no body for a HEAD request even when one is saved', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'HEAD', url: 'https://x.test/pets', headers: {}, queryParams: {},
                body: { mode: 'json', content: '{"a":1}' }
            }
        });

        expect(command).not.toContain('-d ');
    });

    test('keeps a text body as written', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'PUT', url: 'https://x.test/note', headers: { 'Content-Type': 'text/plain' }, queryParams: {},
                body: { mode: 'text', content: 'hello there' }
            }
        });

        expect(command).toContain("-d 'hello there'");
    });

    test('writes urlencoded fields as --data-urlencode and skips disabled rows', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'POST', url: 'https://x.test/login', headers: {}, queryParams: {},
                body: { mode: 'urlencoded', fields: [{ key: 'user', value: 'ann' }, { key: 'old', value: 'x', enabled: false }] }
            }
        });

        expect(command).toContain("--data-urlencode 'user=ann'");
        expect(command).not.toContain('old=x');
    });

    test('writes a GraphQL request as a JSON payload with query, variables and operation name', async () => {
        resolveWith();
        const command = await buildSavedRequestCurl({
            endpoint: { ...endpoint, protocol: 'graphql' },
            request: {
                protocol: 'graphql', method: 'POST', url: 'https://x.test/graphql', headers: {},
                query: 'query Pets($n: Int) { pets(first: $n) { id } }', variables: '{"n": 2}', operationName: 'Pets'
            }
        });

        expect(command).toContain('-X POST');
        expect(command).toContain('"query":"query Pets($n: Int) { pets(first: $n) { id } }"');
        expect(command).toContain('"variables":{"n":2}');
        expect(command).toContain('"operationName":"Pets"');
    });

    test('rejects when variables cannot be resolved', async () => {
        resolveRequestPipeline.mockResolvedValue({ ok: false, error: 'Variable processing error: boom' });

        await expect(buildSavedRequestCurl({
            endpoint,
            request: { protocol: 'http', method: 'GET', url: 'https://x.test', headers: {}, queryParams: {} }
        })).rejects.toThrow('Variable processing error: boom');
    });

    test('rejects on a JSON body that does not parse', async () => {
        resolveWith();

        await expect(buildSavedRequestCurl({
            endpoint,
            request: {
                protocol: 'http', method: 'POST', url: 'https://x.test', headers: {}, queryParams: {},
                body: { mode: 'json', content: '{not json' }
            }
        })).rejects.toThrow();
    });
});
