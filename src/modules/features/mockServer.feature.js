/**
 * @fileoverview Feature descriptor wiring the built-in mock server stack (Repository →
 * @module features/mockServer.feature
 */

import { MockServerRepository } from '../storage/MockServerRepository.js';
import { MockServerService } from '../services/MockServerService.js';
import { MockServerController } from '../controllers/MockServerController.js';
import { MockServerDialog } from '../ui/MockServerDialog.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const mockServerFeature = {
    name: 'mockServer',
    create(ctx) {
        const repository = new MockServerRepository(ctx.backendAPI);
        const service = new MockServerService({
            repository,
            statusDisplay: ctx.statusDisplay,
            backendAPI: ctx.backendAPI,
            getCollections: () => ctx.get('collectionRepository').getAll()
        });
        const controller = new MockServerController(service, ctx.get('collectionRepository'));
        const dialog = new MockServerDialog(controller);
        return { repository, service, controller, dialog };
    },
    provides: { mockServerService: 'service', mockServerDialog: 'dialog' },
    init({ dialog }) {
        document.getElementById('mock-server-btn')?.addEventListener('click', () => dialog.show());
    },
};
