import { ChangeEmitter } from '../services/ChangeEmitter.js';
import { UiPreference } from '../storage/UiPreferencesRepository.js';

const LAYOUTS = Object.freeze(['stacked', 'side-by-side']);

export class LayoutManager {
    /** @param {import('../storage/UiPreferencesRepository.js').UiPreferencesRepository} preferences */
    constructor(preferences) {
        this.preferences = preferences;
        this.currentLayout = 'stacked';
        this._events = new ChangeEmitter();
        this.ready = this.loadSavedLayout();
    }

    async loadSavedLayout() {
        try {
            const saved = await this.preferences.get(UiPreference.LAYOUT);
            if (LAYOUTS.includes(saved)) {
                this.currentLayout = saved;
            }
        } catch {}
        this._events.emit(this.currentLayout);
    }

    /**
     * @param {(layout: string) => void} callback
     * @returns {void}
     */
    addChangeListener(callback) {
        this._events.add(callback);
    }

    /** @returns {string} */
    getLayout() {
        return this.currentLayout;
    }

    /** @param {string} layout */
    async setLayout(layout) {
        if (!LAYOUTS.includes(layout) || layout === this.currentLayout) {
            return;
        }
        this.currentLayout = layout;
        this._events.emit(layout);
        try {
            await this.preferences.set(UiPreference.LAYOUT, layout);
        } catch {}
    }

    async toggle() {
        await this.setLayout(this.currentLayout === 'stacked' ? 'side-by-side' : 'stacked');
    }
}
