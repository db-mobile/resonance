/**
 * @fileoverview Import, export, and documentation workflows for collections
 * @module services/CollectionImportExportService
 */

import { toast } from '../ui/Toast.js';
import { findRequest, flattenRequests, walkFolders } from '../collections/collectionTree.js';
import { translate } from '../utils/translate.js';
import { logger } from '../core/logger.js';
import { reportSaveFailure } from '../core/errorReporting.js';

/** @type {Readonly<Object<string, {generate: string, extension: string, mimeType: string}>>} */
const DOC_FORMATS = Object.freeze({
    html: { generate: 'generateHtml', extension: 'html', mimeType: 'text/html' },
    markdown: { generate: 'generateMarkdown', extension: 'md', mimeType: 'text/markdown' }
});

/**
 * @param {{endpoint: Object, auth?: Object|null}} result
 * @returns {Object}
 */
function curlResultToRequestData({ endpoint, auth }) {
    const requestData = {
        name: endpoint.name,
        method: endpoint.method,
        path: endpoint.path,
        protocol: 'http',
        headers: Object.entries(endpoint.headers || {}).map(([key, value]) => ({ key, value })),
        queryParams: Object.entries(endpoint.parameters?.query || {}).map(([key, param]) => ({ key, value: param.example || '' }))
    };
    if (endpoint.requestBody) {
        requestData.body = endpoint.requestBody.example;
    }
    if (endpoint.formBody) {
        requestData.formBodyData = endpoint.formBody;
    }
    if (auth) {
        requestData.authConfig = auth;
    }
    return requestData;
}

export class CollectionImportExportService {
    /**
     * @param {Object} options
     * @param {Object} options.backendAPI
     * @param {CollectionRepository} options.repository
     * @param {CollectionService} options.collectionService
     * @param {DocGeneratorService} options.docGeneratorService
     * @param {IStatusDisplay} options.statusDisplay
     * @param {CollectionDialogs} options.collectionDialogs
     * @param {CurlImportDialog} options.curlImportDialog
     * @param {Function} options.refreshCollections
     * @param {(environment: Object) => Promise<Object|undefined>} [options.importEnvironment]
     * @param {(collection: Object, endpoint: Object) => Promise<*>} [options.openEndpoint]
     * @param {() => Promise<*>} [options.createTab]
     */
    constructor({
        backendAPI,
        repository,
        collectionService,
        docGeneratorService,
        statusDisplay,
        collectionDialogs,
        curlImportDialog,
        refreshCollections,
        importEnvironment = null,
        openEndpoint = null,
        createTab = null
    }) {
        this.backendAPI = backendAPI;
        this.repository = repository;
        this.collectionService = collectionService;
        this.docGeneratorService = docGeneratorService;
        this.statusDisplay = statusDisplay;
        this.collectionDialogs = collectionDialogs;
        this.curlImportDialog = curlImportDialog;
        this.refreshCollections = refreshCollections;
        this.importEnvironment = importEnvironment;
        this.openEndpoint = openEndpoint;
        this.createTab = createTab;
    }

    /**
     * @param {function(): Promise<*>} exportCall
     * @returns {Promise<void>}
     */
    async _exportQuietly(exportCall) {
        try {
            await exportCall();
        } catch (error) {
            logger.scope('importExport').warn('Export failed', error);
        }
    }

    async handleExportOpenApiJson(collection) {
        await this._exportQuietly(() => this.collectionService.exportCollectionAsOpenApi(collection.id, 'json'));
    }

    async handleExportOpenApiYaml(collection) {
        await this._exportQuietly(() => this.collectionService.exportCollectionAsOpenApi(collection.id, 'yaml'));
    }

    async handleGenerateDocumentation(collection) {
        try {
            if (!this.docGeneratorService.hasHttpEndpoints(collection)) {
                toast.error(translate('docs.no_http_endpoints', 'This collection has no HTTP requests to document'));
                return;
            }

            const options = await this.collectionDialogs.showDocOptionsDialog();
            if (!options) {
                return;
            }

            this.statusDisplay.update('Generating documentation...', null);

            const format = DOC_FORMATS[options.format] ?? DOC_FORMATS.markdown;
            const content = await this.docGeneratorService[format.generate](collection, {
                includePersistedData: options.includeExamples,
                languages: options.languages
            });

            const defaultFileName = `${collection.name.replace(/[^a-zA-Z0-9]/g, '_')}_docs.${format.extension}`;
            const result = await this.backendAPI.docs.save(defaultFileName, content, format.mimeType);

            if (result && result.success) {
                toast.success(translate('docs.success', 'Documentation generated successfully'));
            } else if (result && !result.cancelled) {
                toast.error(translate('docs.error', 'Failed to generate documentation'));
            }

            this.statusDisplay.update('', null);
        } catch (error) {
            this.statusDisplay.update('', null);
            toast.error(`Documentation generation failed: ${error.message}`);
        }
    }

