/**
 * @fileoverview JSON Editor using CodeMirror for editable JSON content
 * @module editors/jsonEditor
 */

import { placeholder } from '@codemirror/view';
import { json } from '@codemirror/lang-json';
import { autocompletion, completionKeymap } from '@codemirror/autocomplete';
import { BaseCodeEditor } from './BaseCodeEditor.js';
import { variableSupport } from './variableExtension.js';
import { app } from '../core/appContext.js';

export class JSONEditor extends BaseCodeEditor {
    /** @returns {Array} */
    getKeymaps() {
        return [...completionKeymap, ...super.getKeymaps()];
    }

    /** @returns {Array} */
    getExtensions() {
        return [
            json(),
            autocompletion(),
            ...variableSupport(() => app.variableContext),
            placeholder('{"userId": 123, "limit": 10}')
        ];
    }
}
