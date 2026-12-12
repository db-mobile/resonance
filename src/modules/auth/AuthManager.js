/**
 * @fileoverview Authentication manager for handling multiple authentication methods
 * @module auth/AuthManager
 */

import { templateLoader } from '../core/templateLoader.js';
import { api } from '../core/ipcBridge.js';
import { generateAuthData } from './authData.js';
import { getAuthType, getAuthTypeLabel, DEFAULT_REDIRECT_URI } from './authTypes.js';
import { buildTokenRequest, applyTokenResult } from './oauthRefresh.js';
import { resolveAuthConfigVariables } from './authVariables.js';
import { toast } from '../ui/Toast.js';
import { decorateInput, refreshInput } from '../ui/inputDecorator.js';
import { getCurrentEndpoint } from '../state/currentEndpoint.js';

/** @type {((collectionId: (string|undefined)) => Promise<{variables: Object, processor: Object}>)|null} */
let oauthVariableResolver = null;

/**
 * @param {((collectionId: (string|undefined)) => Promise<{variables: Object, processor: Object}>)|null} resolver
 * @returns {void}
 */
export function setOAuthVariableResolver(resolver) {
    oauthVariableResolver = resolver;
}

/**
 * @param {{authType?: string, folderName?: string, collectionName?: string}} info
 * @returns {string}
 */
function inheritSummaryText(info) {
    if (info.authType && info.authType !== 'none') {
        return `Inheriting ${getAuthTypeLabel(info.authType)} from ${inheritSourceText(info)}.`;
    }
    if (info.folderName) {
        return `Folder "${info.folderName}" opts out of collection auth — this request is sent unauthenticated.`;
    }
    if (info.collectionName) {
        return `Collection "${info.collectionName}" has no auth configured — this request is sent unauthenticated.`;
    }
    return 'The collection has no auth configured — this request is sent unauthenticated.';
}

/**
 * @param {{folderName?: string, collectionName?: string}} info
 * @returns {string}
 */
function inheritSourceText(info) {
    if (info.folderName) {
        return `folder "${info.folderName}"`;
    }
    if (info.collectionName) {
        return `collection "${info.collectionName}"`;
    }
    return 'the collection';
}

export class AuthManager {
    /**
     * @param {Object} [options]
     * @param {HTMLSelectElement} [options.typeSelect]
     * @param {HTMLElement} [options.fieldsContainer]
     * @param {string} [options.idPrefix]
     * @param {string} [options.collectionId]
     * @param {{lookup: function(string): Object, list: function(): Object[]}|null} [options.variableContext]
     */
    constructor(options = {}) {
        this.idPrefix = options.idPrefix || '';
        this.collectionId = options.collectionId;
        this.variableContext = options.variableContext || null;
        this.authTypeSelect = options.typeSelect || document.getElementById('auth-type-select');
        this.authFieldsContainer = options.fieldsContainer || document.getElementById('auth-fields-container');
        this.inheritSummary = options.inheritSummary || null;
        this.getInheritedAuthInfo = options.getInheritedAuthInfo || null;
        this.onOpenCollectionAuth = options.onOpenCollectionAuth || null;
        this.currentAuthConfig = {
            type: 'none',
            config: {}
        };

        this.initializeEventListeners();
    }

    /**
     * @param {string} id
     * @returns {HTMLElement|null}
     */
    _el(id) {
        if (!this.idPrefix) {
            return document.getElementById(id);
        }
        return this.authFieldsContainer?.querySelector(`#${CSS.escape(this.idPrefix + id)}`) || null;
    }

    /**
     * @param {AuthFieldSpec} field
     * @param {Object} config
     * @returns {string|boolean}
     */
    _fieldValue(field, config) {
        if (field.prop === 'checked') {
            return config[field.key] !== false;
        }
        return config[field.key] || field.fallback || '';
    }

    /**
     * @param {AuthFieldSpec} field
     * @param {*} value
     * @returns {void}
     */
    _revealGroup(field, value) {
        if (!field.reveals || !value) {
            return;
        }
        const group = this._el(field.reveals);
        if (group) {
            group.classList.remove('u-hidden');
        }
    }

