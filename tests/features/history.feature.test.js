/* global document */
import { historyFeature } from '../../src/modules/features/history.feature.js';
import { HistoryController } from '../../src/modules/controllers/HistoryController.js';

jest.mock('../../src/modules/ui/ConfirmDialog.js', () => ({
    ConfirmDialog: jest.fn().mockImplementation(() => ({ show: jest.fn() }))
}));

function makeContext(shared = {}) {
    return {
        backendAPI: { store: { get: jest.fn().mockResolvedValue([]), set: jest.fn() } },
        get: (name) => shared[name]
    };
}

describe('history feature', () => {
    beforeEach(() => {
        document.body.innerHTML = `
            <div id="history-sidebar"></div>
            <div id="history-resizer-handle"></div>
            <button id="history-toggle-btn"></button>
            <button id="close-history-btn"></button>
        `;
    });

    test('builds one service shared by the renderer and the controller', () => {
        const instances = historyFeature.create(makeContext());

        expect(instances.controller).toBeInstanceOf(HistoryController);
        expect(instances.renderer.service).toBe(instances.service);
        expect(instances.controller.service).toBe(instances.service);
        expect(instances.service.repository).toBe(instances.repository);
        expect(historyFeature.globals).toEqual({ historyController: 'controller' });
    });

    test('selecting an entry in the renderer opens it in the workspace', async () => {
        const workspaceTabController = { loadHistoryEntry: jest.fn().mockResolvedValue(undefined) };
        const instances = historyFeature.create(makeContext({ workspaceTabController }));
        const entry = { id: 'h1', request: { url: 'https://example.test' } };

        await instances.renderer.onHistorySelect(entry);

        expect(workspaceTabController.loadHistoryEntry).toHaveBeenCalledWith(entry);
    });

    test('init wires the sidebar toggle and close buttons', () => {
        historyFeature.init();
        const sidebar = document.getElementById('history-sidebar');

        document.getElementById('history-toggle-btn').click();
        expect(sidebar.classList.contains('visible')).toBe(true);

        document.getElementById('close-history-btn').click();
        expect(sidebar.classList.contains('visible')).toBe(false);
    });
});
