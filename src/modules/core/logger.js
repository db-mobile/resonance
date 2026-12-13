/**
 * @fileoverview Renderer logger that forwards entries to the backend log file
 * @module core/logger
 */

const FLOOD_WINDOW_MS = 10000;
const FLOOD_LIMIT = 100;
const FLOOD_NOTICE = 'Too many log entries; dropping the rest of this burst';

let floodWindowStart = 0;
let floodCount = 0;

/**
 * @param {*} value
 * @returns {string}
 */
export function serialiseForLog(value) {
    if (value instanceof Error) {
        const head = `${value.name}: ${value.message}`;
        return value.stack ? `${head}\n${value.stack}` : head;
    }
    if (typeof value === 'string') {
        return value;
    }
    try {
        return JSON.stringify(value) ?? String(value);
    } catch {
        return String(value);
    }
}

/** @returns {'write'|'notice'|'drop'} */
function floodState() {
    const now = Date.now();
    if (now - floodWindowStart > FLOOD_WINDOW_MS) {
        floodWindowStart = now;
        floodCount = 0;
    }
    floodCount += 1;
    if (floodCount <= FLOOD_LIMIT) {
        return 'write';
    }
    return floodCount === FLOOD_LIMIT + 1 ? 'notice' : 'drop';
}

/**
 * @param {'error'|'warn'|'info'|'debug'} level
 * @param {string} scope
 * @param {string} message
 * @param {*} [meta]
 * @returns {void}
 */
function write(level, scope, message, meta) {
    try {
        const extra = meta === undefined ? [] : [meta];
        if (level === 'error') {
            console.error(`[${scope}] ${message}`, ...extra);
        } else if (level === 'warn') {
            console.warn(`[${scope}] ${message}`, ...extra);
        }
        const sink = window.backendAPI?.log;
        if (!sink) {
            return;
        }
        const state = floodState();
        if (state === 'drop') {
            return;
        }
        if (state === 'notice') {
            sink.write('warn', 'logger', FLOOD_NOTICE);
            return;
        }
        const text = meta === undefined ? String(message) : `${message}: ${serialiseForLog(meta)}`;
        sink.write(level, scope, text);
    } catch {
    }
}

/**
 * @typedef {Object} Logger
 * @property {function(string, *=): void} error
 * @property {function(string, *=): void} warn
 * @property {function(string, *=): void} info
 * @property {function(string, *=): void} debug
 * @property {function(string): Logger} scope
 */

/**
 * @param {string} scope
 * @returns {Logger}
 */
export function createLogger(scope) {
    return {
        error: (message, meta) => write('error', scope, message, meta),
        warn: (message, meta) => write('warn', scope, message, meta),
        info: (message, meta) => write('info', scope, message, meta),
        debug: (message, meta) => write('debug', scope, message, meta),
        scope: (name) => createLogger(name)
    };
}

/** @type {Logger} */
export const logger = createLogger('app');
