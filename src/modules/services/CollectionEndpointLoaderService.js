/**
 * @fileoverview Loads collection endpoints into the workspace or legacy form
 * @module services/CollectionEndpointLoaderService
 */

import { flushPendingSaves } from '../state/pendingSaves.js';
import {
    getProtocol,
    projectPersistedData,
    endpointHttpMethod
} from '../protocols/protocolRegistry.js';
import { reportActionFailure } from '../core/errorReporting.js';

export class CollectionEndpointLoaderService {
    /**
     * @param {Object} options
     * @param {CollectionRepository} options.repository
     * @param {CollectionService} options.collectionService
     * @param {SchemaProcessor} options.schemaProcessor
     * @param {Function} options.setActiveEndpoint
     * @param {(endpointData: Object) => Promise<*>} options.loadEndpoint
     * @param {(endpointData: Object) => Promise<*>} [options.loadEndpointInNewTab]
     * @param {(endpointData: Object) => Promise<string>} [options.buildCurl]
     */
    constructor({ repository, collectionService, schemaProcessor, setActiveEndpoint, loadEndpoint, loadEndpointInNewTab = null, buildCurl = null }) {
        this.repository = repository;
        this.collectionService = collectionService;
        this.schemaProcessor = schemaProcessor;
        this.setActiveEndpoint = setActiveEndpoint;
        this.loadEndpoint = loadEndpoint;
        this.loadEndpointInNewTab = loadEndpointInNewTab;
        this.buildCurl = buildCurl;
    }

    /**
     * @param {Object} collection
     * @param {Object} endpoint
     * @param {{newTab?: boolean}} [options]
     * @returns {Promise<void>}
     */
    async handleEndpointClick(collection, endpoint, { newTab = false } = {}) {
        try {
            await this.loadEndpointIntoWorkspaceTab(collection, endpoint, { newTab });

            await this.repository.saveLastSelectedRequest(collection.id, endpoint.id);
            this.setActiveEndpoint?.(collection.id, endpoint.id);
        } catch (error) {
            reportActionFailure('collections', 'Failed to open request', error);
        }
    }

    /**
     * @param {Object} collection
     * @returns {Promise<Object|null>}
     */
    async resolveOpenApiSpec(collection) {
        if (collection._openApiSpec) {
            return collection._openApiSpec;
        }

        const full = await this.repository.getById(collection.id);
        return full?._openApiSpec || null;
    }

    /**
     * @param {Object} collection
     * @param {Object} endpoint
     * @returns {Promise<string>}
     */
    async buildCurlCommand(collection, endpoint) {
        const activeSpec = this.schemaProcessor.currentOpenApiSpec;
        let endpointData;
        try {
            endpointData = await this.buildEndpointData(collection, endpoint);
        } finally {
            this.schemaProcessor.setOpenApiSpec(activeSpec);
        }
        return this.buildCurl(endpointData);
    }

    /**
     * @param {Object} collection
     * @param {Object} endpoint
     * @param {{newTab?: boolean}} [options]
     * @returns {Promise<void>}
     */
    async loadEndpointIntoWorkspaceTab(collection, endpoint, { newTab = false } = {}) {
        const endpointData = await this.buildEndpointData(collection, endpoint);
        if (newTab && this.loadEndpointInNewTab) {
            await this.loadEndpointInNewTab(endpointData);
        } else {
            await this.loadEndpoint(endpointData);
        }
    }

    /**
     * @param {Object} collection
     * @param {Object} endpoint
     * @returns {Promise<Object>}
     */
    async buildEndpointData(collection, endpoint) {
        await flushPendingSaves();
        this.schemaProcessor.setOpenApiSpec(await this.resolveOpenApiSpec(collection));

        let requestBodyString = '';
        if (endpoint.requestBody) {
            requestBodyString = this.collectionService.generateRequestBody(endpoint.requestBody);
        }

        const descriptor = getProtocol(endpoint.protocol);
        const persistedData = await this.repository.getAllPersistedEndpointData(collection.id, endpoint.id);
        const allowed = projectPersistedData(descriptor, persistedData);

        const endpointData = {
            ...endpoint,
            collectionId: collection.id,
            protocol: descriptor.id,
            collectionBaseUrl: collection.baseUrl,
            collectionDefaultHeaders: collection.defaultHeaders,
            path: endpoint.path,
            method: endpointHttpMethod(endpoint),
            requestBodyString,
            persistedUrl: allowed.url,
            persistedAuthConfig: allowed.authConfig,
            persistedPathParams: allowed.pathParams,
            persistedQueryParams: allowed.queryParams,
            persistedHeaders: allowed.headers,
            persistedBody: allowed.modifiedBody,
            persistedFormBodyData: allowed.formBodyData,
            persistedGraphQLData: allowed.graphqlData,
            persistedMqttData: allowed.mqttData,
            persistedWebSocketData: allowed.websocketData,
            grpcData: allowed.grpcData
        };

        return endpointData;
    }
}
