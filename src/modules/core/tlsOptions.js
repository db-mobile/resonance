import { app } from './appContext.js';
import { getSettings } from '../state/settingsCache.js';
import { logger } from './logger.js';

/**
 * @param {string} url
 * @returns {Promise<{verifySsl: boolean, clientCert?: object}>}
 */
export async function resolveTlsOptions(url) {
    let verifySsl = true;
    try {
        const settings = await getSettings();
        verifySsl = settings?.verifySsl !== false;
    } catch (error) {
        logger.scope('tls').warn('Failed to read TLS settings', error);
    }

    const tls = { verifySsl };
    try {
        const clientCert = app.certificateController?.getForHost(new URL(url).host);
        if (clientCert) {
            tls.clientCert = clientCert;
        }
    } catch (_e) {
    }
    return tls;
}
