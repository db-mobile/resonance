/**
 * @fileoverview Per-request editor modal for the Collection Runner: edits the
 * @module ui/runner/RequestEditorModal
 */

import { templateLoader } from '../../core/templateLoader.js';
import { ScriptEditor } from '../../editors/scriptEditor.bundle.js';
import { JSONEditor } from '../../editors/jsonEditor.bundle.js';
import { BaseModal } from '../BaseModal.js';
import { endpointDefaults, effectiveOverrides, stripUnchangedOverrides } from './requestOverrides.js';
import { translate, translateUI } from '../../utils/translate.js';
import { logger } from '../../core/logger.js';

const TEMPLATE_PATH = './src/templates/runner/runnerPanel.html';

export class RequestEditorModal extends BaseModal {
    constructor() {
        super();
        this.modal = null;
        this.scriptEditor = null;
        this.bodyEditor = null;
        this.request = null;
        this.defaults = null;
        this._opening = false;
        this._onSave = null;
        this._keyHandler = null;
    }

    /**
     * @param {Object} request
     * @param {Object} [callbacks]
     * @param {() => void} [callbacks.onSave]
     * @param {(collectionId: string, endpointId: string) => Promise<Object>} [callbacks.resolveDefaults]
     * @returns {Promise<void>}
     */
    async open(request, { onSave, resolveDefaults } = {}) {
        if (this.modal || this._opening) {
            return;
        }

        let config = null;
        this._opening = true;
        try {
            config = await resolveDefaults?.(request.collectionId, request.endpointId);
        } catch (error) {
            logger.scope('runner').warn('Failed to resolve request defaults', error);
        } finally {
            this._opening = false;
        }

        this.request = request;
        this._onSave = onSave || null;
        this.defaults = endpointDefaults(config);
        const overrides = effectiveOverrides(request.overrides, this.defaults);

        this.modal = this.mount({
            overlayClass: 'runner-script-modal-overlay',
            dialogClass: 'runner-request-editor-dialog modal-dialog modal-dialog--xl modal-dialog--tall',
            templatePath: TEMPLATE_PATH,
            templateId: 'tpl-runner-script-modal',
            closeOnOverlayClick: false
        });

        const methodEl = this.modal.querySelector('[data-role="script-method"]');
        const pathEl = this.modal.querySelector('[data-role="script-path"]');
        if (methodEl) {
            methodEl.textContent = request.method;
            methodEl.dataset.method = request.method;
        }
        if (pathEl) {
            pathEl.textContent = request.path;
        }

        this._renderKvList(this.modal.querySelector('[data-role="path-params-list"]'), overrides.pathParams);
        this._renderKvList(this.modal.querySelector('[data-role="query-params-list"]'), overrides.queryParams);
        this._renderKvList(this.modal.querySelector('[data-role="headers-list"]'), overrides.headers);

        const bodyContainer = this.modal.querySelector('[data-role="override-body-container"]');
        if (bodyContainer) {
            this.bodyEditor = new JSONEditor(bodyContainer);
            this.bodyEditor.setContent(overrides.body || '');
        }

        const editorContainer = this.modal.querySelector('[data-role="script-editor-container"]');
        if (editorContainer) {
            this.scriptEditor = new ScriptEditor(editorContainer);
            this.scriptEditor.setContent(request.postResponseScript || '');
        }

        this._attachEventListeners();

        translateUI(this.modal);
    }

    /** @returns {void} */
    onDismiss() {
        this.close(false);
    }

