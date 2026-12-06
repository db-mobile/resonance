import { BaseModal } from './BaseModal.js';

const TEMPLATE_PATH = './src/templates/dialogs/textInputDialog.html';

/** Shared lifecycle for the rename and tag-entry dialogs. */
export class TextInputDialog extends BaseModal {
    /** @param {{prefix: string, defaults: Object, parseValue: Function, inputAttrs?: Object<string, string>}} config */
    constructor(config) {
        super();
        this.config = config;
        this.resolve = null;
    }

    /** @returns {Promise<*>} */
    show(text, options = {}) {
        return new Promise((resolve) => {
            this.resolve = resolve;
            const { prefix, defaults, inputAttrs = {} } = this.config;
            const dialog = this.mount({
                overlayClass: `${prefix}-dialog-overlay`,
                dialogClass: `${prefix}-dialog modal-dialog modal-dialog--sm`,
                templatePath: TEMPLATE_PATH,
                templateId: 'tpl-text-input-dialog',
                header: { title: options.title || defaults.title, closeId: `${prefix}-close-btn` }
            });

            const label = dialog.querySelector('[data-role="label"]');
            const input = dialog.querySelector('[data-role="input"]');
            const cancel = dialog.querySelector('[data-role="cancel"]');
            const confirm = dialog.querySelector('[data-role="confirm"]');

            input.id = `${prefix}-input`;
            cancel.id = `${prefix}-cancel-btn`;
            confirm.id = `${prefix}-confirm-btn`;
            label.htmlFor = input.id;
            label.textContent = options.label || defaults.label;
            confirm.textContent = options.confirmText || defaults.confirmText;
            for (const [name, value] of Object.entries(inputAttrs)) {
                input.setAttribute(name, value);
            }

            input.value = text;
            cancel.addEventListener('click', () => this.onDismiss());
            confirm.addEventListener('click', () => this.confirm(input.value));
            input.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {this.confirm(input.value);}
            });
            input.focus();
            input.select();
        });
    }

    confirm(text) {
        const value = this.config.parseValue(text);
        if (value !== undefined) {this._settle(value);}
    }

    onDismiss() {
        this._settle(null);
    }

    _settle(value) {
        this.resolve?.(value);
        this.resolve = null;
        this.destroy();
    }
}
