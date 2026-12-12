/**
 * @fileoverview Reports service failures through the status display and rethrows them
 * @module services/withErrorReporting
 */

import { logger } from '../core/logger.js';

/**
 * @param {IStatusDisplay} statusDisplay
 * @param {string} label
 * @param {function(): Promise<*>} work
 * @returns {Promise<*>}
 */
export async function withErrorReporting(statusDisplay, label, work) {
    try {
        return await work();
    } catch (error) {
        logger.scope('services').error(label, error);
        statusDisplay.update(`${label}: ${error.message}`, null);
        throw error;
    }
}
