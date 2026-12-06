/**
 * @fileoverview Narrow access to the workspace tabs for modules that only need tab identity and persistence
 * @module state/activeTab
 * @typedef {Object} TabAccess
 * @property {() => Promise<string|null>} getActiveTabId
 * @property {() => (string|null)} getVisibleTabId
 * @property {() => Promise<Array<Object>>} getAllTabs
 * @property {(tabId: string, patch: Object) => Promise<Object|null>} updateTab
 * @property {(tabId: string) => void} markTabClean
 * @property {() => void} markTabModified
 */

/** @type {TabAccess|null} */
let access = null;

/** @param {TabAccess|null} value */
export function bindActiveTab(value) {
    access = value;
}

/** @returns {boolean} */
export function hasTabs() {
    return access !== null;
}

/** @returns {Promise<string|null>} */
export async function getActiveTabId() {
    return access ? access.getActiveTabId() : null;
}

/** @returns {string|null} */
export function getVisibleTabId() {
    return access?.getVisibleTabId() ?? null;
}

/** @returns {Promise<Array<Object>>} */
export function getAllTabs() {
    return access ? access.getAllTabs() : Promise.resolve([]);
}

/**
 * @param {string} tabId
 * @param {Object} patch
 * @returns {Promise<Object|null>}
 */
export function updateTab(tabId, patch) {
    return access ? access.updateTab(tabId, patch) : Promise.resolve(null);
}

/** @param {string} tabId */
export function markTabClean(tabId) {
    access?.markTabClean(tabId);
}

/** @returns {void} */
export function markTabModified() {
    access?.markTabModified();
}

/**
 * @param {string} tabId
 * @returns {Promise<boolean>}
 */
export async function isTabCurrentlyActive(tabId) {
    if (!tabId || !access) {
        return true;
    }
    return (await access.getActiveTabId()) === tabId;
}
