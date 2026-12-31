/**
 * @fileoverview UI component for rendering OpenAPI collections in a hierarchical tree structure
 * @module ui/CollectionRenderer
 */

import { templateLoader } from '../core/templateLoader.js';
import { flattenRequests, rootRequests, topLevelFolders, endpointKey } from '../collections/collectionTree.js';
import { el } from '../core/htmlUtils.js';
import { translate, translateCount, translateUI } from '../utils/translate.js';
import { fileNameFromPath } from '../utils/fileName.js';
import { getProtocol } from '../protocols/protocolRegistry.js';
import { normalizeTags } from '../utils/requestTags.js';
import { logger } from '../core/logger.js';

const MAX_VISIBLE_TAGS = 2;

/**
 * @param {Object} pinnedRequests
 * @param {{id: string}} collection
 * @param {{id: string}} endpoint
 * @returns {boolean}
 */
function isPinned(pinnedRequests, collection, endpoint) {
    return Boolean(pinnedRequests[endpointKey(collection.id, endpoint.id)]);
}

export class CollectionRenderer {
    /**
     * @param {string} containerId
     * @param {{load: function(): Promise<Object>, save: function(Object): Promise<void>}|null} [expansionStore=null]
     */
    constructor(containerId, expansionStore = null) {
        this.container = document.getElementById(containerId);
        if (!this.container) {
            throw new Error(`Container with id '${containerId}' not found`);
        }
        this.expansionStore = expansionStore;
        this.emptySpaceContextMenuHandler = null;
        this._lastRenderArgs = null;
        this.activeEndpoint = null;
    }

    /** @returns {void} */
    renderEmptyState(actions = {}) {
        const fragment = templateLoader.cloneSync(
            './src/templates/collections/collectionRenderer.html',
            'tpl-collections-empty'
        );
        this.container.innerHTML = '';
        this.container.appendChild(fragment);
        this.container.querySelectorAll('[data-action]').forEach((btn) => {
            const handler = actions[btn.dataset.action];
            if (handler) {
                btn.addEventListener('click', handler);
            }
        });
    }

    renderSearchEmptyState() {
        const fragment = templateLoader.cloneSync(
            './src/templates/collections/collectionRenderer.html',
            'tpl-collections-search-empty'
        );
        this.container.innerHTML = '';
        this.container.appendChild(fragment);
    }

    /**
     * @param {Array<Object>} collections
     * @param {Object} [eventHandlers={}]
     * @param {Function} [eventHandlers.onEndpointClick]
     * @param {Function} [eventHandlers.onEndpointContextMenu]
     * @param {Function} [eventHandlers.onContextMenu]
     * @param {Function} [eventHandlers.onEmptySpaceContextMenu]
     * @param {Object} [eventHandlers.onEmptyStateActions]
     * @param {boolean} [preserveExpansionState=false]
     * @param {Object} [options={}]
     * @param {boolean} [options.showSearchEmptyState=false]
     * @param {boolean} [options.expandSearchResults=false]
     * @param {Object} [pinnedRequests={}]
     * @returns {Promise<void>}
     */
    async renderCollections(collections, eventHandlers = {}, preserveExpansionState = false, options = {}, pinnedRequests = {}) {
        if (this.emptySpaceContextMenuHandler) {
            this.container.removeEventListener('contextmenu', this.emptySpaceContextMenuHandler);
            this.emptySpaceContextMenuHandler = null;
        }

        if (collections.length === 0) {
            if (options.showSearchEmptyState) {
                this.renderSearchEmptyState();
            } else {
                this.renderEmptyState(eventHandlers.onEmptyStateActions ?? {});
            }
            translateUI(this.container);
            this._attachEmptySpaceContextMenu(eventHandlers, false);
            return;
        }

        let expansionState = {};
        if (preserveExpansionState) {
            expansionState = this.getExpansionState();
        }

        this.container.innerHTML = '';
        this._lastRenderArgs = { collections, eventHandlers, pinnedRequests };

        const pinnedSection = this.createPinnedSection(collections, pinnedRequests, eventHandlers);
        if (pinnedSection) {
            this.container.appendChild(pinnedSection);
        }

        collections.forEach(collection => {
            const collectionElement = this.createCollectionElement(collection, eventHandlers, pinnedRequests);
            this.container.appendChild(collectionElement);
        });

        this._attachEmptySpaceContextMenu(eventHandlers, true);

        if (options.expandSearchResults) {
            this.expandSearchResults(collections);
        } else if (preserveExpansionState) {
            this.restoreExpansionState(expansionState);
        } else {
            await this.loadAndRestoreExpansionState();
        }

        if (this.activeEndpoint) {
            this.setActiveEndpoint(this.activeEndpoint.collectionId, this.activeEndpoint.endpointId);
        }

        translateUI(this.container);
    }

