/**
 * @fileoverview Request body editor proxy that loads its CodeMirror bundle on first use
 * @module editors/lazyEditor
 */

import { loadEditor } from './editorLoader.js';

/**
 * @param {HTMLElement|null} container
 * @param {Object} options
 * @param {((content: string) => void)|null} changeCallback
 * @returns {Object}
 */
export function createLazyEditor(container, options, changeCallback) {
    let instance = null;
    let loadStarted = false;
    let pendingContent = null;

    function ensure() {
        if (instance || !container || loadStarted) { return; }
        loadStarted = true;
        loadEditor('requestBody').then((RequestBodyEditor) => {
            instance = new RequestBodyEditor(container, options);
            if (pendingContent !== null) {
                instance.setContent(pendingContent);
                pendingContent = null;
            }
            if (changeCallback) {
                instance.onChange(changeCallback);
            }
        });
    }

    return {
        setContent(content) {
            if (instance) { instance.setContent(content); }
            else { pendingContent = content; ensure(); }
        },
        getContent() { return instance ? instance.getContent() : (pendingContent ?? ''); },
        formatJSONWithFeedback() { instance?.formatJSONWithFeedback(); },
        ensure() { ensure(); }
    };
}

/**
 * @param {Object|null} editor
 * @param {HTMLTextAreaElement|null} input
 * @param {(flag: boolean) => void} setFlag
 * @returns {void}
 */
export function seedEditor(editor, input, setFlag) {
    if (!editor || !input || !input.value) {
        return;
    }
    setFlag(true);
    editor.setContent(input.value);
    setTimeout(() => {
        setFlag(false);
    }, 0);
}
