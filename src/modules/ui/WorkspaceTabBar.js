/**
 * @fileoverview Tab bar UI component for workspace tab management
 * @module ui/WorkspaceTabBar
 */

import { el } from '../core/htmlUtils.js';
import { pushEscapeHandler } from './modalEscape.js';
import { ContextMenu } from './ContextMenu.js';
import { translate } from '../utils/translate.js';
import { getProtocol } from '../protocols/protocolRegistry.js';

const MAX_LISTED_CLOSED_TABS = 5;
const VIEWPORT_MARGIN = 8;

export class WorkspaceTabBar {
    constructor(containerId) {
        this.containerId = containerId;
        this.container = null;
        this.onTabSwitch = null;
        this.onTabClose = null;
        this.onTabCreate = null;
        this.onTabRename = null;
        this.onTabDuplicate = null;
        this.onTabReorder = null;
        this.onCloseOthers = null;
        this.onTabSave = null;
        this.onReopenClosed = null;
        this.getClosedTabs = null;
        this.dragPreview = null;
        this.contextMenu = new ContextMenu();
    }

    /**
     * @param {Array} tabs
     * @param {string} activeTabId
     */
    render(tabs, activeTabId) {
        this.container = document.getElementById(this.containerId);
        if (!this.container) {
            return;
        }

        this.tabs = tabs;
        this.activeTabId = activeTabId;

        this.container.innerHTML = '';

        const leftScrollBtn = this._createScrollButton('left');

        const tabBar = el('div', 'workspace-tab-bar u-flex u-flex-1');
        this.tabBar = tabBar;

        const tabsContainer = el('div', 'workspace-tabs-container u-flex');

        tabs.forEach(tab => {
            const tabElement = this._createTabElement(tab, tab.id === activeTabId);
            tabsContainer.appendChild(tabElement);
        });

        const newTabBtn = this._createNewTabButton();
        tabsContainer.appendChild(newTabBtn);

        tabBar.appendChild(tabsContainer);

        const rightScrollBtn = this._createScrollButton('right');

        const tabListButton = this._createTabListButton();

        this.container.appendChild(leftScrollBtn);
        this.container.appendChild(tabBar);
        this.container.appendChild(rightScrollBtn);
        this.container.appendChild(tabListButton);

        this.leftScrollBtn = leftScrollBtn;
        this.rightScrollBtn = rightScrollBtn;

        this._updateScrollButtons();

        tabBar.addEventListener('scroll', () => this._updateScrollButtons());

        if (!this.resizeObserver) {
            this.resizeObserver = new ResizeObserver(() => this._updateScrollButtons());
        }
        this.resizeObserver.disconnect();
        this.resizeObserver.observe(tabBar);
    }

