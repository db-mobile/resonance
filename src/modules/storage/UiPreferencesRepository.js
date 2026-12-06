/**
 * @fileoverview Repository for appearance and layout preferences kept in the app store
 * @module storage/UiPreferencesRepository
 */

/** @enum {string} */
export const UiPreference = Object.freeze({
    THEME: 'theme',
    ACCENT: 'accent',
    LAYOUT: 'layout',
    REQUEST_SPLIT: 'requestSplit',
    SIDEBAR_WIDTH: 'sidebarWidth',
    GRAPHQL_EXPLORER_WIDTH: 'graphqlExplorerWidth'
});

const KNOWN_KEYS = new Set(Object.values(UiPreference));

/**
 * @param {string} key
 * @returns {void}
 */
function assertKnown(key) {
    if (!KNOWN_KEYS.has(key)) {
        throw new Error(`Unknown UI preference: ${key}`);
    }
}

export class UiPreferencesRepository {
    /** @param {Object} backendAPI */
    constructor(backendAPI) {
        this.backendAPI = backendAPI;
    }

    /**
     * @param {string} key
     * @returns {Promise<*>}
     */
    get(key) {
        assertKnown(key);
        return this.backendAPI.store.get(key);
    }

    /**
     * @param {string} key
     * @param {*} value
     * @returns {Promise<*>}
     */
    set(key, value) {
        assertKnown(key);
        return this.backendAPI.store.set(key, value);
    }
}
