/* global document, DOMParser */
import fs from 'fs';
import path from 'path';
import { templateLoader } from '../../src/modules/core/templateLoader.js';
import { DiagnosticsDialog } from '../../src/modules/ui/DiagnosticsDialog.js';

const TEMPLATE_PATH = './src/templates/settings/diagnosticsDialog.html';

function seedTemplate() {
    const html = fs.readFileSync(path.join(process.cwd(), TEMPLATE_PATH), 'utf8');
    templateLoader.cache.set(TEMPLATE_PATH, new DOMParser().parseFromString(html, 'text/html'));
}

describe('DiagnosticsDialog', () => {
    let backendAPI;
    let writeText;

    const output = () => document.querySelector('[data-role="diagnostics-report"]');
    const copyBtn = () => document.querySelector('[data-role="diagnostics-copy"]');
    const openBtn = () => document.querySelector('[data-role="diagnostics-open-log-dir"]');

    beforeEach(() => {
        seedTemplate();
        backendAPI = {
            diagnostics: {
                report: jest.fn().mockResolvedValue('Resonance diagnostics\nVersion: 3.7.0'),
                openLogDir: jest.fn().mockResolvedValue(undefined)
            }
        };
        writeText = jest.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    });

    afterEach(() => {
        document.body.innerHTML = '';
    });

    test('shows the report for review and enables copy once it has loaded', async () => {
        let resolveReport;
        backendAPI.diagnostics.report.mockReturnValue(new Promise((resolve) => { resolveReport = resolve; }));
        const dialog = new DiagnosticsDialog(backendAPI);

        const shown = dialog.show();
        expect(copyBtn().disabled).toBe(true);
        expect(output().textContent).toBe('Collecting…');

        resolveReport('Resonance diagnostics\nVersion: 3.7.0');
        await shown;

        expect(output().textContent).toBe('Resonance diagnostics\nVersion: 3.7.0');
        expect(copyBtn().disabled).toBe(false);
    });

    test('copies exactly the shown report', async () => {
        await new DiagnosticsDialog(backendAPI).show();

        copyBtn().click();
        await Promise.resolve();

        expect(writeText).toHaveBeenCalledWith('Resonance diagnostics\nVersion: 3.7.0');
    });

    test('opens the log folder', async () => {
        await new DiagnosticsDialog(backendAPI).show();

        openBtn().click();

        expect(backendAPI.diagnostics.openLogDir).toHaveBeenCalledTimes(1);
    });

    test('shows the failure and keeps copy disabled when the report cannot be built', async () => {
        backendAPI.diagnostics.report.mockRejectedValue('log dir unreadable');

        await new DiagnosticsDialog(backendAPI).show();

        expect(output().textContent).toBe('Could not build the report: log dir unreadable');
        expect(copyBtn().disabled).toBe(true);
    });

    test('does not open twice', async () => {
        const dialog = new DiagnosticsDialog(backendAPI);

        await dialog.show();
        await dialog.show();

        expect(document.querySelectorAll('.diagnostics-dialog')).toHaveLength(1);
        expect(backendAPI.diagnostics.report).toHaveBeenCalledTimes(1);
    });
});