    /**
     * @param {Object} eventHandlers
     * @param {boolean} onlyOnContainer
     * @returns {void}
     */
    _attachEmptySpaceContextMenu(eventHandlers, onlyOnContainer) {
        if (!eventHandlers.onEmptySpaceContextMenu) {
            return;
        }
        this.emptySpaceContextMenuHandler = (e) => {
            if (onlyOnContainer && e.target !== this.container) {
                return;
            }
            e.preventDefault();
            eventHandlers.onEmptySpaceContextMenu(e);
        };
        this.container.addEventListener('contextmenu', this.emptySpaceContextMenuHandler);
    }

    expandSearchResults(collections) {
        collections.forEach(collection => {
            if (collection.__searchExpand) {
                const collectionElement = this.container.querySelector(`.collection-item[data-collection-id="${collection.id}"]`);
                collectionElement?.classList.add('expanded');
            }

            this.expandMatchingFolders(collection, collection.folders);
        });
    }

    /**
     * @param {Object} collection
     * @param {Array} folders
     */
    expandMatchingFolders(collection, folders) {
        (folders || []).forEach(folder => {
            if (folder.__searchExpand) {
                const folderElement = this.container.querySelector(
                    `.collection-item[data-collection-id="${collection.id}"] .folder-item[data-folder-id="${folder.id}"]`
                );
                folderElement?.classList.add('expanded');
            }

            this.expandMatchingFolders(collection, folder.folders);
        });
    }

    /**
     * @param {Array<Object>} collections
     * @param {Object} pinnedRequests
     * @param {Object} eventHandlers
     * @returns {HTMLDivElement|null}
     */
    createPinnedSection(collections, pinnedRequests, eventHandlers) {
        const pinnedKeys = Object.keys(pinnedRequests);
        if (pinnedKeys.length === 0) {
            return null;
        }

        const pinnedEntries = [];
        collections.forEach(collection => {
            flattenRequests(collection).forEach(endpoint => {
                if (isPinned(pinnedRequests, collection, endpoint)) {
                    pinnedEntries.push({ collection, endpoint });
                }
            });
        });

        if (pinnedEntries.length === 0) {
            return null;
        }

        const section = el('div', 'pinned-section expanded');

        const header = el('div', 'pinned-section-header hoverable');

        const toggle = el('span', 'pinned-section-toggle');
        toggle.appendChild(el('span', 'icon icon-14 icon-chevron-right'));

        const label = document.createElement('span');
        label.textContent = translate('sidebar.pinned', 'Pinned');

        header.appendChild(toggle);
        header.appendChild(label);

        const endpointsDiv = el('div', 'pinned-section-endpoints');

        pinnedEntries.forEach(({ collection, endpoint }) => {
            const endpointDiv = this.createEndpointElement(endpoint, collection, eventHandlers, true);
            endpointsDiv.appendChild(endpointDiv);
        });

        header.addEventListener('click', () => {
            section.classList.toggle('expanded');
        });

        section.appendChild(header);
        section.appendChild(endpointsDiv);

        return section;
    }

    createCollectionElement(collection, eventHandlers, pinnedRequests = {}) {
        const div = el('div', 'collection-item');
        div.dataset.collectionId = collection.id;

        const headerDiv = this.createCollectionHeader(collection);
        const endpointsDiv = this.createEndpointsContainer(collection, eventHandlers, pinnedRequests);

        div.appendChild(headerDiv);
        div.appendChild(endpointsDiv);

        this.attachCollectionEventListeners(div, headerDiv, collection, eventHandlers);

        return div;
    }

