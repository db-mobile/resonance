/**
 * @fileoverview Feature descriptor wiring the proxy stack (Repository → Service →
 * @module features/proxy.feature
 */

import { ProxyRepository } from '../storage/ProxyRepository.js';
import { ProxyService } from '../services/ProxyService.js';
import { ProxyController } from '../controllers/ProxyController.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const proxyFeature = {
    name: 'proxy',
    create(ctx) {
        const repository = new ProxyRepository(ctx.backendAPI);
        const service = new ProxyService(repository, ctx.statusDisplay);
        const controller = new ProxyController(service, ctx.backendAPI);
        return { repository, service, controller };
    },
    provides: { proxyController: 'controller', proxyService: 'service' },
};
