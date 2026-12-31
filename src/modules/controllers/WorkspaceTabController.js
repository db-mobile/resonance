/**
 * @fileoverview Controller for coordinating workspace tab operations between UI and services
 * @module controllers/WorkspaceTabController
 */

import { getCurrentEndpoint, setCurrentEndpoint } from '../state/currentEndpoint.js';
import { toast } from '../ui/Toast.js';
import { flushPendingSaves, registerPendingSave } from '../state/pendingSaves.js';
import { debounce } from '../utils/debounce.js';
import { WorkspaceTabEndpointLoaderService } from '../services/WorkspaceTabEndpointLoaderService.js';
import { handleGraphQLSubscriptionCancel, isSubscriptionActive, clearGraphQLSubscriptionState } from '../graphql/graphqlSubscriptionHandler.js';
import { clearWebSocketState } from '../websocket/websocketHandler.js';
import { clearSseState } from '../streaming/sseHandler.js';
import { clearMqttState } from '../mqtt/mqttHandler.js';
import { MQTT_DEFAULTS } from '../mqtt/mqttFields.js';
import { normalizeWebSocketData } from '../websocket/websocketFields.js';
import { clearStreamState } from '../grpc/grpcStreamHandler.js';
import { ConfirmDialog } from '../ui/ConfirmDialog.js';
import { logger } from '../core/logger.js';
import { activateDefaultRequestTab } from '../request/requestModeManager.js';
import { reportSaveFailure, reportActionFailure } from '../core/errorReporting.js';

const MAX_CLOSED_TABS = 10;
const DEFAULT_GRAPHQL_URL = 'https://countries.trevorblades.com/';
const DEFAULT_GRAPHQL_QUERY = `query GetCountry($code: ID!) {
  country(code: $code) {
    name
    native
    capital
    currency
    emoji
    languages {
      code
      name
    }
  }
}
`;
const DEFAULT_GRAPHQL_VARIABLES = `{
  "code": "DE"
}`;

/** @type {ReadonlyArray<string>} */
const REQUEST_PANEL_SELECTORS = Object.freeze(['.request-builder', '.request-split']);

/**
 * @param {HTMLElement} mainContentArea
 * @param {boolean} hidden
 * @returns {void}
 */
function setRequestPanelsHidden(mainContentArea, hidden) {
    for (const selector of REQUEST_PANEL_SELECTORS) {
        mainContentArea.querySelector(selector)?.classList.toggle('is-hidden', hidden);
    }
}

/**
 * @param {'websocket'|'sse'} protocol
 * @param {string} method
 * @returns {Object}
 */
function streamTabRequest(protocol, method) {
    return {
        protocol,
        url: '',
        method,
        pathParams: {},
        queryParams: {},
        headers: {},
        body: { mode: 'json', content: '' },
        authType: 'none',
        authConfig: {}
    };
}

/** @type {ReadonlyMap<string, {name: string, request: function(): Object}>} */
const NEW_TAB_DEFAULTS = new Map([
    ['websocket', {
        name: 'New WebSocket',
        request: () => ({ ...streamTabRequest('websocket', 'WS'), ...normalizeWebSocketData(null) })
    }],
    ['sse', { name: 'New SSE', request: () => streamTabRequest('sse', 'GET') }],
    ['grpc', {
        name: 'New gRPC',
        request: () => ({
            protocol: 'grpc',
            grpc: {
                target: '',
                service: '',
                fullMethod: '',
                requestJson: '{}',
                metadata: {},
                useTls: false,
                protoPath: null,
                clientStreaming: false,
                serverStreaming: false
            }
        })
    }],
    ['graphql', {
        name: 'New GraphQL',
        request: () => ({
            protocol: 'graphql',
            url: DEFAULT_GRAPHQL_URL,
            method: 'POST',
            query: DEFAULT_GRAPHQL_QUERY,
            variables: DEFAULT_GRAPHQL_VARIABLES,
            operationName: null,
            headers: {},
            authType: 'none',
            authConfig: {}
        })
    }],
    ['mqtt', {
        name: 'New MQTT',
        request: () => ({
            protocol: 'mqtt',
            broker: '',
            method: 'MQTT',
            ...MQTT_DEFAULTS,
            body: { mode: 'json', content: '' },
            authType: 'none',
            authConfig: {}
        })
    }]
]);

