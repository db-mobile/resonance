/**
 * @fileoverview Application-level keyboard shortcut table and its registration
 * @module shell/appShortcuts
 */

import { sendRequestBtn, cancelRequestBtn, curlBtn, importCollectionBtn, urlInput } from '../core/domElements.js';
import { handleSendRequest, handleCancelRequest, handleGenerateCurl } from '../request/apiHandler.js';
import { keyboardShortcuts } from './keyboardShortcuts.js';
import { registerTabShortcuts } from './tabShortcuts.js';
import { setHistoryVisible } from './historySidebar.js';

let workspaceTabController = null;
let collectionController = null;
let environmentController = null;
let cookieController = null;
let settingsModal = null;
let layoutManager = null;

/** @param {number} delta */
async function cycleWorkspaceTab(delta) {
    if (!workspaceTabController) {
        return;
    }
    const tabs = await workspaceTabController.service.getAllTabs();
    const activeTabId = await workspaceTabController.service.getActiveTabId();
    const currentIndex = tabs.findIndex(t => t.id === activeTabId);
    const nextIndex = (currentIndex + delta + tabs.length) % tabs.length;
    await workspaceTabController.switchTab(tabs[nextIndex].id);
}

/** @param {number} position */
async function switchToWorkspaceTab(position) {
    if (!workspaceTabController) {
        return;
    }
    const tabs = await workspaceTabController.service.getAllTabs();
    if (tabs.length >= position) {
        await workspaceTabController.switchTab(tabs[position - 1].id);
    }
}

const SHORTCUTS = [
    {
        key: 'Enter', ctrl: true, category: 'Request', description: 'Send request', hintTarget: 'send-request-btn',
        handler: () => {
            if (sendRequestBtn && !sendRequestBtn.disabled) {
                handleSendRequest();
            }
        }
    },
    {
        key: 'KeyS', ctrl: true, category: 'Request', description: 'Save request',
        handler: () => workspaceTabController.saveActiveTab()
    },
    {
        key: 'Escape', category: 'Request', description: 'Cancel request', hintTarget: 'cancel-request-btn',
        handler: () => {
            const connectionButton = document.getElementById('websocket-connect-btn');
            if (connectionButton && connectionButton.style.display !== 'none' && !connectionButton.disabled
                && connectionButton.classList.contains('btn-danger')) {
                handleCancelRequest();
            } else if (cancelRequestBtn && !cancelRequestBtn.disabled && cancelRequestBtn.style.display !== 'none') {
                handleCancelRequest();
            }
        }
    },
    {
        key: 'KeyL', ctrl: true, category: 'Navigation', description: 'Focus URL bar',
        handler: () => {
            if (urlInput) {
                urlInput.focus();
                urlInput.select();
            }
        }
    },
    {
        key: 'KeyH', ctrl: true, category: 'Navigation', description: 'Toggle history sidebar', hintTarget: 'history-toggle-btn',
        handler: () => setHistoryVisible()
    },
    {
        key: 'KeyJ', ctrl: true, category: 'Navigation', description: 'Open cookie jar', hintTarget: 'cookie-jar-btn',
        handler: () => {
            if (cookieController) {
                cookieController.openCookieManager();
            }
        }
    },
    {
        key: 'KeyK', ctrl: true, category: 'Actions', description: 'Generate cURL command', hintTarget: 'curl-btn',
        handler: () => {
            if (curlBtn) {
                handleGenerateCurl();
            }
        }
    },
    {
        key: 'KeyO', ctrl: true, category: 'Actions', description: 'Import collection file', hintTarget: 'import-collection-btn',
        handler: () => {
            if (importCollectionBtn) {
                collectionController.importCollectionFile();
            }
        }
    },
    {
        key: 'KeyE', ctrl: true, category: 'Actions', description: 'Open environment manager',
        handler: () => {
            if (environmentController) {
                environmentController.openEnvironmentManager();
            }
        }
    },
    {
        key: 'Comma', ctrl: true, category: 'Settings', description: 'Open settings', hintTarget: 'settings-btn',
        handler: () => {
            if (settingsModal) {
                settingsModal.show();
            }
        }
    },
    {
        key: 'Backslash', ctrl: true, category: 'View', description: 'Toggle side-by-side layout',
        handler: () => layoutManager.toggle()
    },
    {
        key: 'Slash', ctrl: true, category: 'Help', description: 'Show keyboard shortcuts',
        handler: () => keyboardShortcuts.showHelp()
    }
];

