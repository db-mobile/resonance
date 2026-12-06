/* global window */
jest.mock('../../src/modules/response/responseView.js', () => ({
    displayResponseWithLineNumbersForTab: jest.fn(),
    clearResponseDisplayForTab: jest.fn()
}));

jest.mock('../../src/modules/response/statusDisplay.js', () => ({
    updateStatusDisplay: jest.fn(),
    updateResponseTime: jest.fn(),
    updateResponseSize: jest.fn()
}));

jest.mock('../../src/modules/ui/Toast.js', () => ({
    toast: { error: jest.fn(), success: jest.fn(), info: jest.fn() }
}));

jest.mock('../../src/modules/core/tlsOptions.js', () => ({
    resolveTlsOptions: jest.fn().mockResolvedValue({})
}));

jest.mock('../../src/modules/request/requestBodyHelper.js', () => ({
    getRequestBodyContent: jest.fn(() => '')
}));

import { displayResponseWithLineNumbersForTab } from '../../src/modules/response/responseView.js';
import { updateStatusDisplay } from '../../src/modules/response/statusDisplay.js';
import { initWebSocketHandler, handleWebSocketConnect, clearWebSocketState } from '../../src/modules/websocket/websocketHandler.js';
import { initMqttHandler } from '../../src/modules/mqtt/mqttHandler.js';
import { bindTabController } from '../helpers/activeTab.js';

let tabController = null;

describe('streaming handlers ignore events for tabs with no session', () => {
    const handlers = {};

    beforeAll(async () => {
        window.__TAURI_INTERNALS__ = {
            invoke: jest.fn(async (command, args) => {
                if (command === 'plugin:event|listen') {
                    handlers[args.event] = args.handler;
                }
            }),
            transformCallback: (fn) => fn
        };

        window.backendAPI = {
            websocket: {
                connect: jest.fn().mockResolvedValue({ success: true }),
                send: jest.fn().mockResolvedValue({ success: true }),
                close: jest.fn().mockResolvedValue({ success: true })
            },
            mqtt: { connect: jest.fn().mockResolvedValue(undefined) }
        };

        await initWebSocketHandler();
        await initMqttHandler();
    });

    afterAll(async () => {
        await clearWebSocketState('tab-1');
        delete window.__TAURI_INTERNALS__;
        delete window.backendAPI;
        tabController = null;
        bindTabController(null);
    });

    beforeEach(() => {
        jest.clearAllMocks();
        tabController = {
            service: { getActiveTabId: jest.fn().mockResolvedValue('tab-1') }
        };
        bindTabController(tabController);
    });

    test('a websocket close for an unknown tab renders nothing', async () => {
        await handlers['websocket-event']({
            payload: { tabId: 'gone', eventType: 'close', code: 1000 }
        });

        expect(displayResponseWithLineNumbersForTab).not.toHaveBeenCalled();
        expect(updateStatusDisplay).not.toHaveBeenCalled();
    });

    test('a websocket error for an unknown tab renders nothing', async () => {
        await handlers['websocket-event']({
            payload: { tabId: 'gone', eventType: 'error', message: 'boom' }
        });

        expect(displayResponseWithLineNumbersForTab).not.toHaveBeenCalled();
        expect(updateStatusDisplay).not.toHaveBeenCalled();
    });

    test('an mqtt disconnect for an unknown tab renders nothing', async () => {
        await handlers['mqtt-event']({
            payload: { tabId: 'gone', eventType: 'disconnect' }
        });

        expect(displayResponseWithLineNumbersForTab).not.toHaveBeenCalled();
        expect(updateStatusDisplay).not.toHaveBeenCalled();
    });

    test('a live websocket tab still renders its open and message events', async () => {
        await handleWebSocketConnect({ tabId: 'tab-1', url: 'wss://example.test/socket' });
        const { connectionId } = window.backendAPI.websocket.connect.mock.calls.at(-1)[0];

        jest.clearAllMocks();

        await handlers['websocket-event']({
            payload: { tabId: 'tab-1', connectionId, eventType: 'open', url: 'wss://example.test/socket' }
        });
        await handlers['websocket-event']({
            payload: { tabId: 'tab-1', connectionId, eventType: 'message', message: 'hello' }
        });
        await new Promise((resolve) => setTimeout(resolve, 120));

        expect(updateStatusDisplay).toHaveBeenCalledWith('WebSocket connected', 101);
        expect(displayResponseWithLineNumbersForTab).toHaveBeenCalled();
        const rendered = displayResponseWithLineNumbersForTab.mock.calls.at(-1)[0];
        expect(rendered).toContain('RECEIVED');
        expect(rendered).toContain('hello');
    });
});

describe('an MQTT send on a live connection', () => {
    const handlers = {};

    beforeAll(async () => {
        window.__TAURI_INTERNALS__ = {
            invoke: jest.fn(async (command, args) => {
                if (command === 'plugin:event|listen') {
                    handlers[args.event] = args.handler;
                }
            }),
            transformCallback: (fn) => fn
        };
        window.backendAPI = {
            mqtt: { connect: jest.fn().mockResolvedValue(undefined), publish: jest.fn().mockResolvedValue(undefined) }
        };
        jest.resetModules();
    });

    afterAll(() => {
        delete window.__TAURI_INTERNALS__;
        delete window.backendAPI;
    });

    test('keeps the session open instead of falling back to Connecting', async () => {
        const status = await import('../../src/modules/response/statusDisplay.js');
        const mqtt = await import('../../src/modules/mqtt/mqttHandler.js');
        tabController = { service: { getActiveTabId: jest.fn().mockResolvedValue('tab-m') } };
        bindTabController(tabController);
        await mqtt.initMqttHandler();

        await mqtt.handleMqttSend('mqtt://broker.test', { publishTopic: 't', payload: '1' });
        await handlers['mqtt-event']({ payload: { tabId: 'tab-m', broker: 'mqtt://broker.test', eventType: 'connect' } });
        status.updateStatusDisplay.mockClear();

        await mqtt.handleMqttSend('mqtt://broker.test', { publishTopic: 't', payload: '2' });

        const texts = status.updateStatusDisplay.mock.calls.map(call => call[0]);
        expect(texts).not.toContain('MQTT connecting...');
        expect(window.backendAPI.mqtt.publish).toHaveBeenCalledTimes(2);
        tabController = null;
        bindTabController(null);
    });
});

