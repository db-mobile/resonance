/**
 * @fileoverview Cookie manager dialog UI
 * @module ui/CookieManagerDialog
 */

import { app } from '../core/appContext.js';
import { applyEnvButtonColor, createEnvDropdownItem, positionEnvDropdown } from './envDropdown.js';
import { toast } from './Toast.js';
import { pushEscapeHandler } from './modalEscape.js';
import { BaseModal } from './BaseModal.js';
import { ConfirmDialog } from './ConfirmDialog.js';
import { updateSetting } from '../state/settingsCache.js';
import { translate } from '../utils/translate.js';

export class CookieManagerDialog extends BaseModal {
    /**
     * @param {Object} deps
     * @param {Object} deps.cookieJarService
     * @param {Object} deps.environmentService
     * @param {Object} deps.backendAPI
     */
    constructor({ cookieJarService, environmentService, backendAPI }) {
        super();
        this.service = cookieJarService;
        this.environmentService = environmentService;
        this.backendAPI = backendAPI;
        this.resolve = null;
        this.releaseEscape = null;
        this._allCookies = [];
        this._environments = [];
        this._environmentId = 'default';
        this._environmentName = null;
        this._envDropdownOpen = false;
        this._editorOpen = false;
        this._editorOriginalId = null;
    }

    show(environmentId, environmentName) {
        this._environmentId = environmentId || 'default';
        this._environmentName = environmentName || null;
        return new Promise((resolve) => {
            this.resolve = resolve;
            this._createDialog();
        });
    }

    async _createDialog() {
        const content = this.mount({
            overlayClass: 'cookie-manager-overlay',
            dialogClass: 'cookie-manager-dialog modal-dialog modal-dialog--2xl modal-dialog--tall',
            templatePath: './src/templates/cookies/cookieManager.html',
            templateId: 'tpl-cookie-manager',
            header: { title: 'Cookie Jar', titleKey: 'cookies.title', closeId: 'cookie-manager-close-btn' },
            closeOnEscape: false,
            closeOnOverlayClick: false
        });

        app.i18n?.updateUI?.(content);

        this._setupListeners(content);

        try {
            await this._populateEnvironments(content);
            if (!this.dialog) { return; }
            await this._loadToggleState(content);
            if (!this.dialog) { return; }
            await this._loadCookies();
        } catch (error) {
            if (!this.dialog) { return; }
            toast.error(translate('cookies.load_failed', 'Failed to load cookies: {{message}}', {
                message: typeof error === 'string' ? error : error.message
            }));
        }
    }

    async _populateEnvironments(content) {
        const button = content.querySelector('#cookie-manager-env-btn');
        if (!button) { return; }

        try {
            this._environments = await this.environmentService.getAllEnvironments() || [];
        } catch (_e) {
            this._environments = [];
        }

        if (this._environments.length === 0) {
            button.disabled = true;
            this._updateEnvButton(content, this._environmentName || 'No Environment', null);
            return;
        }

        let selected = this._environments.find(env => env.id === this._environmentId);
        if (!selected) {
            selected = this._environments.find(env => env.name === 'Default') || this._environments[0];
        }
        this._environmentId = selected.id;
        this._environmentName = selected.name;
        this._updateEnvButton(content, selected.name, selected.color || null);
    }

    _updateEnvButton(content, name, color) {
        const nameEl = content.querySelector('#cookie-manager-env-name');
        if (nameEl) { nameEl.textContent = name; }
        applyEnvButtonColor(
            content.querySelector('#cookie-manager-env-btn'),
            content.querySelector('[data-role="active-indicator"]'),
            color
        );
    }

    _openEnvDropdown(content) {
        const dropdown = content.querySelector('#cookie-manager-env-dropdown');
        const button = content.querySelector('#cookie-manager-env-btn');
        if (!dropdown || !button || button.disabled) { return; }

        dropdown.innerHTML = '';

        for (const env of this._environments) {
            const item = createEnvDropdownItem(env, env.id === this._environmentId);

            item.addEventListener('click', async (e) => {
                e.stopPropagation();
                this._closeEnvDropdown(content);
                if (env.id !== this._environmentId) {
                    await this._selectEnvironment(content, env);
                }
            });

            dropdown.appendChild(item);
        }

        dropdown.classList.remove('is-hidden');
        this._envDropdownOpen = true;
        this._positionEnvDropdown(content);
    }

    _closeEnvDropdown(content) {
        const dropdown = content.querySelector('#cookie-manager-env-dropdown');
        if (dropdown) { dropdown.classList.add('is-hidden'); }
        this._envDropdownOpen = false;
    }

