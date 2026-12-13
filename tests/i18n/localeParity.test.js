import fs from 'fs';
import path from 'path';

const LOCALES_DIR = path.join(process.cwd(), 'src/i18n/locales');
const REFERENCE = 'en';

/**
 * @param {Object} node
 * @param {string} [prefix]
 * @returns {Array<[string, *]>}
 */
function flatten(node, prefix = '') {
    return Object.entries(node).flatMap(([key, value]) => (
        value && typeof value === 'object'
            ? flatten(value, `${prefix}${key}.`)
            : [[`${prefix}${key}`, value]]
    ));
}

/**
 * @param {string} locale
 * @returns {Map<string, *>}
 */
function load(locale) {
    return new Map(flatten(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, `${locale}.json`), 'utf8'))));
}

/**
 * @param {*} value
 * @returns {string}
 */
function placeholders(value) {
    return [...new Set(String(value).match(/\{\{\s*\w+\s*\}\}/g) ?? [])].map((token) => token.replace(/\s/g, '')).sort().join(' ');
}

const reference = load(REFERENCE);
const locales = fs.readdirSync(LOCALES_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => path.basename(file, '.json'))
    .filter((locale) => locale !== REFERENCE);

describe('locale files stay in sync with en.json', () => {
    test('there are locales to check', () => {
        expect(locales.length).toBeGreaterThan(0);
    });

    describe.each(locales)('%s', (locale) => {
        const translations = load(locale);

        test('has every key en.json has', () => {
            expect([...reference.keys()].filter((key) => !translations.has(key))).toEqual([]);
        });

        test('has no key en.json lacks', () => {
            expect([...translations.keys()].filter((key) => !reference.has(key))).toEqual([]);
        });

        test('every value is a non-empty string', () => {
            const invalid = [...translations].filter(([, value]) => typeof value !== 'string' || value.trim() === '').map(([key]) => key);
            expect(invalid).toEqual([]);
        });

        test('uses the same placeholders as en.json', () => {
            const mismatched = [...translations]
                .filter(([key, value]) => reference.has(key) && placeholders(value) !== placeholders(reference.get(key)))
                .map(([key]) => key);
            expect(mismatched).toEqual([]);
        });
    });
});
