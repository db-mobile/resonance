/**
 * @fileoverview Feature descriptor building the status bar from the features whose state it shows
 * @module features/statusBar.feature
 */

import { StatusBar } from '../ui/StatusBar.js';
import { addSettingsListener, resolveRequestSettings } from '../state/settingsCache.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const statusBarFeature = {
    name: 'statusBar',
    create(ctx) {
        const statusBar = new StatusBar({
            mockServer: { service: ctx.get('mockServerService'), dialog: ctx.get('mockServerDialog') },
            proxyService: ctx.get('proxyService'),
            secretStore: ctx.secretStore,
            settingsModal: ctx.get('settingsModal'),
            httpVersionManager: ctx.get('httpVersionManager'),
            backendAPI: ctx.backendAPI,
            getRequestSettings: resolveRequestSettings,
            onSettingsChange: addSettingsListener,
            listTabs: () => ctx.get('workspaceTabController').service.getAllTabs(),
            switchTab: (tabId) => ctx.get('workspaceTabController').switchTab(tabId)
        });
        return { statusBar };
    },
    globals: { statusBar: 'statusBar' },
};
