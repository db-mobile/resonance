//! File-system persistence and import-dialog helpers shared by import and export.
//!
//! `is_http_method` also lives here as a shared predicate.

use super::common::key_value_row;
use super::{Collection, Endpoint, VariableEntry};
use crate::commands::collections as storage_collections;
use serde_json::Value;
use std::path::PathBuf;
use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_store::StoreExt;
use tokio::sync::oneshot;

use super::super::store_files::MAIN_STORE as STORE_FILE;
const LAST_IMPORT_DIR_KEY: &str = "lastImportDirectory";

/// Postman OAuth2 parameter names paired with the app's config keys, as
/// `(postman_key, app_key)`, read by the importer.
pub(crate) const OAUTH2_KEY_MAP: [(&str, &str); 12] = [
    ("accessTokenUrl", "tokenUrl"),
    ("authUrl", "authorizationUrl"),
    ("clientId", "clientId"),
    ("clientSecret", "clientSecret"),
    ("scope", "scope"),
    ("redirect_uri", "redirectUri"),
    ("username", "username"),
    ("password", "password"),
    ("audience", "audience"),
    ("client_authentication", "clientAuthMethod"),
    ("headerPrefix", "headerPrefix"),
    ("accessToken", "token"),
];

pub(crate) fn is_http_method(method: &str) -> bool {
    matches!(
        method.to_ascii_uppercase().as_str(),
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "HEAD" | "OPTIONS"
    )
}

/// Get the last used import directory from the store
pub(crate) fn get_last_import_directory(app: &AppHandle) -> Option<std::path::PathBuf> {
    let store = app.store(STORE_FILE).ok()?;
    let dir_str = store.get(LAST_IMPORT_DIR_KEY)?.as_str()?.to_string();
    if dir_str.is_empty() {
        return None;
    }
    let path = std::path::PathBuf::from(dir_str);
    if path.exists() { Some(path) } else { None }
}

/// Save the directory of a selected file to the store for next time
pub(crate) fn save_last_import_directory(app: &AppHandle, file_path: &std::path::Path) {
    if let Some(parent) = file_path.parent()
        && let Ok(store) = app.store(STORE_FILE)
    {
        store.set(
            LAST_IMPORT_DIR_KEY.to_string(),
            serde_json::Value::String(parent.to_string_lossy().to_string()),
        );
        let _ = store.save();
    }
}

/// Save a collection to the file-based storage format
pub(crate) fn save_collection_to_files(
    app: &AppHandle,
    collection: &Collection,
    storage_parent_path: Option<String>,
) -> Result<(), String> {
    let endpoints = serde_json::to_value(&collection.endpoints)
        .map_err(|e| format!("Failed to serialize endpoints: {}", e))?;
    let folders = serde_json::to_value(&collection.folders)
        .map_err(|e| format!("Failed to serialize folders: {}", e))?;

    let mut variables = collection.variables.clone().unwrap_or_default();
    if variables.is_empty()
        && let Some(base_url) = collection.base_url.as_ref().filter(|s| !s.is_empty())
    {
        variables.push(VariableEntry {
            key: "baseUrl".to_string(),
            value: base_url.clone(),
        });
    }
    let variables = variables
        .iter()
        .map(|entry| serde_json::to_value(entry).unwrap_or(serde_json::Value::Null))
        .filter(|v| !v.is_null())
        .collect::<Vec<_>>();

    let endpoint_data = imported_endpoint_data(collection);

    storage_collections::persist_imported_collection(
        app,
        storage_collections::Collection {
            id: collection.id.clone(),
            name: collection.name.clone(),
            base_url: collection.base_url.clone().unwrap_or_default(),
            endpoints: endpoints.as_array().cloned().unwrap_or_default(),
            folders: folders.as_array().cloned().unwrap_or_default(),
            default_headers: serde_json::json!({}),
            auth_config: collection.auth_config.clone(),
            open_api_spec: None,
            storage_path: None,
            storage_parent_path,
            linked: false,
            can_close: false,
            git_branch: None,
        },
        variables,
        endpoint_data,
    )?;

    Ok(())
}

