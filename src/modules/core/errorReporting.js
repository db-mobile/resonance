/**
 * @fileoverview Central failure reporting: log file entry, optional throttled user notice, global handlers
 * @module core/errorReporting
 */

import { logger } from './logger.js';
import { translate } from '../utils/translate.js';

const NOTIFY_THROTTLE_MS = 30000;
const IGNORED_WINDOW_ERRORS = /^ResizeObserver loop/;

/** @type {(function(string): void)|null} */
let notifier = null;

/** @type {Map<string, number>} */
const lastNotified = new Map();

/** @param {(function(string): void)|null} value */
export function setErrorNotifier(value) {
    notifier = value;
    lastNotified.clear();
}

/**
 * @param {string} scope
 * @param {string} message
 * @param {*} error
 * @param {Object} [options]
 * @param {string} [options.notify]
 * @param {string} [options.key]
 * @returns {void}
 */
export function reportError(scope, message, error, { notify, key = scope } = {}) {
    logger.scope(scope).error(message, error);
    if (!notify || !notifier) {
        return;
    }
    const now = Date.now();
    const last = lastNotified.get(key);
    if (last !== undefined && now - last < NOTIFY_THROTTLE_MS) {
        return;
    }
    lastNotified.set(key, now);
    try {
        notifier(notify);
    } catch {
    }
}

/**
 * @param {EventTarget} [target]
 * @returns {void}
 */
export function installGlobalErrorHandlers(target = window) {
    const log = logger.scope('window');
    target.addEventListener('error', (event) => {
        if (IGNORED_WINDOW_ERRORS.test(event.message || '')) {
            return;
        }
        log.error(event.message || 'Uncaught error', event.error ?? `${event.filename || 'unknown'}:${event.lineno || 0}`);
    });
    target.addEventListener('unhandledrejection', (event) => {
        log.error('Unhandled promise rejection', event.reason);
    });
}

/**
 * @param {string} scope
 * @param {string} message
 * @param {*} error
 * @returns {void}
 */
export function reportSaveFailure(scope, message, error) {
    reportError(scope, message, error, {
        notify: translate('errors.save_failed', 'Could not save your changes. Details were written to the log.'),
        key: `${scope}:save`
    });
}

/**
 * @param {string} scope
 * @param {string} message
 * @param {*} error
 * @returns {void}
 */
export function reportActionFailure(scope, message, error) {
    reportError(scope, message, error, {
        notify: translate('errors.action_failed', 'That action failed. Details were written to the log.'),
        key: `${scope}:${message}`
    });
}
