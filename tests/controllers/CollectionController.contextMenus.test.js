import { CollectionController } from '../../src/modules/controllers/CollectionController.js';
import { endpointKey } from '../../src/modules/collections/collectionTree.js';
import { toast } from '../../src/modules/ui/Toast.js';

jest.mock('../../src/modules/ui/Toast.js', () => ({
    toast: { success: jest.fn(), error: jest.fn(), info: jest.fn(), warning: jest.fn() }
}));

const ROUTED = [
    'handleNewRequest', 'handleNewFolder', 'handleRunRequests', 'handleVariables', 'handleCollectionAuth',
    'handleExportOpenApiJson', 'handleExportOpenApiYaml', 'handleGenerateDocumentation',
    'handleRename', 'handleReveal', 'handleClose', 'handleDelete', 'handleTogglePinned', 'handleRenameRequest', 'handleEditTags', 'handleDuplicateRequest',
    'handleMoveRequest', 'handleDeleteRequest', 'handleOpenInNewTab', 'handleCopyAsCurl', 'handleRenameFolder', 'handleFolderAuth', 'handleDeleteFolder',
    'handleNewCollection', 'handleNewRequestInEmptySpace'
];

function makeController(pinned = {}) {
    const controller = Object.create(CollectionController.prototype);
    controller.contextMenu = { show: jest.fn() };
    controller._pinnedRequests = pinned;
    for (const name of ROUTED) {
        controller[name] = jest.fn();
    }
    return controller;
}

const event = () => ({ preventDefault: jest.fn(), stopPropagation: jest.fn() });
const items = (controller) => controller.contextMenu.show.mock.calls.at(-1)[1];
const keysOf = (controller) => items(controller).map((item) => item.translationKey);
const click = (controller, key) => items(controller).find((item) => item.translationKey === key).onClick();

const collection = {
    id: 'c1', name: 'Petstore', linked: false,
    endpoints: [{ id: 'e1', name: 'List', path: '/pets', protocol: 'http' }],
    folders: [{ id: 'f1', name: 'Admin', endpoints: [{ id: 'e2', path: '/admin', protocol: 'http' }], folders: [] }]
};
const endpoint = collection.endpoints[0];
const folder = collection.folders[0];

describe('collection context menu', () => {
    test('lists every collection action in order and routes each click', () => {
        const controller = makeController();
        controller.handleContextMenu(event(), collection);

        expect(keysOf(controller)).toEqual([
            'context_menu.new_request', 'context_menu.new_folder', 'context_menu.run_collection', 'context_menu.manage_variables',
            'context_menu.edit_auth', 'context_menu.export_openapi_json', 'context_menu.export_openapi_yaml',
            'context_menu.generate_docs', 'context_menu.rename_collection', 'context_menu.show_in_file_manager', 'context_menu.delete_collection'
        ]);

        click(controller, 'context_menu.new_request');
        expect(controller.handleNewRequest).toHaveBeenCalledWith(collection);
        click(controller, 'context_menu.new_folder');
        expect(controller.handleNewFolder).toHaveBeenCalledWith(collection, null);
        click(controller, 'context_menu.run_collection');
        expect(controller.handleRunRequests).toHaveBeenCalledWith(collection, expect.arrayContaining([endpoint]), 'Petstore');
        click(controller, 'context_menu.edit_auth');
        expect(controller.handleCollectionAuth).toHaveBeenCalledWith(collection);
        click(controller, 'context_menu.export_openapi_json');
        expect(controller.handleExportOpenApiJson).toHaveBeenCalledWith(collection);
        click(controller, 'context_menu.show_in_file_manager');
        expect(controller.handleReveal).toHaveBeenCalledWith(collection);
        click(controller, 'context_menu.delete_collection');
        expect(controller.handleDelete).toHaveBeenCalledWith(collection);
    });
});