    /**
     * @param {Object} collection
     * @param {string} collection.name
     * @param {string} [collection.gitBranch]
     * @returns {HTMLDivElement}
     */
    createCollectionHeader(collection) {
        const headerDiv = el('div', 'collection-header hoverable u-flex u-items-center');

        const nameDiv = el('div', 'collection-name u-truncate', collection.name);

        const toggleDiv = el('div', 'collection-toggle');
        toggleDiv.appendChild(el('span', 'icon icon-14 icon-chevron-right'));

        headerDiv.appendChild(toggleDiv);
        headerDiv.appendChild(nameDiv);

        if (collection.gitBranch) {
            headerDiv.appendChild(this.createGitBadge(collection.gitBranch));
        }

        return headerDiv;
    }

    /**
     * @param {Array<{path: string, id: (string|null), message: string, kind?: string, removable?: boolean}>} errors
     * @param {Object} [actions]
     * @param {function(Object): void} [actions.onLocate]
     * @param {function(Object): void} [actions.onRemove]
     * @param {function(): void} [actions.onRetry]
     * @returns {void}
     */
    renderLoadErrors(errors = [], actions = {}) {
        this.container.querySelector('.collection-load-errors')?.remove();
        if (errors.length === 0) {
            return;
        }

        const list = el('div', 'collection-load-errors');
        list.setAttribute('role', 'list');
        for (const error of errors) {
            const row = el('div', 'collection-load-error');
            row.setAttribute('role', 'listitem');
            row.title = `${error.path}\n${error.message}`;

            const icon = el('span', 'icon icon-16 icon-alert-circle collection-load-error-icon');
            const text = el('div', 'collection-load-error-text');
            const name = fileNameFromPath(error.path);
            text.appendChild(el('span', 'collection-load-error-name', name));
            text.appendChild(el('span', 'collection-load-error-message', error.message));

            const buttons = el('div', 'collection-load-error-actions');
            const addButton = (key, fallback, handler) => {
                if (!handler) {
                    return;
                }
                const button = el('button', 'btn btn-flat btn-sm collection-load-error-action', translate(key, fallback));
                button.type = 'button';
                button.dataset.action = key.split('.').pop();
                button.addEventListener('click', (event) => {
                    event.stopPropagation();
                    handler(error);
                });
                buttons.appendChild(button);
            };
            const relocatable = error.removable && (error.kind === 'missing' || error.kind === 'not_a_collection');
            if (relocatable) {
                addButton('sidebar.load_errors.locate', 'Locate…', actions.onLocate);
            } else {
                addButton('sidebar.load_errors.retry', 'Retry', actions.onRetry);
            }
            if (error.removable) {
                addButton('sidebar.load_errors.remove', 'Remove from list', actions.onRemove);
            }
            if (buttons.childElementCount > 0) {
                text.appendChild(buttons);
            }

            row.appendChild(icon);
            row.appendChild(text);
            list.appendChild(row);
        }
        this.container.appendChild(list);
    }

    /**
     * @param {Array<string>} tags
     * @returns {HTMLSpanElement}
     */
    createTagChips(tags) {
        const container = el('span', 'endpoint-tags');
        container.title = tags.join(', ');
        for (const tag of tags.slice(0, MAX_VISIBLE_TAGS)) {
            container.appendChild(el('span', 'badge neutral endpoint-tag', tag));
        }
        if (tags.length > MAX_VISIBLE_TAGS) {
            container.appendChild(el('span', 'badge neutral endpoint-tag endpoint-tag-more', `+${tags.length - MAX_VISIBLE_TAGS}`));
        }
        return container;
    }

    /**
     * @param {string} branch
     * @returns {HTMLSpanElement}
     */
    createGitBadge(branch) {
        const badge = el('span', 'badge neutral collection-git-badge');
        badge.title = branch;

        const icon = el('span', 'icon icon-12 icon-branch');

        const label = el('span', 'collection-git-branch u-truncate', branch);

        badge.appendChild(icon);
        badge.appendChild(label);

        return badge;
    }