    /** @param {boolean} save */
    close(save) {
        if (save && this.request) {
            const { request } = this;
            const edited = effectiveOverrides(request.overrides, this.defaults);

            edited.pathParams = this._collectKvList(this.modal?.querySelector('[data-role="path-params-list"]'));
            edited.queryParams = this._collectKvList(this.modal?.querySelector('[data-role="query-params-list"]'));
            edited.headers = this._collectKvList(this.modal?.querySelector('[data-role="headers-list"]'));
            if (this.bodyEditor) {
                edited.body = this.bodyEditor.getContent();
            }
            request.overrides = stripUnchangedOverrides(edited, this.defaults);

            request.postResponseScript = this.scriptEditor
                ? this.scriptEditor.getContent()
                : (request.postResponseScript || '');

            this._onSave?.();
        }

        if (this._keyHandler) {
            this.modal?.removeEventListener('keydown', this._keyHandler);
            this._keyHandler = null;
        }

        if (this.bodyEditor) {
            this.bodyEditor.destroy();
            this.bodyEditor = null;
        }

        if (this.scriptEditor) {
            this.scriptEditor.destroy();
            this.scriptEditor = null;
        }

        this.destroy();
        this.modal = null;

        this.request = null;
        this.defaults = null;
        this._onSave = null;
    }

    /**
     * @param {HTMLElement} container
     * @param {Array<Object>} rows
     */
    _renderKvList(container, rows) {
        if (!container) {return;}
        container.innerHTML = '';
        (rows || []).forEach(row => this._addKvRow(container, row.key, row.value));
    }

    /**
     * @param {HTMLElement} container
     * @param {string} [key]
     * @param {string} [value]
     */
    _addKvRow(container, key = '', value = '') {
        if (!container) {return;}

        const fragment = templateLoader.cloneSync(TEMPLATE_PATH, 'tpl-runner-kv-row');
        const row = fragment.firstElementChild;

        const keyInput = row.querySelector('[data-role="kv-key"]');
        const valueInput = row.querySelector('[data-role="kv-value"]');
        if (keyInput) {
            keyInput.value = key;
            keyInput.placeholder = translate('runner.key', 'Key');
        }
        if (valueInput) {
            valueInput.value = value;
            valueInput.placeholder = translate('runner.value', 'Value');
        }

        row.querySelector('[data-action="remove-kv"]')?.addEventListener('click', () => {
            row.remove();
        });

        container.appendChild(row);
    }

    /**
     * @param {HTMLElement} container
     * @returns {Array<Object>}
     */
    _collectKvList(container) {
        if (!container) {return [];}
        return Array.from(container.querySelectorAll('.key-value-row'))
            .map(row => ({
                key: row.querySelector('[data-role="kv-key"]')?.value.trim() || '',
                value: row.querySelector('[data-role="kv-value"]')?.value || ''
            }))
            .filter(row => row.key);
    }

    /** @param {string} tabName */
    _switchTab(tabName) {
        if (!this.modal) {return;}

        this.modal.querySelectorAll('.runner-editor-tab').forEach(tab => {
            tab.classList.toggle('is-active', tab.dataset.editTab === tabName);
        });
        this.modal.querySelectorAll('.runner-editor-tab-content').forEach(content => {
            content.classList.toggle('is-active', content.dataset.editContent === tabName);
        });
    }

    _attachEventListeners() {
        if (!this.modal) {return;}

        this.modal.querySelector('[data-action="close"]')?.addEventListener('click', () => {
            this.close(false);
        });

        this.modal.querySelector('[data-action="cancel"]')?.addEventListener('click', () => {
            this.close(false);
        });

        this.modal.querySelector('[data-action="save"]')?.addEventListener('click', () => {
            this.close(true);
        });

        this.modal.querySelectorAll('.runner-editor-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                this._switchTab(tab.dataset.editTab);
            });
        });

        this.modal.querySelector('[data-action="add-path-param"]')?.addEventListener('click', () => {
            this._addKvRow(this.modal.querySelector('[data-role="path-params-list"]'));
        });
        this.modal.querySelector('[data-action="add-query-param"]')?.addEventListener('click', () => {
            this._addKvRow(this.modal.querySelector('[data-role="query-params-list"]'));
        });
        this.modal.querySelector('[data-action="add-header"]')?.addEventListener('click', () => {
            this._addKvRow(this.modal.querySelector('[data-role="headers-list"]'));
        });

        this._keyHandler = (e) => {
            if (e.key === 's' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                this.close(true);
            }
        };
        this.modal.addEventListener('keydown', this._keyHandler);
    }
}
