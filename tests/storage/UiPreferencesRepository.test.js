import { UiPreference, UiPreferencesRepository } from '../../src/modules/storage/UiPreferencesRepository.js';
import { GraphqlSchemaRepository } from '../../src/modules/storage/GraphqlSchemaRepository.js';

function makeBackend(initial = {}) {
    const data = { ...initial };
    return {
        data,
        store: {
            get: jest.fn(async (key) => data[key] ?? null),
            set: jest.fn(async (key, value) => { data[key] = value; })
        }
    };
}

describe('UiPreferencesRepository', () => {
    test('reads and writes the existing store keys', async () => {
        const backend = makeBackend({ theme: 'dark' });
        const repository = new UiPreferencesRepository(backend);

        expect(await repository.get(UiPreference.THEME)).toBe('dark');
        await repository.set(UiPreference.SIDEBAR_WIDTH, 320);

        expect(backend.store.set).toHaveBeenCalledWith('sidebarWidth', 320);
        expect(Object.values(UiPreference)).toEqual([
            'theme', 'accent', 'layout', 'requestSplit', 'sidebarWidth', 'graphqlExplorerWidth'
        ]);
    });

    test('rejects keys it does not own', () => {
        const repository = new UiPreferencesRepository(makeBackend());

        expect(() => repository.get('requestHistory')).toThrow('Unknown UI preference: requestHistory');
        expect(() => repository.set('requestHistory', [])).toThrow('Unknown UI preference: requestHistory');
    });
});

describe('GraphqlSchemaRepository', () => {
    test('loads an empty cache when nothing usable is stored', async () => {
        expect(await new GraphqlSchemaRepository(makeBackend()).load()).toEqual({});
        expect(await new GraphqlSchemaRepository(makeBackend({ graphqlSchemaCache: 'broken' })).load()).toEqual({});
    });

    test('saves and reloads the cache under the existing key', async () => {
        const backend = makeBackend();
        const repository = new GraphqlSchemaRepository(backend);

        await repository.save({ 'https://api.test/graphql': { __schema: {} } });

        expect(backend.store.set).toHaveBeenCalledWith('graphqlSchemaCache', { 'https://api.test/graphql': { __schema: {} } });
        expect(await repository.load()).toEqual({ 'https://api.test/graphql': { __schema: {} } });
    });
});
