/**
 * @fileoverview Main renderer process orchestrator for Resonance
 * @module renderer
 */

import { app } from './modules/core/appContext.js';
import './modules/core/ipcBridge.js';

import { sendRequestBtn, cancelRequestBtn, curlBtn, urlInput, methodSelect, bodyInput, bodyEditorContainer, bodyTextEditorContainer, grpcBodyInput, grpcBodyEditorContainer } from './modules/core/domElements.js';

import { initKeyValueListeners, addKeyValueRow, updateQueryParamsFromUrl } from './modules/request/keyValueManager.js';
import { initTabListeners, activateTab } from './modules/shell/tabManager.js';
import { initializeScriptSubTabs } from './modules/shell/scriptSubTabs.js';
import { updateStatusDisplay } from './modules/response/statusDisplay.js';
import { handleSendRequest, handleCancelRequest, handleGenerateCurl } from './modules/request/apiHandler.js';
import { handleWebSocketConnectionAction } from './modules/websocket/websocketSend.js';
import { markTabModified } from './modules/state/tabModified.js';
import { applyGrpcState, captureGrpcState, initGrpcUI } from './modules/grpc/grpcHandler.js';
import { initRequestModeManager } from './modules/request/requestModeManager.js';
import { initWebSocketHandler } from './modules/websocket/websocketHandler.js';
import { initGraphQLSubscriptionHandler } from './modules/graphql/graphqlSubscriptionHandler.js';
import { initSseHandler } from './modules/streaming/sseHandler.js';
import { initMqttHandler, handleMqttCancel } from './modules/mqtt/mqttHandler.js';
import { initGrpcStreamHandler } from './modules/grpc/grpcStreamHandler.js';
import { initResizer } from './modules/shell/resizer.js';
import { i18n } from './i18n/I18nManager.js';
import { SecretStore } from './modules/storage/SecretStore.js';
import { StatusBar } from './modules/ui/StatusBar.js';
import { FeatureRegistry } from './modules/registry/FeatureRegistry.js';
import { proxyFeature } from './modules/features/proxy.feature.js';
import { certificateFeature } from './modules/features/certificate.feature.js';
import { cookieFeature } from './modules/features/cookie.feature.js';
import { environmentFeature } from './modules/features/environment.feature.js';
import { scriptFeature } from './modules/features/script.feature.js';
import { authFeature } from './modules/features/auth.feature.js';
import { collectionFeature } from './modules/features/collection.feature.js';
import { variableContextFeature } from './modules/features/variableContext.feature.js';
import { mockServerFeature } from './modules/features/mockServer.feature.js';
import { requestPipelineFeature } from './modules/features/requestPipeline.feature.js';
import { schemaFeature } from './modules/features/schema.feature.js';
import { examplesFeature } from './modules/features/examples.feature.js';
import { historyFeature } from './modules/features/history.feature.js';
import { workspaceTabFeature } from './modules/features/workspaceTab.feature.js';
import { runnerFeature } from './modules/features/runner.feature.js';
import { graphqlBodyFeature } from './modules/features/graphqlBody.feature.js';
import { formBodyFeature } from './modules/features/formBody.feature.js';
import { websocketFeature } from './modules/features/websocket.feature.js';
import { protocolsFeature } from './modules/features/protocols.feature.js';
import { settingsFeature } from './modules/features/settings.feature.js';
import { StatusDisplayAdapter } from './modules/interfaces/IStatusDisplay.js';
import { warmEditors } from './modules/editors/editorLoader.js';
import { createLazyEditor, seedEditor } from './modules/editors/lazyEditor.js';
import { initAppShortcuts } from './modules/shell/appShortcuts.js';
import { initPrimaryMenu } from './modules/shell/primaryMenu.js';
import { UrlAutocomplete } from './modules/ui/UrlAutocomplete.js';
import { toast } from './modules/ui/Toast.js';

const statusDisplayAdapter = new StatusDisplayAdapter(updateStatusDisplay);

