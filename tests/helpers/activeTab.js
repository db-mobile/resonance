/** Binds state/activeTab.js of the current module registry to a controller-shaped test double. */
export function bindTabController(controller, responseContainerManager = null) {
    const { bindActiveTab } = require('../../src/modules/state/activeTab.js');
    bindActiveTab(controller ? {
        getActiveTabId: () => controller.service.getActiveTabId(),
        getVisibleTabId: () => responseContainerManager?.activeTabId ?? null,
        getAllTabs: () => controller.service.getAllTabs(),
        updateTab: (tabId, patch) => controller.service.updateTab(tabId, patch),
        markTabClean: (tabId) => controller.tabBar?.updateTab?.(tabId, { isModified: false }),
        markTabModified: () => controller.markCurrentTabModified?.()
    } : null);
}
