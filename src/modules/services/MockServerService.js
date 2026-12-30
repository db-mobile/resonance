/**
 * @fileoverview Service for managing mock server business logic with event notifications
 * @module services/MockServerService
 */

import { withErrorReporting } from './withErrorReporting.js';
import { ChangeEmitter } from './ChangeEmitter.js';
import { logger } from '../core/logger.js';

export class MockServerService {
    /**
     * @param {Object} deps
     * @param {MockServerRepository} deps.repository
     * @param {Object|null} [deps.notifier]
     * @param {Object} deps.backendAPI
     * @param {function(): Promise<Array<Object>>} [deps.getCollections]
     */
    constructor({ repository, notifier = null, backendAPI, getCollections = async () => [] }) {
        this.repository = repository;
        this.backendAPI = backendAPI;
        this.getCollections = getCollections;
        this._mutationChain = Promise.resolve();
        this.notifier = notifier;
        this._events = new ChangeEmitter();
    }

    /**
     * @param {(status: {running: boolean, port: number|null}) => void} callback
     * @returns {void}
     */
    addChangeListener(callback) {
        this._events.add(callback);
    }

    /** Serialize lifecycle and settings changes against the live server. */
    _serialize(work) {
        const mutation = this._mutationChain.catch(() => {}).then(work);
        this._mutationChain = mutation;
        return mutation;
    }

    /** @param {Array} collections */
    startServer(collections) {
        return this._serialize(() => this._startServer(collections));
    }

    async _startServer(collections) {
        const settings = await this.repository.getSettings();

        const enabledCollections = collections.filter(collection =>
            settings.enabledCollections.includes(collection.id)
        );

        if (enabledCollections.length === 0) {
            const error = new Error('No collections enabled. Please enable at least one collection.');
            throw error;
        }

        const result = await this.backendAPI.mockServer.start(settings, enabledCollections);

        if (result.success) {
            this.notifier.success(`Mock server started on port ${result.port}`);
            this._events.emit({ running: true, port: result.port });
        }

        return result;
    }

    /** @returns {Promise<Object>} */
    stopServer() {
        return this._serialize(() => this._stopServer());
    }

    async _stopServer() {
        const result = await this.backendAPI.mockServer.stop();

        if (result.success) {
            this.notifier.success('Mock server stopped');
            this._events.emit({ running: false, port: null });
        }

        return result;
    }

    /** @returns {Promise<Object>} */
    async getStatus() {
        try {
            return await this.backendAPI.mockServer.status();
        } catch (error) {
            return {
                running: false,
                port: null,
                requestCount: 0
            };
        }
    }

    /**
     * @param {string} collectionId
     * @returns {Promise<{shouldUseMock: boolean, mockBaseUrl: string|null}>}
     */
    async shouldUseMockServer(collectionId) {
        try {
            const status = await this.getStatus();

            if (!status.running) {
                return { shouldUseMock: false, mockBaseUrl: null };
            }

            if (!status.loadedCollectionIds?.includes(collectionId)) {
                return { shouldUseMock: false, mockBaseUrl: null };
            }

            return {
                shouldUseMock: true,
                mockBaseUrl: `http://localhost:${status.port}`
            };
        } catch (error) {
            return { shouldUseMock: false, mockBaseUrl: null };
        }
    }

    /**
     * @param {number} limit
     * @returns {Promise<Array>}
     */
    async getRequestLogs(limit = 20) {
        try {
            return await this.backendAPI.mockServer.logs(limit);
        } catch (error) {
            return [];
        }
    }

    /** @returns {Promise<Object>} */
    async clearRequestLogs() {
        return this.backendAPI.mockServer.clearLogs();
    }

    /** @returns {Promise<Object>} */
    async getSettings() {
        return withErrorReporting('Error loading mock server settings', () => this.repository.getSettings());
    }

    /**
     * @param {Object} updates
     * @returns {Promise<Object>}
     */
    updateSettings(updates) {
        return this._serialize(() => this._updateSettings(updates));
    }