export class WorkspaceTabController {
    /**
     * @param {WorkspaceTabService} service
     * @param {WorkspaceTabBar} tabBar
     * @param {WorkspaceTabStateManager} stateManager
     * @param {ResponseContainerManager} responseContainerManager
     * @param {{requestPipeline?: Object, collectionRequests?: Object, runnerDeps?: Object, scripts?: Object}} [deps]
     */
    constructor(service, tabBar, stateManager, responseContainerManager, { requestPipeline = null, collectionRequests = null, runnerDeps = null, scripts = null } = {}) {
        this.service = service;
        this.scripts = scripts;
        this.runnerDeps = runnerDeps;
        this.requestPipeline = requestPipeline;
        this.collectionRequests = collectionRequests;
        this.tabBar = tabBar;
        this.stateManager = stateManager;
        this.responseContainerManager = responseContainerManager;
        this.isRestoringState = false;
        this._tabLock = Promise.resolve();
        this._latestSwitchTarget = null;
        this._modifiedTabIds = new Set();
        this._closedTabs = [];
        this._inFlightStatePersist = null;
        this._debouncedPersistState = debounce((tabId) => {
            this._inFlightStatePersist = this._persistActiveTabState(tabId).finally(() => {
                this._inFlightStatePersist = null;
            });
            return this._inFlightStatePersist;
        }, 1500);
        registerPendingSave({
            flush: () => this._flushPendingStatePersist(),
            cancel: () => this._debouncedPersistState.cancel()
        });

        this.runnerControllers = new Map();
        this.endpointLoader = new WorkspaceTabEndpointLoaderService({
            service: this.service,
            stateManager: this.stateManager,
            responseContainerManager: this.responseContainerManager,
            tabBar: this.tabBar,
            updateUIForTabType: (tab) => this._updateUIForTabType(tab),
            restoreTabStateSafely: (tab) => this._restoreTabStateSafely(tab),
            loadScripts: scripts ? (collectionId, endpointId) => scripts.loadScriptsForEndpoint(collectionId, endpointId) : null
        });

        this.tabBar.onTabSwitch = (tabId) => this.switchTab(tabId);
        this.tabBar.onTabClose = (tabId) => this.closeTab(tabId);
        this.tabBar.onTabCreate = (protocol) => this.createNewTab({ protocol });
        this.tabBar.onTabRename = (tabId, newName) => this.renameTab(tabId, newName);
        this.tabBar.onTabDuplicate = (tabId) => this.duplicateTab(tabId);
        this.tabBar.onCloseOthers = (tabId) => this.closeOtherTabs(tabId);
        this.tabBar.onTabReorder = (orderedTabIds) => this.reorderTabs(orderedTabIds);
        this.tabBar.onTabSave = (tab) => this.saveTab(tab);
        this.tabBar.onReopenClosed = (offset) => this.reopenClosedTab(offset);
        this.tabBar.getClosedTabs = () => [...this._closedTabs].reverse();
    }

