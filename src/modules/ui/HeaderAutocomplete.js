/**
 * @fileoverview Dropdown suggesting header names and common values inside a key-value header list
 * @module ui/HeaderAutocomplete
 */

import { pushEscapeHandler } from './modalEscape.js';
import { positionBelowInput } from './anchoredDropdown.js';
import { VARIABLE_AUTOCOMPLETE_OPEN_EVENT } from './VariableAutocomplete.js';
import { suggestHeaderNames, suggestHeaderValues } from '../request/httpHeaderCatalog.js';

export class HeaderAutocomplete {
    /**
     * @param {Object} options
     * @param {HTMLElement} options.root
     */
    constructor({ root }) {
        this.root = root;
        this.dropdown = null;
        this.input = null;
        this.suggestions = [];
        this.activeIndex = -1;
        this._applying = false;
        this._releaseEscape = null;
        this._blurTimer = null;
        this._onInput = (event) => this._handleInput(event);
        this._onFocusIn = (event) => this._handleFocusIn(event);
        this._onKeydown = (event) => this._handleKeydown(event);
        this._onFocusOut = (event) => this._handleFocusOut(event);
        this._onVariableOpen = () => this._close();
        this._onViewportChange = (event) => this._handleViewportChange(event);
    }

    /** @returns {void} */
    install() {
        if (!this.root) {
            return;
        }
        this.root.addEventListener('input', this._onInput);
        this.root.addEventListener('focusin', this._onFocusIn);
        this.root.addEventListener('keydown', this._onKeydown, true);
        this.root.addEventListener('focusout', this._onFocusOut);
        this.root.addEventListener(VARIABLE_AUTOCOMPLETE_OPEN_EVENT, this._onVariableOpen);
        window.addEventListener('resize', this._onViewportChange);
        window.addEventListener('scroll', this._onViewportChange, true);
    }

    /** @returns {void} */
    destroy() {
        this._close();
        if (this.root) {
            this.root.removeEventListener('input', this._onInput);
            this.root.removeEventListener('focusin', this._onFocusIn);
            this.root.removeEventListener('keydown', this._onKeydown, true);
            this.root.removeEventListener('focusout', this._onFocusOut);
            this.root.removeEventListener(VARIABLE_AUTOCOMPLETE_OPEN_EVENT, this._onVariableOpen);
        }
        window.removeEventListener('resize', this._onViewportChange);
        window.removeEventListener('scroll', this._onViewportChange, true);
        this.dropdown?.remove();
        this.dropdown = null;
    }

    /** @returns {boolean} */
    isOpen() {
        return this.input !== null;
    }

    /**
     * @param {EventTarget|null} target
     * @returns {'key'|'value'|null}
     */
    _fieldKind(target) {
        if (!(target instanceof HTMLInputElement)) {
            return null;
        }
        if (target.classList.contains('key-input')) {
            return 'key';
        }
        return target.classList.contains('value-input') ? 'value' : null;
    }

    /**
     * @param {HTMLInputElement} input
     * @param {'key'|'value'} kind
     * @returns {string[]}
     */
    _suggestionsFor(input, kind) {
        if (input.dataset.varCompleting === 'true') {
            return [];
        }
        if (kind === 'key') {
            return suggestHeaderNames(input.value);
        }
        const keyInput = input.closest('.key-value-row')?.querySelector('.key-input');
        return suggestHeaderValues(keyInput?.value ?? '', input.value);
    }

    /**
     * @param {Event} event
     * @returns {void}
     */
    _handleInput(event) {
        const kind = this._fieldKind(event.target);
        if (!kind || this._applying) {
            return;
        }
        this._show(event.target, this._suggestionsFor(event.target, kind), 0);
    }

    /**
     * @param {FocusEvent} event
     * @returns {void}
     */
    _handleFocusIn(event) {
        if (this._applying || this._fieldKind(event.target) !== 'value' || event.target.value !== '') {
            return;
        }
        this._show(event.target, this._suggestionsFor(event.target, 'value'), -1);
    }