    _createTabElement(tab, isActive) {
        const tabEl = el('div', `workspace-tab hoverable u-flex u-items-center${isActive ? ' active' : ''}`);
        tabEl.dataset.tabId = tab.id;

        const nameEl = el('span', 'workspace-tab-name u-truncate', tab.name);
        nameEl.title = tab.name;

        if (tab.isModified) {
            const modifiedIndicator = el('span', 'workspace-tab-modified-indicator');
            modifiedIndicator.setAttribute('aria-label', 'Modified');
            tabEl.appendChild(modifiedIndicator);
        }

        tabEl.appendChild(nameEl);

        const closeBtn = el('button', 'workspace-tab-close');
        closeBtn.setAttribute('aria-label', 'Close tab');
        closeBtn.title = 'Close tab';
        {
            const iconEl = el('span', 'icon icon-12 icon-x');
            closeBtn.appendChild(iconEl);
        }

        closeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.onTabClose?.(tab.id);
        });

        tabEl.appendChild(closeBtn);

        tabEl.addEventListener('click', () => {
            this.onTabSwitch?.(tab.id);
        });

        tabEl.addEventListener('mousedown', (e) => {
            if (e.button === 1) {
                e.preventDefault();
                this.onTabClose?.(tab.id);
            }
        });

        nameEl.addEventListener('dblclick', (e) => {
            e.stopPropagation();
            this._startRenaming(tabEl, tab);
        });

        tabEl.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            this._showContextMenu(e, tab);
        });

        tabEl.draggable = true;

        tabEl.addEventListener('dragstart', (e) => {
            tabEl.classList.add('is-dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', tab.id);
            this._setDragPreview(e, tab);
        });

        tabEl.addEventListener('dragend', () => {
            tabEl.classList.remove('is-dragging');
            this._removeDragPreview();
            this._commitDragOrder(tabEl);
        });

        tabEl.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            const dragging = tabEl.closest('.workspace-tabs-container')?.querySelector('.is-dragging');
            if (dragging && dragging !== tabEl) {
                const rect = tabEl.getBoundingClientRect();
                const midX = rect.left + rect.width / 2;
                if (e.clientX < midX) {
                    tabEl.parentNode.insertBefore(dragging, tabEl);
                } else {
                    tabEl.parentNode.insertBefore(dragging, tabEl.nextSibling);
                }
            }
        });

        tabEl.addEventListener('drop', (e) => {
            e.preventDefault();
            this._commitDragOrder(tabEl);
        });

        return tabEl;
    }

    /**
     * @param {HTMLElement} tabEl
     * @returns {void}
     */
    _commitDragOrder(tabEl) {
        const container = tabEl.closest('.workspace-tabs-container');
        if (!container) {
            return;
        }

        const tabEls = container.querySelectorAll('.workspace-tab');
        const newOrder = Array.from(tabEls).map(el => el.dataset.tabId);

        const currentOrder = (this.tabs || []).map(t => t.id);
        if (newOrder.length === currentOrder.length &&
            newOrder.every((id, index) => id === currentOrder[index])) {
            return;
        }

        if (this.tabs) {
            const tabMap = new Map(this.tabs.map(t => [t.id, t]));
            this.tabs = newOrder.map(id => tabMap.get(id)).filter(Boolean);
        }

        this.onTabReorder?.(newOrder);
    }

    _setDragPreview(event, tab) {
        this._removeDragPreview();

        const preview = el('div', 'workspace-tab-drag-preview');

        if (tab.isModified) {
            const indicator = el('span', 'workspace-tab-modified-indicator');
            preview.appendChild(indicator);
        }

        const name = el('span', 'workspace-tab-drag-preview-name', tab.name);
        preview.appendChild(name);

        document.body.appendChild(preview);

        event.dataTransfer.setDragImage(preview, 18, 14);
        this.dragPreview = preview;
    }

    _removeDragPreview() {
        if (this.dragPreview) {
            this.dragPreview.remove();
            this.dragPreview = null;
        }
    }

    _createScrollButton(direction) {
        const btn = el('button', `workspace-tab-scroll-button ${direction}`);
        btn.setAttribute('aria-label', `Scroll ${direction}`);
        btn.appendChild(el('span', `icon icon-12 icon-chevron-${direction}`));
        btn.addEventListener('click', () => this._scrollTabs(direction === 'left' ? -200 : 200));
        return btn;
    }

    _scrollTabs(delta) {
        if (this.tabBar) {
            this.tabBar.scrollLeft += delta;
        }
    }

    _updateScrollButtons() {
        if (!this.tabBar || !this.leftScrollBtn || !this.rightScrollBtn) {return;}

        const { scrollLeft, scrollWidth, clientWidth } = this.tabBar;
        const hasOverflow = scrollWidth > clientWidth;

        this.leftScrollBtn.classList.toggle('visible', hasOverflow);
        this.rightScrollBtn.classList.toggle('visible', hasOverflow);
        this.leftScrollBtn.disabled = scrollLeft <= 0;
        this.rightScrollBtn.disabled = scrollLeft + clientWidth >= scrollWidth - 1;
    }

    _createNewTabButton() {
        const btn = el('button', 'workspace-tab-new u-flex u-items-center u-justify-center');
        btn.setAttribute('aria-label', 'New tab');
        btn.title = 'New tab';
        {
            const iconEl = el('span', 'icon icon-14 icon-plus');
            btn.appendChild(iconEl);
        }

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._showNewTabMenu(btn);
        });

        return btn;
    }

    _showNewTabMenu(button) {
        if (this._closeNewTabMenu) {
            this._closeNewTabMenu();
            return;
        }

        const menu = el('div', 'workspace-tab-new-menu menu');

        const rect = button.getBoundingClientRect();
        menu.style.position = 'fixed';
        menu.style.top = `${rect.bottom + 4}px`;
        menu.style.left = `${rect.left}px`;
        menu.style.minWidth = '160px';
        menu.style.maxWidth = '320px';

        const protocols = [
            { label: 'HTTP', protocol: 'http' },
            { label: 'GraphQL', protocol: 'graphql' },
            { label: 'WebSocket', protocol: 'websocket' },
            { label: 'SSE', protocol: 'sse' },
            { label: 'gRPC', protocol: 'grpc' },
            { label: 'MQTT', protocol: 'mqtt' }
        ];

        protocols.forEach(({ label, protocol }) => {
            const item = el('button', 'menu-item');
            item.type = 'button';

            const labelEl = el('span', 'menu-item-label', label);
            item.appendChild(labelEl);

            item.addEventListener('click', () => {
                this._closeNewTabMenu?.();
                this.onTabCreate?.(protocol);
            });

            menu.appendChild(item);
        });

        this._appendRecentlyClosed(menu);

        document.body.appendChild(menu);

        const maxLeft = window.innerWidth - menu.offsetWidth - VIEWPORT_MARGIN;
        menu.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(rect.left, maxLeft))}px`;

        const tooltip = button.title;
        button.removeAttribute('title');
        this._closeNewTabMenu = this._attachMenuDismiss(menu, button, () => {
            this._closeNewTabMenu = null;
            button.title = tooltip;
        });
    }

    /**
     * @param {HTMLElement} menu
     * @returns {void}
     */
    _appendRecentlyClosed(menu) {
        const closedTabs = (this.getClosedTabs?.() ?? []).slice(0, MAX_LISTED_CLOSED_TABS);
        if (closedTabs.length === 0) {
            return;
        }
        menu.appendChild(el('div', 'menu-separator'));
        menu.appendChild(el(
            'div',
            'workspace-tab-recently-closed menu-group-label',
            translate('context_menu.recently_closed_tabs', 'Recently closed tabs')
        ));
        closedTabs.forEach((tab, offset) => {
            const item = el('button', 'workspace-tab-closed-item menu-item');
            item.type = 'button';
            const url = tab.request?.url || '';
            if (url) {
                item.title = url;
            }
            item.appendChild(el('span', 'menu-item-label', tab.name || url));
            item.addEventListener('click', () => {
                this._closeNewTabMenu?.();
                this.onReopenClosed?.(offset);
            });
            menu.appendChild(item);
        });
    }

    _createTabListButton() {
        const btn = el('button', 'workspace-tab-list-button u-flex u-items-center u-justify-center');
        const label = translate('context_menu.all_tabs', 'All tabs');
        btn.setAttribute('aria-label', label);
        btn.title = label;
        {
            const iconEl = el('span', 'icon icon-14 icon-chevron-down');
            btn.appendChild(iconEl);
        }

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            this._toggleTabListDropdown(btn);
        });

        return btn;
    }

    _toggleTabListDropdown(button) {
        if (this._closeTabListDropdown) {
            this._closeTabListDropdown();
            return;
        }

        const dropdown = el('div', 'workspace-tab-list-dropdown menu');

        const rect = button.getBoundingClientRect();
        dropdown.style.top = `${rect.bottom + 4}px`;
        dropdown.style.right = '8px';

        this.tabs.forEach(tab => {
            const item = el('button', `workspace-tab-list-item menu-item${tab.id === this.activeTabId ? ' active' : ''}`);
            item.type = 'button';

            if (tab.isModified) {
                const indicator = el('span', 'workspace-tab-list-item-indicator');
                item.appendChild(indicator);
            }

            if (tab.type !== 'runner') {
                const method = getProtocol(tab.request?.protocol).methodLabel || tab.request?.method;
                if (method) {
                    const methodEl = el('span', 'method-pill', method);
                    methodEl.dataset.method = method.toUpperCase();
                    item.appendChild(methodEl);
                }
            }

            const name = el('span', 'workspace-tab-list-item-name menu-item-label', tab.name);
            item.appendChild(name);

            item.addEventListener('click', () => {
                this.onTabSwitch?.(tab.id);
                this._closeTabListDropdown?.();
            });

            dropdown.appendChild(item);
        });

        document.body.appendChild(dropdown);

        const tooltip = button.title;
        button.removeAttribute('title');
        this._closeTabListDropdown = this._attachMenuDismiss(dropdown, button, () => {
            this._closeTabListDropdown = null;
            button.title = tooltip;
        });
    }

    /**
     * @param {HTMLElement} menu
     * @param {HTMLElement} button
     * @param {() => void} onClosed
     * @returns {() => void}
     */
    _attachMenuDismiss(menu, button, onClosed) {
        let closed = false;
        let releaseEscape = null;
        let onOutsideClick = null;
        const close = () => {
            if (closed) {
                return;
            }
            closed = true;
            menu.remove();
            document.removeEventListener('click', onOutsideClick);
            releaseEscape?.();
            onClosed();
        };
        onOutsideClick = (e) => {
            if (!menu.contains(e.target) && !button.contains(e.target)) {
                close();
            }
        };
        releaseEscape = pushEscapeHandler(close);
        setTimeout(() => {
            if (!closed) {
                document.addEventListener('click', onOutsideClick);
            }
        }, 0);
        return close;
    }

    _startRenaming(tabElement, tab) {
        this._closeTabListDropdown?.();

        const nameEl = tabElement.querySelector('.workspace-tab-name');
        const currentName = nameEl.textContent;

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'workspace-tab-rename-input';
        input.value = currentName;

        let settled = false;
        const finishRenaming = () => {
            if (settled) {
                return;
            }
            settled = true;
            const newName = input.value.trim() || currentName;
            nameEl.textContent = newName;
            nameEl.title = newName;
            input.replaceWith(nameEl);

            if (newName !== currentName && this.onTabRename) {
                this.onTabRename(tab.id, newName);
            }
        };

        input.addEventListener('blur', finishRenaming);
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                finishRenaming();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                settled = true;
                nameEl.textContent = currentName;
                input.replaceWith(nameEl);
            }
        });

        nameEl.replaceWith(input);
        input.focus();
        input.select();
    }


    _showContextMenu(event, tab) {
        this.contextMenu.show(event, [
            {
                label: 'Rename',
                iconClass: 'icon-pencil',
                onClick: () => {
                    const tabEl = document.querySelector(`[data-tab-id="${tab.id}"]`);
                    if (tabEl) {
                        this._startRenaming(tabEl, tab);
                    }
                }
            },
            {
                label: 'Duplicate',
                iconClass: 'icon-duplicate',
                onClick: () => this.onTabDuplicate?.(tab.id)
            },
            {
                label: 'Save',
                iconClass: 'icon-save',
                onClick: () => this.onTabSave?.(tab),
                disabled: tab.type === 'runner'
            },
            { separator: true },
            {
                label: 'Close',
                iconClass: 'icon-x',
                onClick: () => this.onTabClose?.(tab.id)
            },
            {
                label: 'Close Others',
                iconClass: 'icon-x',
                onClick: () => this.onCloseOthers?.(tab.id)
            },
            { separator: true },
            {
                label: 'Reopen Closed Tab',
                translationKey: 'context_menu.reopen_closed_tab',
                iconClass: 'icon-history',
                onClick: () => this.onReopenClosed?.(),
                disabled: !this.getClosedTabs?.().length
            }
        ]);
    }

    /**
     * @param {string} tabId
     * @param {Object} updates
     */
    updateTab(tabId, updates) {
        const tabEl = this.container?.querySelector(`[data-tab-id="${tabId}"]`);
        if (!tabEl) {return;}

        if (this.tabs) {
            const tab = this.tabs.find(t => t.id === tabId);
            if (tab) {
                if (updates.name !== undefined) {
                    tab.name = updates.name;
                }
                if (updates.isModified !== undefined) {
                    tab.isModified = updates.isModified;
                }
            }
        }

        if (updates.name !== undefined) {
            const nameEl = tabEl.querySelector('.workspace-tab-name');
            if (nameEl) {
                nameEl.textContent = updates.name;
                nameEl.title = updates.name;
            }
        }

        if (updates.isModified !== undefined) {
            if (updates.isModified) {
                if (!tabEl.querySelector('.workspace-tab-modified-indicator')) {
                    const indicator = el('span', 'workspace-tab-modified-indicator');
                    indicator.setAttribute('aria-label', 'Modified');
                    tabEl.insertBefore(indicator, tabEl.firstChild);
                }
            } else {
                const indicator = tabEl.querySelector('.workspace-tab-modified-indicator');
                if (indicator) {
                    indicator.remove();
                }
            }
        }
    }

    /** @param {string} tabId */
    setActiveTab(tabId) {
        if (!this.container) {return;}

        this.activeTabId = tabId;

        const tabs = this.container.querySelectorAll('.workspace-tab');
        tabs.forEach(tab => {
            if (tab.dataset.tabId === tabId) {
                tab.classList.add('active');
                tab.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
            } else {
                tab.classList.remove('active');
            }
        });

        setTimeout(() => this._updateScrollButtons(), 300);
    }
}