describe('request context menu', () => {
    test('offers Pin, Rename, Duplicate, Move (when folders exist) and Delete', async () => {
        const controller = makeController();
        await controller.handleEndpointContextMenu(event(), collection, endpoint);

        expect(keysOf(controller)).toEqual([
            'context_menu.open_in_new_tab', 'context_menu.pin_request', 'context_menu.rename_request', 'context_menu.edit_tags',
            'context_menu.duplicate_request', 'context_menu.copy_as_curl', 'context_menu.move_request', 'context_menu.delete_request'
        ]);
        click(controller, 'context_menu.open_in_new_tab');
        expect(controller.handleOpenInNewTab).toHaveBeenCalledWith(collection, endpoint);
        click(controller, 'context_menu.copy_as_curl');
        expect(controller.handleCopyAsCurl).toHaveBeenCalledWith(collection, endpoint);
        click(controller, 'context_menu.pin_request');
        expect(controller.handleTogglePinned).toHaveBeenCalledWith(collection, endpoint);
        click(controller, 'context_menu.edit_tags');
        expect(controller.handleEditTags).toHaveBeenCalledWith(collection, endpoint);
        click(controller, 'context_menu.move_request');
        expect(controller.handleMoveRequest).toHaveBeenCalledWith(collection, endpoint);
        click(controller, 'context_menu.delete_request');
        expect(controller.handleDeleteRequest).toHaveBeenCalledWith(collection, endpoint);
        expect(items(controller).at(-1).className).toBe('destructive');
    });

    test('shows Unpin for a pinned request and no Move entry without folders', async () => {
        const controller = makeController({ [endpointKey('c1', 'e1')]: true });
        await controller.handleEndpointContextMenu(event(), { ...collection, folders: [] }, endpoint);

        expect(keysOf(controller)).toEqual([
            'context_menu.open_in_new_tab', 'context_menu.unpin_request', 'context_menu.rename_request', 'context_menu.edit_tags',
            'context_menu.duplicate_request', 'context_menu.copy_as_curl', 'context_menu.delete_request'
        ]);
    });

    test('uses separate icons for Rename and Edit Tags', async () => {
        const controller = makeController();
        await controller.handleEndpointContextMenu(event(), collection, endpoint);

        const icon = (key) => items(controller).find((item) => item.translationKey === key).iconClass;
        expect(icon('context_menu.edit_tags')).toBe('icon-tag');
        expect(icon('context_menu.rename_request')).not.toBe('icon-tag');
    });

    test.each(['websocket', 'sse', 'grpc', 'mqtt'])('offers no Copy as cURL for a %s request', async (protocol) => {
        const controller = makeController();
        await controller.handleEndpointContextMenu(event(), collection, { ...endpoint, protocol });

        expect(keysOf(controller)).not.toContain('context_menu.copy_as_curl');
    });

    test('offers Copy as cURL for a GraphQL request', async () => {
        const controller = makeController();
        await controller.handleEndpointContextMenu(event(), collection, { ...endpoint, protocol: 'graphql' });

        expect(keysOf(controller)).toContain('context_menu.copy_as_curl');
    });
});

describe('request context menu actions', () => {
    function makeActionController(endpointLoaderService) {
        const controller = Object.create(CollectionController.prototype);
        controller.endpointLoaderService = endpointLoaderService;
        return controller;
    }

    beforeEach(() => {
        toast.success.mockClear();
        toast.error.mockClear();
    });

    test('Open in New Tab loads the request with the newTab option', async () => {
        const loader = { handleEndpointClick: jest.fn().mockResolvedValue(undefined) };
        await makeActionController(loader).handleOpenInNewTab(collection, endpoint);

        expect(loader.handleEndpointClick).toHaveBeenCalledWith(collection, endpoint, { newTab: true });
    });

    test('Copy as cURL writes the command to the clipboard and shows one success toast', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        const loader = { buildCurlCommand: jest.fn().mockResolvedValue("curl 'https://x.test/pets'") };

        await makeActionController(loader).handleCopyAsCurl(collection, endpoint);

        expect(writeText).toHaveBeenCalledWith("curl 'https://x.test/pets'");
        expect(toast.success).toHaveBeenCalledTimes(1);
        expect(toast.error).not.toHaveBeenCalled();
    });

    test('Copy as cURL reports a failure with one error toast and copies nothing', async () => {
        const writeText = jest.fn();
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        const loader = { buildCurlCommand: jest.fn().mockRejectedValue(new Error('Variable processing error: boom')) };

        await makeActionController(loader).handleCopyAsCurl(collection, endpoint);

        expect(writeText).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
        expect(toast.error).toHaveBeenCalledTimes(1);
        expect(toast.error.mock.calls[0][0]).toContain('boom');
    });
});

describe('folder and empty-space context menus', () => {
    test('the folder menu routes to folder-scoped actions', () => {
        const controller = makeController();
        controller.handleFolderContextMenu(event(), collection, folder);

        expect(keysOf(controller)).toEqual([
            'context_menu.new_request', 'context_menu.new_subfolder', 'context_menu.rename_folder',
            'context_menu.run_folder', 'context_menu.edit_auth', 'context_menu.delete_folder'
        ]);
        click(controller, 'context_menu.new_request');
        expect(controller.handleNewRequest).toHaveBeenCalledWith(collection, 'f1');
        click(controller, 'context_menu.new_subfolder');
        expect(controller.handleNewFolder).toHaveBeenCalledWith(collection, 'f1');
        click(controller, 'context_menu.run_folder');
        expect(controller.handleRunRequests).toHaveBeenCalledWith(collection, expect.any(Array), 'Petstore / Admin');
        click(controller, 'context_menu.edit_auth');
        expect(controller.handleFolderAuth).toHaveBeenCalledWith(collection, folder);
    });

    test('the empty-space menu offers a new collection or request', () => {
        const controller = makeController();
        controller.handleEmptySpaceContextMenu(event());

        expect(keysOf(controller)).toEqual(['context_menu.new_collection', 'context_menu.new_request']);
        click(controller, 'context_menu.new_request');
        expect(controller.handleNewRequestInEmptySpace).toHaveBeenCalledTimes(1);
    });
});
