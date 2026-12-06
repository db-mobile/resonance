/**
 * @fileoverview Dismissal behaviour of the header primary menu
 * @module shell/primaryMenu
 */

/** @returns {void} */
export function initPrimaryMenu() {
    const primaryMenu = document.getElementById('primary-menu');
    if (!primaryMenu) {
        return;
    }
    document.addEventListener('click', (event) => {
        if (primaryMenu.open && !primaryMenu.contains(event.target)) {
            primaryMenu.open = false;
        }
    });
    primaryMenu.addEventListener('click', (event) => {
        if (event.target.closest('.menu-item')) {
            primaryMenu.open = false;
        }
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && primaryMenu.open) {
            primaryMenu.open = false;
        }
    });
}