const secretStore = new SecretStore(window.backendAPI, {
    onFallback: () => toast.warning(
        'No OS keychain available — secrets are stored locally without encryption at rest.'
    )
});
app.secretStore = secretStore;

const featureRegistry = new FeatureRegistry({
    backendAPI: window.backendAPI,
    statusDisplay: statusDisplayAdapter,
    secretStore,
    toast,
    _shared: new Map(),
    provide(name, value) {
        this._shared.set(name, value);
        return value;
    },
    get(name) {
        return this._shared.get(name);
    },
});
featureRegistry
    .register(graphqlBodyFeature)
    .register(protocolsFeature)
    .register(formBodyFeature)
    .register(websocketFeature)
    .register(environmentFeature)
    .register(proxyFeature)
    .register(certificateFeature)
    .register(settingsFeature)
    .register(cookieFeature)
    .register(scriptFeature)
    .register(authFeature)
    .register(collectionFeature)
    .register(variableContextFeature)
    .register(mockServerFeature)
    .register(requestPipelineFeature)
    .register(schemaFeature)
    .register(examplesFeature)
    .register(historyFeature)
    .register(runnerFeature)
    .register(workspaceTabFeature)
    .boot();

const environment = featureRegistry.get('environment');
const environmentController = environment.controller;
const environmentService = environment.service;
const environmentSelector = environment.selector;
const cookieController = featureRegistry.get('cookie').controller;
const mockServer = featureRegistry.get('mockServer');
const historyController = featureRegistry.get('history').controller;
const workspaceTab = featureRegistry.get('workspaceTab');
const workspaceTabController = workspaceTab.controller;
const workspaceTabService = workspaceTab.service;
const workspaceTabStateManager = workspaceTab.stateManager;
const settingsModal = featureRegistry.get('settings').modal;
const collectionController = featureRegistry.get('collection').controller;
const { layoutManager, preferences: uiPreferences } = featureRegistry.get('settings');

/**
 * @param {Function} callback
 * @param {number} timeout
 */
