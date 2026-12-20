/* global document */
import { WorkspaceTabBar } from '../../src/modules/ui/WorkspaceTabBar.js';

function openMenu(closedTabs) {
    document.body.innerHTML = '';
    const bar = new WorkspaceTabBar('tabs');
    bar.onTabCreate = jest.fn();
    bar.onReopenClosed = jest.fn();
    if (closedTabs) {
        bar.getClosedTabs = () => closedTabs;
    }
    const button = document.createElement('button');
    document.body.appendChild(button);
    bar._showNewTabMenu(button);
    return { bar, menu: document.querySelector('.workspace-tab-new-menu'), entry: document.querySelector('.workspace-tab-recently-closed') };
}

describe('new-tab menu: recently closed tabs', () => {
    afterEach(() => {
        document.body.click();
    });

    test('the section is left out while nothing was closed', () => {
        for (const closedTabs of [[], null]) {
            const { menu, entry } = openMenu(closedTabs);

            expect(entry).toBeNull();
            expect(menu.querySelector('.menu-separator')).toBeNull();
            expect(menu.children).toHaveLength(6);
        }
    });

    test('lists closed tabs under a heading below the protocols and reopens the clicked one', () => {
        const { bar, menu, entry } = openMenu([
            { id: 'c', name: 'POST Api', request: { url: 'https://example.com/api' } },
            { id: 'b', name: '', request: { url: 'https://example.com/b' } }
        ]);

        const items = [...menu.querySelectorAll('.workspace-tab-closed-item')];
        expect(entry.textContent).toBe('Recently closed tabs');
        expect(entry.previousElementSibling.classList.contains('menu-separator')).toBe(true);
        expect(entry.nextElementSibling).toBe(items[0]);
        expect(items.map(item => item.textContent)).toEqual(['POST Api', 'https://example.com/b']);
        expect(items[0].title).toBe('https://example.com/api');

        items[1].click();

        expect(bar.onReopenClosed).toHaveBeenCalledWith(1);
        expect(bar.onTabCreate).not.toHaveBeenCalled();
        expect(document.querySelector('.workspace-tab-new-menu')).toBeNull();
    });

    test('shows the five most recent only', () => {
        const { menu } = openMenu(Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `Tab ${i}` })));

        expect([...menu.querySelectorAll('.workspace-tab-closed-item')].map(item => item.textContent))
            .toEqual(['Tab 0', 'Tab 1', 'Tab 2', 'Tab 3', 'Tab 4']);
    });
});
