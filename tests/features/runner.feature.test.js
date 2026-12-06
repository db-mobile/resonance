/* global window */
import { runnerFeature } from '../../src/modules/features/runner.feature.js';
import { RunnerRepository } from '../../src/modules/storage/RunnerRepository.js';
import { RunnerBookkeeping } from '../../src/modules/services/RunnerBookkeeping.js';

function makeContext() {
    const shared = new Map();
    const listeners = [];
    shared.set('collectionController', { onCollectionsLoaded: jest.fn((listener) => { listeners.push(listener); return () => {}; }) });
    return {
        ctx: {
            backendAPI: { collections: { list: jest.fn().mockResolvedValue([]), runners: {} } },
            _shared: shared,
            provide(name, value) { shared.set(name, value); return value; },
            get(name) { return shared.get(name); }
        },
        listeners
    };
}

describe('runner feature', () => {
    test('builds the repositories, the bookkeeping service and the runner tab dependencies', () => {
        const { ctx } = makeContext();

        const instances = runnerFeature.create(ctx);

        expect(instances.repository).toBeInstanceOf(RunnerRepository);
        expect(instances.runnerDeps).toMatchObject({
            backendAPI: ctx.backendAPI,
            repository: instances.repository,
            historyRepository: instances.historyRepository
        });
        expect(runnerFeature.provides).toEqual({ runnerDeps: 'runnerDeps' });
        expect(instances.bookkeeping).toBeInstanceOf(RunnerBookkeeping);
        expect(runnerFeature.globals).toEqual({ runnerBookkeeping: 'bookkeeping' });
    });

    test('init invalidates the cache whenever collections load, and on focus', () => {
        const { ctx, listeners } = makeContext();
        const instances = runnerFeature.create(ctx);
        instances.repository.invalidate = jest.fn();

        runnerFeature.init(instances, ctx);
        listeners[0]([{ id: 'c1' }]);
        window.dispatchEvent(new window.Event('focus'));

        expect(instances.repository.invalidate).toHaveBeenCalledTimes(2);
    });
});