    /**
     * @param {string} type
     * @param {Object<string, Function>} [hooks]
     * @returns {void}
     */
    _bindFields(type, hooks = {}) {
        const fields = getAuthType(type)?.fields ?? [];
        const { config } = this.currentAuthConfig;

        fields.forEach((field) => {
            if (field.seed && !config[field.key]) {
                config[field.key] = field.fallback;
            }

            const element = this._el(field.id);
            if (!element) {
                return;
            }

            const prop = field.prop || 'value';
            element[prop] = this._fieldValue(field, config);
            this._revealGroup(field, element[prop]);
            if (field.variables) {
                decorateInput(element, { context: this.variableContext });
            }

            const hook = hooks[field.id];
            if (hook) {
                hook(element[prop], element);
            }

            element.addEventListener(field.event || 'input', (e) => {
                const next = prop === 'checked' ? e.target.checked : e.target.value;
                this.currentAuthConfig.config[field.key] = next;
                if (hook) {
                    hook(next, e.target);
                }
            });
        });
    }

    /**
     * @param {string} type
     * @param {Object} config
     * @returns {void}
     */
    _populateFields(type, config) {
        const fields = getAuthType(type)?.fields ?? [];
        const pending = [];

        fields.forEach((field) => {
            const prop = field.prop || 'value';
            if (prop !== 'checked' && !config[field.key]) {
                return;
            }

            const element = this._el(field.id);
            if (!element) {
                return;
            }

            element[prop] = this._fieldValue(field, config);
            this._revealGroup(field, element[prop]);
            if (field.variables) {
                refreshInput(element);
            }

            if (field.dispatch) {
                pending.push([element, field.dispatch]);
            }
        });

        pending.forEach(([element, eventName]) => {
            element.dispatchEvent(new Event(eventName));
        });
    }

    /**
     * @param {string} templateId
     * @returns {DocumentFragment}
     */
    _cloneAuthTemplate(templateId) {
        const fragment = templateLoader.cloneSync(
            './src/templates/auth/authFields.html',
            templateId
        );
        if (this.idPrefix) {
            fragment.querySelectorAll('[id]').forEach((el) => {
                el.id = this.idPrefix + el.id;
            });
            fragment.querySelectorAll('label[for]').forEach((el) => {
                el.setAttribute('for', this.idPrefix + el.getAttribute('for'));
            });
        }
        return fragment;
    }

    /**
     * @param {string} templateId
     * @returns {void}
     */
    _mountTemplate(templateId) {
        const fragment = this._cloneAuthTemplate(templateId);
        this.authFieldsContainer.innerHTML = '';
        this.authFieldsContainer.appendChild(fragment);
    }

    /** @returns {void} */
    initializeEventListeners() {
        if (this.authTypeSelect) {
            this.authTypeSelect.addEventListener('change', (e) => {
                this.handleAuthTypeChange(e.target.value);
            });
        }
    }

    /**
     * @param {string} authType
     * @returns {void}
     */
    handleAuthTypeChange(authType) {
        this.currentAuthConfig.type = authType;
        this.currentAuthConfig.config = {};
        this.renderAuthFields(authType);
    }

    /**
     * @param {string} authType
     * @returns {void}
     */
    renderAuthFields(authType) {
        if (!this.authFieldsContainer) {return;}

        this.authFieldsContainer.innerHTML = '';

        const entry = getAuthType(authType);
        if (!entry?.template) {
            return;
        }
        if (entry.mount) {
            this[entry.mount]();
            return;
        }
        this._mountTemplate(entry.template);
        this._bindFields(entry.id);
    }

    /** @returns {void} */
    renderInheritFields() {
        this._mountTemplate('tpl-auth-inherit');

        const summary = this._el('inherit-auth-summary');
        const editButton = this._el('inherit-edit-collection-auth');

        if (summary && this.inheritSummary) {
            summary.textContent = this.inheritSummary;
        }

        if (typeof this.getInheritedAuthInfo === 'function') {
            Promise.resolve(this.getInheritedAuthInfo()).then((info) => {
                if (!summary || !summary.isConnected) {
                    return;
                }
                if (info === null) {
                    return;
                }
                summary.textContent = inheritSummaryText(info);
                if (editButton && typeof this.onOpenCollectionAuth === 'function' && info.collectionId) {
                    editButton.hidden = false;
                    editButton.textContent = info.folderName ? 'Edit folder auth' : 'Edit collection auth';
                    editButton.addEventListener('click', () => {
                        this.onOpenCollectionAuth(info.collectionId, info.folderId || null);
                    });
                }
            }).catch(() => {});
        }
    }

