/**
 * @fileoverview IPC Bridge
 * @module core/ipcBridge
 */

import { logger } from './logger.js';

const isTauri = '__TAURI_INTERNALS__' in window;

const UNLOGGED_COMMANDS = new Set(['log_write']);
const TRAFFIC_COMMANDS = /^(execute_|cancel_execution|send_api_request|websocket_|sse_|mqtt_|grpc_|graphql_subscription_|oauth2_get_token|proxy_test)/;

/**
 * @param {function(string, Object=, Object=): Promise<*>} rawInvoke
 * @returns {function(string, Object=, Object=): Promise<*>}
 */
export function wrapInvoke(rawInvoke) {
    const log = logger.scope('ipc');
    return async (cmd, ...rest) => {
        try {
            return await rawInvoke(cmd, ...rest);
        } catch (error) {
            if (TRAFFIC_COMMANDS.test(cmd)) {
                log.info(`${cmd} failed`);
            } else if (!UNLOGGED_COMMANDS.has(cmd)) {
                log.warn(`${cmd} failed`, error);
            }
            throw error;
        }
    };
}

let api;

if (isTauri) {
    
    const rawInvoke = window.__TAURI_INTERNALS__.invoke;
    const invoke = wrapInvoke(rawInvoke);
    
    api = {
        log: {
            write: (level, scope, message) => rawInvoke('log_write', { level, scope, message }).catch(() => { })
        },
        diagnostics: {
            report: () => invoke('diagnostics_report'),
            openLogDir: () => invoke('diagnostics_open_log_dir'),
            openDataDir: () => invoke('diagnostics_open_data_dir')
        },
        app: {
            getVersion: () => invoke('app_get_version'),
            setWindowTheme: (theme) => invoke('app_set_window_theme', { theme })
        },
        execution: {
            request: (input) => invoke('execute_request', { input }),
            run: (input) => invoke('execute_run', { input }),
            cancel: (executionId) => invoke('cancel_execution', { executionId }),
            listen: async (handler) => {
                const internals = window.__TAURI_INTERNALS__;
                const callback = internals.transformCallback(event => handler(event.payload));
                let eventId;
                try {
                    eventId = await invoke('plugin:event|listen', { event: 'execution-event', target: { kind: 'Any' }, handler: callback });
                } catch (error) { internals.unregisterCallback(callback); throw error; }
                return async () => {
                    try { await invoke('plugin:event|unlisten', { event: 'execution-event', eventId }); }
                    finally { internals.unregisterCallback(callback); }
                };
            }
        },
        sendApiRequest: (requestOptions) => invoke('send_api_request', { requestOptions }),
        pickUploadFile: () => invoke('pick_upload_file'),
        saveResponseBody: (defaultFileName, base64Data) => invoke('save_response_body', { defaultFileName, base64Data }),
        websocket: {
            connect: (request) => invoke('websocket_connect', { request }),
            send: (request) => invoke('websocket_send', { request }),
            emit: (request) => invoke('websocket_emit', { request }),
            close: (tabId, connectionId) => invoke('websocket_close', { tabId, connectionId })
        },
        graphqlSubscription: {
            send: (request) => invoke('graphql_subscription_send', { request }),
            close: (tabId) => invoke('graphql_subscription_close', { tabId })
        },
        sse: {
            connect: (request) => invoke('sse_connect', { request }),
            close: (tabId) => invoke('sse_close', { tabId })
        },
        mqtt: {
            connect: (request) => invoke('mqtt_connect', { request }),
            publish: (request) => invoke('mqtt_publish', { request }),
            close: (tabId) => invoke('mqtt_close', { tabId })
        },
        store: {
            get: (key) => invoke('store_get', { key }),
            set: (key, value) => invoke('store_set', { key, value })
        },
        secrets: {
            keychainAvailable: () => invoke('secret_keychain_available'),
            get: (account) => invoke('secret_get', { account }),
            set: (account, value) => invoke('secret_set', { account, value }),
            delete: (account) => invoke('secret_delete', { account })
        },
        collections: {
            captureExecutionSnapshot: (targets) => invoke('collections_capture_execution_snapshot', { targets }),
            list: () => invoke('collections_list'),
            getAll: () => invoke('collections_get_all'),
            loadErrors: () => invoke('collections_load_errors'),
            get: (collectionId) => invoke('collection_get', { collectionId }),
            save: (collection, newRequestIds = null) => invoke('collection_save', { collection, newRequestIds }),
            delete: (collectionId) => invoke('collection_delete', { collectionId }),
            close: (collectionId) => invoke('collection_close', { collectionId }),
            reveal: (collectionId) => invoke('collection_reveal', { collectionId }),
            openExisting: (path) => invoke('collections_open_existing', { path }),
            relocate: (collectionId, path) => invoke('collection_relocate', { collectionId, path }),
            gitBranches: () => invoke('collections_git_branches'),
            gitStatus: () => invoke('collections_git_status'),
            getEndpointData: (collectionId, endpointId) => invoke('collection_get_endpoint_data', { collectionId, endpointId }),
            saveEndpointData: (collectionId, endpointId, data) => invoke('collection_save_endpoint_data', { collectionId, endpointId, data }),
            getExamples: (collectionId, endpointId) => invoke('collection_get_examples', { collectionId, endpointId }),
            saveExamples: (collectionId, endpointId, examples) => invoke('collection_save_examples', { collectionId, endpointId, examples }),
            deleteEndpointData: (collectionId, endpointId) => invoke('collection_delete_endpoint_data', { collectionId, endpointId }),
            deleteFolder: (collectionId, folderId) => invoke('collection_delete_folder', { collectionId, folderId }),
            getVariables: (collectionId) => invoke('collection_get_variables', { collectionId }),
            saveVariables: (collectionId, variables) => invoke('collection_save_variables', { collectionId, variables }),
            getPath: () => invoke('collections_get_path'),
            pickDirectory: (remember = true) => invoke('collections_pick_directory', { remember }),
            pickImportFile: (importKind) => invoke('collections_pick_import_file', { importKind }),
            importCollectionFile: (filePath = null, storageParentPath = null) => invoke('import_collection_file', { filePath, storageParentPath }),
            runners: {
                list: (collectionId) => invoke('collection_runners_list', { collectionId }),
                save: (collectionId, runner) => invoke('collection_runners_save', { collectionId, runner }),
                delete: (collectionId, runnerId) => invoke('collection_runners_delete', { collectionId, runnerId }),
                readData: (collectionId, path) => invoke('collection_runner_data_read', { collectionId, path })
            },
            exportOpenApi: (collectionId, format) => invoke('export_openapi', { collectionId, format })
        },
        environments: {
            saveJsonExport: (defaultFileName, content) => invoke('save_json_export', { defaultFileName, content })
        },
        runner: {
            /** @param {string} defaultFileName @param {'json'|'junit'} format @param {Object} summary */
            saveReport: (defaultFileName, format, summary) =>
                invoke('save_runner_report', { defaultFileName, format, summary }),
            pickDataFile: () => invoke('pick_runner_data_file')
        },
        cookies: {
            importCookieFile: () => invoke('import_cookie_file')
        },
        docs: {
            save: (defaultFileName, content, mimeType) => invoke('save_documentation', { defaultFileName, content, mimeType })
        },
        grpc: {
            listServices: (target, tls = null) => invoke('grpc_reflection_list_services', { target, tls }),
            listMethods: (target, serviceName, tls = null) => invoke('grpc_reflection_list_methods', { target, serviceName, tls }),
            invokeUnary: (request) => invoke('grpc_invoke_unary', { request }),
            unaryCancel: (requestId) => invoke('grpc_unary_cancel', { requestId }),
            getInputSkeleton: (target, fullMethod, tls = null) => invoke('grpc_get_input_skeleton', { target, fullMethod, tls }),
            selectProtoFile: () => invoke('grpc_select_proto_file'),
            parseProtoFile: (protoPath, includePaths = null) => invoke('grpc_parse_proto_file', { protoPath, includePaths }),
            protoGetInputSkeleton: (protoPath, fullMethod) => invoke('grpc_proto_get_input_skeleton', { protoPath, fullMethod }),
            protoInvokeUnary: (protoPath, request) => invoke('grpc_proto_invoke_unary', { protoPath, request }),
            listLoadedProtos: () => invoke('grpc_list_loaded_protos'),
            unloadProto: (protoPath) => invoke('grpc_unload_proto', { protoPath }),
            streamStart: (request) => invoke('grpc_stream_start', { request }),
            streamSend: (tabId, messageJson) => invoke('grpc_stream_send', { tabId, messageJson }),
            streamCancel: (tabId) => invoke('grpc_stream_cancel', { tabId })
        },
        settings: {
            get: () => invoke('settings_get'),
            set: (settings) => invoke('settings_set', { settings })
        },
        proxySettings: {
            get: () => invoke('proxy_get'),
            set: (settings) => invoke('proxy_set', { settings }),
            test: () => invoke('proxy_test')
        },
        certificates: {
            pickFile: (kind) => invoke('pick_certificate_file', { kind })
        },
        mockServer: {
            start: (settings, collections) => invoke('mock_server_start', { settings, collections }),
            stop: () => invoke('mock_server_stop'),
            status: () => invoke('mock_server_status'),
            logs: (limit) => invoke('mock_server_logs', { limit }),
            clearLogs: () => invoke('mock_server_clear_logs'),
            reloadSettings: (settings, collections = null) => invoke('mock_server_reload_settings', { settings, collections })
        },
        schema: {
            check: (schema) => invoke('schema_check', { schema }),
            validate: (schema, instance) => invoke('schema_validate', { schema, instance })
        },
        responses: {
            inspect: (request) => invoke('response_inspect', { request })
        },
        scripts: {
            get: (collectionId, endpointId) => invoke('script_get', { collectionId, endpointId }),
            save: (collectionId, endpointId, scripts) => invoke('script_save', { collectionId, endpointId, scripts })
        },
        updater: {
            check: () => invoke('updater_check'),
            downloadAndInstall: () => invoke('updater_download_and_install'),
            getInstallInfo: () => invoke('updater_get_install_info')
        },
        oauth2: {
            generatePkce: () => invoke('oauth2_generate_pkce'),
            generateState: () => invoke('oauth2_generate_state'),
            storePkceVerifier: (stateParam, codeVerifier) => invoke('oauth2_store_pkce_verifier', { stateParam, codeVerifier }),
            getPkceVerifier: (stateParam) => invoke('oauth2_get_pkce_verifier', { stateParam }),
            buildAuthorizationUrl: (params) => invoke('oauth2_build_authorization_url', { params }),
            getToken: (config) => invoke('oauth2_get_token', { config })
        }
    };
    
    window.backendAPI = api;
} else if (window.backendAPI) {
    api = window.backendAPI;
}

export { api };
