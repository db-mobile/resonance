import { isValidProxyType, isValidHost, isValidPort, isValidTimeout, stripProxyScheme } from '../../src/modules/utils/proxyValidation.js';

describe('proxyValidation', () => {
    test('isValidProxyType', () => {
        expect(['http', 'https', 'socks4', 'socks5'].every(type => isValidProxyType(type))).toBe(true);
        expect(isValidProxyType('ftp')).toBe(false);
    });

    test('isValidHost accepts hostnames and IPv4 with or without a scheme', () => {
        expect(isValidHost('proxy.example.com')).toBe(true);
        expect(isValidHost('http://10.0.0.1')).toBe(true);
        expect(isValidHost('socks5://proxy')).toBe(true);
        expect(isValidHost('')).toBe(false);
        expect(isValidHost(null)).toBe(false);
        expect(isValidHost('bad host')).toBe(false);
    });

    test('isValidPort and isValidTimeout bounds', () => {
        expect(isValidPort(1)).toBe(true);
        expect(isValidPort(65535)).toBe(true);
        expect(isValidPort(0)).toBe(false);
        expect(isValidPort(65536)).toBe(false);
        expect(isValidPort('x')).toBe(false);
        expect(isValidTimeout(0)).toBe(true);
        expect(isValidTimeout(300000)).toBe(true);
        expect(isValidTimeout(-1)).toBe(false);
        expect(isValidTimeout(300001)).toBe(false);
        expect(isValidTimeout('x')).toBe(false);
    });

    test('stripProxyScheme removes proxy schemes only', () => {
        expect(stripProxyScheme('socks5://proxy')).toBe('proxy');
        expect(stripProxyScheme('ftp://proxy')).toBe('ftp://proxy');
    });
});
