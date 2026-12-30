import { WorkspaceTabService } from '../../src/modules/services/WorkspaceTabService.js';
import { WorkspaceTabRepository } from '../../src/modules/storage/WorkspaceTabRepository.js';

describe('WorkspaceTabService.reopenTab', () => {
    let store;
    let service;

    beforeEach(() => {
        store = {
            'workspace-tabs': [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }],
            'active-tab-id': 'a'
        };
        const backendAPI = {
            store: {
                get: jest.fn(async (key) => store[key] ?? null),
                set: jest.fn(async (key, value) => { store[key] = value; })
            }
        };
        service = new WorkspaceTabService(new WorkspaceTabRepository(backendAPI), { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() });
    });

    const closed = () => ({ id: 'old', name: 'Closed', isModified: true, request: { url: 'https://example.com', method: 'GET' } });

    test('appends the tab under a fresh id', async () => {
        const reopened = await service.reopenTab(closed());

        expect(reopened.id).not.toBe('old');
        expect(reopened).toMatchObject({ name: 'Closed', isModified: true, request: { url: 'https://example.com' } });
        expect((await service.getAllTabs()).map(tab => tab.id)).toEqual(['a', 'b', 'c', reopened.id]);
    });

    test('does not change the active tab', async () => {
        await service.reopenTab(closed());

        expect(await service.getActiveTabId()).toBe('a');
    });
});
