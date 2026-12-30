/* global document, window */
import { WorkspaceTabBar } from '../../src/modules/ui/WorkspaceTabBar.js';

describe('all-tabs list', () => {
    afterEach(() => {
        document.body.click();
    });

    test('the button uses a chevron, not the app-menu icon', () => {
        const bar = new WorkspaceTabBar('tabs');
        const button = bar._createTabListButton();

        expect(button.querySelector('.icon-chevron-down')).not.toBeNull();
        expect(button.querySelector('.icon-menu')).toBeNull();
        expect(button.getAttribute('aria-label')).toBe('All tabs');
    });

    test('labels request tabs with their method or protocol and leaves runner tabs bare', () => {
        document.body.innerHTML = '';
        const bar = new WorkspaceTabBar('tabs');
        bar.tabs = [
            { id: 'a', name: 'Create pet', request: { method: 'POST' } },
            { id: 'b', name: 'Feed', request: { protocol: 'websocket', method: 'GET' } },
            { id: 'c', name: 'Collection Runner', type: 'runner' }
        ];
        const button = document.createElement('button');
        document.body.appendChild(button);

        bar._toggleTabListDropdown(button);

        const pills = [...document.querySelectorAll('.workspace-tab-list-item')]
            .map((item) => item.querySelector('.method-pill')?.textContent ?? null);
        expect(pills).toEqual(['POST', 'WS', null]);
    });
});

describe('new-tab menu placement', () => {
    afterEach(() => {
        document.body.click();
    });

    test('stays inside the window and drops the tooltip while open', () => {
        document.body.innerHTML = '';
        const bar = new WorkspaceTabBar('tabs');
        const button = document.createElement('button');
        button.title = 'New tab';
        button.getBoundingClientRect = () => ({ left: window.innerWidth - 20, bottom: 30 });
        document.body.appendChild(button);

        bar._showNewTabMenu(button);

        const menu = document.querySelector('.workspace-tab-new-menu');
        expect(parseFloat(menu.style.left)).toBeLessThanOrEqual(window.innerWidth - 8);
        expect(button.hasAttribute('title')).toBe(false);

        bar._closeNewTabMenu();
        expect(button.title).toBe('New tab');
    });
});