const WORKSPACE_TAB_SHORTCUTS = [
    {
        key: 'KeyT', ctrl: true, category: 'Workspace Tabs', description: 'New workspace tab',
        handler: () => {
            if (workspaceTabController) {
                workspaceTabController.createNewTab();
            }
        }
    },
    {
        key: 'KeyW', ctrl: true, category: 'Workspace Tabs', description: 'Close current tab',
        handler: async () => {
            if (workspaceTabController) {
                const activeTabId = await workspaceTabController.service.getActiveTabId();
                if (activeTabId) {
                    await workspaceTabController.closeTab(activeTabId);
                }
            }
        }
    },
    {
        key: 'KeyT', ctrl: true, shift: true, category: 'Workspace Tabs', description: 'Reopen closed tab',
        handler: () => workspaceTabController?.reopenClosedTab()
    },
    {
        key: 'Tab', ctrl: true, category: 'Workspace Tabs', description: 'Switch to next tab',
        handler: () => cycleWorkspaceTab(1)
    },
    {
        key: 'Tab', ctrl: true, shift: true, category: 'Workspace Tabs', description: 'Switch to previous tab',
        handler: () => cycleWorkspaceTab(-1)
    }
];

function registerShortcuts() {
    keyboardShortcuts.init();

    for (const { key, hintTarget: _hintTarget, ...options } of SHORTCUTS) {
        keyboardShortcuts.register(key, options);
    }

    for (let i = 1; i <= 9; i++) {
        keyboardShortcuts.register(`Digit${i}`, {
            ctrl: true,
            handler: () => switchToWorkspaceTab(i),
            description: `Switch to workspace tab ${i}`,
            category: 'Workspace Tabs'
        });
    }

    registerTabShortcuts(keyboardShortcuts);

    for (const { key, ...options } of WORKSPACE_TAB_SHORTCUTS) {
        keyboardShortcuts.register(key, options);
    }

    const keyboardShortcutsBtn = document.getElementById('keyboard-shortcuts-btn');
    if (keyboardShortcutsBtn) {
        keyboardShortcutsBtn.addEventListener('click', () => keyboardShortcuts.showHelp());
    }
}

function applyShortcutHints() {
    for (const { hintTarget, key, ctrl = false } of SHORTCUTS) {
        const el = hintTarget ? document.getElementById(hintTarget) : null;
        if (!el) { continue; }
        const display = keyboardShortcuts.lookupDisplayKey(key, ctrl);
        if (!display) { continue; }
        if (el.hasAttribute('data-i18n-title')) {
            el.setAttribute('data-shortcut-hint', display);
            el.title = `${el.title} (${display})`;
        } else {
            const currentTitle = el.title || el.getAttribute('aria-label') || '';
            el.title = currentTitle ? `${currentTitle} (${display})` : display;
        }
    }
}

/**
 * @param {Object} deps
 * @param {Object} deps.workspaceTabController
 * @param {Object} deps.collectionController
 * @param {Object} deps.environmentController
 * @param {Object} deps.settingsModal
 * @param {Object} deps.layoutManager
 * @returns {void}
 */
export function initAppShortcuts(deps) {
    ({ workspaceTabController, collectionController, environmentController, cookieController, settingsModal, layoutManager } = deps);
    registerShortcuts();
    applyShortcutHints();
}
