/**
 * @fileoverview Feature descriptor wiring the workspace-tab stack for the FeatureRegistry:
 * @module features/workspaceTab.feature
 */

import { PreviewRepository } from '../storage/PreviewRepository.js';
import { ResponseContainerManager } from '../response/ResponseContainerManager.js';
import { WorkspaceTabRepository } from '../storage/WorkspaceTabRepository.js';
import { WorkspaceTabService } from '../services/WorkspaceTabService.js';
import { WorkspaceTabBar } from '../ui/WorkspaceTabBar.js';
import { WorkspaceTabStateManager } from '../shell/WorkspaceTabStateManager.js';
import { WorkspaceTabController } from '../controllers/WorkspaceTabController.js';
import * as domElements from '../core/domElements.js';
import { applyGrpcState, captureGrpcState } from '../grpc/grpcHandler.js';
import { bindActiveTab } from '../state/activeTab.js';
import { initCurlPaste } from '../request/curlPaste.js';
import { toast } from '../ui/Toast.js';
import { translate } from '../utils/translate.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const workspaceTabFeature = {
    name: 'workspaceTab',
    create(ctx) {
        const previewRepository = new PreviewRepository(ctx.backendAPI);
        previewRepository.load();
        const responseContainerManager = new ResponseContainerManager(previewRepository);

        const repository = new WorkspaceTabRepository(ctx.backendAPI, ctx.secretStore);
        const service = new WorkspaceTabService(repository, ctx.statusDisplay);
        const tabBar = new WorkspaceTabBar('workspace-tab-bar-container');

        const stateManager = new WorkspaceTabStateManager({
            ...domElements,
            graphqlBodyManager: ctx.get('graphqlBodyManager'),
            authManager: ctx.get('authManager') ?? null,
            captureGrpcState,
            applyGrpcState,
        });

        const controller = new WorkspaceTabController(
            service,
            tabBar,
            stateManager,
            responseContainerManager,
            {
                requestPipeline: ctx.get('requestPipeline'),
                collectionRequests: ctx.get('collectionController') ?? null,
                runnerDeps: ctx.get('runnerDeps') ?? null,
                scripts: ctx.get('scriptController') ?? null
            }
        );

        bindActiveTab({
            getActiveTabId: () => service.getActiveTabId(),
            getVisibleTabId: () => responseContainerManager.activeTabId,
            getAllTabs: () => service.getAllTabs(),
            updateTab: (tabId, patch) => service.updateTab(tabId, patch),
            markTabClean: (tabId) => tabBar.updateTab(tabId, { isModified: false }),
            markTabModified: () => {
                if (!controller.isRestoringState) {
                    controller.markCurrentTabModified();
                }
            }
        });

        return { previewRepository, responseContainerManager, repository, service, tabBar, stateManager, controller };
    },
    globals: {
        workspaceTabController: 'controller',
        responseContainerManager: 'responseContainerManager',
    },
    provides: { workspaceTabController: 'controller' },
    init({ controller }) {
        document.getElementById('runner-btn')?.addEventListener('click', () => controller.createRunnerTab());
        initCurlPaste(domElements.urlInput, {
            onRequest: async (parsed) => {
                if (await controller.loadCurlRequest(parsed)) {
                    toast.success(translate('curl_import.pasted', 'Imported cURL command'));
                }
            },
            onError: (error) => toast.error(
                translate('curl_import.paste_failed', 'Could not read the cURL command: {{message}}', { message: error.message })
            )
        });
    },
};
