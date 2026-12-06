/**
 * @fileoverview Shared CodeMirror theme utilities.
 * @module editors/editorTheme
 */

import { EditorView } from '@codemirror/view';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment } from '@codemirror/state';
import { tags } from '@lezer/highlight';

const THEME_CHANGED_EVENT = 'resonance:theme-changed';

export const baseEditorTheme = EditorView.theme({
    '&.cm-editor': {
        height: '100%'
    },
    '.cm-scroller': {
        overflow: 'auto'
    },
    '.cm-gutters': {
        border: 'none',
        paddingRight: '8px'
    },
    '.cm-content': {
        padding: '4px 0'
    },
    '.cm-line': {
        padding: '0 8px'
    },
    '.cm-placeholder': {
        color: 'var(--dim-fg-color)',
        fontStyle: 'italic'
    },
    '.cm-tooltip': {
        backgroundColor: 'var(--popover-bg-color)',
        color: 'var(--popover-fg-color)',
        border: 'none',
        borderRadius: 'var(--radius-small)',
        boxShadow: 'var(--shadow-popover)'
    },
    '.cm-tooltip:has(> .var-tooltip)': {
        padding: '0'
    },
    '.cm-tooltip-autocomplete ul li[aria-selected]': {
        backgroundColor: 'var(--accent-bg-color)',
        color: 'var(--accent-fg-color)'
    },
    '.cm-tooltip-autocomplete .cm-completionDetail': {
        marginLeft: 'var(--space-3)',
        fontStyle: 'normal',
        opacity: 'var(--dim-opacity)'
    }
});


/** @returns {boolean} */
function isDarkMode() {
    const theme = document.documentElement.getAttribute('data-theme');
    if (theme === 'dark') {
        return true;
    }
    if (theme === 'system') {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
    return false;
}

const lightHighlightStyle = HighlightStyle.define([
    { tag: tags.keyword,        color: '#613583' },
    { tag: tags.atom,           color: '#c64600' },
    { tag: tags.bool,           color: '#c64600' },
    { tag: tags.null,           color: '#c64600' },
    { tag: tags.number,         color: '#c64600' },
    { tag: tags.string,         color: '#15772e' },
    { tag: tags.propertyName,   color: '#1a5fb4' },
    { tag: tags.comment,        color: '#77767b', fontStyle: 'italic' },
    { tag: tags.operator,       color: '#a51d2d' },
    { tag: tags.punctuation,    color: '#3d3846' },
    { tag: tags.bracket,        color: '#3d3846' },
    { tag: tags.typeName,       color: '#613583' },
    { tag: tags.variableName,   color: '#905400' },
    { tag: tags.function(tags.variableName), color: '#1a5fb4' },
    { tag: tags.tagName,        color: '#a51d2d' },
    { tag: tags.attributeName,  color: '#613583' },
    { tag: tags.attributeValue, color: '#15772e' },
]);

const darkHighlightStyle = HighlightStyle.define([
    { tag: tags.keyword,        color: '#dc8add' },
    { tag: tags.atom,           color: '#ffbe6f' },
    { tag: tags.bool,           color: '#ffbe6f' },
    { tag: tags.null,           color: '#ffbe6f' },
    { tag: tags.number,         color: '#ffbe6f' },
    { tag: tags.string,         color: '#8ff0a4' },
    { tag: tags.propertyName,   color: '#99c1f1' },
    { tag: tags.comment,        color: '#9a9996', fontStyle: 'italic' },
    { tag: tags.operator,       color: '#93ddc2' },
    { tag: tags.punctuation,    color: '#deddda' },
    { tag: tags.bracket,        color: '#deddda' },
    { tag: tags.typeName,       color: '#f8e45c' },
    { tag: tags.variableName,   color: '#f8e45c' },
    { tag: tags.function(tags.variableName), color: '#99c1f1' },
    { tag: tags.tagName,        color: '#f66151' },
    { tag: tags.attributeName,  color: '#ffbe6f' },
    { tag: tags.attributeValue, color: '#8ff0a4' },
]);

const lightHighlighting = syntaxHighlighting(lightHighlightStyle);
const darkHighlighting = syntaxHighlighting(darkHighlightStyle);

/** @returns {import('@codemirror/state').Extension} */
function getHighlighting() {
    return isDarkMode() ? darkHighlighting : lightHighlighting;
}

/** @returns {{ extension: import('@codemirror/state').Extension, attach: (view: import('@codemirror/view').EditorView) => void, dispose: () => void }} */
export function createThemedHighlighting() {
    const compartment = new Compartment();
    let view = null;
    const onChange = () => {
        if (!view) {
            return;
        }
        try {
            view.dispatch({ effects: compartment.reconfigure(getHighlighting()) });
        } catch (_) {
        }
    };
    window.addEventListener(THEME_CHANGED_EVENT, onChange);
    return {
        extension: compartment.of(getHighlighting()),
        attach(v) { view = v; },
        dispose() {
            window.removeEventListener(THEME_CHANGED_EVENT, onChange);
            view = null;
        }
    };
}