    /**
     * @param {string} type
     * @returns {string}
     */
    getAuthTypeLabel(type) {
        return getAuthTypeLabel(type);
    }

    /** @returns {void} */
    renderOAuth2Fields() {
        this._mountTemplate('tpl-auth-oauth2');

        const tokenInput = this._el('oauth2-token');
        const getTokenBtn = this._el('oauth2-get-token-btn');
        const refreshBtn = this._el('oauth2-refresh-btn');

        const authUrlGroup = this._el('oauth2-auth-url-group');
        const usernamePasswordPairGroup = this._el('oauth2-username-password-pair');
        const redirectUriGroup = this._el('oauth2-redirect-uri-group');
        const pkceGroup = this._el('oauth2-pkce-group');
        const tokenUrlGroup = this._el('oauth2-token-url-group');
        const credentialsPairGroup = this._el('oauth2-credentials-pair');
        const scopeGroup = this._el('oauth2-scope-group');
        const audienceGroup = this._el('oauth2-audience-group');
        const clientAuthGroup = this._el('oauth2-client-auth-group');
        const getTokenGroup = this._el('oauth2-get-token-group');
        const errorGroup = this._el('oauth2-error-group');
        const errorMessage = this._el('oauth2-error-message');

        const authCodeGroups = [authUrlGroup, redirectUriGroup, pkceGroup];
        const tokenEndpointGroups = [tokenUrlGroup, credentialsPairGroup, scopeGroup, audienceGroup, clientAuthGroup, getTokenGroup];
        const updateGrantTypeUI = (grantType) => {
            const isManual = grantType === 'manual';
            authCodeGroups.forEach(g => g?.classList.toggle('u-hidden', grantType !== 'authorization_code'));
            usernamePasswordPairGroup?.classList.toggle('u-hidden', grantType !== 'password');
            tokenEndpointGroups.forEach(g => g?.classList.toggle('u-hidden', isManual));
            if (!tokenInput) {
                return;
            }
            if (isManual) {
                tokenInput.removeAttribute('readonly');
            } else {
                tokenInput.setAttribute('readonly', 'readonly');
            }
        };

        this._bindFields('oauth2', {
            'oauth2-grant-type': (grantType) => updateGrantTypeUI(grantType)
        });

        getTokenBtn?.addEventListener('click', () => this._handleGetToken(errorGroup, errorMessage));
        refreshBtn?.addEventListener('click', () => this._handleRefreshToken(errorGroup, errorMessage));
    }

    /** @returns {Promise<Object>} */
    async _resolvedOAuthConfig() {
        const raw = this.currentAuthConfig.config;
        if (!oauthVariableResolver) {
            return raw;
        }
        const { variables, processor } = await oauthVariableResolver(this.collectionId);
        const { authConfig, unresolved } = resolveAuthConfigVariables(this.currentAuthConfig, variables, processor);
        if (unresolved.length > 0) {
            const shown = unresolved.slice(0, 5).map(name => `{{${name}}}`).join(', ');
            toast.warning(`OAuth request sent with unresolved variables: ${shown}`);
        }
        return authConfig.config;
    }

    /**
     * @param {HTMLElement} errorGroup
     * @param {HTMLElement} errorMessage
     * @returns {Promise<void>}
     */
    async _handleGetToken(errorGroup, errorMessage) {
        const grantType = this.currentAuthConfig.config.grantType || 'client_credentials';
        const origin = this._tokenOrigin();

        if (errorGroup) {errorGroup.classList.add('u-hidden');}

        const getTokenText = this._el('oauth2-get-token-text');
        const getTokenLoading = this._el('oauth2-get-token-loading');
        if (getTokenText) {getTokenText.classList.add('u-hidden');}
        if (getTokenLoading) {getTokenLoading.classList.remove('u-hidden');}

        try {
            if (grantType === 'authorization_code') {
                await this._handleAuthorizationCodeFlow();
            } else {
                const config = await this._resolvedOAuthConfig();
                const result = await api.oauth2.getToken(buildTokenRequest(config, grantType));
                this._handleTokenResponse(result, errorGroup, errorMessage, origin);
            }
        } catch (error) {
            this._showError(errorGroup, errorMessage, error.message || 'Failed to get token');
        } finally {
            if (getTokenText) {getTokenText.classList.remove('u-hidden');}
            if (getTokenLoading) {getTokenLoading.classList.add('u-hidden');}
        }
    }

