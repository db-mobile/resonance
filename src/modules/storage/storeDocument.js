/**
 * @fileoverview Load/save skeleton shared by repositories that keep one validated document under a store key
 * @module storage/storeDocument
 */

/**
 * @param {*} value
 * @returns {boolean}
 */
export function isPlainDocument(value) {
    return Boolean(value) && typeof value === 'object';
}

/**
 * @param {Object} backendAPI
 * @param {string} key
 * @param {Object} options
 * @param {string} options.label
 * @param {function(*): boolean} [options.isValid]
 * @param {function(): (Object|Promise<Object>)} options.onMissing
 * @param {function(Object): Object} options.sanitize
 * @returns {Promise<Object>}
 */
export async function loadStoreDocument(backendAPI, key, { label, isValid = isPlainDocument, onMissing, sanitize }) {
    try {
        const data = await backendAPI.store.get(key);
        if (!isValid(data)) {
            return await onMissing();
        }
        return sanitize(data);
    } catch (error) {
        throw new Error(`Failed to load ${label}: ${error.message}`, { cause: error });
    }
}

/**
 * @param {Object} document
 * @param {Object} options
 * @param {string} options.label
 * @param {string} options.invalidMessage
 * @param {function(*): boolean} [options.isValid]
 * @param {function(Object): Object} options.sanitize
 * @param {function(Object): Promise<*>} options.write
 * @returns {Promise<Object>}
 */
export async function saveStoreDocument(document, { label, invalidMessage, isValid = isPlainDocument, sanitize, write }) {
    try {
        if (!isValid(document)) {
            throw new Error(invalidMessage);
        }
        const sanitized = sanitize(document);
        await write(sanitized);
        return sanitized;
    } catch (error) {
        throw new Error(`Failed to save ${label}: ${error.message}`, { cause: error });
    }
}
