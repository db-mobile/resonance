/**
 * @fileoverview Feature descriptor registering the send/cancel/isLive handler of every protocol
 * @module features/protocols.feature
 */

import { RequestMode, registerProtocolHandler } from '../protocols/protocolRegistry.js';
import { httpProtocolHandler, graphqlProtocolHandler } from '../request/apiHandler.js';
import { websocketProtocolHandler } from '../websocket/websocketSend.js';
import { sseProtocolHandler } from '../streaming/sseSend.js';
import { mqttProtocolHandler } from '../mqtt/mqttSend.js';
import { handleGrpcSend, handleGrpcCancel } from '../grpc/grpcHandler.js';
import { isGrpcStreamLive } from '../grpc/grpcStreamHandler.js';

/** @type {import('../protocols/protocolRegistry.js').ProtocolHandler} */
const grpcProtocolHandler = Object.freeze({
    send: handleGrpcSend,
    cancel: handleGrpcCancel,
    isLive: isGrpcStreamLive
});

/** @returns {void} */
export function registerProtocolHandlers() {
    registerProtocolHandler(RequestMode.HTTP, httpProtocolHandler);
    registerProtocolHandler(RequestMode.WEBSOCKET, websocketProtocolHandler);
    registerProtocolHandler(RequestMode.SSE, sseProtocolHandler);
    registerProtocolHandler(RequestMode.MQTT, mqttProtocolHandler);
    registerProtocolHandler(RequestMode.GRPC, grpcProtocolHandler);
    registerProtocolHandler(RequestMode.GRAPHQL, graphqlProtocolHandler);
}

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const protocolsFeature = {
    name: 'protocols',
    create() {
        registerProtocolHandlers();
        return {};
    }
};
