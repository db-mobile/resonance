/**
 * @fileoverview Standard request header names and common values offered as suggestions in the Headers table
 * @module request/httpHeaderCatalog
 */

const MAX_SUGGESTIONS = 8;

const MIME_TYPES = [
    'application/json',
    'application/xml',
    'application/x-www-form-urlencoded',
    'multipart/form-data',
    'text/plain',
    'text/html',
    'text/xml',
    'text/csv',
    'application/octet-stream',
    'application/graphql-response+json',
    'application/problem+json',
    'application/x-ndjson',
    'application/pdf'
];

/** @type {ReadonlyArray<string>} */
export const HEADER_NAMES = Object.freeze([
    'Accept',
    'Accept-Charset',
    'Accept-Encoding',
    'Accept-Language',
    'Access-Control-Request-Headers',
    'Access-Control-Request-Method',
    'Authorization',
    'Cache-Control',
    'Connection',
    'Content-Disposition',
    'Content-Encoding',
    'Content-Language',
    'Content-Length',
    'Content-Type',
    'Cookie',
    'Date',
    'DNT',
    'Expect',
    'Forwarded',
    'From',
    'Host',
    'Idempotency-Key',
    'If-Match',
    'If-Modified-Since',
    'If-None-Match',
    'If-Range',
    'If-Unmodified-Since',
    'Origin',
    'Pragma',
    'Prefer',
    'Proxy-Authorization',
    'Range',
    'Referer',
    'TE',
    'Traceparent',
    'Tracestate',
    'Upgrade',
    'User-Agent',
    'Via',
    'X-Api-Key',
    'X-Correlation-Id',
    'X-CSRF-Token',
    'X-Forwarded-For',
    'X-Forwarded-Host',
    'X-Forwarded-Proto',
    'X-HTTP-Method-Override',
    'X-Request-Id',
    'X-Requested-With'
]);

/** @type {Readonly<Object<string, ReadonlyArray<string>>>} */
export const HEADER_VALUES = Object.freeze({
    'accept': ['*/*', ...MIME_TYPES, 'text/event-stream'],
    'accept-charset': ['utf-8'],
    'accept-encoding': ['gzip, deflate, br', 'gzip, deflate', 'gzip', 'br', 'zstd', 'identity'],
    'accept-language': ['en-US,en;q=0.9', 'en', 'de', '*'],
    'authorization': ['Bearer ', 'Basic ', 'Digest ', 'ApiKey '],
    'cache-control': ['no-cache', 'no-store', 'max-age=0', 'no-transform', 'only-if-cached'],
    'connection': ['keep-alive', 'close'],
    'content-encoding': ['gzip', 'deflate', 'br', 'zstd'],
    'content-type': [...MIME_TYPES, 'application/json; charset=utf-8', 'text/plain; charset=utf-8'],
    'expect': ['100-continue'],
    'pragma': ['no-cache'],
    'prefer': ['return=representation', 'return=minimal', 'respond-async'],
    'x-requested-with': ['XMLHttpRequest']
});

/**
 * @param {ReadonlyArray<string>} candidates
 * @param {string} query
 * @returns {string[]}
 */
function rank(candidates, query) {
    const needle = query.trim().toLowerCase();
    if (!needle) {
        return candidates.slice(0, MAX_SUGGESTIONS);
    }
    const prefix = [];
    const inner = [];
    for (const candidate of candidates) {
        const position = candidate.toLowerCase().indexOf(needle);
        if (position === 0) {
            prefix.push(candidate);
        } else if (position > 0) {
            inner.push(candidate);
        }
    }
    const matches = [...prefix, ...inner].slice(0, MAX_SUGGESTIONS);
    if (matches.length === 1 && matches[0].toLowerCase() === needle) {
        return [];
    }
    return matches;
}

/**
 * @param {string} query
 * @returns {string[]}
 */
export function suggestHeaderNames(query) {
    if (!query || !query.trim()) {
        return [];
    }
    return rank(HEADER_NAMES, query);
}

/**
 * @param {string} name
 * @param {string} query
 * @returns {string[]}
 */
export function suggestHeaderValues(name, query) {
    const values = HEADER_VALUES[(name || '').trim().toLowerCase()];
    return values ? rank(values, query || '') : [];
}
