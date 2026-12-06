/**
 * @fileoverview Repository for managing client certificate (mTLS) configuration persistence
 * @module storage/CertificateRepository
 */

import { isPlainDocument, loadStoreDocument, saveStoreDocument } from './storeDocument.js';

/**
 * @param {*} data
 * @returns {boolean}
 */
function hasItems(data) {
    return isPlainDocument(data) && Array.isArray(data.items);
}

export class CertificateRepository {
    /** @param {Object} backendAPI */
    constructor(backendAPI) {
        this.backendAPI = backendAPI;
        this.CERT_KEY = 'clientCertificates';
    }

    /** @returns {Promise<{items: Array<Object>}>} */
    getCertificates() {
        return loadStoreDocument(this.backendAPI, this.CERT_KEY, {
            label: 'client certificates',
            isValid: hasItems,
            onMissing: async () => {
                const defaultData = this._getDefault();
                await this.backendAPI.store.set(this.CERT_KEY, defaultData);
                return defaultData;
            },
            sanitize: (data) => this._sanitize(data)
        });
    }

    /**
     * @param {{items: Array<Object>}} settings
     * @returns {Promise<{items: Array<Object>}>}
     */
    saveCertificates(settings) {
        return saveStoreDocument(settings, {
            label: 'client certificates',
            invalidMessage: 'Invalid client certificate format',
            isValid: hasItems,
            sanitize: (data) => this._sanitize(data),
            write: (validated) => this.backendAPI.store.set(this.CERT_KEY, validated)
        });
    }

    /**
     * @param {{items: Array<Object>}} data
     * @returns {{items: Array<Object>}}
     */
    _sanitize(data) {
        return {
            items: data.items
                .map(entry => this._sanitizeEntry(entry))
                .filter(entry => entry !== null)
        };
    }

    /**
     * @param {Object} entry
     * @returns {Object|null}
     */
    _sanitizeEntry(entry) {
        if (!entry || typeof entry !== 'object') {
            return null;
        }

        const host = typeof entry.host === 'string' ? entry.host.trim() : '';
        if (host === '') {
            return null;
        }

        return {
            host,
            certPath: typeof entry.certPath === 'string' ? entry.certPath.trim() : '',
            keyPath: typeof entry.keyPath === 'string' ? entry.keyPath.trim() : '',
            caPath: typeof entry.caPath === 'string' ? entry.caPath.trim() : '',
            enabled: entry.enabled !== false
        };
    }

    /** @returns {{items: Array<Object>}} */
    _getDefault() {
        return { items: [] };
    }
}