pub(crate) async fn pick_import_file_with_kind(
    app: &AppHandle,
    import_kind: &str,
) -> Result<Option<PathBuf>, String> {
    let (tx, rx) = oneshot::channel::<Option<FilePath>>();

    let mut dialog = app.dialog().file();
    match import_kind {
        "collection" => {
            dialog = dialog.add_filter(
                "Collection and Environment Files (OpenAPI, Postman, Insomnia, HAR)",
                &["json", "yaml", "yml", "har"],
            );
        }
        "cookie_jar" => {
            dialog = dialog.add_filter("Cookie Export", &["json"]);
        }
        "runner_data" => {
            dialog = dialog.add_filter("Data Files (CSV, JSON)", &["csv", "json"]);
        }
        _ => {}
    }

    if let Some(last_dir) = get_last_import_directory(app) {
        dialog = dialog.set_directory(last_dir);
    }

    dialog.pick_file(move |file_path| {
        let _ = tx.send(file_path);
    });

    let file_path = rx.await.map_err(|e| format!("Dialog error: {}", e))?;
    let Some(path) = file_path else {
        return Ok(None);
    };

    let file_path = path.as_path().ok_or("Invalid file path")?;
    save_last_import_directory(app, file_path);
    Ok(Some(file_path.to_path_buf()))
}

/// Seed editable form state so the editor and runner see the same imported rows.
fn imported_form_body(body: Option<&Value>) -> Option<Value> {
    let body = body?;
    let mode = body.get("type")?.as_str()?;
    if !matches!(mode, "formdata" | "urlencoded") {
        return None;
    }
    Some(
        serde_json::json!({"mode": mode, "fields": body.get("fields").cloned().unwrap_or(serde_json::json!([]))}),
    )
}

/// The saved state to seed per imported request: scripts, GraphQL and form
/// bodies, and the header and query rows.
fn imported_endpoint_data(
    collection: &Collection,
) -> std::collections::HashMap<String, storage_collections::EndpointData> {
    let mut endpoint_data = std::collections::HashMap::new();
    for endpoint in &collection.endpoints {
        let form_body_data = imported_form_body(endpoint.request_body.as_ref());
        let headers = imported_header_rows(endpoint);
        if endpoint.scripts.is_none()
            && endpoint.graphql_data.is_none()
            && form_body_data.is_none()
            && headers.is_empty()
            && endpoint.query_rows.is_empty()
        {
            continue;
        }
        endpoint_data.entry(endpoint.id.clone()).or_insert_with(|| {
            storage_collections::EndpointData {
                form_body_data,
                scripts: endpoint.scripts.clone(),
                graphql_data: endpoint.graphql_data.clone(),
                query_params: endpoint.query_rows.clone(),
                headers,
                ..Default::default()
            }
        });
    }
    endpoint_data
}

/// Header rows to seed for an imported request. Saved rows replace the
/// editor's own defaults, so the `Content-Type` it would have added for a
/// body-carrying method is appended here when no enabled row sets one.
fn imported_header_rows(endpoint: &Endpoint) -> Vec<Value> {
    let mut rows = endpoint.header_rows.clone();
    if rows.is_empty() {
        return rows;
    }
    let sets_content_type = rows.iter().any(|row| {
        row.get("enabled").and_then(Value::as_bool) != Some(false)
            && row
                .get("key")
                .and_then(Value::as_str)
                .is_some_and(|key| key.eq_ignore_ascii_case("content-type"))
    });
    if !sets_content_type && matches!(endpoint.method.as_str(), "POST" | "PUT" | "PATCH") {
        let content_type = endpoint
            .request_body
            .as_ref()
            .and_then(|body| body.get("contentType"))
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .unwrap_or("application/json");
        rows.push(key_value_row("Content-Type", content_type, true));
    }
    rows
}

#[cfg(test)]
mod header_seed_tests {
    use super::*;

    fn endpoint(method: &str, header_rows: Vec<Value>, request_body: Option<Value>) -> Endpoint {
        Endpoint {
            method: method.to_string(),
            header_rows,
            request_body,
            ..Default::default()
        }
    }

    #[test]
    fn a_request_without_imported_headers_seeds_nothing() {
        assert!(imported_header_rows(&endpoint("POST", Vec::new(), None)).is_empty());
    }

