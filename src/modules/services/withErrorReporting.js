/**
 * @fileoverview Logs service failures and rethrows them for the caller to report
 * @module services/withErrorReporting
 */

import { logger } from '../core/logger.js';

/**
 * @param {string} label
 * @param {function(): Promise<*>} work
 * @returns {Promise<*>}
 */
export async function withErrorReporting(label, work) {
    try {
        return await work();
    } catch (error) {
        logger.scope('services').error(label, error);
        throw error;
    }
}
