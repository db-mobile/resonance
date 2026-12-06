/**
 * @fileoverview Request queue for the Collection Runner: the ordered list of
 * @module ui/runner/RequestQueue
 */

import { templateLoader } from '../../core/templateLoader.js';
import { translate } from '../../utils/translate.js';
import { escapeHtml } from './runnerDomUtils.js';

export class RequestQueue {
    /**
     * @param {Object} [callbacks]
     * @param {() => void} [callbacks.onChange]
     * @param {(count: number) => void} [callbacks.onCountChange]
     * @param {(index: number) => void} [callbacks.onEditRequest]
     */
    constructor({ onChange, onCountChange, onEditRequest } = {}) {
        this.container = null;
        this.requests = [];
        this.selectedIndex = -1;
        this.missing = new WeakSet();

        this._onChange = onChange || null;
        this._onCountChange = onCountChange || null;
        this._onEditRequest = onEditRequest || null;
    }

    /** @param {HTMLElement} container */
    mount(container) {
        this.container = container;
        this._render();
    }

    /** @returns {number} */
    get count() {
        return this.requests.length;
    }

    /** @returns {string|null} */
    get collectionId() {
        return this.requests[0]?.collectionId ?? null;
    }

    /** @returns {Array<Object>} */
    getRequests() {
        return this.requests;
    }

    /**
     * @param {Array<Object>} requests
     * @param {Set<number>} [missingIndexes]
     */
    setRequests(requests, missingIndexes = new Set()) {
        this.requests = requests ? [...requests] : [];
        this.missing = new WeakSet(this.requests.filter((_, index) => missingIndexes.has(index)));
        this.selectedIndex = -1;
        this._render();
    }

    reset() {
        this.requests = [];
        this.selectedIndex = -1;
        this._render();
    }

    /**
     * @param {Object} collection
     * @param {Object} endpoint
     * @returns {Object}
     */
    static buildRequest(collection, endpoint) {
        return {
            collectionId: collection.id,
            endpointId: endpoint.id,
            name: endpoint.name || endpoint.path,
            method: endpoint.method,
            path: endpoint.path,
            postResponseScript: '',
            overrides: {}
        };
    }

    /**
     * @param {Object} collection
     * @param {Object} endpoint
     */
    addRequest(collection, endpoint) {
        this.appendRequests([{ collection, endpoint }]);
    }

    /** @param {Array<{collection: Object, endpoint: Object}>} entries */
    appendRequests(entries) {
        const bound = this.collectionId;
        const accepted = entries.filter(({ collection }) => !bound || collection.id === bound);
        if (accepted.length === 0) {
            return;
        }
        this.requests.push(...accepted.map(({ collection, endpoint }) => RequestQueue.buildRequest(collection, endpoint)));
        this._render();
        this._emitChange();
    }

    _emitChange() {
        this._onChange?.();
    }

    _render() {
        if (!this.container) {return;}

        if (this.requests.length === 0) {
            this.container.innerHTML = `
                <div class="empty-state-base runner-empty-state">
                    <span class="icon icon-20 icon-plus"></span>
                    <p>${escapeHtml(translate('runner.add_requests_hint', 'Click requests from the left panel to add them'))}</p>
                </div>
            `;
        } else {
            this.container.innerHTML = '';
            this.requests.forEach((request, index) => {
                this.container.appendChild(this._createItem(request, index));
            });
            this._setupDragAndDrop();
        }

        this._onCountChange?.(this.count);
    }

    /**
     * @param {Object} request
     * @param {number} index
     * @returns {HTMLElement}
     */
    _createItem(request, index) {
        const fragment = templateLoader.cloneSync(
            './src/templates/runner/runnerPanel.html',
            'tpl-runner-request-item'
        );

        const el = fragment.firstElementChild;
        el.dataset.index = index;

        if (index === this.selectedIndex) {
            el.classList.add('is-selected');
        }
        if (this.missing.has(request)) {
            el.classList.add('is-missing');
            el.title = translate('runner.request_missing', 'This request no longer exists in its collection');
        }

        const methodEl = el.querySelector('[data-role="method"]');
        if (methodEl) {
            methodEl.textContent = request.method;
            methodEl.dataset.method = request.method;
        }

        const nameEl = el.querySelector('[data-role="name"]');
        if (nameEl) {
            nameEl.textContent = request.name;
        }

        el.querySelector('[data-action="edit-script"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._select(index);
        });

        el.querySelector('[data-action="remove"]')?.addEventListener('click', (e) => {
            e.stopPropagation();
            this._remove(index);
        });

        el.addEventListener('click', () => {
            this._select(index);
        });

        return el;
    }

    _setupDragAndDrop() {
        const items = this.container.querySelectorAll('.runner-request-item');

        items.forEach(item => {
            item.addEventListener('dragstart', (e) => {
                item.classList.add('is-dragging');
                e.dataTransfer.setData('text/plain', item.dataset.index);
            });

            item.addEventListener('dragend', () => {
                item.classList.remove('is-dragging');
                this._reorderFromDOM();
            });

            item.addEventListener('dragover', (e) => {
                e.preventDefault();
                const dragging = this.container.querySelector('.is-dragging');
                if (dragging && dragging !== item) {
                    const rect = item.getBoundingClientRect();
                    const midY = rect.top + rect.height / 2;
                    if (e.clientY < midY) {
                        item.parentNode.insertBefore(dragging, item);
                    } else {
                        item.parentNode.insertBefore(dragging, item.nextSibling);
                    }
                }
            });

            item.addEventListener('drop', (e) => {
                e.preventDefault();
                this._reorderFromDOM();
            });
        });
    }

    _reorderFromDOM() {
        const items = this.container.querySelectorAll('.runner-request-item');
        const newOrder = [];

        items.forEach(item => {
            const index = parseInt(item.dataset.index, 10);
            newOrder.push(this.requests[index]);
        });

        if (newOrder.length === this.requests.length &&
            newOrder.every((request, index) => request === this.requests[index])) {
            return;
        }

        this.requests = newOrder;
        this._render();
        this._emitChange();
    }

    /** @param {number} index */
    _select(index) {
        this.selectedIndex = index;
        this._render();
        this._onEditRequest?.(index);
    }

    /** @param {number} index */
    _remove(index) {
        this.requests.splice(index, 1);

        if (this.selectedIndex === index) {
            this.selectedIndex = -1;
        } else if (this.selectedIndex > index) {
            this.selectedIndex--;
        }

        this._render();
        this._emitChange();
    }
}