    _positionEnvDropdown(content) {
        const dropdown = content.querySelector('#cookie-manager-env-dropdown');
        const button = content.querySelector('#cookie-manager-env-btn');
        if (!dropdown || !button) { return; }
        positionEnvDropdown(dropdown, button);
    }

    async _selectEnvironment(content, env) {
        this._environmentId = env.id;
        this._environmentName = env.name;
        this._updateEnvButton(content, env.name, env.color || null);
        await this._reloadAndFilter(content);
    }

    /**
     * @param {Element} content
     * @param {boolean} [trimSearch=true]
     * @returns {Promise<void>}
     */
    async _reloadAndFilter(content, trimSearch = true) {
        await this._loadCookies();
        const search = content.querySelector('#cookie-manager-search');
        const term = trimSearch ? search?.value.trim() : search?.value;
        if (search && term) { this._applySearch(term); }
    }

    async _loadToggleState(content) {
        const toggle = content.querySelector('#cookie-manager-enabled-toggle');
        if (!toggle) { return; }
        try {
            const settings = await this.backendAPI.settings.get();
            toggle.checked = settings.cookieJarEnabled !== false;
        } catch (_e) {
            toggle.checked = true;
        }
    }

    async _loadCookies() {
        const cookies = await this.service.getAll(this._environmentId);
        if (!this.dialog) { return; }
        this._allCookies = cookies;
        this._render(this._allCookies);
    }

