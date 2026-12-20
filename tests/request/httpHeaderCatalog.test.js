import { HEADER_NAMES, HEADER_VALUES, suggestHeaderNames, suggestHeaderValues } from '../../src/modules/request/httpHeaderCatalog.js';

describe('httpHeaderCatalog', () => {
    test('offers nothing for an empty name', () => {
        expect(suggestHeaderNames('')).toEqual([]);
        expect(suggestHeaderNames('   ')).toEqual([]);
    });

    test('ranks prefix matches before inner matches, ignoring case', () => {
        const names = suggestHeaderNames('con');

        expect(names.slice(0, 2)).toEqual(['Connection', 'Content-Disposition']);
        expect(names).toContain('Content-Type');
        expect(suggestHeaderNames('FOR')).toEqual(['Forwarded', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Proto']);
    });

    test('caps the list', () => {
        expect(suggestHeaderNames('a').length).toBeLessThanOrEqual(8);
    });

    test('hides the list when the text is already the only match', () => {
        expect(suggestHeaderNames('user-agent')).toEqual([]);
        expect(suggestHeaderNames('accept')).toContain('Accept-Encoding');
    });

    test('offers values for known headers only', () => {
        expect(suggestHeaderValues('Content-Type', '')[0]).toBe('application/json');
        expect(suggestHeaderValues(' content-type ', 'xml')).toEqual(['application/xml', 'text/xml']);
        expect(suggestHeaderValues('Authorization', 'b')).toEqual(['Bearer ', 'Basic ']);
        expect(suggestHeaderValues('X-Custom', '')).toEqual([]);
        expect(suggestHeaderValues('', 'json')).toEqual([]);
    });

    test('every value list belongs to a catalogued header', () => {
        const names = new Set(HEADER_NAMES.map(name => name.toLowerCase()));

        expect(Object.keys(HEADER_VALUES).filter(key => !names.has(key))).toEqual([]);
        expect(new Set(HEADER_NAMES).size).toBe(HEADER_NAMES.length);
    });
});
