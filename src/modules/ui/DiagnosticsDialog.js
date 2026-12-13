/**
 * @fileoverview Modal dialog showing the diagnostics report for review, copy and log folder access
 * @module ui/DiagnosticsDialog
 */

import { BaseModal } from './BaseModal.js';
import { toast } from './Toast.js';
import { translate } from '../utils/translate.js';
import { flashButtonFeedback } from '../utils/buttonFeedback.js';

/**
 * @param {*} error
 * @returns {string}
 */
function errorText(error) {
    return typeof error === 'string' ? error : (error?.message || String(error));
}

/** @augments */
export class DiagnosticsDialog extends BaseModal {
    /** @param {Object} backendAPI */
    constructor(backendAPI) {
        super();
        this.backendAPI = backendAPI;
    }

    /** @returns {Promise<void>} */
    async show() {
        if (this.dialog) {
            return;
        }
        const dialog = this.mount({
            overlayClass: 'diagnostics-dialog-overlay',
            dialogClass: 'diagnostics-dialog modal-dialog modal-dialog--xl modal-dialog--tall',
            templatePath: './src/templates/settings/diagnosticsDialog.html',
            templateId: 'tpl-diagnostics-dialog',
            header: { title: 'Diagnostics', titleKey: 'diagnostics.title', closeId: 'diagnostics-close-btn' }
        });

        const output = dialog.querySelector('[data-role="diagnostics-report"]');
        const copyBtn = dialog.querySelector('[data-role="diagnostics-copy"]');
        const openBtn = dialog.querySelector('[data-role="diagnostics-open-log-dir"]');

        copyBtn.disabled = true;
        output.textContent = translate('diagnostics.loading', 'Collecting…');

        copyBtn.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(output.textContent);
                flashButtonFeedback(copyBtn, {
                    title: translate('diagnostics.copied', 'Report copied'),
                    stateClass: 'is-copied',
                    icon: { from: 'icon-copy', to: 'icon-check' }
                });
            } catch {
                toast.error(translate('diagnostics.copy_failed', 'Failed to copy to clipboard'));
            }
        });

        openBtn.addEventListener('click', async () => {
            try {
                await this.backendAPI.diagnostics.openLogDir();
            } catch (error) {
                toast.error(translate('diagnostics.open_failed', 'Could not open the log folder: {{error}}', { error: errorText(error) }));
            }
        });

        try {
            const report = await this.backendAPI.diagnostics.report();
            if (this.dialog !== dialog) {
                return;
            }
            output.textContent = report;
            copyBtn.disabled = false;
        } catch (error) {
            if (this.dialog === dialog) {
                output.textContent = translate('diagnostics.load_failed', 'Could not build the report: {{error}}', { error: errorText(error) });
            }
        }
    }
}