    /** @returns {Promise<Object|null>} */
    async importCollectionFile() {
        try {
            const importOptions = await this.collectionDialogs.showCollectionImportDialog({
                importKind: 'collection'
            });
            if (!importOptions) {
                this.statusDisplay.update('Import cancelled', null);
                return null;
            }

            const result = await this.backendAPI.collections.importCollectionFile(
                importOptions.filePath,
                importOptions.storageParentPath
            );

            if (!result) {
                this.statusDisplay.update('Import cancelled', null);
                return null;
            }

            const {
                collection,
                environments = [],
                skippedRequests = 0,
                skippedAssets = 0,
                skippedFiles = 0,
                deduped = 0
            } = result;
            if (!collection) {
                const names = [];
                for (const environment of environments) {
                    const created = await this.importEnvironment?.(environment);
                    names.push(created?.name ?? environment.name);
                }
                toast.success(names.length === 1
                    ? `Imported environment "${names[0]}"`
                    : `Imported ${names.length} environments`);
                return null;
            }
            await this.refreshCollections(false);
            await this.saveResponseSchemasFromImport(collection);
            await this.storeImportedCollectionAuth(collection);
            for (const environment of environments) {
                await this.importEnvironment?.(environment);
            }

            const suffixes = [
                [environments.length, 'import.suffix_environments', '+{{count}} environment(s)'],
                [skippedRequests, 'import.suffix_skipped_requests', '{{count}} non-HTTP request(s) skipped'],
                [skippedAssets, 'import.suffix_skipped_assets', '{{count}} asset(s) skipped'],
                [skippedFiles, 'import.suffix_skipped_files', '{{count}} file attachment(s) not imported'],
                [deduped, 'import.suffix_duplicates', '{{count}} duplicate(s) merged']
            ]
                .filter(([count]) => count > 0)
                .map(([count, key, fallback]) => translate(key, fallback, { count }));
            const suffix = suffixes.length > 0 ? ` (${suffixes.join(', ')})` : '';
            toast.success(`Imported "${collection.name}"${suffix}`);
            return collection;
        } catch (error) {
            const errorMessage = typeof error === 'string' ? error : (error.message || 'Unknown error');
            toast.error(`Import failed: ${errorMessage}`);
            throw error;
        }
    }

    /**
     * @param {Object} collection
     * @returns {Promise<void>}
     */
    async storeImportedCollectionAuth(collection) {
        try {
            if (collection?.authConfig) {
                await this.repository.saveCollectionAuthConfig(collection.id, collection.authConfig);
            }
            for (const folder of walkFolders(collection)) {
                if (folder?.authConfig && folder.id) {
                    await this.repository.saveFolderAuthConfig(collection.id, folder.id, folder.authConfig);
                }
            }
        } catch (error) {
            reportSaveFailure('importExport', 'Failed to save imported auth settings', error);
        }
    }

    async handleImportCurl(collection) {
        try {
            const collections = await this.collectionService.loadCollections();
            const targetCollectionId = collection ? collection.id : null;

            const result = await this.curlImportDialog.show(collections, {
                targetCollectionId
            });

            if (!result) {
                return;
            }

            const targetCollection = await this._resolveCurlTarget(result, collections);
            if (!targetCollection) {
                this.statusDisplay.update('Collection not found', null);
                return;
            }

            const requestData = curlResultToRequestData(result);

            const newEndpoint = await this.collectionService.addRequestToCollection(targetCollection.id, requestData);

            await this.refreshCollections(false);
            toast.success(`Imported cURL as "${result.endpoint.name}"`);

            await this.openImportedEndpoint(targetCollection.id, newEndpoint.id);
        } catch (error) {
            toast.error(`cURL import failed: ${error.message}`);
        }
    }

    /**
     * @param {Object} result
     * @param {Array<Object>} collections
     * @returns {Promise<Object|null>}
     */
    async _resolveCurlTarget(result, collections) {
        if (result.newCollectionName) {
            return this.collectionService.createCollection({
                name: result.newCollectionName,
                storageParentPath: result.newCollectionLocation
            });
        }

        return collections.find(current => current.id === result.collectionId) ?? null;
    }


    async openImportedEndpoint(collectionId, endpointId) {
        if (!this.openEndpoint) {
            return;
        }

        const collection = await this.repository.getById(collectionId);
        if (!collection) {
            return;
        }

        const endpoint = findRequest(collection, endpointId);
        if (!endpoint) {
            return;
        }

        if (this.createTab) {
            try {
                await this.createTab();
            } catch (error) {
                logger.scope('importExport').warn('Failed to create a tab after import', error);
            }
        }

        await this.openEndpoint(collection, endpoint);
    }

    async saveResponseSchemasFromImport(collection) {
        if (!collection) {
            return;
        }

        for (const endpoint of flattenRequests(collection)) {
            await this.saveEndpointResponseSchema(collection.id, endpoint);
        }
    }

    async saveEndpointResponseSchema(collectionId, endpoint) {
        if (!endpoint.responses) {
            return;
        }

        const responseSchema = this.extractResponseSchema(endpoint.responses);
        if (responseSchema === null || responseSchema === undefined) {
            return;
        }

        try {
            await this.repository.saveResponseSchema(collectionId, endpoint.id, responseSchema);
        } catch (error) {
            logger.scope('importExport').error('Failed to save an imported response schema', error);
        }
    }

    extractResponseSchema(responses) {
        const statusCodes = ['200', '201', '202', 'default'];

        for (const code of statusCodes) {
            const response = responses[code];
            if (!response) {
                continue;
            }

            if (response.content?.['application/json']?.schema !== undefined) {
                return response.content['application/json'].schema;
            }

            if (response.schema !== undefined) {
                return response.schema;
            }
        }

        return null;
    }
}