    /**
     * @param {Object} branchesById
     * @returns {void}
     */
    updateGitBadges(branchesById = {}) {
        const items = this.container.querySelectorAll('.collection-item[data-collection-id]');

        items.forEach(item => {
            const header = item.querySelector('.collection-header');
            if (!header) {
                return;
            }

            const branch = branchesById[item.dataset.collectionId];
            const badge = header.querySelector('.collection-git-badge');

            if (!branch) {
                badge?.remove();
                return;
            }

            if (!badge) {
                header.appendChild(this.createGitBadge(branch));
                return;
            }

            badge.title = branch;
            badge.querySelector('.collection-git-branch').textContent = branch;
        });
    }

    /**
     * @param {Object} statusById
     * @returns {void}
     */
    updateGitStatus(statusById = {}) {
        this.container.querySelectorAll('.collection-item[data-collection-id]').forEach(item => {
            const badge = item.querySelector('.collection-header .collection-git-badge');
            const changes = statusById[item.dataset.collectionId]?.changes ?? 0;
            this._setGitDirtyDot(badge, changes, 'collection-git-dirty');
        });
        this.container.querySelectorAll('.folder-item[data-folder-id][data-collection-id]').forEach(item => {
            const header = item.querySelector(':scope > .folder-header');
            const changes = statusById[item.dataset.collectionId]?.folders?.[item.dataset.folderId] ?? 0;
            this._setGitDirtyDot(header, changes, 'folder-git-dirty');
        });
        this.container.querySelectorAll('.endpoint-item[data-endpoint-id][data-collection-id]').forEach(item => {
            const kind = statusById[item.dataset.collectionId]?.requests?.[item.dataset.endpointId] ?? null;
            this._setEndpointGitMarker(item, kind);
        });
    }

    /**
     * @param {HTMLElement|null} parent
     * @param {number} changes
     * @param {string} className
     * @returns {void}
     */
    _setGitDirtyDot(parent, changes, className) {
        const existing = parent?.querySelector(`:scope > .${className}`) ?? null;
        if (!parent || changes === 0) {
            existing?.remove();
            return;
        }
        const dot = existing ?? el('span', className);
        dot.title = translateCount('sidebar.git.changes', changes, {
            one: '1 uncommitted change',
            other: '{{count}} uncommitted changes'
        });
        if (!existing) {
            parent.appendChild(dot);
        }
    }