    _render(cookies) {
        const content = this.dialog;
        const tbody = content.querySelector('#cookie-manager-tbody');
        const empty = content.querySelector('#cookie-manager-empty');

        tbody.innerHTML = '';

        const isEmpty = !cookies || cookies.length === 0;
        empty.classList.toggle('is-hidden', !isEmpty);
        if (isEmpty) {
            return;
        }

        const sorted = [...cookies].sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name));

        for (const cookie of sorted) {
            const tr = document.createElement('tr');

            const domainTd = document.createElement('td');
            domainTd.className = 'cookie-name';
            domainTd.textContent = cookie.domain;
            tr.appendChild(domainTd);

            const nameTd = document.createElement('td');
            nameTd.textContent = cookie.name;
            tr.appendChild(nameTd);

            const valueTd = document.createElement('td');
            valueTd.className = 'cookie-value';
            valueTd.textContent = cookie.httpOnly ? '••••••' : cookie.value;
            valueTd.title = cookie.httpOnly ? 'HttpOnly — value hidden' : cookie.value;
            tr.appendChild(valueTd);

            const pathTd = document.createElement('td');
            pathTd.textContent = cookie.path || '/';
            tr.appendChild(pathTd);

            const expiresTd = document.createElement('td');
            if (cookie.expires === null) {
                expiresTd.textContent = translate('cookies.session', 'Session');
            } else {
                expiresTd.textContent = new Date(cookie.expires).toLocaleString();
            }
            tr.appendChild(expiresTd);

            const flagsTd = document.createElement('td');
            const flags = [];
            if (cookie.httpOnly) { flags.push('HttpOnly'); }
            if (cookie.secure) { flags.push('Secure'); }
            if (cookie.sameSite) { flags.push(`SameSite=${cookie.sameSite}`); }
            flagsTd.textContent = flags.join(', ') || '-';
            tr.appendChild(flagsTd);

            const actionTd = document.createElement('td');
            actionTd.className = 'cookie-actions';

            const editBtn = document.createElement('button');
            editBtn.className = 'btn-xs btn-outline';
            editBtn.textContent = translate('cookies.edit', 'Edit');
            editBtn.addEventListener('click', () => {
                this._openEditor(content, cookie);
            });
            actionTd.appendChild(editBtn);

            const deleteBtn = document.createElement('button');
            deleteBtn.className = 'btn-xs btn-outline';
            deleteBtn.textContent = translate('cookies.delete', 'Delete');
            deleteBtn.addEventListener('click', async () => {
                await this.service.delete(cookie.id);
                await this._reloadAndFilter(content, false);
            });
            actionTd.appendChild(deleteBtn);
            tr.appendChild(actionTd);

            tbody.appendChild(tr);
        }
    }

    _applySearch(term) {
        const lower = term.toLowerCase();
        const filtered = this._allCookies.filter(c =>
            c.domain.toLowerCase().includes(lower) ||
            c.name.toLowerCase().includes(lower) ||
            (!c.httpOnly && c.value.toLowerCase().includes(lower))
        );
        this._render(filtered);
    }

    /**
     * @param {number} ms
     * @returns {string}
     */
    _formatExpires(ms) {
        const date = new Date(ms);
        const pad = (n) => String(n).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} `
            + `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }

    /**
     * @param {string} raw
     * @returns {number|null}
     */
    _parseExpires(raw) {
        const text = (raw || '').trim();
        if (!text) {
            return null;
        }
        let candidate = text.replace(' ', 'T');
        if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
            candidate += 'T00:00';
        }
        const parsed = Date.parse(candidate);
        return isNaN(parsed) ? Date.parse(text) : parsed;
    }

    /**
     * @param {Element} content
     * @param {Object|null} cookie
     */
    _openEditor(content, cookie = null) {
        const editor = content.querySelector('#cookie-editor');
        const title = content.querySelector('#cookie-editor-title');
        const error = content.querySelector('#cookie-editor-error');

        this._editorOriginalId = cookie?.id || null;
        title.textContent = cookie
            ? translate('cookies.editor_title_edit', 'Edit Cookie')
            : translate('cookies.editor_title_add', 'Add Cookie');

        content.querySelector('#cookie-editor-name').value = cookie?.name || '';
        content.querySelector('#cookie-editor-value').value = cookie?.value || '';
        content.querySelector('#cookie-editor-domain').value = cookie?.domain || '';
        content.querySelector('#cookie-editor-path').value = cookie?.path || '/';
        content.querySelector('#cookie-editor-expires').value =
            cookie?.expires ? this._formatExpires(cookie.expires) : '';
        content.querySelector('#cookie-editor-samesite').value = cookie?.sameSite || '';
        content.querySelector('#cookie-editor-secure').checked = Boolean(cookie?.secure);
        content.querySelector('#cookie-editor-httponly').checked = Boolean(cookie?.httpOnly);

        error.classList.add('is-hidden');
        error.textContent = '';
        editor.classList.remove('is-hidden');
        this._editorOpen = true;
        content.querySelector('#cookie-editor-name').focus();
    }

    _closeEditor(content) {
        content.querySelector('#cookie-editor-expires')?.blur();
        const editor = content.querySelector('#cookie-editor');
        if (editor) { editor.classList.add('is-hidden'); }
        this._editorOpen = false;
        this._editorOriginalId = null;
    }

    /**
     * @param {string} code
     * @returns {string}
     */
    _validationMessage(code) {
        const fallbacks = {
            name_required: 'Cookie name is required',
            name_invalid: 'Cookie name must not contain spaces, ";", "=", or control characters',
            value_invalid: 'Cookie value must not contain ";" or control characters',
            domain_invalid: 'A valid domain is required',
            path_invalid: 'Path must start with "/"',
            expires_invalid: 'Expires must be a valid date or empty for a session cookie'
        };
        return translate(`cookies.error_${code}`, fallbacks[code] || code);
    }

    _readEditor(content) {
        const expiresRaw = content.querySelector('#cookie-editor-expires').value;
        return {
            name: content.querySelector('#cookie-editor-name').value.trim(),
            value: content.querySelector('#cookie-editor-value').value,
            domain: content.querySelector('#cookie-editor-domain').value.trim(),
            path: content.querySelector('#cookie-editor-path').value.trim() || '/',
            expires: this._parseExpires(expiresRaw),
            sameSite: content.querySelector('#cookie-editor-samesite').value || null,
            secure: content.querySelector('#cookie-editor-secure').checked,
            httpOnly: content.querySelector('#cookie-editor-httponly').checked
        };
    }

    async _saveEditor(content) {
        const error = content.querySelector('#cookie-editor-error');
        const cookie = this._readEditor(content);

        const code = this.service.validateCookie(cookie);
        if (code) {
            error.textContent = this._validationMessage(code);
            error.classList.remove('is-hidden');
            return;
        }

        await this.service.putCookie(cookie, this._environmentId, this._editorOriginalId);
        this._closeEditor(content);
        await this._reloadAndFilter(content);
    }

    async _exportCookies() {
        const cookies = await this.service.getAll(this._environmentId);
        if (cookies.length === 0) {
            toast.info(translate('cookies.export_empty', 'No cookies to export for this environment'));
            return;
        }
        const content = JSON.stringify(
            { format: 'resonance-cookie-jar', version: 1, cookies },
            null,
            2
        );
        const safeName = (this._environmentName || this._environmentId).replace(/[^a-zA-Z0-9]/g, '_');
        const result = await this.backendAPI.environments.saveJsonExport(`cookies_${safeName}.json`, content);
        if (result?.success) {
            toast.success(translate('cookies.export_success', 'Cookies exported'));
        }
    }

    async _importCookies() {
        let doc;
        try {
            doc = await this.backendAPI.cookies.importCookieFile();
        } catch (error) {
            toast.error(typeof error === 'string' ? error : error.message);
            return;
        }
        if (!doc) { return; }

        if (doc.format !== 'resonance-cookie-jar' || !Array.isArray(doc.cookies)) {
            toast.error(translate(
                'cookies.import_invalid',
                'Not a Resonance cookie export (expected { "format": "resonance-cookie-jar", "cookies": [...] })'
            ));
            return;
        }

        let imported = 0;
        let skipped = 0;
        for (const entry of doc.cookies) {
            const cookie = {
                name: entry?.name,
                value: entry?.value ?? '',
                domain: entry?.domain,
                path: entry?.path || '/',
                expires: entry?.expires ?? null,
                sameSite: entry?.sameSite || null,
                secure: Boolean(entry?.secure),
                httpOnly: Boolean(entry?.httpOnly),
                hostOnly: Boolean(entry?.hostOnly)
            };
            if (this.service.validateCookie(cookie)) {
                skipped += 1;
                continue;
            }
            await this.service.putCookie(cookie, this._environmentId);
            imported += 1;
        }

        await this._loadCookies();
        const summary = skipped > 0
            ? `${translate('cookies.import_success', 'Cookies imported')}: ${imported} (${skipped} ${translate('cookies.import_skipped', 'skipped')})`
            : `${translate('cookies.import_success', 'Cookies imported')}: ${imported}`;
        toast.success(summary);
    }

    _setupListeners(content) {
        content.querySelector('#cookie-manager-enabled-toggle')?.addEventListener('change', async (e) => {
            await updateSetting('cookieJarEnabled', e.target.checked);
        });

        content.querySelector('#cookie-manager-env-btn')?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (this._envDropdownOpen) { this._closeEnvDropdown(content); }
            else { this._openEnvDropdown(content); }
        });

        const clearSessionBtn = content.querySelector('#cookie-manager-clear-session-btn');
        const clearAllBtn = content.querySelector('#cookie-manager-clear-all-btn');
        const searchInput = content.querySelector('#cookie-manager-search');

        const close = () => this._close();

        this.overlay.addEventListener('click', (e) => {
            if (e.target === this.overlay) { close(); return; }
            const selector = content.querySelector('.cookie-manager-env-selector');
            if (this._envDropdownOpen && selector && !selector.contains(e.target)) {
                this._closeEnvDropdown(content);
            }
        });

        this.releaseEscape = pushEscapeHandler(() => {
            if (this._envDropdownOpen) {
                this._closeEnvDropdown(content);
                return;
            }
            if (this._editorOpen) {
                this._closeEditor(content);
                return;
            }
            close();
        });

        content.querySelector('#cookie-manager-add-btn')?.addEventListener('click', () => this._openEditor(content, null));
        content.querySelector('#cookie-manager-import-btn')?.addEventListener('click', () => this._importCookies());
        content.querySelector('#cookie-manager-export-btn')?.addEventListener('click', () => this._exportCookies());
        content.querySelector('#cookie-editor-save-btn')?.addEventListener('click', () => this._saveEditor(content));
        content.querySelector('#cookie-editor-cancel-btn')?.addEventListener('click', () => this._closeEditor(content));

        searchInput.addEventListener('input', (e) => {
            const term = e.target.value.trim();
            if (term) {
                this._applySearch(term);
            } else {
                this._render(this._allCookies);
            }
        });

        clearSessionBtn.addEventListener('click', () => this._confirmClear(
            translate('cookies.confirm_clear_session', 'Delete all session cookies for this environment?'),
            translate('cookies.clear_session', 'Clear Session'),
            () => this.service.deleteSessionCookies(this._environmentId)
        ));

        clearAllBtn.addEventListener('click', () => this._confirmClear(
            translate('cookies.confirm_clear_all', 'Delete all cookies for this environment?\n\nThis action cannot be undone.'),
            translate('cookies.clear_all', 'Clear All'),
            () => this.service.deleteAll(this._environmentId)
        ));
    }

    /**
     * @param {string} message
     * @param {string} title
     * @param {() => Promise<void>} clear
     * @returns {Promise<void>}
     */
    async _confirmClear(message, title, clear) {
        const confirmed = await new ConfirmDialog().show(message, {
            title,
            confirmText: translate('common.clear', 'Clear'),
            cancelText: translate('common.cancel', 'Cancel'),
            dangerous: true
        });
        if (!confirmed) {
            return;
        }
        try {
            await clear();
            await this._loadCookies();
        } catch (error) {
            toast.error(translate('cookies.clear_failed', 'Failed to delete cookies: {{message}}', {
                message: typeof error === 'string' ? error : error.message
            }));
        }
    }

    /** @returns {void} */
    onDismiss() {
        this._close();
    }

    _close() {
        if (this.releaseEscape) {
            this.releaseEscape();
            this.releaseEscape = null;
        }

        this.destroy();

        if (this.resolve) {
            this.resolve(true);
            this.resolve = null;
        }
    }
}
