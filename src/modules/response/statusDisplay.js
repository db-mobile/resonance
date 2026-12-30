/**
 * @fileoverview Status display utilities for showing request status and response metrics
 * @module response/statusDisplay
 */

import { statusDisplay, responseTimeDisplay, responseSizeDisplay } from '../core/domElements.js';
import { statusCategory } from '../utils/statusCategory.js';
import { formatBytes } from '../utils/formatBytes.js';

const STATUS_CLASSES = ['status-success', 'status-redirect', 'status-client-error', 'status-server-error', 'status-info'];

/**
 * @returns {void}
 */
export function clearHttpStatus() {
    statusDisplay.classList.remove(...STATUS_CLASSES);
    statusDisplay.textContent = '';
    statusDisplay.hidden = true;
}

/**
 * @param {number|null} status
 * @param {string} [statusText='']
 * @returns {void}
 */
export function showHttpStatus(status, statusText = '') {
    if (!status) {
        clearHttpStatus();
        return;
    }
    statusDisplay.classList.remove(...STATUS_CLASSES);
    statusDisplay.textContent = statusText ? `${status} ${statusText}` : String(status);
    statusDisplay.classList.add(`status-${statusCategory(status)}`);
    statusDisplay.hidden = false;
}

/**
 * @param {number|null} timeInMs
 * @returns {void}
 */
export function updateResponseTime(timeInMs) {
    if (timeInMs !== null && timeInMs !== undefined) {
        responseTimeDisplay.textContent = `TTFB: ${timeInMs}ms`;
        responseTimeDisplay.style.display = 'block';
    } else {
        responseTimeDisplay.textContent = '';
        responseTimeDisplay.style.display = 'none';
    }
}

/**
 * @param {number|null} sizeInBytes
 * @returns {void}
 */
export function updateResponseSize(sizeInBytes) {
    if (sizeInBytes !== null && sizeInBytes !== undefined) {
        responseSizeDisplay.textContent = `Size: ${formatBytes(sizeInBytes)}`;
        responseSizeDisplay.style.display = 'block';
    } else {
        responseSizeDisplay.textContent = '';
        responseSizeDisplay.style.display = 'none';
    }
}