    /** @returns {Promise<void>} */
    async _handleAuthorizationCodeFlow() {
        const config = await this._resolvedOAuthConfig();

        const state = await api.oauth2.generateState();

        let pkceParams = null;
        if (config.usePkce !== false) {
            pkceParams = await api.oauth2.generatePkce();
            await api.oauth2.storePkceVerifier(state, pkceParams.codeVerifier);
        }

        const authUrlParams = {
            authorizationUrl: config.authorizationUrl,
            clientId: config.clientId,
            redirectUri: config.redirectUri || DEFAULT_REDIRECT_URI,
            scope: config.scope || null,
            state: state,
            audience: config.audience || null
        };

        if (pkceParams) {
            authUrlParams.codeChallenge = pkceParams.codeChallenge;
            authUrlParams.codeChallengeMethod = pkceParams.codeChallengeMethod;
        }

        const authUrl = await api.oauth2.buildAuthorizationUrl(authUrlParams);

        this.currentAuthConfig.config._pendingState = state;

        window.open(authUrl, '_blank', 'width=600,height=700');

        this._showAuthCodeInstructions();
    }

    /** @returns {void} */
    _showAuthCodeInstructions() {
        const errorGroup = this._el('oauth2-error-group');
        const errorMessage = this._el('oauth2-error-message');

        if (errorGroup && errorMessage) {
            errorGroup.classList.remove('u-hidden');
            errorMessage.className = 'alert alert-info';
            errorMessage.innerHTML = `
                <strong>Authorization Required</strong><br>
                A browser window has opened for you to authorize the application.<br>
                After authorizing, you will be redirected. Copy the authorization code from the URL and paste it below:<br>
                <input type="text" id="${this.idPrefix}oauth2-auth-code-input" class="input-base form-input u-mt-2" placeholder="Paste authorization code here">
                <button type="button" id="${this.idPrefix}oauth2-exchange-code-btn" class="btn btn-primary btn-sm u-mt-2">Exchange Code for Token</button>
            `;

            const exchangeBtn = this._el('oauth2-exchange-code-btn');
            if (exchangeBtn) {
                exchangeBtn.addEventListener('click', async () => {
                    const codeInput = this._el('oauth2-auth-code-input');
                    if (codeInput && codeInput.value) {
                        await this._exchangeAuthorizationCode(codeInput.value);
                    }
                });
            }
        }
    }

    /**
     * @param {string} code
     * @returns {Promise<void>}
     */
    async _exchangeAuthorizationCode(code) {
        const raw = this.currentAuthConfig.config;
        const origin = this._tokenOrigin();
        const errorGroup = this._el('oauth2-error-group');
        const errorMessage = this._el('oauth2-error-message');

        try {
            const config = await this._resolvedOAuthConfig();
            let codeVerifier = null;
            if (raw._pendingState && config.usePkce !== false) {
                codeVerifier = await api.oauth2.getPkceVerifier(raw._pendingState);
            }

            const result = await api.oauth2.getToken(buildTokenRequest(config, 'authorization_code', { authorizationCode: code, codeVerifier }));
            this._handleTokenResponse(result, errorGroup, errorMessage, origin);

            delete raw._pendingState;
        } catch (error) {
            this._showError(errorGroup, errorMessage, error.message || 'Failed to exchange code');
        }
    }

    /**
     * @param {HTMLElement} errorGroup
     * @param {HTMLElement} errorMessage
     * @returns {Promise<void>}
     */
    async _handleRefreshToken(errorGroup, errorMessage) {
        if (!this.currentAuthConfig.config.refreshToken) {
            this._showError(errorGroup, errorMessage, 'No refresh token available');
            return;
        }

        const origin = this._tokenOrigin();
        try {
            const config = await this._resolvedOAuthConfig();
            const result = await api.oauth2.getToken(buildTokenRequest(config, 'refresh_token'));
            this._handleTokenResponse(result, errorGroup, errorMessage, origin);
        } catch (error) {
            this._showError(errorGroup, errorMessage, error.message || 'Failed to refresh token');
        }
    }