    #[test]
    fn a_body_method_gains_the_editor_default_content_type() {
        let rows = vec![key_value_row("Accept", "*/*", true)];
        assert_eq!(
            imported_header_rows(&endpoint("POST", rows.clone(), None)),
            vec![
                key_value_row("Accept", "*/*", true),
                key_value_row("Content-Type", "application/json", true),
            ]
        );
        let body = serde_json::json!({ "contentType": "application/xml", "example": "<a/>" });
        assert_eq!(
            imported_header_rows(&endpoint("PATCH", rows.clone(), Some(body)))[1],
            key_value_row("Content-Type", "application/xml", true)
        );
        assert_eq!(
            imported_header_rows(&endpoint("GET", rows.clone(), None)),
            rows
        );
    }

    #[test]
    fn only_an_enabled_content_type_row_suppresses_the_default() {
        let enabled = vec![key_value_row("content-type", "text/plain", true)];
        assert_eq!(
            imported_header_rows(&endpoint("POST", enabled.clone(), None)),
            enabled
        );
        let disabled = vec![key_value_row("Content-Type", "text/plain", false)];
        assert_eq!(
            imported_header_rows(&endpoint("POST", disabled, None)).len(),
            2
        );
    }

    #[test]
    fn a_postman_import_seeds_every_header_and_query_row() {
        let postman = serde_json::json!({
            "info": {
                "name": "Rows",
                "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
            },
            "item": [{
                "name": "List",
                "request": {
                    "method": "GET",
                    "url": {
                        "raw": "https://api.example.com/items?on=1",
                        "query": [
                            { "key": "on", "value": "1" },
                            { "key": "off", "value": "2", "disabled": true }
                        ]
                    },
                    "header": [
                        { "key": "X-On", "value": "yes" },
                        { "key": "X-Off", "value": "no", "disabled": true }
                    ]
                }
            }]
        });
        let collection = crate::commands::import_export::postman::parse_postman_collection(postman)
            .unwrap()
            .collection;
        let data = imported_endpoint_data(&collection);
        let seeded = &data[&collection.endpoints[0].id];
        assert_eq!(
            seeded.headers,
            vec![
                key_value_row("X-On", "yes", true),
                key_value_row("X-Off", "no", false)
            ]
        );
        assert_eq!(
            seeded.query_params,
            vec![
                key_value_row("on", "1", true),
                key_value_row("off", "2", false)
            ]
        );
    }

    #[test]
    fn seeded_rows_reach_the_request_file_with_their_enabled_state() {
        let data = storage_collections::EndpointData {
            query_params: vec![key_value_row("off", "2", false)],
            headers: vec![
                key_value_row("Accept", "a", true),
                key_value_row("Accept", "b", false),
            ],
            ..Default::default()
        };
        let mut doc: resonance_collections::model::RequestDoc =
            serde_json::from_value(serde_json::json!({"id":"r", "name":"Rows"})).unwrap();
        resonance_collections::ipc::apply_endpoint_data(&mut doc, &data);
        let yaml = resonance_collections::write::to_yaml(&doc).unwrap();
        let reread: resonance_collections::model::RequestDoc =
            serde_yaml_ng::from_str(&yaml).unwrap();
        assert_eq!(reread.params.headers, data.headers);
        assert_eq!(reread.params.query, data.query_params);
    }
}

#[cfg(test)]
mod form_seed_tests {
    use super::*;
    #[test]
    fn form_seed_survives_the_collection_body_round_trip() {
        let rows = serde_json::json!([
            {"key":"a", "value":"", "enabled":false},
            {"key":"a", "value":"second", "enabled":true}
        ]);
        for mode in ["formdata", "urlencoded"] {
            let body = serde_json::json!({"type":mode, "fields":rows});
            let data = storage_collections::EndpointData {
                form_body_data: imported_form_body(Some(&body)),
                ..Default::default()
            };
            let mut doc: resonance_collections::model::RequestDoc =
                serde_json::from_value(serde_json::json!({"id":"r", "name":"Form"})).unwrap();
            resonance_collections::ipc::apply_endpoint_data(&mut doc, &data);
            let yaml = resonance_collections::write::to_yaml(&doc).unwrap();
            let reread: resonance_collections::model::RequestDoc =
                serde_yaml_ng::from_str(&yaml).unwrap();
            let read = resonance_collections::ipc::request_to_endpoint_data(&reread);
            assert_eq!(read.form_body_data.unwrap()["fields"], rows);
        }
    }
}
