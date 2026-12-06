import { formatBytes } from '../../src/modules/utils/formatBytes.js';

describe('formatBytes', () => {
    test('formats sizes with up to two decimals', () => {
        expect(formatBytes(0)).toBe('0 B');
        expect(formatBytes(512)).toBe('512 B');
        expect(formatBytes(1500)).toBe('1.46 KB');
        expect(formatBytes(2048)).toBe('2 KB');
        expect(formatBytes(3 * 1024 * 1024)).toBe('3 MB');
        expect(formatBytes(5 * 1024 ** 3)).toBe('5 GB');
    });

    test('caps the unit at GB and returns an empty string without a size', () => {
        expect(formatBytes(2 * 1024 ** 4)).toBe('2048 GB');
        expect(formatBytes(null)).toBe('');
        expect(formatBytes(undefined)).toBe('');
    });
});
