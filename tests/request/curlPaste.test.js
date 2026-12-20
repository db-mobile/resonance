/* global document, window */
import { initCurlPaste, isCurlCommand } from '../../src/modules/request/curlPaste.js';

function paste(input, text) {
    const event = new window.Event('paste', { bubbles: true, cancelable: true });
    event.clipboardData = { getData: () => text };
    input.dispatchEvent(event);
    return event;
}

describe('curlPaste', () => {
    let input;
    let onRequest;
    let onError;

    beforeEach(() => {
        document.body.innerHTML = '';
        input = document.createElement('input');
        document.body.appendChild(input);
        onRequest = jest.fn();
        onError = jest.fn();
        initCurlPaste(input, { onRequest, onError });
    });

    test('recognises cURL commands only', () => {
        expect(isCurlCommand('curl https://example.com')).toBe(true);
        expect(isCurlCommand('  CURL.exe -X POST https://example.com')).toBe(true);
        expect(isCurlCommand('https://example.com/curl')).toBe(false);
        expect(isCurlCommand('curly.example.com')).toBe(false);
        expect(isCurlCommand(null)).toBe(false);
    });

    test('leaves an ordinary URL paste alone', () => {
        const event = paste(input, 'https://example.com/users');

        expect(event.defaultPrevented).toBe(false);
        expect(onRequest).not.toHaveBeenCalled();
    });

    test('parses a pasted cURL command instead of inserting it', () => {
        const event = paste(input, 'curl -X POST \'https://example.com/api?x=1\' -H \'Content-Type: application/json\' -d \'{"k":1}\'');

        expect(event.defaultPrevented).toBe(true);
        expect(onError).not.toHaveBeenCalled();
        expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({
            method: 'POST',
            url: 'https://example.com/api',
            queryParams: { x: '1' },
            body: '{"k":1}'
        }));
    });

    test('reports a command without a URL and keeps the input unchanged', () => {
        input.value = 'https://kept.example.com';
        const event = paste(input, 'curl -X POST');

        expect(event.defaultPrevented).toBe(true);
        expect(onRequest).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledWith(expect.any(Error));
        expect(input.value).toBe('https://kept.example.com');
    });

    test('does nothing without an input', () => {
        expect(() => initCurlPaste(null, { onRequest })).not.toThrow();
    });
});