    /**
     * @param {function(): Promise<*>} operation
     * @returns {Promise<*>}
     */
    async _withTabLock(operation) {
        const previous = this._tabLock;
        const current = previous.catch(() => {}).then(operation);
        this._tabLock = current;
        return current;
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async _persistActiveTabState(tabId) {
        if (this.isRestoringState || !tabId) {
            return;
        }
        try {
            const currentState = await this.stateManager.captureCurrentState();
            await this.service.updateTab(tabId, currentState);
        } catch (error) {
            reportSaveFailure('workspaceTabs', 'Failed to persist the active tab state', error);
        }
    }

    /** @returns {Promise<void>} */
    async _flushPendingStatePersist() {
        await this._debouncedPersistState.flush();
        await this._inFlightStatePersist;
    }

    /** @returns {Promise<void>} */
    async initialize() {
        return this._withTabLock(() => this._doInitialize());
    }

    /** @returns {Promise<void>} */
    async _doInitialize() {
        try {
            const { tabs, activeTabId } = await this.service.initialize();

            this.tabBar.render(tabs, activeTabId);

            if (activeTabId) {
                const activeTab = tabs.find(t => t.id === activeTabId);
                if (activeTab) {
                    await this._activateTab(activeTab);
                }
            }
        } catch (error) {
            logger.scope('workspaceTabs').warn('Failed to restore tabs', error);
        }
    }

    /**
     * @param {Object} [options={}]
     * @param {string} [options.name]
     * @returns {Promise<Object>}
     */
    async createNewTab(options = {}) {
        return this._withTabLock(() => this._doCreateNewTab(options));
    }

    /**
     * @param {Object} [options={}]
     * @returns {Promise<Object>}
     */
    async _doCreateNewTab(options = {}) {
        try {
            await this._saveCurrentTabState();

            const { protocol = 'http', ...tabOptions } = options;

            const defaults = NEW_TAB_DEFAULTS.get(protocol);
            if (defaults) {
                tabOptions.name = tabOptions.name || defaults.name;
                tabOptions.request = defaults.request();
            }

            const newTab = await this.service.createTab(tabOptions);
            await this.service.switchTab(newTab.id);

            this._updateUIForTabType(newTab);

            this.responseContainerManager.showContainer(newTab.id);

            const tabs = await this.service.getAllTabs();
            this.tabBar.render(tabs, newTab.id);

            await this._restoreTabStateSafely(newTab);
            activateDefaultRequestTab();

            if (this.scripts) {
                await this.scripts.clearScripts();
            }

            return newTab;
        } catch (error) {
            logger.scope('workspaceTabs').error('Failed to create a tab', error);
            throw error;
        }
    }

    /**
     * @param {{name: string, requests: Array<{collection: Object, endpoint: Object}>}|null} [preset]
     * @returns {Promise<Object>}
     */
    async createRunnerTab(preset = null) {
        try {
            await this._saveCurrentTabState();

            const newTab = await this.service.createTab({
                name: 'Collection Runner',
                type: 'runner'
            });
            await this.service.switchTab(newTab.id);

            const tabs = await this.service.getAllTabs();
            const activeTabId = await this.service.getActiveTabId();
            this.tabBar.render(tabs, activeTabId);

            this._updateUIForTabType(newTab);

            await this._initializeRunnerTab(newTab.id, preset);

            return newTab;
        } catch (error) {
            logger.scope('workspaceTabs').error('Failed to create a runner tab', error);
            throw error;
        }
    }

    /**
     * @param {string} tabId
     * @param {{name: string, requests: Array<{collection: Object, endpoint: Object}>}|null} [preset]
     */
    async _initializeRunnerTab(tabId, preset = null) {
        const { RunnerController } = await import('./RunnerController.js');

        const mainContentArea = document.getElementById('main-content-area');
        if (!mainContentArea) {return;}

        setRequestPanelsHidden(mainContentArea, true);

        let runnerContainer = document.getElementById(`runner-container-${tabId}`);
        if (!runnerContainer) {
            runnerContainer = document.createElement('div');
            runnerContainer.id = `runner-container-${tabId}`;
            runnerContainer.className = 'runner-container';
            runnerContainer.style.flex = '1';
            runnerContainer.style.display = 'flex';
            runnerContainer.style.flexDirection = 'column';
            runnerContainer.style.overflow = 'hidden';

            const tabBarContainer = document.getElementById('workspace-tab-bar-container');
            if (tabBarContainer && tabBarContainer.nextSibling) {
                mainContentArea.insertBefore(runnerContainer, tabBarContainer.nextSibling);
            } else {
                mainContentArea.appendChild(runnerContainer);
            }
        }

        const runnerController = new RunnerController({
            ...this.runnerDeps,
            getCollections: () => this.collectionRequests.getCollections(),
            subscribeToCollections: (listener) => this.collectionRequests.onCollectionsLoaded(listener),
            requestPipeline: this.requestPipeline
        });

        await runnerController.initialize(runnerContainer, preset);
        this.runnerControllers.set(tabId, runnerController);
    }

    /** @param {string} tabId */
    _cleanupRunnerTab(tabId) {
        const runnerContainer = document.getElementById(`runner-container-${tabId}`);
        if (runnerContainer) {
            runnerContainer.remove();
        }

        this.runnerControllers.get(tabId)?.destroy?.();
        this.runnerControllers.delete(tabId);
    }

    /**
     * @param {string} tabId
     * @returns {void}
     */
    _cleanupClosedTabUI(tabId) {
        this._modifiedTabIds.delete(tabId);
        if (this.runnerControllers.has(tabId)) {
            this._cleanupRunnerTab(tabId);
        }
        this._teardownTabConnections(tabId);
        this.responseContainerManager.removeContainer(tabId);
    }

    /**
     * @param {string} tabId
     * @returns {void}
     */
    _teardownTabConnections(tabId) {
        if (!tabId) {
            return;
        }
        const clearers = [
            clearWebSocketState,
            clearSseState,
            clearMqttState,
            clearStreamState,
            clearGraphQLSubscriptionState
        ];
        for (const clear of clearers) {
            Promise.resolve(clear(tabId)).catch(() => {});
        }
    }

    /** @param {Object} tab */
    _updateUIForTabType(tab) {
        this.collectionRequests?.highlightEndpoint?.(tab.type === 'runner' ? null : (tab.endpoint ?? null));

        const mainContentArea = document.getElementById('main-content-area');
        if (!mainContentArea) {return;}

        const runnerContainers = mainContentArea.querySelectorAll('[id^="runner-container-"]');
        runnerContainers.forEach(c => c.classList.add('is-hidden'));

        const isRunner = tab.type === 'runner';
        setRequestPanelsHidden(mainContentArea, isRunner);
        if (isRunner) {
            document.getElementById(`runner-container-${tab.id}`)?.classList.remove('is-hidden');
        }
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async switchTab(tabId) {
        this._latestSwitchTarget = tabId;
        return this._withTabLock(() => this._doSwitchTab(tabId));
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async _doSwitchTab(tabId) {
        try {
            if (this._latestSwitchTarget !== tabId) {
                return;
            }

            const currentTabId = await this.service.getActiveTabId();

            if (currentTabId === tabId) {
                return;
            }

            if (currentTabId && isSubscriptionActive(currentTabId)) {
                await handleGraphQLSubscriptionCancel();
            }

            await this._saveCurrentTabState();

            const tab = await this.service.switchTab(tabId);
            if (!tab) {
                return;
            }

            this.tabBar.setActiveTab(tabId);
            await this._activateTab(tab);
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to switch tab', error);
        }
    }

    /**
     * @param {Object} tab
     * @returns {Promise<void>}
     */
    async _syncScriptsForTab(tab) {
        if (!this.scripts) {
            return;
        }
        const { endpoint } = tab;
        if (!endpoint || !endpoint.collectionId || !endpoint.endpointId) {
            await this.scripts.clearScripts();
            return;
        }
        if (!this.scripts.isShowingScriptsFor(endpoint.collectionId, endpoint.endpointId)) {
            await this.scripts.loadScriptsForEndpoint(endpoint.collectionId, endpoint.endpointId);
        }
    }

    /**
     * @param {string} message
     * @param {string} confirmText
     * @returns {Promise<boolean>}
     */
    async _confirmUnsavedClose(message, confirmText) {
        return new ConfirmDialog().show(message, {
            title: 'Unsaved Changes',
            confirmText,
            cancelText: 'Keep Open',
            dangerous: true
        });
    }

    /**
     * @param {Array<Object>} remainingTabs
     * @param {string} newActiveTabId
     * @param {string|null} previousActiveTabId
     * @returns {Promise<void>}
     */
    async _showRemainingTabs(remainingTabs, newActiveTabId, previousActiveTabId) {
        this.tabBar.render(remainingTabs, newActiveTabId);

        if (newActiveTabId !== previousActiveTabId) {
            const activeTab = remainingTabs.find(t => t.id === newActiveTabId);
            if (activeTab) {
                await this._activateTab(activeTab);
            }
        }
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async closeTab(tabId) {
        return this._withTabLock(() => this._doCloseTab(tabId));
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async _doCloseTab(tabId) {
        try {
            await flushPendingSaves();

            const previousActiveTabId = await this.service.getActiveTabId();
            const allTabs = await this.service.getAllTabs();
            const tab = allTabs.find(t => t.id === tabId);
            if (tab?.isModified) {
                const confirmed = await this._confirmUnsavedClose(`"${tab.name}" has unsaved changes. Close anyway?`, 'Close');
                if (!confirmed) {
                    return;
                }
            }

            await this._captureBeforeClose(tab, previousActiveTabId);

            if (allTabs.length === 1) {
                this._cleanupClosedTabUI(tabId);
                await this._doCreateNewTab();
                const lastResult = await this.service.closeTab(tabId);
                this._rememberClosedTab(lastResult?.closedTab);
                const remainingTabs = await this.service.getAllTabs();
                const activeTabId = await this.service.getActiveTabId();
                this.tabBar.render(remainingTabs, activeTabId);
                return;
            }

            this._cleanupClosedTabUI(tabId);

            const result = await this.service.closeTab(tabId);
            if (!result) {
                return;
            }
            this._rememberClosedTab(result.closedTab);

            await this._showRemainingTabs(allTabs.filter(t => t.id !== tabId), result.newActiveTabId, previousActiveTabId);
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to close tab', error);
        }
    }

    /** @param {Object} tab */
    async _activateTab(tab) {
        this._updateUIForTabType(tab);

        if (tab.type === 'runner') {
            if (!this.runnerControllers.has(tab.id)) {
                await this._initializeRunnerTab(tab.id);
            }
        } else {
            this.responseContainerManager.showContainer(tab.id);
            await this._restoreTabStateSafely(tab);
            await this._syncScriptsForTab(tab);
        }
    }

    /**
     * @param {string} tabId
     * @param {string} newName
     * @returns {Promise<void>}
     */
    async renameTab(tabId, newName) {
        try {
            await this.service.renameTab(tabId, newName);
            this.tabBar.updateTab(tabId, { name: newName });
        } catch (error) {
            reportSaveFailure('workspaceTabs', 'Failed to rename tab', error);
        }
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async duplicateTab(tabId) {
        return this._withTabLock(() => this._doDuplicateTab(tabId));
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async _doDuplicateTab(tabId) {
        try {
            const activeTabId = await this.service.getActiveTabId();
            if (tabId === activeTabId) {
                await this._saveCurrentTabState();
            }

            const newTab = await this.service.duplicateTab(tabId);
            if (newTab) {
                const tabs = await this.service.getAllTabs();
                this.tabBar.render(tabs, activeTabId);
            }
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to duplicate tab', error);
        }
    }

    /**
     * @param {Object|undefined} tab
     * @param {string|null} activeTabId
     * @returns {Promise<void>}
     */
    async _captureBeforeClose(tab, activeTabId) {
        if (!tab || tab.id !== activeTabId || tab.type === 'runner') {
            return;
        }
        this._debouncedPersistState.cancel();
        await this._persistActiveTabState(tab.id);
    }

    /**
     * @param {Object|null|undefined} tab
     * @returns {void}
     */
    _rememberClosedTab(tab) {
        if (!tab || tab.type === 'runner') {
            return;
        }
        const pristine = !tab.endpoint && !tab.isModified && !tab.historyEntryId && !tab.request?.url;
        if (pristine) {
            return;
        }
        this._closedTabs.push(tab);
        if (this._closedTabs.length > MAX_CLOSED_TABS) {
            this._closedTabs.shift();
        }
    }

    /**
     * @param {string} collectionId
     * @returns {void}
     */
    forgetClosedTabsForCollection(collectionId) {
        this._closedTabs = this._closedTabs.filter(tab => tab.endpoint?.collectionId !== collectionId);
    }

    /**
     * @param {number} [offset]
     * @returns {Promise<void>}
     */
    async reopenClosedTab(offset = 0) {
        return this._withTabLock(() => this._doReopenClosedTab(offset));
    }

    /**
     * @param {number} offset
     * @returns {Promise<void>}
     */
    async _doReopenClosedTab(offset) {
        const position = this._closedTabs.length - 1 - (Number.isInteger(offset) ? offset : 0);
        if (position < 0 || position >= this._closedTabs.length) {
            return;
        }
        const [closedTab] = this._closedTabs.splice(position, 1);
        try {
            const reopened = await this.service.reopenTab(closedTab);
            if (!reopened) {
                return;
            }
            if (reopened.isModified) {
                this._modifiedTabIds.add(reopened.id);
            }

            const activeTabId = await this.service.getActiveTabId();
            this.tabBar.render(await this.service.getAllTabs(), activeTabId);

            this._latestSwitchTarget = reopened.id;
            await this._doSwitchTab(reopened.id);
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to reopen the closed tab', error);
        }
    }

    /**
     * @param {Object} parsed
     * @returns {Promise<boolean>}
     */
    async loadCurlRequest(parsed) {
        return this._withTabLock(() => this._doLoadCurlRequest(parsed));
    }

    /**
     * @param {Object} parsed
     * @returns {Promise<boolean>}
     */
    async _doLoadCurlRequest(parsed) {
        try {
            const activeTab = await this.service.getActiveTab();
            const isScratch = activeTab
                && activeTab.type !== 'runner'
                && !activeTab.endpoint
                && (activeTab.request?.protocol || 'http') === 'http';

            if (isScratch) {
                this._debouncedPersistState.cancel();
                await this._inFlightStatePersist;
                this._modifiedTabIds.delete(activeTab.id);
                return await this.endpointLoader.loadCurlRequest(parsed, activeTab.id);
            }

            const newTab = await this._doCreateNewTab({ protocol: 'http' });
            return await this.endpointLoader.loadCurlRequest(parsed, newTab.id);
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to open a cURL command in a tab', error);
            return false;
        }
    }

    /**
     * @param {string} tabId
     * @returns {Promise<void>}
     */
    async closeOtherTabs(tabId) {
        return this._withTabLock(async () => {
            const tabs = await this.service.getAllTabs();
            await this._doCloseTabs(tabs.filter(t => t.id !== tabId).map(t => t.id));
        });
    }

    /**
     * @param {Array<string>} tabIds
     * @param {{remember?: boolean}} [options]
     * @returns {Promise<void>}
     */
    async closeTabs(tabIds, options = {}) {
        return this._withTabLock(() => this._doCloseTabs(tabIds, options));
    }

    /**
     * @param {Array<string>} tabIds
     * @param {{remember?: boolean}} [options]
     * @returns {Promise<void>}
     */
    async _doCloseTabs(tabIds, { remember = true } = {}) {
        try {
            await flushPendingSaves();

            const ids = new Set(tabIds);
            const tabs = await this.service.getAllTabs();
            const tabsToClose = tabs.filter(t => ids.has(t.id));
            if (tabsToClose.length === 0) {
                return;
            }

            const modifiedCount = tabsToClose.filter(t => t.isModified).length;
            if (modifiedCount > 0) {
                const confirmed = await this._confirmUnsavedClose(
                    modifiedCount === 1
                        ? '1 tab has unsaved changes. Close anyway?'
                        : `${modifiedCount} tabs have unsaved changes. Close anyway?`,
                    'Close All'
                );
                if (!confirmed) {
                    return;
                }
            }

            const activeBeforeClose = await this.service.getActiveTabId();
            if (remember) {
                await this._captureBeforeClose(tabsToClose.find(t => t.id === activeBeforeClose), activeBeforeClose);
            }

            for (const tab of tabsToClose) {
                this._cleanupClosedTabUI(tab.id);
            }

            if (tabsToClose.length === tabs.length) {
                await this._doCreateNewTab();
            }

            const previousActiveTabId = await this.service.getActiveTabId();
            const result = await this.service.closeTabs(tabsToClose.map(t => t.id));
            if (!result) {
                return;
            }
            if (remember) {
                for (const closedTab of result.closedTabs ?? []) {
                    this._rememberClosedTab(closedTab);
                }
            }

            await this._showRemainingTabs(await this.service.getAllTabs(), result.newActiveTabId, previousActiveTabId);
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to close tabs', error);
        }
    }

    /** @returns {Promise<void>} */
    async markCurrentTabModified() {
        try {
            const activeTabId = await this.service.getActiveTabId();
            if (!activeTabId) {
                return;
            }

            this._debouncedPersistState(activeTabId);

            if (this._modifiedTabIds.has(activeTabId)) {
                return;
            }
            this._modifiedTabIds.add(activeTabId);

            await this.service.setTabModified(activeTabId, true);
            this.tabBar.updateTab(activeTabId, { isModified: true });
        } catch (error) {
            logger.scope('workspaceTabs').warn('Failed to mark the tab as modified', error);
        }
    }

    /** @returns {Promise<void>} */
    async markCurrentTabUnmodified() {
        try {
            const activeTabId = await this.service.getActiveTabId();
            if (activeTabId) {
                this._modifiedTabIds.delete(activeTabId);
                await this.service.setTabModified(activeTabId, false);
                this.tabBar.updateTab(activeTabId, { isModified: false });
            }
        } catch (error) {
            logger.scope('workspaceTabs').warn('Failed to clear the modified flag', error);
        }
    }

    /**
     * @param {Object} endpoint
     * @param {string} endpoint.path
     * @param {string} endpoint.method
     * @param {string} [endpoint.collectionBaseUrl]
     * @param {Object} [endpoint.parameters]
     * @param {Object} [endpoint.requestBody]
     * @param {Object} [endpoint.security]
     * @param {Object} [endpoint.persistedPathParams]
     * @param {Object} [endpoint.persistedQueryParams]
     * @param {Object} [endpoint.persistedHeaders]
     * @param {string} [endpoint.persistedBody]
     * @param {Object} [endpoint.persistedAuthConfig]
     * @returns {Promise<void>}
     */
    async loadEndpoint(endpoint) {
        return this._withTabLock(() => this._doLoadEndpoint(endpoint));
    }

    /**
     * @param {Object} endpoint
     * @returns {Promise<void>}
     */
    async openEndpointInNewTab(endpoint) {
        return this._withTabLock(async () => {
            await this._doCreateNewTab();
            await this._doLoadEndpoint(endpoint);
        });
    }

    /**
     * @param {Object} endpoint
     * @returns {Promise<void>}
     */
    async _doLoadEndpoint(endpoint) {
        try {
            await this._saveCurrentTabState();
            const targetTabId = await this.service.getActiveTabId();
            await this.endpointLoader.loadEndpoint(endpoint, targetTabId);
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to load a request into the tab', error);
        }
    }

    /**
     * @param {Object} historyEntry
     * @returns {Promise<void>}
     */
    async loadHistoryEntry(historyEntry) {
        return this._withTabLock(() => this._doLoadHistoryEntry(historyEntry));
    }

    /**
     * @param {Object} historyEntry
     * @returns {Promise<void>}
     */
    async _doLoadHistoryEntry(historyEntry) {
        try {
            if (!historyEntry) {
                return;
            }

            if (historyEntry.id) {
                const tabs = await this.service.getAllTabs();
                const existingTab = tabs.find(tab => tab.historyEntryId === historyEntry.id);
                if (existingTab) {
                    this._latestSwitchTarget = existingTab.id;
                    await this._doSwitchTab(existingTab.id);
                    return;
                }
            }

            const protocol = historyEntry.request?.protocol || 'http';
            const newTab = await this._doCreateNewTab({ protocol });

            await this.endpointLoader.loadHistoryEntry(historyEntry, newTab.id);
        } catch (error) {
            reportActionFailure('workspaceTabs', 'Failed to open a history entry in a tab', error);
        }
    }

    /** @returns {Promise<void>} */
    async _saveCurrentTabState() {
        try {
            this._debouncedPersistState.cancel();
            await flushPendingSaves();

            const activeTabId = await this.service.getActiveTabId();
            if (!activeTabId) {
                return;
            }

            const currentState = await this.stateManager.captureCurrentState();
            await this.service.updateTab(activeTabId, currentState);

            const ep = currentState.endpoint;
            if (ep && ep.collectionId && ep.endpointId && this.collectionRequests) {
                await this.collectionRequests.saveRequestBodyModification(
                    ep.collectionId,
                    ep.endpointId
                );
            }
        } catch (error) {
            reportSaveFailure('workspaceTabs', 'Failed to save the request body', error);
        }
    }

    async _restoreTabStateSafely(tab) {
        this.isRestoringState = true;
        try {
            await this.stateManager.restoreTabState(tab);
        } finally {
            this.isRestoringState = false;
        }
    }

    /**
     * @param {Array<string>} orderedTabIds
     * @returns {Promise<void>}
     */
    async reorderTabs(orderedTabIds) {
        try {
            await this.service.reorderTabs(orderedTabIds);
        } catch (error) {
            reportSaveFailure('workspaceTabs', 'Failed to reorder tabs', error);
        }
    }

    /**
     * @param {Object} tab
     * @returns {Promise<void>}
     */
    async saveTab(tab) {
        if (!tab || tab.type === 'runner' || !this.collectionRequests) {
            return;
        }
        try {
            if (tab.id !== await this.service.getActiveTabId()) {
                await this.switchTab(tab.id);
                if (tab.id !== await this.service.getActiveTabId()) {
                    return;
                }
                tab = (await this.getActiveTab()) || tab;
            }
            const bound = tab.endpoint?.collectionId && tab.endpoint?.endpointId ? tab.endpoint : null;
            const endpoint = bound || getCurrentEndpoint();

            if (endpoint) {
                await this.collectionRequests.saveAllRequestModifications(endpoint.collectionId, endpoint.endpointId);
                await this.markCurrentTabUnmodified();
                toast.success(tab.name ? `Saved "${tab.name}"` : 'Request saved');
                return;
            }

            const state = await this.stateManager.captureCurrentState();
            const saved = await this.collectionRequests.showSaveToCollectionDialog({ name: tab.name, ...state.request });
            if (!saved) {
                return;
            }

            setCurrentEndpoint({ collectionId: saved.collectionId, endpointId: saved.endpointId });
            await this._syncScriptsForTab({ endpoint: { collectionId: saved.collectionId, endpointId: saved.endpointId } });
            await this.service.updateTab(tab.id, {
                name: saved.name,
                endpoint: {
                    collectionId: saved.collectionId,
                    endpointId: saved.endpointId,
                    protocol: state.request.protocol || 'http'
                }
            });
            await this.markCurrentTabUnmodified();
            const tabs = await this.service.getAllTabs();
            this.tabBar.render(tabs, await this.service.getActiveTabId());

            toast.success(saved.collectionName
                ? `Saved "${saved.name}" to ${saved.collectionName}`
                : `Saved "${saved.name}"`);
        } catch (error) {
            toast.error(`Save failed: ${error.message || String(error)}`);
        }
    }

    /** @returns {Promise<void>} */
    async saveActiveTab() {
        const tab = await this.getActiveTab();
        if (tab) {
            await this.saveTab(tab);
        }
    }

    /**
     * @param {string} collectionId
     * @returns {Promise<void>}
     */
    async closeTabsForCollection(collectionId) {
        try {
            const tabs = await this.service.getAllTabs();
            this.forgetClosedTabsForCollection(collectionId);
            await this.closeTabs(
                tabs.filter(tab => tab.endpoint?.collectionId === collectionId).map(tab => tab.id),
                { remember: false }
            );
        } catch (error) {
            logger.scope('workspaceTabs').warn('Failed to close the tabs of a collection', error);
        }
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @param {string} name
     * @returns {Promise<void>}
     */
    async renameTabsForEndpoint(collectionId, endpointId, name) {
        const tabs = await this.service.getAllTabs();
        const matching = tabs.filter(tab =>
            tab.endpoint
            && tab.endpoint.collectionId === collectionId
            && tab.endpoint.endpointId === endpointId
        );
        for (const tab of matching) {
            await this.service.updateTab(tab.id, { name });
            this.tabBar.updateTab(tab.id, { name });
        }
    }

    /**
     * @param {Object} request
     * @returns {Promise<void>}
     */
    async updateActiveTabRequest(request) {
        const activeTabId = await this.service.getActiveTabId();
        if (!activeTabId) {
            return;
        }
        await this.service.updateTab(activeTabId, { request });
    }

    /** @returns {Promise<Object|null>} */
    async getActiveTab() {
        return this.service.getActiveTab();
    }
}
