/* global document, window */
import { HeaderAutocomplete } from '../../src/modules/ui/HeaderAutocomplete.js';
import { VARIABLE_AUTOCOMPLETE_OPEN_EVENT } from '../../src/modules/ui/VariableAutocomplete.js';
import { escapeHandlerCount } from '../../src/modules/ui/modalEscape.js';

function setup() {
    document.body.innerHTML = '';
    const root = document.createElement('div');
    root.innerHTML = '<div class="key-value-row"><input class="key-input"><input class="value-input"></div>';
    document.body.appendChild(root);
    const ac = new HeaderAutocomplete({ root });
    ac.install();
    return { root, ac, key: root.querySelector('.key-input'), value: root.querySelector('.value-input') };
}

function type(input, text) {
    input.focus();
    input.value = text;
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function press(input, key, init = {}) {
    const event = new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    input.dispatchEvent(event);
    return event;
}

const items = () => [...document.querySelectorAll('.header-autocomplete-item')].map(item => item.textContent);

describe('HeaderAutocomplete', () => {
    let ctx;

    beforeEach(() => {
        ctx = setup();
    });

    afterEach(() => {
        ctx.ac.destroy();
    });

    test('suggests header names while typing a key and highlights the first', () => {
        type(ctx.key, 'content-t');

        expect(items()).toEqual(['Content-Type']);
        expect(document.querySelector('.header-autocomplete-item.active').textContent).toBe('Content-Type');
        expect(document.querySelector('.header-autocomplete').classList.contains('visible')).toBe(true);
    });

    test('Tab accepts the name, fires input and moves to the value with its suggestions', () => {
        const onInput = jest.fn();
        ctx.root.addEventListener('input', onInput);
        type(ctx.key, 'content-t');
        onInput.mockClear();

        const event = press(ctx.key, 'Tab');

        expect(event.defaultPrevented).toBe(true);
        expect(ctx.key.value).toBe('Content-Type');
        expect(onInput).toHaveBeenCalledTimes(1);
        expect(document.activeElement).toBe(ctx.value);
        expect(items()[0]).toBe('application/json');
        expect(document.querySelector('.header-autocomplete-item.active')).toBeNull();
    });

    test('Tab and Enter pass through while no value is highlighted', () => {
        ctx.key.value = 'Accept';
        ctx.value.focus();

        expect(ctx.ac.isOpen()).toBe(true);
        expect(press(ctx.value, 'Tab').defaultPrevented).toBe(false);
        expect(press(ctx.value, 'Enter').defaultPrevented).toBe(false);
        expect(ctx.value.value).toBe('');
    });

    test('arrow keys pick a value and Enter accepts it without reopening', () => {
        ctx.key.value = 'Authorization';
        ctx.value.focus();
        press(ctx.value, 'ArrowDown');
        press(ctx.value, 'ArrowDown');

        press(ctx.value, 'Enter');

        expect(ctx.value.value).toBe('Basic ');
        expect(ctx.ac.isOpen()).toBe(false);
        expect(document.activeElement).toBe(ctx.value);
    });

    test('Ctrl+Enter is left for the send shortcut', () => {
        type(ctx.key, 'acc');

        expect(press(ctx.key, 'Enter', { ctrlKey: true }).defaultPrevented).toBe(false);
        expect(ctx.key.value).toBe('acc');
    });

    test('a click accepts a suggestion', () => {
        type(ctx.key, 'user');

        document.querySelector('.header-autocomplete-item')
            .dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));

        expect(ctx.key.value).toBe('User-Agent');
    });

    test('stays closed for unknown headers and filled values', () => {
        type(ctx.key, 'zzz');
        expect(ctx.ac.isOpen()).toBe(false);

        ctx.key.value = 'X-Custom';
        ctx.value.focus();
        expect(ctx.ac.isOpen()).toBe(false);

        ctx.key.value = 'Accept';
        ctx.value.value = 'text/html';
        ctx.key.focus();
        ctx.value.focus();
        expect(ctx.ac.isOpen()).toBe(false);
    });

    test('stands down for variable completion', () => {
        type(ctx.key, 'acc');
        ctx.key.dispatchEvent(new window.CustomEvent(VARIABLE_AUTOCOMPLETE_OPEN_EVENT, { bubbles: true }));
        expect(ctx.ac.isOpen()).toBe(false);

        ctx.key.dataset.varCompleting = 'true';
        type(ctx.key, 'acc');
        expect(ctx.ac.isOpen()).toBe(false);
    });

    test('registers one Escape handler while open and releases it on close', () => {
        const before = escapeHandlerCount();
        type(ctx.key, 'acc');
        type(ctx.key, 'acce');
        expect(escapeHandlerCount()).toBe(before + 1);

        type(ctx.key, 'zzz');
        expect(escapeHandlerCount()).toBe(before);
    });

    test('closes shortly after the input loses focus', () => {
        jest.useFakeTimers();
        type(ctx.key, 'acc');
        ctx.key.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true }));
        jest.advanceTimersByTime(200);

        expect(ctx.ac.isOpen()).toBe(false);
        jest.useRealTimers();
    });
});
