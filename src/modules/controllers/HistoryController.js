/**
 * @fileoverview Controller for coordinating request history operations between UI and services
 * @module controllers/HistoryController
 */

import { logger } from '../core/logger.js';
import { reportActionFailure } from '../core/errorReporting.js';

export class HistoryController {
    /**
     * @param {Object} deps
     * @param {Object} deps.service
     * @param {Object} deps.renderer
     * @param {(historyEntry: Object) => (Promise<void>|void)} deps.openEntry
     */
    constructor({ service, renderer, openEntry }) {
        this.service = service;
        this.renderer = renderer;
        this.openEntry = openEntry;
    }

    /** @returns {Promise<void>} */
    async init() {
        await this.renderer.init();
    }

    /**
     * @param {Object} requestConfig
     * @param {Object} result
     * @param {Object|null} [currentEndpoint=null]
     * @param {string} [environmentName=null]
     * @param {Object} [sensitive={}]
     * @returns {Promise<void>}
     */
    async addHistoryEntry(requestConfig, result, currentEndpoint = null, environmentName = null, sensitive = {}) {
        try {
            await this.service.createHistoryEntry(requestConfig, result, currentEndpoint, environmentName, sensitive);
            await this.renderer.refresh();
        } catch (error) {
            logger.scope('history').warn('Failed to record a history entry', error);
        }
    }

    /**
     * @param {Object} historyEntry
     * @param {Object} historyEntry.request
     * @returns {Promise<void>}
     */
    async handleHistorySelect(historyEntry) {
        try {
            await this.openEntry(historyEntry);
        } catch (error) {
            reportActionFailure('history', 'Failed to open a history entry', error);
        }
    }
}
