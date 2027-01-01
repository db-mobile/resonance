import { CollectionService } from '../../src/modules/services/CollectionService.js';

describe('CollectionService.generateEndpointId', () => {
    let service;

    const COLLIDING_ID = `req_1000_${(0.5).toString(36).substring(2, 9)}`;

    beforeEach(() => {
        service = new CollectionService({}, {}, { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    function forceFirstIdToCollide() {
        jest.spyOn(Date, 'now').mockReturnValue(1000);
        jest.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValue(0.25);
    }

    test('does not reuse the id of a deleted request', () => {
        const before = { id: 'c1', endpoints: [{ id: 'req_a' }, { id: 'req_b' }], folders: [] };
        const issued = service.generateEndpointId(before);

        const afterDelete = { id: 'c1', endpoints: [{ id: 'req_a' }], folders: [] };
        const reissued = service.generateEndpointId(afterDelete);

        expect(reissued).not.toBe(issued);
    });

    test('counts foldered requests when checking for collisions', () => {
        const collection = {
            id: 'c1',
            endpoints: [],
            folders: [{ id: 'f1', endpoints: [{ id: COLLIDING_ID }] }]
        };
        forceFirstIdToCollide();

        expect(service.generateEndpointId(collection)).not.toBe(COLLIDING_ID);
    });

    test('counts requests in a nested folder', () => {
        const collection = {
            id: 'c1',
            endpoints: [],
            folders: [
                {
                    id: 'f1',
                    endpoints: [],
                    folders: [{ id: 'f2', endpoints: [{ id: COLLIDING_ID }] }]
                }
            ]
        };
        forceFirstIdToCollide();

        expect(service.generateEndpointId(collection)).not.toBe(COLLIDING_ID);
    });

    test('successive ids within one collection are distinct', () => {
        const collection = { id: 'c1', endpoints: [], folders: [] };

        const ids = new Set();
        for (let index = 0; index < 50; index += 1) {
            const id = service.generateEndpointId(collection);
            ids.add(id);
            collection.endpoints.push({ id });
        }

        expect(ids.size).toBe(50);
    });

    test('two collections with identical contents do not mint the same id', () => {
        const branchA = { id: 'c1', endpoints: [{ id: 'req_shared' }], folders: [] };
        const branchB = { id: 'c1', endpoints: [{ id: 'req_shared' }], folders: [] };

        expect(service.generateEndpointId(branchA)).not.toBe(service.generateEndpointId(branchB));
    });

    test('is not derived from the request count', () => {
        const collection = { id: 'c1', endpoints: [], folders: [] };

        expect(service.generateEndpointId(collection)).not.toBe('custom_1');
    });

    test('tolerates a collection with no requests at all', () => {
        expect(typeof service.generateEndpointId({ id: 'c1' })).toBe('string');
    });
});
