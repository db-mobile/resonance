#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
#[cfg(target_os = "linux")]
mod gtk_theme;
#[cfg(target_os = "linux")]
mod window_state;

use commands::{
    api_request::{RequestState, pick_upload_file, save_response_body, send_api_request},
    app::{app_get_version, app_set_window_theme},
    certificates::pick_certificate_file,
    collections::{
        CollectionLoadErrors, collection_close, collection_delete, collection_delete_endpoint_data,
        collection_delete_folder, collection_get, collection_get_endpoint_data,
        collection_get_examples, collection_get_variables, collection_relocate, collection_reveal,
        collection_runner_data_read, collection_runners_delete, collection_runners_list,
        collection_runners_save, collection_save, collection_save_endpoint_data,
        collection_save_examples, collection_save_variables, collections_get_all,
        collections_get_path, collections_git_branches, collections_git_status, collections_list,
        collections_load_errors, collections_open_existing, collections_pick_directory,
    },
    diagnostics::{
        MigrationIssues, diagnostics_open_data_dir, diagnostics_open_log_dir, diagnostics_report,
        log_write,
    },
    graphql_subscription::{
        GraphqlSubscriptionState, graphql_subscription_close, graphql_subscription_send,
    },
    grpc_proto::{
        ProtoState, grpc_list_loaded_protos, grpc_parse_proto_file, grpc_proto_get_input_skeleton,
        grpc_proto_invoke_unary, grpc_select_proto_file, grpc_unload_proto,
    },
    grpc_reflection::{
        GrpcUnaryState, grpc_get_input_skeleton, grpc_invoke_unary, grpc_reflection_list_methods,
        grpc_reflection_list_services, grpc_unary_cancel,
    },
    grpc_streaming::{GrpcStreamingState, grpc_stream_cancel, grpc_stream_send, grpc_stream_start},
    import_export::{
        collections_pick_import_file, export_openapi, import_collection_file, import_cookie_file,
        pick_runner_data_file, save_documentation, save_json_export, save_runner_report,
    },
    mock_server::{
        mock_server_clear_logs, mock_server_logs, mock_server_reload_settings, mock_server_start,
        mock_server_status, mock_server_stop,
    },
    mqtt::{MqttState, mqtt_close, mqtt_connect, mqtt_publish},
    oauth::{
        OAuth2State, oauth2_build_authorization_url, oauth2_generate_pkce, oauth2_generate_state,
        oauth2_get_pkce_verifier, oauth2_get_token, oauth2_store_pkce_verifier,
    },
    proxy::{ProxyState, proxy_get, proxy_set, proxy_test},
    response_inspection::response_inspect,
    schema::{schema_check, schema_validate},
    scripts::{script_get, script_save},
    secrets::{secret_delete, secret_get, secret_keychain_available, secret_set},
    sse::{SseState, sse_close, sse_connect},
    store::{settings_get, settings_set, store_get, store_set},
    updater::{
        PendingUpdate, updater_check, updater_download_and_install, updater_get_install_info,
    },
    websocket::{
        WebSocketState, websocket_close, websocket_connect, websocket_emit, websocket_send,
    },
};

