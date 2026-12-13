/* global window */
import { wrapInvoke } from '../../src/modules/core/ipcBridge.js';

describe('wrapInvoke', () => {
    let write;
    let previousAPI;

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(Date.now() + 180000);
        previousAPI = window.backendAPI;
        write = jest.fn();
        window.backendAPI = { log: { write } };
        jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
        window.backendAPI = previousAPI;
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    test('passes arguments and results through untouched', async () => {
        const raw = jest.fn().mockResolvedValue('value');
        const invoke = wrapInvoke(raw);

        await expect(invoke('store_get', { key: 'a' })).resolves.toBe('value');
        await invoke('app_get_version');

        expect(raw).toHaveBeenNthCalledWith(1, 'store_get', { key: 'a' });
        expect(raw).toHaveBeenNthCalledWith(2, 'app_get_version');
        expect(write).not.toHaveBeenCalled();
    });

    test('logs a failed command with its error and rethrows', async () => {
        const invoke = wrapInvoke(jest.fn().mockRejectedValue('disk full'));

        await expect(invoke('store_set', { key: 'a' })).rejects.toBe('disk full');

        expect(write).toHaveBeenCalledWith('warn', 'ipc', 'store_set failed: disk full');
    });

    test('logs request traffic failures by command name only', async () => {
        const invoke = wrapInvoke(jest.fn().mockRejectedValue('error sending request for url (https://api.test/users?token=secret)'));

        await expect(invoke('execute_request', {})).rejects.toBeDefined();
        await expect(invoke('websocket_connect', {})).rejects.toBeDefined();

        expect(write.mock.calls).toEqual([
            ['info', 'ipc', 'execute_request failed'],
            ['info', 'ipc', 'websocket_connect failed']
        ]);
    });

    test('does not log a failing log_write', async () => {
        const invoke = wrapInvoke(jest.fn().mockRejectedValue('nope'));

        await expect(invoke('log_write', {})).rejects.toBe('nope');

        expect(write).not.toHaveBeenCalled();
    });
});
