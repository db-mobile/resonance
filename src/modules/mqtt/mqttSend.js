/**
 * @fileoverview MQTT send path: form capture and the protocol handler entry
 * @module mqtt/mqttSend
 */

import { getRequestBodyContent } from '../request/requestBodyHelper.js';
import { warnUnresolvedVariables } from '../request/requestServices.js';
import { RequestMode } from '../protocols/protocolRegistry.js';
import { cancelStreaming, runStreamingSend } from '../streaming/streamingSend.js';
import { handleMqttCancel, handleMqttSend } from './mqttHandler.js';
import { readMqttForm } from './mqttFields.js';

/** @returns {Object} */
function readMqttOptions() {
    return {
        ...readMqttForm({ trim: true }),
        payload: getRequestBodyContent() || ''
    };
}

/** @type {import('../streaming/streamingSend.js').StreamingSend} */
const MQTT_STREAM = Object.freeze({
    useAuth: false,
    buildPayload: ({ variables, processor }) => {
        const options = processor.processObject(readMqttOptions(), variables);
        warnUnresolvedVariables(processor, { body: options });
        return options;
    },
    send: ({ url }, options) => handleMqttSend(url, options)
});

/** @type {import('../protocols/protocolRegistry.js').ProtocolHandler} */
export const mqttProtocolHandler = Object.freeze({
    send: () => runStreamingSend(RequestMode.MQTT, MQTT_STREAM),
    cancel: () => cancelStreaming(handleMqttCancel),
    isLive: () => false
});
