/**
 * @fileoverview Feature descriptor wiring the cookie-jar stack (Repository → Service →
 * @module features/cookie.feature
 */

import { CookieRepository } from '../storage/CookieRepository.js';
import { CookieJarService } from '../services/CookieJarService.js';
import { CookieManagerDialog } from '../ui/CookieManagerDialog.js';
import { CookieController } from '../controllers/CookieController.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const cookieFeature = {
    name: 'cookie',
    create(ctx) {
        const environmentService = ctx.get('environmentService');

        const repository = new CookieRepository(ctx.backendAPI);
        const service = new CookieJarService(repository);
        const dialog = new CookieManagerDialog({ cookieJarService: service, environmentService, backendAPI: ctx.backendAPI });
        const controller = new CookieController(service, dialog);

        environmentService.addChangeListener((event) => {
            if (event.type === 'environment-switched') {
                controller.setActiveEnvironment(event.environmentId, event.environmentName);
            }
        });

        return { repository, service, dialog, controller };
    },
    globals: { cookieController: 'controller' },
    provides: { cookieController: 'controller' },
    init({ controller }) {
        document.getElementById('cookie-jar-btn')?.addEventListener('click', () => controller.openCookieManager());
    },
};