    /**
     * @param {HTMLElement} item
     * @param {string|null} kind
     * @returns {void}
     */
    _setEndpointGitMarker(item, kind) {
        const existing = item.querySelector('.endpoint-git-marker');
        item.classList.toggle('git-modified', kind === 'modified');
        item.classList.toggle('git-added', kind === 'added');
        if (kind !== 'modified' && kind !== 'added') {
            existing?.remove();
            return;
        }
        const marker = existing ?? el('span', 'endpoint-git-marker');
        marker.dataset.kind = kind;
        marker.title = kind === 'modified'
            ? translate('sidebar.git.modified', 'Modified, not committed')
            : translate('sidebar.git.added', 'New, not committed');
        if (!existing) {
            item.querySelector('.endpoint-path')?.after(marker);
        }
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @param {boolean} isPinned
     * @param {Object} pinnedRequests
     * @returns {void}
     */
    updatePinnedState(collectionId, endpointId, isPinned, pinnedRequests) {
        const selector = `.endpoint-item[data-collection-id="${collectionId}"][data-endpoint-id="${endpointId}"] .endpoint-pin-btn`;
        this.container.querySelectorAll(selector).forEach(pinBtn => {
            pinBtn.classList.toggle('is-pinned', isPinned);
            pinBtn.title = isPinned ? 'Unpin request' : 'Pin request';
        });

        const existingSection = this.container.querySelector('.pinned-section');
        const { collections, eventHandlers } = this._lastRenderArgs || {};
        if (!collections) {
            return;
        }

        const newSection = this.createPinnedSection(collections, pinnedRequests, eventHandlers || {});
        if (existingSection && newSection) {
            existingSection.replaceWith(newSection);
        } else if (existingSection) {
            existingSection.remove();
        } else if (newSection) {
            this.container.prepend(newSection);
        }
        this._lastRenderArgs.pinnedRequests = pinnedRequests;
        if (this.activeEndpoint) {
            this.setActiveEndpoint(this.activeEndpoint.collectionId, this.activeEndpoint.endpointId);
        }
    }

    /**
     * @param {Object} collection
     * @param {Object} eventHandlers
     * @param {Object} [pinnedRequests]
     * @returns {HTMLDivElement}
     */
    createEndpointsContainer(collection, eventHandlers, pinnedRequests = {}) {
        const endpointsDiv = el('div', 'collection-endpoints');
        this._appendTreeChildren(endpointsDiv, rootRequests(collection), topLevelFolders(collection), collection, eventHandlers, pinnedRequests);
        return endpointsDiv;
    }

    /**
     * @param {HTMLElement} parent
     * @param {Array<Object>} endpoints
     * @param {Array<Object>} folders
     * @param {Object} collection
     * @param {Object} eventHandlers
     * @param {Object} pinnedRequests
     * @returns {void}
     */
    _appendTreeChildren(parent, endpoints, folders, collection, eventHandlers, pinnedRequests) {
        endpoints.forEach(endpoint => {
            const endpointDiv = this.createEndpointElement(endpoint, collection, eventHandlers, isPinned(pinnedRequests, collection, endpoint));
            parent.appendChild(endpointDiv);
        });

        folders.forEach(folder => {
            const folderDiv = this.createFolderElement(folder, collection, eventHandlers, pinnedRequests);
            parent.appendChild(folderDiv);
        });
    }

    /**
     * @param {Object} folder
     * @param {string} folder.id
     * @param {string} folder.name
     * @param {Array} folder.endpoints
     * @param {Array} [folder.folders]
     * @param {Object} collection
     * @param {Object} eventHandlers
     * @param {Object} [pinnedRequests]
     * @returns {HTMLDivElement}
     */
    createFolderElement(folder, collection, eventHandlers, pinnedRequests = {}) {
        const folderDiv = el('div', 'folder-item');
        folderDiv.dataset.folderId = folder.id;
        folderDiv.dataset.collectionId = collection.id;

        const folderHeader = el('div', 'folder-header hoverable u-flex u-items-center');

        const folderName = el('div', 'folder-name u-truncate', folder.name);

        const folderToggle = el('div', 'folder-toggle');
        folderToggle.appendChild(el('span', 'icon icon-14 icon-chevron-right'));

        folderHeader.appendChild(folderToggle);
        folderHeader.appendChild(folderName);

        if (eventHandlers.onFolderContextMenu) {
            folderHeader.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                eventHandlers.onFolderContextMenu(e, collection, folder);
            });
        }

        const folderEndpoints = el('div', 'folder-endpoints');
        this._appendTreeChildren(folderEndpoints, folder.endpoints || [], folder.folders || [], collection, eventHandlers, pinnedRequests);

        folderDiv.appendChild(folderHeader);
        folderDiv.appendChild(folderEndpoints);

        folderHeader.addEventListener('click', async (e) => {
            e.stopPropagation();
            folderDiv.classList.toggle('expanded');
            await this.saveExpansionState();
        });

