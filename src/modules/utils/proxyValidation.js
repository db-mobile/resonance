/** @fileoverview Range and type checks shared by the proxy service and repository */

const SCHEME_PREFIX = /^(https?|socks[45]?):\/\//;
const IPV4_PATTERN = /^(\d{1,3}\.){3}\d{1,3}$/;
const HOSTNAME_PATTERN = /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

/** @type {ReadonlyArray<string>} */
const VALID_PROXY_TYPES = Object.freeze(['http', 'https', 'socks4', 'socks5']);

/**
 * @param {string} type
 * @returns {boolean}
 */
export function isValidProxyType(type) {
    return VALID_PROXY_TYPES.includes(type);
}

/**
 * @param {number|string} port
 * @returns {boolean}
 */
export function isValidPort(port) {
    const portNum = parseInt(port, 10);
    return !isNaN(portNum) && portNum >= 1 && portNum <= 65535;
}

/**
 * @param {number|string} timeout
 * @returns {boolean}
 */
export function isValidTimeout(timeout) {
    const timeoutNum = parseInt(timeout, 10);
    return !isNaN(timeoutNum) && timeoutNum >= 0 && timeoutNum <= 300000;
}

/**
 * @param {string} host
 * @returns {string}
 */
export function stripProxyScheme(host) {
    return host.replace(SCHEME_PREFIX, '');
}

/**
 * @param {*} host
 * @returns {boolean}
 */
export function isValidHost(host) {
    if (!host || typeof host !== 'string') {
        return false;
    }
    const trimmed = host.trim();
    if (trimmed.length === 0) {
        return false;
    }
    const cleanHost = stripProxyScheme(trimmed);
    return IPV4_PATTERN.test(cleanHost) || HOSTNAME_PATTERN.test(cleanHost);
}