function scheduleIdleTask(callback, timeout = 2000) {
    if (typeof requestIdleCallback === 'function') {
        requestIdleCallback(callback, { timeout });
    } else {
        setTimeout(callback, 0);
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    
    curlBtn.addEventListener('click', handleGenerateCurl);
    sendRequestBtn.addEventListener('click', handleSendRequest);
    cancelRequestBtn.addEventListener('click', handleCancelRequest);
    document.getElementById('websocket-connect-btn')?.addEventListener('click', handleWebSocketConnectionAction);

    const mqttDisconnectBtn = document.getElementById('mqtt-disconnect-btn');
    if (mqttDisconnectBtn) {
        mqttDisconnectBtn.addEventListener('click', () => handleMqttCancel());
    }

    initGrpcUI();
    initRequestModeManager();

    app.captureGrpcState = captureGrpcState;
    app.applyGrpcState = applyGrpcState;

    environmentSelector.initialize('environment-selector-container');

    await Promise.all([
        i18n.init().then(() => { app.i18n = i18n; }),
        environmentController.initialize(),
        environmentService.getActiveEnvironment().then(activeEnv => {
            if (activeEnv) {
                cookieController.setActiveEnvironment(activeEnv.id, activeEnv.name);
            }
        }).catch(() => { })
    ]);

    let isInitializingEditor = false;
    let isInitializingGrpcEditor = false;

    let requestBodyEditor = null;
    if (bodyEditorContainer) {
        requestBodyEditor = createLazyEditor(bodyEditorContainer, {}, (content) => {
            if (bodyInput) {
                bodyInput.value = content;
            }
            if (!isInitializingEditor) {
                markTabModified();
            }
        });
        app.requestBodyEditor = requestBodyEditor;
    }

    if (bodyTextEditorContainer) {
        app.requestBodyTextEditor = createLazyEditor(
            bodyTextEditorContainer,
            { language: 'plain' },
            (_content) => {
                markTabModified();
            }
        );
    }

    let grpcBodyEditor = null;
    if (grpcBodyEditorContainer) {
        grpcBodyEditor = createLazyEditor(grpcBodyEditorContainer, {}, (content) => {
            if (grpcBodyInput) {
                grpcBodyInput.value = content;
            }
            if (!isInitializingGrpcEditor) {
                markTabModified();
            }
        });
        app.grpcBodyEditor = grpcBodyEditor;
    }

    await workspaceTabController.initialize();

    seedEditor(requestBodyEditor, bodyInput, (flag) => {
        isInitializingEditor = flag;
    });
    seedEditor(grpcBodyEditor, grpcBodyInput, (flag) => {
        isInitializingGrpcEditor = flag;
    });

    initTabListeners();

    initializeScriptSubTabs();

    activateTab('response', 'response-body');

    updateStatusDisplay('Ready', null);

    initKeyValueListeners();
    collectionController.initializeBodyTracking(bodyInput);
    initResizer({ preferences: uiPreferences, layoutManager });
    initAppShortcuts({ workspaceTabController, collectionController, environmentController, settingsModal, layoutManager });
    initPrimaryMenu();

    if (urlInput) {
        urlInput.addEventListener('input', () => {
            markTabModified();
        });
    }

    if (bodyInput) {
        bodyInput.addEventListener('input', () => {
            markTabModified();
        });
    }

    if (methodSelect) {
        methodSelect.addEventListener('change', () => {
            markTabModified();
        });
    }

    const pathParamsList = document.getElementById('path-params-list');
    const headersList = document.getElementById('headers-list');

    if (pathParamsList.children.length === 0) {addKeyValueRow(pathParamsList);}
    if (headersList.children.length === 0) {addKeyValueRow(headersList, 'Content-Type', 'application/json');}

    updateQueryParamsFromUrl();

    collectionController.loadCollections();

    scheduleIdleTask(() => {
        warmEditors();
    }, 500);

    scheduleIdleTask(async () => {
        const statusBar = new StatusBar({
            mockServer,
            proxyService: featureRegistry.get('proxy').service,
            secretStore,
            settingsModal,
            httpVersionManager: featureRegistry.get('settings').httpVersionManager,
            backendAPI: window.backendAPI
        });
        statusBar.initialize();
        app.statusBar = statusBar;

        await historyController.init();

        if (urlInput) {
            const urlAutocomplete = new UrlAutocomplete(urlInput, historyController);
            urlAutocomplete.init();
        }
    }, 1000);

    scheduleIdleTask(async () => {
        await initWebSocketHandler();

        await initGraphQLSubscriptionHandler();

        await initSseHandler();

        await initMqttHandler();

        await initGrpcStreamHandler();
    }, 2000);

    scheduleIdleTask(() => {
        checkForUpdatesOnLaunch();
    }, 3000);
});

window.addEventListener('beforeunload', async (_e) => {
    try {
        const activeTabId = await workspaceTabService.getActiveTabId();
        if (activeTabId) {
            const currentState = await workspaceTabStateManager.captureCurrentState();
            await workspaceTabService.updateTab(activeTabId, currentState);
        }
    } catch {}
});

async function checkForUpdatesOnLaunch() {
    try {
        if (!window.backendAPI?.updater?.check || !window.backendAPI?.updater?.getInstallInfo) {
            return;
        }

        const installInfo = await window.backendAPI.updater.getInstallInfo();
        if (!installInfo.autoUpdateSupported) {
            return;
        }

        const settings = await window.backendAPI.settings.get();
        if (!settings.checkUpdatesOnLaunch) {
            return;
        }

        const update = await window.backendAPI.updater.check();
        if (update?.available) {
            const message = app.i18n?.t('settings.update_available', { version: update.version }) || `Update available: v${update.version}`;
            toast.info(message);
        }
    } catch {}
}