        return folderDiv;
    }

    /**
     * @param {Object} endpoint
     * @param {string} endpoint.id
     * @param {string} endpoint.method
     * @param {string} endpoint.path
     * @param {Object} collection
     * @param {Object} eventHandlers
     * @param {boolean} [pinned=false]
     * @returns {HTMLDivElement}
     */
    createEndpointElement(endpoint, collection, eventHandlers, pinned = false) {
        const endpointDiv = el('div', 'endpoint-item hoverable u-flex u-items-center');
        endpointDiv.dataset.endpointId = endpoint.id;
        endpointDiv.dataset.collectionId = collection.id;

        const methodSpan = el('span', 'method-pill');
        const protocol = getProtocol(endpoint.protocol);
        const method = endpoint.method || protocol.methodLabel || protocol.defaultMethod;
        methodSpan.dataset.method = method.toUpperCase();
        methodSpan.textContent = method;

        const pathSpan = el('span', 'endpoint-path u-truncate');
        const displayName = endpoint.name || (endpoint.path || '').replace(/^\{\{baseUrl\}\}/, '').split('?')[0] || 'Unnamed Request';
        pathSpan.textContent = displayName;
        const tags = normalizeTags(endpoint.tags);

        const pinBtn = el('span', `icon icon-14 icon-star endpoint-pin-btn${pinned ? ' is-pinned' : ''}`);
        pinBtn.title = pinned ? 'Unpin request' : 'Pin request';
        pinBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            eventHandlers.onTogglePinned?.(collection, endpoint);
        });

        endpointDiv.appendChild(methodSpan);
        endpointDiv.appendChild(pathSpan);
        if (tags.length > 0) {
            endpointDiv.appendChild(this.createTagChips(tags));
        }
        endpointDiv.appendChild(pinBtn);

        if (eventHandlers.onEndpointClick) {
            endpointDiv.addEventListener('click', (e) => {
                e.stopPropagation();
                eventHandlers.onEndpointClick(collection, endpoint);
            });
        }

        if (eventHandlers.onEndpointContextMenu) {
            endpointDiv.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                eventHandlers.onEndpointContextMenu(e, collection, endpoint);
            });
        }

        return endpointDiv;
    }

    /**
     * @param {HTMLDivElement} collectionDiv
     * @param {HTMLDivElement} headerDiv
     * @param {Object} collection
     * @param {Object} eventHandlers
     * @returns {void}
     */
    attachCollectionEventListeners(collectionDiv, headerDiv, collection, eventHandlers) {
        headerDiv.addEventListener('click', async () => {
            collectionDiv.classList.toggle('expanded');
            
            await this.saveExpansionState();
        });

        if (eventHandlers.onContextMenu) {
            collectionDiv.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                e.stopPropagation();
                eventHandlers.onContextMenu(e, collection);
            });
        }
    }

    /** @returns {Object} */
    getExpansionState() {
        const state = {};
        this.container.querySelectorAll('.collection-item').forEach(element => {
            const {collectionId} = element.dataset;
            if (!collectionId) {
                return;
            }
            state[collectionId] = {
                expanded: element.classList.contains('expanded'),
                folders: {}
            };
            element.querySelectorAll('.folder-item').forEach(folderElement => {
                const {folderId} = folderElement.dataset;
                if (folderId) {
                    state[collectionId].folders[folderId] = folderElement.classList.contains('expanded');
                }
            });
        });
        return state;
    }

    /**
     * @param {Object} expansionState
     * @returns {void}
     */
    restoreExpansionState(expansionState) {
        this.container.querySelectorAll('.collection-item').forEach(element => {
            const state = expansionState[element.dataset.collectionId];
            if (!state?.expanded) {
                return;
            }
            element.classList.add('expanded');
            element.querySelectorAll('.folder-item').forEach(folderElement => {
                const {folderId} = folderElement.dataset;
                if (folderId && state.folders[folderId]) {
                    folderElement.classList.add('expanded');
                }
            });
        });
    }

    /** @returns {Promise<void>} */
    async saveExpansionState() {
        if (!this.expansionStore) {
            return;
        }
        
        try {
            const currentState = this.getExpansionState();
            await this.expansionStore.save(currentState);
        } catch (error) {
            logger.scope('collections').warn('Failed to save the tree expansion state', error);
        }
    }

    /** @returns {Promise<void>} */
    async loadAndRestoreExpansionState() {
        if (!this.expansionStore) {
            return;
        }

        try {
            const savedState = await this.expansionStore.load();
            this.restoreExpansionState(savedState);
        } catch (error) {
            logger.scope('collections').warn('Failed to restore the tree expansion state', error);
        }
    }

    /**
     * @param {string} collectionId
     * @param {string} endpointId
     * @returns {void}
     */
    setActiveEndpoint(collectionId, endpointId) {
        this.activeEndpoint = { collectionId, endpointId };
        this.container.querySelectorAll('.endpoint-item').forEach(item => {
            item.classList.toggle('active',
                item.dataset.collectionId === collectionId && item.dataset.endpointId === endpointId);
        });
    }

    /** @returns {void} */
    clearActiveEndpoint() {
        this.activeEndpoint = null;
        const allEndpoints = this.container.querySelectorAll('.endpoint-item');
        allEndpoints.forEach(endpoint => endpoint.classList.remove('active'));
    }
}
