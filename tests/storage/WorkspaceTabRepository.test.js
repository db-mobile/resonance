import { WorkspaceTabRepository } from '../../src/modules/storage/WorkspaceTabRepository.js';

describe('WorkspaceTabRepository', () => {
    let repository;
    let mockBackendAPI;

    beforeEach(() => {
        mockBackendAPI = {
            store: {
                get: jest.fn(),
                set: jest.fn().mockResolvedValue()
            }
        };

        repository = new WorkspaceTabRepository(mockBackendAPI);
    });

    test('explicit null detaches an endpoint while omitted fields preserve it', async () => {
        mockBackendAPI.store.get.mockResolvedValue([{ id: 't', endpoint: { collectionId: 'c', endpointId: 'e' } }]);
        expect((await repository.updateTab('t', { name: 'renamed' })).endpoint.endpointId).toBe('e');
        expect((await repository.updateTab('t', { endpoint: null })).endpoint).toBeNull();
    });

    test('detaching a collection preserves request contents and other bindings', async () => {
        mockBackendAPI.store.get.mockResolvedValue([
            { id: 'a', request: { url: 'https://a' }, endpoint: { collectionId: 'c', endpointId: 'e' } },
            { id: 'b', endpoint: { collectionId: 'other', endpointId: 'e' } }
        ]);
        await repository.detachCollection('c');
        const tabs = await repository.getTabs();
        expect(tabs[0].endpoint).toBeNull();
        expect(tabs[0].request.url).toBe('https://a');
        expect(tabs[1].endpoint.collectionId).toBe('other');
    });

    describe('getTabs', () => {
        test('should return tabs from storage', async () => {
            const tabs = [
                { id: 'tab-1', name: 'Request 1', request: { url: 'http://api.com' } }
            ];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.getTabs();

            expect(result).toHaveLength(1);
            expect(result[0].name).toBe('Request 1');
        });

        test('should initialize when data is not an array', async () => {
            mockBackendAPI.store.get.mockResolvedValue({ invalid: 'data' });

            const result = await repository.getTabs();

            expect(result).toHaveLength(1);
            expect(result[0].name).toBe('New Request');
        });

        test('seeds and persists a default tab when the stored list is empty', async () => {
            mockBackendAPI.store.get.mockResolvedValue([]);

            const result = await repository.getTabs();
            const again = await repository.getTabs();

            expect(result).toHaveLength(1);
            expect(result[0].name).toBe('New Request');
            expect(mockBackendAPI.store.set).toHaveBeenCalledWith('workspace-tabs', [result[0]]);
            expect(again.map(tab => tab.id)).toEqual([result[0].id]);
            expect(mockBackendAPI.store.get).toHaveBeenCalledTimes(1);
        });

        test('should return shallow copy of array (callers should not mutate)', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test', request: { url: 'http://api.com' } }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result1 = await repository.getTabs();
            const result2 = await repository.getTabs();

            expect(result1).not.toBe(result2);
            expect(result1[0]).toBe(result2[0]);
        });

        test('does not cache the default tab after a read failure', async () => {
            const stored = [{ id: 'tab-1', name: 'Persisted', request: { url: 'http://api.com' } }];
            mockBackendAPI.store.get
                .mockRejectedValueOnce(new Error('Storage error'))
                .mockResolvedValue(stored);

            await repository.getTabs();
            const added = await repository.addTab({ name: 'New Tab' });
            await repository._writeChain;

            const written = mockBackendAPI.store.set.mock.calls.at(-1)[1];
            expect(written.map((tab) => tab.id)).toEqual(['tab-1', added.id]);
        });
    });

    describe('caching', () => {
        test('should cache tabs after first fetch', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test' }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            await repository.getTabs();
            await repository.getTabs();

            expect(mockBackendAPI.store.get).toHaveBeenCalledTimes(1);
        });
    });

    describe('saveTabs', () => {
        test('should save tabs to storage', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test' }];

            await repository.saveTabs(tabs);

            expect(mockBackendAPI.store.set).toHaveBeenCalledWith('workspace-tabs', tabs);
        });

        test('should throw error if tabs is not an array', async () => {
            await expect(repository.saveTabs({ invalid: 'data' }))
                .rejects.toThrow('Tabs must be an array');
        });

        test('should update cache', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test' }];
            mockBackendAPI.store.get.mockResolvedValue([]);

            await repository.saveTabs(tabs);
            const result = await repository.getTabs();

            expect(result[0].name).toBe('Test');
            expect(mockBackendAPI.store.get).not.toHaveBeenCalled();
        });
    });

    describe('getActiveTabId', () => {
        test('should return active tab ID', async () => {
            mockBackendAPI.store.get.mockResolvedValue('tab-1');

            const result = await repository.getActiveTabId();

            expect(result).toBe('tab-1');
        });

        test('should return null when no active tab', async () => {
            mockBackendAPI.store.get.mockResolvedValue(null);

            const result = await repository.getActiveTabId();

            expect(result).toBeNull();
        });

        test('should cache active tab ID', async () => {
            mockBackendAPI.store.get.mockResolvedValue('tab-1');

            await repository.getActiveTabId();
            await repository.getActiveTabId();

            expect(mockBackendAPI.store.get).toHaveBeenCalledTimes(1);
        });

        test('should return null on error', async () => {
            mockBackendAPI.store.get.mockRejectedValue(new Error('Error'));

            const result = await repository.getActiveTabId();

            expect(result).toBeNull();
        });
    });

    describe('setActiveTabId', () => {
        test('should set active tab ID', async () => {
            await repository.setActiveTabId('tab-2');

            expect(mockBackendAPI.store.set).toHaveBeenCalledWith('active-tab-id', 'tab-2');
        });

        test('should update cache immediately', async () => {
            mockBackendAPI.store.get.mockResolvedValue('tab-1');

            await repository.setActiveTabId('tab-2');
            const result = await repository.getActiveTabId();

            expect(result).toBe('tab-2');
            expect(mockBackendAPI.store.get).not.toHaveBeenCalled();
        });
    });

    describe('getTabById', () => {
        test('should return tab by ID', async () => {
            const tabs = [
                { id: 'tab-1', name: 'First' },
                { id: 'tab-2', name: 'Second' }
            ];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.getTabById('tab-2');

            expect(result.name).toBe('Second');
        });

        test('should return null for non-existent tab', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test' }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.getTabById('non-existent');

            expect(result).toBeNull();
        });

        test('should return direct reference (callers should not mutate)', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test', request: { url: 'http://api.com' } }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.getTabById('tab-1');
            const result2 = await repository.getTabById('tab-1');

            expect(result).toBe(result2);
        });
    });

    describe('addTab', () => {
        test('should add new tab', async () => {
            mockBackendAPI.store.get.mockResolvedValue([]);

            const result = await repository.addTab({ name: 'New Tab' });

            expect(result.name).toBe('New Tab');
            expect(result.id).toMatch(/^tab-/);
            expect(result.createdAt).toBeDefined();
        });

        test('should use provided ID if given', async () => {
            mockBackendAPI.store.get.mockResolvedValue([]);

            const result = await repository.addTab({ id: 'custom-id', name: 'Custom' });

            expect(result.id).toBe('custom-id');
        });

        test('should merge with default tab structure', async () => {
            mockBackendAPI.store.get.mockResolvedValue([]);

            const result = await repository.addTab({ name: 'Partial' });

            expect(result.request).toBeDefined();
            expect(result.request.method).toBe('GET');
            expect(result.response).toBeDefined();
        });
    });

    describe('updateTab', () => {
        test('caps binary persistence while preserving response and inspection metadata', async () => {
            mockBackendAPI.store.get.mockResolvedValue([{ id: 'tab-1' }]);
            const result = await repository.updateTab('tab-1', {
                response: { data: null, isBinary: true, isJson: false, bodyBase64: 'A'.repeat(500001) },
                responseInspection: { view: 'results', json: { draft: '$', applied: '$' } }
            });
            expect(result.response).toEqual({ data: null, isBinary: true, isJson: false, bodyBase64: null, truncated: true });
            expect(result.responseInspection.json.applied).toBe('$');
        });

        test('should update existing tab', async () => {
            const tabs = [{ id: 'tab-1', name: 'Old Name', request: { url: '' } }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.updateTab('tab-1', { name: 'New Name' });

            expect(result.name).toBe('New Name');
            expect(result.lastModifiedAt).toBeDefined();
        });

        test('should return null for non-existent tab', async () => {
            mockBackendAPI.store.get.mockResolvedValue([]);

            const result = await repository.updateTab('non-existent', { name: 'Test' });

            expect(result).toBeNull();
        });

        test('should deep merge request object', async () => {
            const tabs = [{
                id: 'tab-1',
                name: 'Test',
                request: { url: 'http://old.com', method: 'GET', headers: { 'X-Old': 'value' } }
            }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.updateTab('tab-1', {
                request: { url: 'http://new.com' }
            });

            expect(result.request.url).toBe('http://new.com');
            expect(result.request.method).toBe('GET');
        });

        test('should completely replace response object', async () => {
            const tabs = [{
                id: 'tab-1',
                name: 'Test',
                response: { data: 'old', status: 200, truncated: true }
            }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.updateTab('tab-1', {
                response: { data: 'new', status: 201 }
            });

            expect(result.response).toEqual({ data: 'new', status: 201 });
        });

        test('should preserve tab ID', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test' }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.updateTab('tab-1', { id: 'new-id', name: 'Updated' });

            expect(result.id).toBe('tab-1');
        });
    });

    describe('deleteTab', () => {
        test('should delete tab', async () => {
            const tabs = [
                { id: 'tab-1', name: 'First' },
                { id: 'tab-2', name: 'Second' }
            ];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.deleteTab('tab-1');

            expect(result).toBe(true);
            expect((await repository.getTabs()).map(tab => tab.id)).toEqual(['tab-2']);
        });

        test('should return false for non-existent tab', async () => {
            const tabs = [{ id: 'tab-1', name: 'Test' }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            const result = await repository.deleteTab('non-existent');

            expect(result).toBe(false);
        });

        test('should create default tab when deleting last tab', async () => {
            const tabs = [{ id: 'tab-1', name: 'Only Tab' }];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            await repository.deleteTab('tab-1');

            const setCall = mockBackendAPI.store.set.mock.calls[0];
            expect(setCall[1]).toHaveLength(1);
            expect(setCall[1][0].name).toBe('New Request');
        });
    });

    describe('reorderTabs', () => {
        test('should reorder tabs based on ID order', async () => {
            const tabs = [
                { id: 'tab-1', name: 'First' },
                { id: 'tab-2', name: 'Second' },
                { id: 'tab-3', name: 'Third' }
            ];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            await repository.reorderTabs(['tab-3', 'tab-1', 'tab-2']);

            const setCall = mockBackendAPI.store.set.mock.calls[0];
            expect(setCall[1][0].id).toBe('tab-3');
            expect(setCall[1][1].id).toBe('tab-1');
            expect(setCall[1][2].id).toBe('tab-2');
        });

        test('should filter out non-existent tab IDs', async () => {
            const tabs = [
                { id: 'tab-1', name: 'First' },
                { id: 'tab-2', name: 'Second' }
            ];
            mockBackendAPI.store.get.mockResolvedValue(tabs);

            await repository.reorderTabs(['tab-2', 'non-existent', 'tab-1']);

            const setCall = mockBackendAPI.store.set.mock.calls[0];
            expect(setCall[1]).toHaveLength(2);
        });
    });

    describe('reorderTabs keeps every tab', () => {
        beforeEach(() => {
            mockBackendAPI.store.get.mockResolvedValue([
                { id: 'tab-1', name: 'First' },
                { id: 'tab-2', name: 'Second' },
                { id: 'tab-3', name: 'Third' }
            ]);
        });

        test('appends tabs the ordered list does not name', async () => {
            await repository.reorderTabs(['tab-3']);

            const written = mockBackendAPI.store.set.mock.calls[0][1];
            expect(written.map(tab => tab.id)).toEqual(['tab-3', 'tab-1', 'tab-2']);
        });

        test('leaves all tabs in place for an empty ordered list', async () => {
            await repository.reorderTabs([]);

            const written = mockBackendAPI.store.set.mock.calls[0][1];
            expect(written.map(tab => tab.id)).toEqual(['tab-1', 'tab-2', 'tab-3']);
        });
    });

    describe('_createDefaultTab', () => {
        test('should create tab with default structure', async () => {
            mockBackendAPI.store.get.mockResolvedValue(null);

            const result = await repository.getTabs();
            const defaultTab = result[0];

            expect(defaultTab.id).toMatch(/^tab-/);
            expect(defaultTab.name).toBe('New Request');
            expect(defaultTab.isModified).toBe(false);
            expect(defaultTab.request.method).toBe('GET');
            expect(defaultTab.request.url).toBe('');
            expect(defaultTab.response.data).toBeNull();
            expect(defaultTab.endpoint).toBeNull();
        });
    });
});