    /**
     * @param {KeyboardEvent} event
     * @returns {void}
     */
    _handleKeydown(event) {
        if (!this.isOpen() || event.target !== this.input) {
            return;
        }
        const count = this.suggestions.length;
        if (event.key === 'ArrowDown') {
            this._setActive((this.activeIndex + 1) % count);
        } else if (event.key === 'ArrowUp') {
            this._setActive((this.activeIndex - 1 + count) % count);
        } else if ((event.key === 'Enter' || event.key === 'Tab') && this.activeIndex >= 0
            && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
            this._select(this.suggestions[this.activeIndex]);
        } else {
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
    }

    /**
     * @param {FocusEvent} event
     * @returns {void}
     */
    _handleFocusOut(event) {
        if (event.target !== this.input) {
            return;
        }
        clearTimeout(this._blurTimer);
        this._blurTimer = setTimeout(() => this._close(), 150);
    }

    /**
     * @param {Event} event
     * @returns {void}
     */
    _handleViewportChange(event) {
        if (event.type === 'scroll' && this.dropdown && event.target instanceof Node && this.dropdown.contains(event.target)) {
            return;
        }
        this._close();
    }

    /**
     * @param {HTMLInputElement} input
     * @param {string[]} suggestions
     * @param {number} activeIndex
     * @returns {void}
     */
    _show(input, suggestions, activeIndex) {
        if (suggestions.length === 0) {
            if (this.input === input || this.input === null) {
                this._close();
            }
            return;
        }
        clearTimeout(this._blurTimer);
        this.input = input;
        this.suggestions = suggestions;
        this._render();
        this._setActive(activeIndex);
        positionBelowInput(this.dropdown, input);
        if (!this._releaseEscape) {
            this._releaseEscape = pushEscapeHandler(() => this._close());
        }
    }

    /** @returns {HTMLElement} */
    _ensureDropdown() {
        if (!this.dropdown) {
            this.dropdown = document.createElement('ul');
            this.dropdown.className = 'header-autocomplete menu menu--autocomplete';
            this.dropdown.setAttribute('role', 'listbox');
            this.dropdown.addEventListener('mousedown', (event) => event.preventDefault());
            document.body.appendChild(this.dropdown);
        }
        return this.dropdown;
    }

    /** @returns {void} */
    _render() {
        const dropdown = this._ensureDropdown();
        dropdown.replaceChildren();
        this.suggestions.forEach((suggestion, index) => {
            const item = document.createElement('li');
            item.className = 'header-autocomplete-item menu-item';
            item.setAttribute('role', 'option');
            item.textContent = suggestion;
            item.addEventListener('mousedown', (event) => {
                event.preventDefault();
                this._select(suggestion);
            });
            item.addEventListener('mouseover', () => this._setActive(index));
            dropdown.appendChild(item);
        });
        dropdown.classList.add('visible');
    }

    /**
     * @param {number} index
     * @returns {void}
     */
    _setActive(index) {
        this.activeIndex = index;
        this.dropdown?.querySelectorAll('.header-autocomplete-item').forEach((item, i) => {
            item.classList.toggle('active', i === index);
            item.setAttribute('aria-selected', i === index ? 'true' : 'false');
            if (i === index) {
                item.scrollIntoView?.({ block: 'nearest' });
            }
        });
    }

    /**
     * @param {string} suggestion
     * @returns {void}
     */
    _select(suggestion) {
        const { input } = this;
        this._close();
        if (!input) {
            return;
        }
        const isKey = input.classList.contains('key-input');
        this._applying = true;
        try {
            input.value = suggestion;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            input.setSelectionRange(suggestion.length, suggestion.length);
        } finally {
            this._applying = false;
        }
        const valueInput = isKey ? input.closest('.key-value-row')?.querySelector('.value-input') : null;
        (valueInput ?? input).focus();
    }

    /** @returns {void} */
    _close() {
        clearTimeout(this._blurTimer);
        this._blurTimer = null;
        if (this.dropdown) {
            this.dropdown.classList.remove('visible');
            this.dropdown.replaceChildren();
        }
        this.input = null;
        this.suggestions = [];
        this.activeIndex = -1;
        if (this._releaseEscape) {
            this._releaseEscape();
            this._releaseEscape = null;
        }
    }
}
