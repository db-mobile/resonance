/**
 * @fileoverview Feature descriptor wiring the runner repositories and their bookkeeping
 * @module features/runner.feature
 */

import { RunnerRepository } from '../storage/RunnerRepository.js';
import { RunnerHistoryRepository } from '../storage/RunnerHistoryRepository.js';
import { RunnerBookkeeping } from '../services/RunnerBookkeeping.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const runnerFeature = {
    name: 'runner',
    create(ctx) {
        const repository = new RunnerRepository(ctx.backendAPI);
        const historyRepository = new RunnerHistoryRepository(ctx.backendAPI);
        const bookkeeping = new RunnerBookkeeping({ repository, historyRepository });
        const runnerDeps = {
            backendAPI: ctx.backendAPI,
            repository,
            historyRepository,
            statusDisplay: ctx.statusDisplay,
            addHistoryEntry: (...entry) => ctx.get('historyController')?.addHistoryEntry(...entry)
        };
        return { repository, historyRepository, bookkeeping, runnerDeps };
    },
    globals: { runnerBookkeeping: 'bookkeeping' },
    provides: { runnerDeps: 'runnerDeps' },
    init({ repository }, ctx) {
        const collectionController = ctx.get('collectionController');
        collectionController?.onCollectionsLoaded(() => repository.invalidate());
        window.addEventListener('focus', () => repository.invalidate());
    }
};
