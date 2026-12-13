/* global window */
import {
    installGlobalErrorHandlers,
    reportError,
    reportSaveFailure,
    setErrorNotifier
} from '../../src/modules/core/errorReporting.js';

describe('errorReporting', () => {
    let write;
    let notifier;
    let previousAPI;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(Date.now() + 120000);
        previousAPI = window.backendAPI;
        write = jest.fn();
        window.backendAPI = { log: { write } };
        notifier = jest.fn();
        setErrorNotifier(notifier);
        jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        setErrorNotifier(null);
        window.backendAPI = previousAPI;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    test('logs without notifying when no notice is requested', () => {
        reportError('tabs', 'Failed to load', new Error('disk'));

        expect(write).toHaveBeenCalledWith('error', 'tabs', expect.stringContaining('Failed to load: Error: disk'));
        expect(notifier).not.toHaveBeenCalled();
    });

    test('notifies once per key within the throttle window and logs every time', () => {
        reportError('tabs', 'Failed to save', new Error('a'), { notify: 'Save failed', key: 'k' });
        reportError('tabs', 'Failed to save', new Error('b'), { notify: 'Save failed', key: 'k' });
        reportError('tabs', 'Failed to save', new Error('c'), { notify: 'Other', key: 'other' });

        expect(notifier.mock.calls).toEqual([['Save failed'], ['Other']]);
        expect(write).toHaveBeenCalledTimes(3);

        jest.advanceTimersByTime(30001);
        reportError('tabs', 'Failed to save', new Error('d'), { notify: 'Save failed', key: 'k' });
        expect(notifier).toHaveBeenCalledTimes(3);
    });

    test('a throwing notifier does not escape', () => {
        setErrorNotifier(() => { throw new Error('toast broke'); });

        expect(() => reportSaveFailure('scripts', 'Failed to save scripts', new Error('x'))).not.toThrow();
    });

    test('reportSaveFailure notifies with the save message', () => {
        reportSaveFailure('scripts', 'Failed to save scripts', new Error('x'));

        expect(notifier).toHaveBeenCalledWith('Could not save your changes. Details were written to the log.');
    });

    test('global handlers log unhandled rejections and errors without notifying', () => {
        const target = new EventTarget();
        installGlobalErrorHandlers(target);

        const rejection = new Event('unhandledrejection');
        rejection.reason = new Error('lost promise');
        target.dispatchEvent(rejection);

        const failure = new Event('error');
        failure.message = 'Uncaught ReferenceError: x is not defined';
        failure.error = new ReferenceError('x is not defined');
        target.dispatchEvent(failure);

        expect(write).toHaveBeenCalledWith('error', 'window', expect.stringContaining('Unhandled promise rejection: Error: lost promise'));
        expect(write).toHaveBeenCalledWith('error', 'window', expect.stringContaining('ReferenceError: x is not defined'));
        expect(notifier).not.toHaveBeenCalled();
    });

    test('global handlers ignore ResizeObserver loop notices', () => {
        const target = new EventTarget();
        installGlobalErrorHandlers(target);

        const notice = new Event('error');
        notice.message = 'ResizeObserver loop completed with undelivered notifications.';
        target.dispatchEvent(notice);

        expect(write).not.toHaveBeenCalled();
    });
});
