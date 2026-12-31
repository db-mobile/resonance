/**
 * @fileoverview Process-wide cache of the persisted app settings, plus the derived
 * @module state/settingsCache
 */

/** @type {Object|null} */
let cache = null;

/** @type {Promise<boolean>} */
let writeQueue = Promise.resolve(true);

/** @type {Set<(settings: Object) => void>} */
const listeners = new Set();

/**
 * @param {(settings: Object) => void} callback
 * @returns {() => void}
 */
export function addSettingsListener(callback) {
    listeners.add(callback);
    return () => listeners.delete(callback);
}

/** @returns {void} */
export function invalidateSettingsCache() {
    cache = null;
}

/** @returns {Object|null} */
export function getSettingsCache() {
    return cache;
}

/** @returns {Promise<Object>} */
export async function getSettings() {
    if (!cache) {
        cache = await window.backendAPI.settings.get();
    }
    return cache;
}

/**
 * @param {Object|null} settings
 * @returns {{httpVersion: string, timeout: number|null, verifySsl: boolean, followRedirects: boolean}}
 */
export function deriveRequestSettings(settings) {
    const savedTimeout = settings?.requestTimeout;
    return {
        httpVersion: settings?.httpVersion || 'auto',
        timeout: savedTimeout === 0 ? null : (savedTimeout ?? 30000),
        verifySsl: settings?.verifySsl !== false,
        followRedirects: settings?.followRedirects !== false
    };
}

/** @returns {Promise<{httpVersion: string, timeout: number|null, verifySsl: boolean, followRedirects: boolean}>} */
export async function resolveRequestSettings() {
    try {
        return deriveRequestSettings(await getSettings());
    } catch {
        return deriveRequestSettings(null);
    }
}

/**
 * @param {string} key
 * @param {*} value
 * @returns {Promise<boolean>}
 */
export function updateSetting(key, value) {
    const write = writeQueue.then(async () => {
        let settings;
        try {
            settings = await window.backendAPI.settings.get() || {};
            settings[key] = value;
            await window.backendAPI.settings.set(settings);
            invalidateSettingsCache();
        } catch {
            return false;
        }
        listeners.forEach(listener => listener(settings));
        return true;
    });
    writeQueue = write;
    return write;
}
