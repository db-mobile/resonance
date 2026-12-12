/**
 * @fileoverview Controller for coordinating environment operations between UI and services
 * @module controllers/EnvironmentController
 */

import { logger } from '../core/logger.js';


export class EnvironmentController {
    /**
     * @param {EnvironmentService} environmentService
     * @param {EnvironmentManager} environmentManager
     * @param {EnvironmentSelector} environmentSelector
     */
    constructor(environmentService, environmentManager, environmentSelector) {
        this.service = environmentService;
        this.manager = environmentManager;
        this.selector = environmentSelector;
    }

    /** @returns {Promise<void>} */
    async initialize() {
        this.service.addChangeListener((event) => {
            this.handleEnvironmentChange(event);
        });

        await this.loadActiveEnvironment();
    }

    /** @returns {Promise<void>} */
    async loadActiveEnvironment() {
        try {
            const activeEnvironment = await this.service.getActiveEnvironment();
            if (activeEnvironment) {
                this.selector.setActiveEnvironment(activeEnvironment);
            }
        } catch (error) {
            logger.scope('environments').warn('Failed to load the active environment', error);
        }
    }

    /**
     * @param {Object} event
     * @param {string} event.type
     * @returns {void}
     */
    handleEnvironmentChange(event) {
        switch (event.type) {
            case 'environment-switched':
                this.onEnvironmentSwitched();
                break;
            case 'environment-created':
            case 'environment-updated':
            case 'environment-deleted':
            case 'environments-imported':
                this.onEnvironmentsChanged();
                break;
        }
    }

    /** @returns {Promise<void>} */
    async onEnvironmentSwitched() {
        try {
            this.service.invalidateCache();
            const environment = await this.service.getActiveEnvironment();
            if (environment) {
                this.selector.setActiveEnvironment(environment);
            }
        } catch (error) {
            logger.scope('environments').warn('Failed to apply the environment switch', error);
        }
    }

    /** @returns {Promise<void>} */
    async onEnvironmentsChanged() {
        try {
            this.service.invalidateCache();
            const activeEnvironment = await this.service.getActiveEnvironment();
            if (activeEnvironment) {
                this.selector.setActiveEnvironment(activeEnvironment);
            }
            await this.selector.refresh();
        } catch (error) {
            logger.scope('environments').warn('Failed to refresh environments', error);
        }
    }

    /**
     * @param {string} environmentId
     * @returns {Promise<boolean>}
     */
    async switchEnvironment(environmentId) {
        try {
            await this.service.switchEnvironment(environmentId);
            return true;
        } catch (error) {
            return false;
        }
    }

    /** @returns {Promise<void>} */
    async openEnvironmentManager() {
        try {
            await this.manager.show();
            await this.onEnvironmentsChanged();
        } catch (error) {
            logger.scope('environments').warn('Environment manager failed', error);
        }
    }

    /**
     * @param {Object} environment
     * @param {string} environment.name
     * @param {Object} environment.variables
     * @param {string[]} [environment.secretKeys]
     * @returns {Promise<Object>}
     */
    async handleImportEnvironment(environment) {
        const created = await this.service.importEnvironment(environment);
        await this.onEnvironmentsChanged();
        return created;
    }
}
