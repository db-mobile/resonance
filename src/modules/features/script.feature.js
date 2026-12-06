/**
 * @fileoverview Feature descriptor wiring the pre-request/test script stack (Repository →
 * @module features/script.feature
 */

import { ScriptRepository } from '../storage/ScriptRepository.js';
import { ScriptService } from '../services/ScriptService.js';
import { InlineScriptManager } from '../ui/InlineScriptManager.js';
import { ScriptConsolePanel } from '../ui/ScriptConsolePanel.js';
import { ScriptController } from '../controllers/ScriptController.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const scriptFeature = {
    name: 'script',
    create(ctx) {
        const repository = new ScriptRepository(ctx.backendAPI);
        const service = new ScriptService(repository);

        const inlineScriptManager = new InlineScriptManager(ctx.backendAPI);
        inlineScriptManager.initialize();

        const consolePanel = new ScriptConsolePanel(null);
        const controller = new ScriptController(service, inlineScriptManager, consolePanel);

        return { repository, service, inlineScriptManager, consolePanel, controller };
    },
    globals: { inlineScriptManager: 'inlineScriptManager', scriptController: 'controller' },
    provides: { scriptController: 'controller' },
};
