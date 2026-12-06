/**
 * @fileoverview Feature descriptor building the lazily loaded request body editors (JSON, plain text, gRPC)
 * @module features/editors.feature
 */

import { bodyInput, bodyEditorContainer, bodyTextEditorContainer, grpcBodyInput, grpcBodyEditorContainer } from '../core/domElements.js';
import { createLazyEditor, seedEditor } from '../editors/lazyEditor.js';
import { markTabModified } from '../state/activeTab.js';

/**
 * @param {HTMLElement|null} container
 * @param {HTMLTextAreaElement|null} input
 * @returns {{editor: (Object|null), seed: () => void}}
 */
function createMirroredEditor(container, input) {
    if (!container) {
        return { editor: null, seed: () => {} };
    }
    let seeding = false;
    const editor = createLazyEditor(container, {}, (content) => {
        if (input) {
            input.value = content;
        }
        if (!seeding) {
            markTabModified();
        }
    });
    return {
        editor,
        seed: () => seedEditor(editor, input, (flag) => {
            seeding = flag;
        })
    };
}

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const editorsFeature = {
    name: 'editors',
    create() {
        const requestBody = createMirroredEditor(bodyEditorContainer, bodyInput);
        const grpcBody = createMirroredEditor(grpcBodyEditorContainer, grpcBodyInput);
        const requestBodyTextEditor = bodyTextEditorContainer
            ? createLazyEditor(bodyTextEditorContainer, { language: 'plain' }, () => markTabModified())
            : null;
        return {
            requestBodyEditor: requestBody.editor,
            requestBodyTextEditor,
            grpcBodyEditor: grpcBody.editor,
            seed() {
                requestBody.seed();
                grpcBody.seed();
            }
        };
    },
    globals: {
        requestBodyEditor: 'requestBodyEditor',
        requestBodyTextEditor: 'requestBodyTextEditor',
        grpcBodyEditor: 'grpcBodyEditor'
    },
};
