/** @fileoverview Human-readable byte sizes shared by the status bar and saved examples */

const UNITS = ['B', 'KB', 'MB', 'GB'];

/**
 * @param {number|null|undefined} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
    if (bytes === 0) {
        return '0 B';
    }
    if (!bytes) {
        return '';
    }
    const index = Math.min(UNITS.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${parseFloat((bytes / Math.pow(1024, index)).toFixed(2))} ${UNITS[index]}`;
}