fn main() {
    commands::diagnostics::install_panic_hook();

    // Install ring as the process-wide rustls provider before anything builds
    // a TLS client (rumqttc's TLS config, tauri-plugin-updater's reqwest, and
    // the app's own reqwest clients all resolve the process default).
    commands::tls::ensure_crypto_provider();

    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin({
            let builder = tauri_plugin_window_state::Builder::new().with_state_flags(
                tauri_plugin_window_state::StateFlags::all()
                    & !tauri_plugin_window_state::StateFlags::DECORATIONS,
            );
            #[cfg(target_os = "linux")]
            let builder = builder.skip_initial_state("main");
            builder.build()
        })
        .manage(RequestState::default())
        .manage(commands::execution::ExecutionState::default())
        .manage(CollectionLoadErrors::default())
        .manage(ProxyState::default())
        .manage(ProtoState::default())
        .manage(GrpcUnaryState::default())
        .manage(GrpcStreamingState::default())
        .manage(WebSocketState::default())
        .manage(GraphqlSubscriptionState::default())
        .manage(SseState::default())
        .manage(MqttState::default())
        .manage(PendingUpdate::default())
        .manage(OAuth2State::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                use tauri::Manager;
                window
                    .state::<commands::execution::ExecutionState>()
                    .cancel_window(window.label());
            }
        })
        .setup(|app| {
            use tauri::Manager;
            commands::diagnostics::init_logging(app.handle());
            #[cfg(target_os = "linux")]
            if let Err(error) = window_state::restore_main_window(app) {
                tracing::warn!(%error, "Failed to restore main window state");
            }
            let mut migration_issues = Vec::new();
            match app.path().app_data_dir() {
                Ok(dir) => {
                    if let Err(error) = std::fs::create_dir_all(&dir) {
                        tracing::error!(%error, "Failed to create the app data directory");
                    }
                    commands::fs_secure::restrict_dir(&dir);

                    // Data migrations run before anything reads the store: the
                    // webview loads theme, tabs and collections during boot.
                    migration_issues = commands::data_migrations::run(&dir);
                    for issue in &migration_issues {
                        tracing::error!(?issue, "Data migration issue");
                    }

                    for file in commands::store_files::ALL_STORES {
                        commands::fs_secure::restrict_file(&dir.join(file));
                    }
                }
                Err(error) => {
                    tracing::error!(%error, "Failed to resolve the app data directory");
                }
            }
            app.manage(MigrationIssues(migration_issues));
            commands::proxy::hydrate_from_store(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // App
            app_get_version,
            app_set_window_theme,
            // Store
            store_get,
            store_set,
            settings_get,
            settings_set,
            // Secrets (OS keychain)
            secret_set,
            secret_get,
            secret_delete,
            secret_keychain_available,
            // API Requests
            send_api_request,
            commands::execution::execute_request,
            commands::execution::execute_run,
            commands::collections::execution_snapshot::collections_capture_execution_snapshot,
            commands::execution::cancel_execution,
            pick_upload_file,
            save_response_body,
            // Proxy
            proxy_get,
            proxy_set,
            proxy_test,
            // Import/Export
            import_collection_file,
            import_cookie_file,
            collections_pick_import_file,
            export_openapi,
            save_json_export,
            save_runner_report,
            pick_runner_data_file,
            save_documentation,
            // gRPC Reflection
            grpc_reflection_list_services,
            grpc_reflection_list_methods,
            grpc_unary_cancel,
            grpc_invoke_unary,
            grpc_get_input_skeleton,
            // gRPC Proto Files
            grpc_select_proto_file,
            grpc_parse_proto_file,
            grpc_proto_get_input_skeleton,
            grpc_proto_invoke_unary,
            grpc_list_loaded_protos,
            grpc_unload_proto,
            // Client certificates (mTLS)
            pick_certificate_file,
            // gRPC Streaming
            grpc_stream_start,
            grpc_stream_send,
            grpc_stream_cancel,
            // Mock Server
            mock_server_start,
            mock_server_stop,
            mock_server_status,
            mock_server_logs,
            mock_server_clear_logs,
            mock_server_reload_settings,
            // Scripts
            script_get,
            script_save,
            // Response schemas
            schema_check,
            schema_validate,
            response_inspect,
            // WebSocket
            websocket_send,
            websocket_connect,
            websocket_emit,
            websocket_close,
            graphql_subscription_send,
            graphql_subscription_close,
            // SSE
            sse_connect,
            sse_close,
            // MQTT
            mqtt_connect,
            mqtt_publish,
            mqtt_close,
            // OAuth 2.0
            oauth2_generate_pkce,
            oauth2_generate_state,
            oauth2_store_pkce_verifier,
            oauth2_get_pkce_verifier,
            oauth2_build_authorization_url,
            oauth2_get_token,
            // Diagnostics
            log_write,
            diagnostics_report,
            diagnostics_open_log_dir,
            diagnostics_open_data_dir,
            // Updater
            updater_check,
            updater_download_and_install,
            updater_get_install_info,
            // Collections (file-based)
            collections_list,
            collections_get_all,
            collections_load_errors,
            collection_get,
            collection_save,
            collection_delete,
            collection_get_endpoint_data,
            collection_save_endpoint_data,
            collection_get_examples,
            collection_save_examples,
            collection_relocate,
            collection_delete_folder,
            collection_delete_endpoint_data,
            collection_get_variables,
            collection_save_variables,
            collection_runners_list,
            collection_runners_save,
            collection_runners_delete,
            collection_runner_data_read,
            collection_reveal,
            collections_get_path,
            collections_git_branches,
            collections_git_status,
            collections_pick_directory,
            collections_open_existing,
            collection_close,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
