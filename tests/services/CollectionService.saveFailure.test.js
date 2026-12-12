import { CollectionService } from '../../src/modules/services/CollectionService.js';
import { setErrorNotifier } from '../../src/modules/core/errorReporting.js';

describe('CollectionService autosave failures', () => {
    let notifier;

    beforeEach(() => {
        notifier = jest.fn();
        setErrorNotifier(notifier);
    });

    afterEach(() => {
        setErrorNotifier(null);
    });

    test('a failed body save is reported to the user instead of vanishing', async () => {
        const service = Object.create(CollectionService.prototype);
        service.repository = { saveBodyState: jest.fn().mockRejectedValue(new Error('read-only file system')) };

        await expect(service.saveBodyState('c1', 'e1', { modifiedBody: '{}' })).resolves.toBeUndefined();

        expect(notifier).toHaveBeenCalledTimes(1);
        expect(notifier).toHaveBeenCalledWith('Could not save your changes. Details were written to the log.');
    });
});
