/* global document */

describe('response status badge', () => {
    let badge;
    let showHttpStatus;
    let clearHttpStatus;

    beforeEach(async () => {
        jest.resetModules();
        document.body.innerHTML = '<p id="status-display" class="status-display" hidden></p>'
            + '<p id="response-time-display"></p><p id="response-size-display"></p>';
        ({ showHttpStatus, clearHttpStatus } = await import('../../src/modules/response/statusDisplay.js'));
        badge = document.getElementById('status-display');
    });

    test.each([
        [101, '', '101', 'status-info'],
        [200, 'OK', '200 OK', 'status-success'],
        [302, 'Found', '302 Found', 'status-redirect'],
        [404, 'Not Found', '404 Not Found', 'status-client-error'],
        [500, '', '500', 'status-server-error']
    ])('shows %i with its category', (status, statusText, text, category) => {
        showHttpStatus(status, statusText);

        expect(badge.hidden).toBe(false);
        expect(badge.textContent).toBe(text);
        expect(badge.classList.contains(category)).toBe(true);
    });

    test('replaces the previous category', () => {
        showHttpStatus(200, 'OK');
        showHttpStatus(500, 'Internal Server Error');

        expect(badge.className).toBe('status-display status-server-error');
    });

    test.each([null, undefined, 0])('hides the badge when there is no HTTP status (%p)', (status) => {
        showHttpStatus(200, 'OK');
        showHttpStatus(status, 'ignored');

        expect(badge.hidden).toBe(true);
        expect(badge.textContent).toBe('');
        expect(badge.className).toBe('status-display');
    });

    test('clearHttpStatus hides the badge', () => {
        showHttpStatus(404, 'Not Found');
        clearHttpStatus();

        expect(badge.hidden).toBe(true);
        expect(badge.textContent).toBe('');
    });
});
