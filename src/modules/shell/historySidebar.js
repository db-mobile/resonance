/**
 * @fileoverview Visibility toggle of the request history sidebar
 * @module shell/historySidebar
 */

/**
 * @param {boolean} [show]
 * @returns {void}
 */
export function setHistoryVisible(show) {
    const historySidebar = document.getElementById('history-sidebar');
    const historyResizerHandle = document.getElementById('history-resizer-handle');
    const historyToggleBtn = document.getElementById('history-toggle-btn');
    if (!historySidebar || !historyResizerHandle) {
        return;
    }
    const visible = show ?? !historySidebar.classList.contains('visible');
    historySidebar.classList.toggle('visible', visible);
    historyResizerHandle.classList.toggle('visible', visible);
    historyToggleBtn?.classList.toggle('active', visible);
}

/** @returns {void} */
export function initHistorySidebarToggle() {
    document.getElementById('history-toggle-btn')?.addEventListener('click', () => setHistoryVisible());
    document.getElementById('close-history-btn')?.addEventListener('click', () => setHistoryVisible(false));
}