    /**
     * @param {Object} result
     * @returns {void}
     */
    applyTokenResult(result) {
        if (this.currentAuthConfig?.type === 'oauth2') {
            this._handleTokenResponse(result, null, null);
        }
    }

    /** @returns {{config: Object, endpoint: Object|null}} */
    _tokenOrigin() {
        return { config: this.currentAuthConfig, endpoint: getCurrentEndpoint() };
    }

    /**
     * @param {{config: Object, endpoint: Object|null}} [origin]
     * @returns {boolean}
     */
    _isStillShowing(origin) {
        if (!origin) {
            return true;
        }
        const current = getCurrentEndpoint();
        if (origin.endpoint || current) {
            return origin.endpoint?.collectionId === current?.collectionId
                && origin.endpoint?.endpointId === current?.endpointId
                && this.currentAuthConfig?.type === 'oauth2';
        }
        return origin.config === this.currentAuthConfig;
    }

    /**
     * @param {Object} result
     * @param {HTMLElement} errorGroup
     * @param {HTMLElement} errorMessage
     * @param {{config: Object, endpoint: Object|null}} [origin]
     * @returns {void}
     */
    _handleTokenResponse(result, errorGroup, errorMessage, origin) {
        if (!this._isStillShowing(origin)) {
            toast.warning('The token arrived after you switched requests, so it was not applied. Get the token again on that request.');
            return;
        }
        if (result.success && result.accessToken) {
            const { config } = this.currentAuthConfig;
            const next = applyTokenResult(config, result);
            delete config.expiresAt;
            Object.assign(config, next);

            const tokenInput = this._el('oauth2-token');
            if (tokenInput) {tokenInput.value = result.accessToken;}

            const tokenType = this._el('oauth2-token-type');
            if (tokenType && result.tokenType) {
                tokenType.textContent = result.tokenType;
                tokenType.classList.remove('u-hidden');
            }

            const tokenExpires = this._el('oauth2-token-expires');
            if (config.expiresAt) {
                if (tokenExpires) {
                    tokenExpires.textContent = `Expires: ${new Date(config.expiresAt).toLocaleTimeString()}`;
                    tokenExpires.classList.remove('u-hidden');
                }
            } else {
                tokenExpires?.classList.add('u-hidden');
            }

            if (result.refreshToken) {
                const refreshTokenInput = this._el('oauth2-refresh-token');
                const refreshTokenGroup = this._el('oauth2-refresh-token-group');
                if (refreshTokenInput) {refreshTokenInput.value = result.refreshToken;}
                if (refreshTokenGroup) {refreshTokenGroup.classList.remove('u-hidden');}
            }

            if (errorGroup) {errorGroup.classList.add('u-hidden');}
        } else {
            const errorDesc = result.errorDescription || result.error || 'Unknown error';
            this._showError(errorGroup, errorMessage, errorDesc);
        }
    }

    /**
     * @param {HTMLElement} errorGroup
     * @param {HTMLElement} errorMessage
     * @param {string} message
     * @returns {void}
     */
    _showError(errorGroup, errorMessage, message) {
        if (errorGroup && errorMessage) {
            errorGroup.classList.remove('u-hidden');
            errorMessage.className = 'alert alert-error';
            errorMessage.textContent = message;
        }
    }

    /**
     * @param {Object} [authConfig]
     * @returns {Object}
     */
    generateAuthData(authConfig = this.currentAuthConfig) {
        return generateAuthData(authConfig);
    }

    /**
     * @param {Object} authConfig
     * @param {string} authConfig.type
     * @param {Object} authConfig.config
     * @returns {void}
     */
    loadAuthConfig(authConfig) {
        if (!authConfig) {
            authConfig = { type: 'none', config: {} };
        }

        this.currentAuthConfig = authConfig;

        if (this.authTypeSelect) {
            this.authTypeSelect.value = authConfig.type || 'none';
        }

        this.renderAuthFields(authConfig.type || 'none');

        this.populateAuthFields(authConfig);
    }

    /**
     * @param {Object} authConfig
     * @returns {void}
     */
    populateAuthFields(authConfig) {
        const { type, config } = authConfig;

        if (!config) {return;}

        this._populateFields(type, config);
    }

    /** @returns {Object} */
    getAuthConfig() {
        return this.currentAuthConfig;
    }

}
