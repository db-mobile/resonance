/* global document, KeyboardEvent, DOMParser */
import fs from 'fs';
import path from 'path';
import { pushEscapeHandler, escapeHandlerCount } from '../../src/modules/ui/modalEscape.js';
import { EnvironmentSelector } from '../../src/modules/ui/EnvironmentSelector.js';
import { templateLoader } from '../../src/modules/core/templateLoader.js';

const SELECTOR_TEMPLATE = './src/templates/environment/environmentSelector.html';

const pressEscape = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

describe('migrated dialogs share one Escape stack', () => {
    afterEach(() => {
        document.body.innerHTML = '';
        expect(escapeHandlerCount()).toBe(0);
    });

    describe('EnvironmentSelector dropdown', () => {
        let selector;

        beforeEach(() => {
            document.body.innerHTML = '<div id="env-container"></div>';
            selector = new EnvironmentSelector(
                {
                    getAllEnvironments: jest.fn().mockResolvedValue([]),
                    getActiveEnvironmentId: jest.fn().mockResolvedValue(null)
                },
                jest.fn(),
                jest.fn()
            );
            selector.dropdown = document.createElement('div');
            document.body.appendChild(selector.dropdown);
        });

        test('closing the dropdown releases its registration', () => {
            selector.releaseEscape = pushEscapeHandler(() => selector.closeDropdown());
            selector.isOpen = true;
            expect(escapeHandlerCount()).toBe(1);

            selector.closeDropdown();

            expect(selector.isOpen).toBe(false);
            expect(escapeHandlerCount()).toBe(0);
        });

        test('Escape closes the dropdown and leaves nothing registered', () => {
            selector.releaseEscape = pushEscapeHandler(() => selector.closeDropdown());
            selector.isOpen = true;

            pressEscape();

            expect(selector.isOpen).toBe(false);
            expect(escapeHandlerCount()).toBe(0);
        });

        test('closing twice is harmless', () => {
            selector.releaseEscape = pushEscapeHandler(() => selector.closeDropdown());
            selector.isOpen = true;

            selector.closeDropdown();
            selector.closeDropdown();

            expect(escapeHandlerCount()).toBe(0);
        });

        test('the real open/close cycle registers and releases exactly once', async () => {
            templateLoader.cache.set(
                SELECTOR_TEMPLATE,
                new DOMParser().parseFromString(
                    fs.readFileSync(
                        path.join(process.cwd(), 'src/templates/environment/environmentSelector.html'),
                        'utf8'
                    ),
                    'text/html'
                )
            );
            document.body.innerHTML += '<button id="env-selector-btn"></button>';

            await selector.openDropdown();
            expect(selector.isOpen).toBe(true);
            expect(escapeHandlerCount()).toBe(1);

            pressEscape();

            expect(selector.isOpen).toBe(false);
            expect(escapeHandlerCount()).toBe(0);
        });
    });

    describe('EnvironmentSelector reopened while open', () => {
        let selector;

        beforeEach(() => {
            templateLoader.cache.set(
                SELECTOR_TEMPLATE,
                new DOMParser().parseFromString(
                    fs.readFileSync(path.join(process.cwd(), 'src/templates/environment/environmentSelector.html'), 'utf8'),
                    'text/html'
                )
            );
            document.body.innerHTML = '<div id="env-container"></div><button id="env-selector-btn"></button>';
            selector = new EnvironmentSelector(
                {
                    getAllEnvironments: jest.fn().mockResolvedValue([{ id: 'e1', name: 'Dev' }]),
                    getActiveEnvironmentId: jest.fn().mockResolvedValue('e1'),
                    getActiveEnvironment: jest.fn().mockResolvedValue(null)
                },
                jest.fn(),
                jest.fn()
            );
            selector.dropdown = document.createElement('div');
            document.body.appendChild(selector.dropdown);
        });

        test('refreshing an open dropdown keeps one Escape registration', async () => {
            await selector.openDropdown();
            await selector.refresh();
            expect(escapeHandlerCount()).toBe(1);

            pressEscape();

            expect(selector.isOpen).toBe(false);
            expect(escapeHandlerCount()).toBe(0);
        });

        test('two opens racing each other register once', async () => {
            await Promise.all([selector.openDropdown(), selector.openDropdown()]);
            expect(escapeHandlerCount()).toBe(1);

            pressEscape();

            expect(escapeHandlerCount()).toBe(0);
        });

        test('closing while the open is still loading leaves it closed', async () => {
            const opening = selector.openDropdown();
            selector.closeDropdown();
            await opening;

            expect(selector.isOpen).toBe(false);
            expect(escapeHandlerCount()).toBe(0);
        });
    });
});
