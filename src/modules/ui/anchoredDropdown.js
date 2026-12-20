/**
 * @fileoverview Positions a fixed dropdown under (or above) the input it completes
 * @module ui/anchoredDropdown
 */

const MIN_WIDTH = 240;
const MAX_LIST_HEIGHT = 320;
const MIN_LIST_HEIGHT = 120;
const VIEWPORT_MARGIN = 8;
const GAP = 3;

/**
 * @param {HTMLElement|null} dropdown
 * @param {HTMLElement|null} input
 * @returns {void}
 */
export function positionBelowInput(dropdown, input) {
    if (!dropdown || !input) {
        return;
    }
    const rect = input.getBoundingClientRect();
    const { style } = dropdown;
    style.left = `${Math.round(rect.left)}px`;
    style.width = `${Math.round(Math.max(rect.width, MIN_WIDTH))}px`;
    const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 0;
    const spaceBelow = viewportHeight ? viewportHeight - rect.bottom - GAP - VIEWPORT_MARGIN : Infinity;
    const spaceAbove = viewportHeight ? rect.top - GAP - VIEWPORT_MARGIN : Infinity;
    if (viewportHeight && spaceBelow < MIN_LIST_HEIGHT && spaceAbove > spaceBelow) {
        style.top = '';
        style.bottom = `${Math.round(viewportHeight - rect.top + GAP)}px`;
        style.maxHeight = `${Math.round(Math.min(MAX_LIST_HEIGHT, spaceAbove))}px`;
    } else {
        style.bottom = '';
        style.top = `${Math.round(rect.bottom + GAP)}px`;
        style.maxHeight = `${Math.round(Math.min(MAX_LIST_HEIGHT, spaceBelow))}px`;
    }
}
