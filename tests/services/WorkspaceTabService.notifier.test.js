import { WorkspaceTabService } from '../../src/modules/services/WorkspaceTabService.js';

describe('WorkspaceTabService notifications', () => {
    test('the last-tab guard reports an error', async () => {
        const notifier = { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() };
        const repository = { getTabs: jest.fn().mockResolvedValue([{ id: 'tab-1' }]) };
        const service = new WorkspaceTabService(repository, notifier);

        const result = await service.closeTab('tab-1');

        expect(result).toBeNull();
        expect(notifier.error).toHaveBeenCalledWith('Cannot close the last tab');
    });

    test('initialization failures rethrow without a toast', async () => {
        const notifier = { error: jest.fn(), success: jest.fn(), info: jest.fn(), warning: jest.fn() };
        const repository = { getTabs: jest.fn().mockRejectedValue(new Error('boom')) };
        const service = new WorkspaceTabService(repository, notifier);

        await expect(service.initialize()).rejects.toThrow('boom');
        expect(notifier.error).not.toHaveBeenCalled();
    });
});
