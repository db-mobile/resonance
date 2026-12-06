/**
 * @fileoverview Feature descriptor wiring the settings stack for the
 * @module features/settings.feature
 */

import { ThemeManager } from '../settings/ThemeManager.js';
import { LayoutManager } from '../settings/LayoutManager.js';
import { HttpVersionManager } from '../settings/HttpVersionManager.js';
import { TimeoutManager } from '../settings/TimeoutManager.js';
import { SettingsModal } from '../ui/SettingsModal.js';
import { i18n } from '../../i18n/I18nManager.js';

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const settingsFeature = {
    name: 'settings',
    create(ctx) {
        const themeManager = new ThemeManager();
        const layoutManager = new LayoutManager();
        const httpVersionManager = new HttpVersionManager();
        const timeoutManager = new TimeoutManager();

        const modal = new SettingsModal({
            themeManager,
            i18nManager: i18n,
            httpVersionManager,
            timeoutManager,
            proxyController: ctx.get('proxyController'),
            certificateController: ctx.get('certificateController'),
            layoutManager
        });

        return { themeManager, layoutManager, httpVersionManager, timeoutManager, modal };
    },
    globals: { settingsModal: 'modal' },
    init({ modal, layoutManager }) {
        document.getElementById('settings-btn')?.addEventListener('click', () => modal.show());

        const layoutToggleBtn = document.getElementById('layout-toggle-btn');
        if (layoutToggleBtn) {
            const syncLayoutToggle = (layout) => {
                layoutToggleBtn.setAttribute('aria-checked', String(layout === 'side-by-side'));
            };
            syncLayoutToggle(layoutManager.getLayout());
            layoutManager.addChangeListener(syncLayoutToggle);
            layoutToggleBtn.addEventListener('click', () => layoutManager.toggle());
        }
    },
};
