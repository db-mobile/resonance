/**
 * @fileoverview Repository for managing proxy configuration persistence
 * @module storage/ProxyRepository
 */

import { isValidProxyType, isValidPort, isValidTimeout, stripProxyScheme } from '../utils/proxyValidation.js';
import { isPlainDocument, loadStoreDocument, saveStoreDocument } from './storeDocument.js';

export class ProxyRepository {
    /** @param {Object} backendAPI */
    constructor(backendAPI) {
        this.backendAPI = backendAPI;
        this.PROXY_KEY = 'proxySettings';
    }

    /** @returns {Promise<Object>} */
    getProxySettings() {
        return loadStoreDocument(this.backendAPI, this.PROXY_KEY, {
            label: 'proxy settings',
            onMissing: () => this.saveProxySettings(this._getDefaultProxySettings()),
            sanitize: (data) => this._mergeWithDefaults(data)
        });
    }

    /**
     * @param {Object} settings
     * @returns {Promise<Object>}
     */
    saveProxySettings(settings) {
        return saveStoreDocument(settings, {
            label: 'proxy settings',
            invalidMessage: 'Invalid proxy settings format',
            sanitize: (data) => this._validateSettings(data),
            write: (validated) => this.backendAPI.proxySettings.set(validated)
        });
    }

    /**
     * @param {Object} data
     * @returns {Object}
     */
    _mergeWithDefaults(data) {
        const defaults = this._getDefaultProxySettings();
        const merged = { ...defaults, ...data };
        merged.auth = isPlainDocument(merged.auth) ? { ...defaults.auth, ...merged.auth } : defaults.auth;
        if (!Array.isArray(merged.bypassList)) {
            merged.bypassList = [];
        }
        return merged;
    }

    /**
     * @param {Object} settings
     * @returns {Object}
     */
    _validateSettings(settings) {
        const defaults = this._getDefaultProxySettings();

        return {
            enabled: typeof settings.enabled === 'boolean' ? settings.enabled : defaults.enabled,
            useSystemProxy: typeof settings.useSystemProxy === 'boolean' ? settings.useSystemProxy : defaults.useSystemProxy,
            type: isValidProxyType(settings.type) ? settings.type : defaults.type,
            host: typeof settings.host === 'string' ? stripProxyScheme(settings.host).trim() : '',
            port: isValidPort(settings.port)
                ? Number.parseInt(settings.port, 10)
                : defaults.port,
            auth: {
                enabled: typeof settings.auth?.enabled === 'boolean'
                    ? settings.auth.enabled
                    : defaults.auth.enabled,
                username: typeof settings.auth?.username === 'string'
                    ? settings.auth.username.trim()
                    : defaults.auth.username,
                password: typeof settings.auth?.password === 'string'
                    ? settings.auth.password
                    : defaults.auth.password
            },
            bypassList: Array.isArray(settings.bypassList)
                ? settings.bypassList.filter(item => typeof item === 'string' && item.trim())
                : defaults.bypassList,
            timeout: isValidTimeout(settings.timeout)
                ? Number.parseInt(settings.timeout, 10)
                : defaults.timeout
        };
    }

    /** @returns {Object} */
    _getDefaultProxySettings() {
        return {
            enabled: false,
            useSystemProxy: false,
            type: 'http',
            host: '',
            port: 8080,
            auth: {
                enabled: false,
                username: '',
                password: ''
            },
            bypassList: [],
            timeout: 10000
        };
    }
}
