/* global window */
import { createLogger, logger, serialiseForLog } from '../../src/modules/core/logger.js';

describe('logger', () => {
    let write;
    let previousAPI;
    let clock = Date.now();

    beforeEach(() => {
        clock += 60000;
        jest.useFakeTimers();
        jest.setSystemTime(clock);
        previousAPI = window.backendAPI;
        write = jest.fn();
        window.backendAPI = { log: { write } };
        jest.spyOn(console, 'error').mockImplementation(() => {}).mockClear();
        jest.spyOn(console, 'warn').mockImplementation(() => {}).mockClear();
    });

    afterEach(() => {
        window.backendAPI = previousAPI;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    test('forwards the level, scope and message to the backend', () => {
        logger.scope('tabs').info('Restored');

        expect(write).toHaveBeenCalledWith('info', 'tabs', 'Restored');
    });

    test('serialises an Error with its name, message and stack', () => {
        const error = new TypeError('boom');
        error.stack = 'at somewhere';

        createLogger('save').error('Failed', error);

        expect(write).toHaveBeenCalledWith('error', 'save', 'Failed: TypeError: boom\nat somewhere');
    });

    test('mirrors errors and warnings to the console but not info', () => {
        const log = createLogger('x');
        log.error('bad', 'detail');
        log.warn('careful');
        log.info('fine');

        expect(console.error).toHaveBeenCalledWith('[x] bad', 'detail');
        expect(console.warn).toHaveBeenCalledWith('[x] careful');
        expect(console.error).toHaveBeenCalledTimes(1);
        expect(console.warn).toHaveBeenCalledTimes(1);
    });

    test('never throws without a backend or when the backend throws', () => {
        window.backendAPI = undefined;
        expect(() => logger.error('no backend', new Error('x'))).not.toThrow();

        window.backendAPI = { log: { write: () => { throw new Error('sink down'); } } };
        expect(() => logger.error('sink throws')).not.toThrow();
    });

    test('serialises objects, circular values and strings', () => {
        const circular = {};
        circular.self = circular;

        expect(serialiseForLog({ a: 1 })).toBe('{"a":1}');
        expect(serialiseForLog(circular)).toBe('[object Object]');
        expect(serialiseForLog('plain')).toBe('plain');
        expect(serialiseForLog(undefined)).toBe('undefined');
    });

    test('drops a burst after the limit and says so once', () => {
        const log = createLogger('loop');
        for (let i = 0; i < 150; i++) {
            log.info(`entry ${i}`);
        }

        expect(write).toHaveBeenCalledTimes(101);
        expect(write).toHaveBeenLastCalledWith('warn', 'logger', expect.stringContaining('Too many log entries'));

        jest.advanceTimersByTime(11000);
        log.info('after the burst');
        expect(write).toHaveBeenLastCalledWith('info', 'loop', 'after the burst');
    });
});
