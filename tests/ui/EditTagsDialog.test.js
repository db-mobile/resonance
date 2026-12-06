/* global document, DOMParser */
import fs from 'fs';
import path from 'path';
import { templateLoader } from '../../src/modules/core/templateLoader.js';
import { EditTagsDialog } from '../../src/modules/ui/EditTagsDialog.js';

const TEMPLATE = './src/templates/dialogs/textInputDialog.html';

beforeAll(() => {
    const html = fs.readFileSync(path.join(process.cwd(), 'src/templates/dialogs/textInputDialog.html'), 'utf8');
    templateLoader.cache.set(TEMPLATE, new DOMParser().parseFromString(html, 'text/html'));
});

afterEach(() => { document.body.innerHTML = ''; });

const input = () => document.querySelector('#edit-tags-input');

describe('EditTagsDialog', () => {
    test('shows the current tags and resolves the parsed, normalized list on confirm', async () => {
        const dialog = new EditTagsDialog();
        const result = dialog.show(['smoke', 'Pets'], { title: 'Edit Tags', label: 'Tags:', confirmText: 'Save' });

        expect(input().value).toBe('smoke, Pets');
        expect(document.querySelector('[data-role="title"]').textContent).toBe('Edit Tags');
        input().value = ' auth ,smoke, AUTH ,';
        document.querySelector('#edit-tags-confirm-btn').click();

        await expect(result).resolves.toEqual(['auth', 'smoke']);
        expect(input()).toBeNull();
    });
});
