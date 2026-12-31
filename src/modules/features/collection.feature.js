/**
 * @fileoverview Feature descriptor wiring the collection sidebar stack (Repository → Services → UI → Controller)
 * @module features/collection.feature
 */

import { CollectionRepository } from '../storage/CollectionRepository.js';
import { VariableRepository } from '../storage/VariableRepository.js';
import { SchemaProcessor } from '../schema/SchemaProcessor.js';
import { VariableProcessor } from '../variables/VariableProcessor.js';
import { VariableContext } from '../variables/VariableContext.js';
import { CollectionService } from '../services/CollectionService.js';
import { VariableService } from '../services/VariableService.js';
import { DocGeneratorService } from '../services/DocGeneratorService.js';
import { CollectionEndpointLoaderService } from '../services/CollectionEndpointLoaderService.js';
import { CollectionImportExportService } from '../services/CollectionImportExportService.js';
import { CollectionRequestPersistenceService } from '../services/CollectionRequestPersistenceService.js';
import { CollectionRenderer } from '../ui/CollectionRenderer.js';
import { ContextMenu } from '../ui/ContextMenu.js';
import { RenameDialog } from '../ui/RenameDialog.js';
import { ConfirmDialog } from '../ui/ConfirmDialog.js';
import { MoveRequestDialog } from '../ui/MoveRequestDialog.js';
import { EditTagsDialog } from '../ui/EditTagsDialog.js';
import { VariableManager } from '../ui/VariableManager.js';
import { CurlImportDialog } from '../ui/CurlImportDialog.js';
import { CollectionDialogs } from '../ui/CollectionDialogs.js';
import { CollectionAuthDialog } from '../ui/CollectionAuthDialog.js';
import { CollectionController } from '../controllers/CollectionController.js';
import { RequestFormReader } from '../request/RequestFormReader.js';
import { captureGrpcState } from '../grpc/grpcHandler.js';
import { buildSavedRequestCurl } from '../request/savedRequestCurl.js';

/**
 * @param {Object} controller
 * @returns {Array<Object>}
 */
function importMenuItems(controller) {
    return [
        {
            label: 'Collection or Environment File',
            translationKey: 'import.collection',
            icon: '<path stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z"></path><path stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M14 3v6h6"></path>',
            onClick: () => controller.importCollectionFile()
        },
        {
            label: 'cURL Command',
            translationKey: 'import.curl',
            icon: '<path stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M8 9l3 3-3 3m5 0h3M5 20h14a2 2 0 002-2V6a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z"></path>',
            onClick: () => controller.handleImportCurl(null)
        },
        {
            label: 'Existing Folder',
            translationKey: 'import.open_existing',
            icon: '<path stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"></path>',
            onClick: () => controller.handleOpenExisting()
        }
    ];
}

/** @type {import('../registry/FeatureRegistry.js').FeatureDescriptor} */
export const collectionFeature = {
    name: 'collection',
    create(ctx) {
        const repository = new CollectionRepository(ctx.backendAPI, ctx.secretStore);
        const variableRepository = new VariableRepository(ctx.backendAPI, ctx.secretStore);
        const schemaProcessor = new SchemaProcessor();
        const service = new CollectionService(repository, schemaProcessor, ctx.toast, ctx.toast ?? null);
        const variableService = new VariableService(variableRepository, new VariableProcessor(), ctx.toast);
        const renderer = new CollectionRenderer('collections-list', {
            load: () => repository.getCollectionExpansionStates(),
            save: (state) => repository.saveCollectionExpansionStates(state)
        });
        const formReader = new RequestFormReader({
            authManager: ctx.get('authManager') ?? null,
            graphqlBodyManager: ctx.get('graphqlBodyManager') ?? null,
            captureGrpcState
        });
        const collectionDialogs = new CollectionDialogs({
            backendAPI: ctx.backendAPI,
            collectionService: service,
            listCollections: () => repository.getAll()
        });
        const curlImportDialog = new CurlImportDialog(ctx.backendAPI);
        const docGeneratorService = new DocGeneratorService(repository);

        // eslint-disable-next-line prefer-const
        let controller;
        const refreshCollections = (preserveExpansionState = false) => (preserveExpansionState
            ? controller.loadCollectionsWithExpansionState()
            : controller.loadCollections());

        const endpointLoaderService = new CollectionEndpointLoaderService({
            repository,
            collectionService: service,
            schemaProcessor,
            setActiveEndpoint: (collectionId, endpointId) => renderer.setActiveEndpoint(collectionId, endpointId),
            loadEndpoint: (endpointData) => ctx.get('workspaceTabController').loadEndpoint(endpointData),
            loadEndpointInNewTab: (endpointData) => ctx.get('workspaceTabController').openEndpointInNewTab(endpointData),
            buildCurl: (endpointData) => buildSavedRequestCurl(ctx.get('workspaceTabController').endpointLoader.createTabUpdate(endpointData))
        });
        const importExportService = new CollectionImportExportService({
            backendAPI: ctx.backendAPI,
            repository,
            collectionService: service,
            docGeneratorService,
            collectionDialogs,
            curlImportDialog,
            refreshCollections,
            importEnvironment: (environment) => ctx.get('environmentController')?.handleImportEnvironment(environment),
            openEndpoint: (collection, endpoint) => controller.handleEndpointClick(collection, endpoint),
            createTab: () => ctx.get('workspaceTabController')?.createNewTab()
        });
        const requestPersistenceService = new CollectionRequestPersistenceService({
            repository,
            collectionService: service,
            refreshCollections: () => refreshCollections(true),
            formReader,
            getActiveTab: () => ctx.get('workspaceTabController')?.getActiveTab(),
            updateActiveTabRequest: (request) => ctx.get('workspaceTabController')?.updateActiveTabRequest(request)
        });

        controller = new CollectionController({
            backendAPI: ctx.backendAPI,
            repository,
            service,
            variableService,
            renderer,
            endpointLoaderService,
            importExportService,
            requestPersistenceService,
            collectionDialogs,
            contextMenu: new ContextMenu(),
            renameDialog: new RenameDialog(),
            confirmDialog: new ConfirmDialog(),
            moveRequestDialog: new MoveRequestDialog(),
            editTagsDialog: new EditTagsDialog(),
            variableManager: new VariableManager(ctx.backendAPI),
            collectionAuthDialog: new CollectionAuthDialog({
                createVariableContext: (collectionId) => new VariableContext({
                    environmentService: ctx.get('environmentService'),
                    variableService,
                    getCurrentEndpoint: () => ({ collectionId }),
                    eventTarget: null
                })
            }),
            formReader,
            searchInput: document.getElementById('collections-search-input')
        });

        return { repository, service, variableService, renderer, controller, requestPersistenceService, importExportService };
    },
    globals: { collectionController: 'controller', collectionService: 'service' },
    provides: { collectionRepository: 'repository', collectionController: 'controller', collectionVariableService: 'variableService' },
    init({ controller }) {
        const importMenu = new ContextMenu();
        document.getElementById('import-collection-btn')?.addEventListener('click', (event) => {
            event.preventDefault();
            importMenu.show(event, importMenuItems(controller));
        });
    },
};
