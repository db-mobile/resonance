import { exampleBodyBytes, exampleMeta } from '../../src/modules/examples/exampleFormat.js';

describe('exampleFormat', () => {
    test('counts bytes for text and decoded base64 bodies', () => {
        expect(exampleBodyBytes({ body: 'héllo' })).toBe(6);
        expect(exampleBodyBytes({ body: 'AAAA', bodyEncoding: 'base64' })).toBe(3);
        expect(exampleBodyBytes({ body: 'AA==', bodyEncoding: 'base64' })).toBe(1);
        expect(exampleBodyBytes({})).toBe(0);
    });

    test('builds the meta line from content type, size and date', () => {
        expect(exampleMeta({ body: 'ab', contentType: 'text/plain; charset=utf-8' })).toBe('text/plain · 2 B');
        expect(exampleMeta({ body: '', savedAt: 'not a date' })).toBe('0 B');
        expect(exampleMeta({ body: '', savedAt: '2026-11-08T10:15:00.000Z' })).toMatch(/^0 B · .+/);
    });
});
