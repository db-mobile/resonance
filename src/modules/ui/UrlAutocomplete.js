import { debounce } from '../utils/debounce.js';
import { pushEscapeHandler } from './modalEscape.js';

export class UrlAutocomplete {
    constructor(urlInputElement, historyController) {
        this.urlInput = urlInputElement;
        this.historyController = historyController;
        this.dropdown = null;
        this.suggestions = [];
        this.activeIndex = -1;
        this._searchSeq = 0;
        this._releaseEscape = null;
        this._debouncedShow = debounce((query) => this._showSuggestions(query), 150);
    }

    init() {
        this._createDOM();
        this._attachListeners();
    }

    _createDOM() {
        const wrapper = document.createElement('div');
        wrapper.className = 'url-autocomplete-wrapper';
        const anchor = this.urlInput.closest('.var-field') ?? this.urlInput;
        anchor.parentNode.insertBefore(wrapper, anchor);
        wrapper.appendChild(anchor);

        if (anchor.style.display === 'none') {
            wrapper.style.display = 'none';
            anchor.style.display = '';
        }

        this.dropdown = document.createElement('ul');
        this.dropdown.className = 'url-autocomplete-dropdown menu menu--anchored menu--autocomplete';
        this.dropdown.setAttribute('role', 'listbox');
        wrapper.appendChild(this.dropdown);
    }

    _attachListeners() {
        this.urlInput.addEventListener('focus', async () => {
            if (!this.urlInput.value.trim()) {
                this._debouncedShow.cancel();
                await this._showSuggestions('');
            }
        });

        this.urlInput.addEventListener('input', () => {
            this._debouncedShow(this.urlInput.value);
        });

        this.urlInput.addEventListener('keydown', (e) => {
            if (!this._isVisible()) { return; }
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                this._setActive(Math.min(this.activeIndex + 1, this.suggestions.length - 1));
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                this._setActive(Math.max(this.activeIndex - 1, -1));
            } else if (e.key === 'Enter' && this.activeIndex >= 0) {
                e.preventDefault();
                e.stopImmediatePropagation();
                this._select(this.suggestions[this.activeIndex]);
            }
        });

        this.urlInput.addEventListener('blur', () => {
            setTimeout(() => this._hide(), 150);
        });

        this.urlInput.addEventListener('variable-autocomplete:open', () => {
            this._debouncedShow.cancel();
            this._hide();
        });
    }

    async _showSuggestions(query) {
        if (this.urlInput.dataset.varCompleting === 'true') {
            this._hide();
            return;
        }
        const seq = ++this._searchSeq;
        const entries = await this.historyController.service.searchHistory(query);
        if (seq !== this._searchSeq) {
            return;
        }

        const seen = new Set();
        const suggestions = [];
        for (const entry of entries) {
            const url = entry.request?.rawUrl || entry.request?.url;
            if (url && !seen.has(url)) {
                seen.add(url);
                suggestions.push(entry);
                if (suggestions.length >= 8) { break; }
            }
        }

        this.suggestions = suggestions;
        this._render();
    }

    _render() {
        this.dropdown.innerHTML = '';
        this.activeIndex = -1;

        if (this.suggestions.length === 0) {
            this._hide();
            return;
        }

        this.suggestions.forEach((entry, index) => {
            const li = document.createElement('li');
            li.className = 'url-autocomplete-item menu-item';
            li.setAttribute('role', 'option');

            const method = entry.request.method || 'GET';
            const url = entry.request.rawUrl || entry.request.url || '';
            const time = this.historyController.service.formatTimestamp(entry.timestamp);

            const methodEl = document.createElement('span');
            methodEl.className = 'url-autocomplete-method';
            methodEl.textContent = method;
            methodEl.style.color = this.historyController.service.getMethodColor(method);

            const urlEl = document.createElement('span');
            urlEl.className = 'url-autocomplete-url';
            urlEl.title = url;
            urlEl.textContent = url;

            const timeEl = document.createElement('span');
            timeEl.className = 'url-autocomplete-time caption dim-label';
            timeEl.textContent = time;

            li.append(methodEl, urlEl, timeEl);

            li.addEventListener('mousedown', (e) => {
                e.preventDefault();
                this._select(entry);
            });

            li.addEventListener('mouseover', () => this._setActive(index));

            this.dropdown.appendChild(li);
        });

        this.dropdown.classList.add('visible');
        if (!this._releaseEscape) {
            this._releaseEscape = pushEscapeHandler(() => this._hide());
        }
    }

    _setActive(index) {
        const items = this.dropdown.querySelectorAll('.url-autocomplete-item');
        items.forEach((el, i) => el.classList.toggle('active', i === index));
        this.activeIndex = index;
    }

    _select(entry) {
        this._hide();
        this.historyController.handleHistorySelect(entry);
    }

    _hide() {
        this.dropdown.classList.remove('visible');
        this.activeIndex = -1;
        if (this._releaseEscape) {
            this._releaseEscape();
            this._releaseEscape = null;
        }
    }

    _isVisible() {
        return this.dropdown.classList.contains('visible');
    }
}
