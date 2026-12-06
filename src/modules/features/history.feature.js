/**
 * @fileoverview Feature descriptor wiring the request history stack (Repository → Service → Renderer → Controller)
 * @module features/history.feature
 */

import { HistoryRepository } from '../storage/HistoryRepository.js';
import { HistoryService } from '../services/HistoryService.js';
import { HistoryRenderer } from '../ui/HistoryRenderer.js';
import { HistoryController } from '../controllers/HistoryController.js';
import { initHistorySidebarToggle } from '../shell/historySidebar.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const historyFeature = {
    name: 'history',
    create(ctx) {
        const repository = new HistoryRepository(ctx.backendAPI);
        const service = new HistoryService(repository);
        // eslint-disable-next-line prefer-const
        let controller;
        const renderer = new HistoryRenderer({
            service,
            onHistorySelect: (entry) => controller.handleHistorySelect(entry)
        });
        controller = new HistoryController({
            service,
            renderer,
            openEntry: (entry) => ctx.get('workspaceTabController')?.loadHistoryEntry(entry)
        });
        return { repository, service, renderer, controller };
    },
    globals: { historyController: 'controller' },
    provides: { historyController: 'controller' },
    init() {
        initHistorySidebarToggle();
    },
};
