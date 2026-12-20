/**
 * @fileoverview Turns a cURL command pasted into the URL bar into a parsed request
 * @module request/curlPaste
 */

import { CurlParser } from './CurlParser.js';

const CURL_COMMAND_PATTERN = /^\s*curl(\.exe)?\s/i;

/**
 * @param {string} text
 * @returns {boolean}
 */
export function isCurlCommand(text) {
    return typeof text === 'string' && CURL_COMMAND_PATTERN.test(text);
}

/**
 * @param {HTMLInputElement|null} urlInput
 * @param {Object} callbacks
 * @param {function(Object): void} callbacks.onRequest
 * @param {function(Error): void} [callbacks.onError]
 * @returns {void}
 */
export function initCurlPaste(urlInput, { onRequest, onError = null }) {
    if (!urlInput) {
        return;
    }
    urlInput.addEventListener('paste', (event) => {
        const text = event.clipboardData?.getData('text') ?? '';
        if (!isCurlCommand(text)) {
            return;
        }
        event.preventDefault();
        let parsed;
        try {
            parsed = CurlParser.parse(text);
        } catch (error) {
            onError?.(error);
            return;
        }
        onRequest(parsed);
    });
}