    async _updateSettings(updates) {
        return withErrorReporting('Error updating mock server settings', async () => {
            const status = await this.getStatus();
            const requiresRestart = status.running && updates.port !== undefined;

            const updatedSettings = await this.repository.updateSettings(updates);

            if (requiresRestart) {
                this.notifier.info('Port changed. Please restart the mock server for changes to take effect.');
            } else {
                this.notifier.success('Mock server settings updated');
            }

            return updatedSettings;
        });
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @param {number} delayMs
     * @returns {Promise<Object>}
     */
    setEndpointDelay(collectionId, endpointId, delayMs) {
        return this._serialize(() => this._setEndpointDelay(collectionId, endpointId, delayMs));
    }

    async _setEndpointDelay(collectionId, endpointId, delayMs) {
        return withErrorReporting('Error setting endpoint delay', async () => {
            const errors = this.validateDelay(delayMs);
            if (errors.length > 0) {
                throw new Error(errors.join(', '));
            }

            const result = await this.repository.setEndpointDelay(collectionId, endpointId, delayMs);

            await this._reloadServerSettings();

            return result;
        });
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @param {Object|null} response
     * @returns {Promise<Object>}
     */
    setCustomResponse(collectionId, endpointId, response) {
        return this._serialize(() => this._setCustomResponse(collectionId, endpointId, response));
    }

    async _setCustomResponse(collectionId, endpointId, response) {
        return withErrorReporting('Error setting custom response', async () => {
            const result = await this.repository.setCustomResponse(collectionId, endpointId, response);

            await this._reloadServerSettings();

            return result;
        });
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @returns {Promise<Object|null>}
     */
    async getCustomResponse(collectionId, endpointId) {
        try {
            return await this.repository.getCustomResponse(collectionId, endpointId);
        } catch (error) {
            return null;
        }
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @param {number|null} statusCode
     * @returns {Promise<Object>}
     */
    setCustomStatusCode(collectionId, endpointId, statusCode) {
        return this._serialize(() => this._setCustomStatusCode(collectionId, endpointId, statusCode));
    }

    async _setCustomStatusCode(collectionId, endpointId, statusCode) {
        return withErrorReporting('Error setting custom status code', async () => {
            const result = await this.repository.setCustomStatusCode(collectionId, endpointId, statusCode);

            await this._reloadServerSettings();

            return result;
        });
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @returns {Promise<number|null>}
     */
    async getCustomStatusCode(collectionId, endpointId) {
        try {
            return await this.repository.getCustomStatusCode(collectionId, endpointId);
        } catch (error) {
            return null;
        }
    }

    /**
     * @param {string} collectionId
     * @returns {Promise<boolean>}
     */
    toggleCollectionEnabled(collectionId) {
        return this._serialize(() => withErrorReporting('Error toggling collection', async () => {
            const previous = await this.repository.getSettings();
            const status = await this.backendAPI.mockServer.status();
            const collections = status.running ? await this.getCollections() : [];
            const settings = await this.repository.toggleCollectionEnabled(collectionId);
            if (status.running) {
                try {
                    const enabled = collections.filter(collection => settings.enabledCollections.includes(collection.id));
                    const availableIds = new Set(enabled.map(collection => collection.id));
                    if (settings.enabledCollections.some(id => !availableIds.has(id))) {
                        throw new Error('An enabled collection is no longer available');
                    }
                    const result = await this.backendAPI.mockServer.reloadSettings(settings, enabled);
                    if (!result.success) { throw new Error(result.message || 'Could not reload mock routes'); }
                } catch (error) {
                    await this.repository.saveSettings(previous);
                    throw error;
                }
            }
            return settings.enabledCollections.includes(collectionId);
        }));
    }

    /**
     * @param {number} port
     * @returns {Array<string>}
     */
    validatePort(port) {
        const errors = [];
        const portNum = parseInt(port, 10);

        if (isNaN(portNum)) {
            errors.push('Port must be a number');
        } else if (portNum < 1024) {
            errors.push('Port must be 1024 or higher (avoiding system ports)');
        } else if (portNum > 65535) {
            errors.push('Port must be 65535 or lower');
        }

        return errors;
    }

    /**
     * @param {number} delay
     * @returns {Array<string>}
     */
    validateDelay(delay) {
        const errors = [];
        const delayNum = parseInt(delay, 10);

        if (isNaN(delayNum)) {
            errors.push('Delay must be a number');
        } else if (delayNum < 0) {
            errors.push('Delay cannot be negative');
        } else if (delayNum > 30000) {
            errors.push('Delay cannot exceed 30000ms (30 seconds)');
        }

        return errors;
    }

    /**
     * @param {number} statusCode
     * @returns {Array<string>}
     */
    validateStatusCode(statusCode) {
        const errors = [];
        const code = parseInt(statusCode, 10);

        if (isNaN(code)) {
            errors.push('Status code must be a number');
        } else if (code < 100 || code > 599) {
            errors.push('Status code must be between 100 and 599');
        }

        return errors;
    }

    /** @returns {Promise<void>} */
    async _reloadServerSettings() {
        try {
            const status = await this.getStatus();
            if (status.running) {
                await this.backendAPI.mockServer.reloadSettings(await this.repository.getSettings());
            }
        } catch (error) {
            logger.scope('mockServer').warn('Failed to reload mock server settings', error);
        }
    }
}
