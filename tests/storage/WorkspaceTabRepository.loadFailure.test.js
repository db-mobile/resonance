import { WorkspaceTabRepository } from '../../src/modules/storage/WorkspaceTabRepository.js';
import { setErrorNotifier } from '../../src/modules/core/errorReporting.js';

describe('WorkspaceTabRepository after a failed read', () => {
    let repository;
    let store;
    let notifier;

    beforeEach(() => {
        store = {
            get: jest.fn().mockRejectedValue(new Error('store unreadable')),
            set: jest.fn().mockResolvedValue(undefined)
        };
        repository = new WorkspaceTabRepository({ store });
        notifier = jest.fn();
        setErrorNotifier(notifier);
    });

    afterEach(() => {
        setErrorNotifier(null);
    });

    test('hands out a stable default tab and tells the user once', async () => {
        const first = await repository.getTabs();
        const second = await repository.getTabs();

        expect(first).toHaveLength(1);
        expect(second[0].id).toBe(first[0].id);
        expect(store.get).toHaveBeenCalledTimes(2);
        expect(notifier).toHaveBeenCalledTimes(1);
        expect(notifier).toHaveBeenCalledWith(expect.stringContaining('could not be loaded'));
    });

    test('recovers the stored tabs and saves again once a read succeeds', async () => {
        await repository.getTabs();
        store.get.mockResolvedValue([{ id: 'tab-1', name: 'Persisted' }]);

        const tabs = await repository.getTabs();
        await repository.saveTabs(tabs);

        expect(tabs.map((tab) => tab.id)).toEqual(['tab-1']);
        expect(store.set).toHaveBeenCalledWith(repository.STORE_KEY, tabs);
    });

    test('never writes the tab list, so the stored tabs survive', async () => {
        const [tab] = await repository.getTabs();

        await expect(repository.saveTabs([{ ...tab, name: 'Edited' }])).rejects.toThrow('refusing to overwrite');
        await repository.addTab({ name: 'New' });
        await repository.updateTab(tab.id, { name: 'Renamed' });
        await repository.deleteTabs([tab.id]);
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(store.set.mock.calls.filter(([key]) => key === repository.STORE_KEY)).toEqual([]);
    });

    test('a failed write after a good read is reported and still rejects', async () => {
        store.get.mockResolvedValue([{ id: 'tab-1', name: 'One' }]);
        store.set.mockRejectedValue(new Error('disk full'));
        const tabs = await repository.getTabs();

        await expect(repository.saveTabs(tabs)).rejects.toThrow('disk full');

        expect(notifier).toHaveBeenCalledWith('Could not save your changes. Details were written to the log.');
    });
});
