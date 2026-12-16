//! Collection import/export Tauri commands (OpenAPI & Postman) and shared models.
//!
//! Parsing/serialization logic lives in the submodules; the command entry points
//! stay here so their registration paths in `main.rs` remain stable.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, FilePath};
use tokio::sync::oneshot;

mod common;
mod export;
mod har;
mod insomnia;
pub(crate) mod openapi;
mod postman;
mod runner_report;
mod storage;
mod swagger2;

use export::{collection_to_openapi, load_collection_for_export};
use har::parse_har;
use insomnia::{parse_insomnia_environment_export, parse_insomnia_export};
use openapi::parse_openapi_spec;
pub(crate) use openapi::{primary_type, schema_example};
use postman::parse_postman_collection;
use storage::{
    get_last_import_directory, pick_import_file_with_kind, save_collection_to_files,
    save_last_import_directory,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub base_url: Option<String>,
    pub endpoints: Vec<Endpoint>,
    #[serde(default)]
    pub folders: Vec<Folder>,
    pub variables: Option<Vec<VariableEntry>>,
    /// Collection-level auth ({ type, config }) inherited by endpoints whose
    /// auth type is "inherit"; same shape as `Endpoint::security`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_config: Option<Value>,
}

/// A single collection variable; kept as an ordered list (matching the
/// `variables.json` array shape) so Postman variable order survives round trips.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VariableEntry {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    pub id: String,
    pub name: String,
    pub endpoints: Vec<Endpoint>,
    /// Folder-level auth ({ type, config }); overrides the collection auth for
    /// endpoints in this folder whose own auth type is "inherit".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auth_config: Option<Value>,
    /// Folders nested inside this one.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub folders: Vec<Folder>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint {
    pub id: String,
    pub name: String,
    /// Defaulted so one request file without a method or path cannot fail the
    /// deserialization of the whole list (and silently empty an export).
    #[serde(default)]
    pub method: String,
    #[serde(default)]
    pub path: String,
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    /// Parameters grouped by location: { path: {...}, query: {...}, header: {...} }
    pub parameters: Option<Value>,
    pub request_body: Option<Value>,
    pub responses: Option<HashMap<String, Value>>,
    /// Authentication configuration: { type: "bearer"|"basic"|"api-key"|"digest"|"ntlm"|"oauth2", config: {...} }
    #[serde(skip_serializing_if = "Option::is_none")]
    pub security: Option<Value>,
    /// Transient per-request scripts ({ preRequestScript, testScript }); persisted
    /// to the endpoint's data file, never serialized into collection.json.
    #[serde(skip_serializing, default)]
    pub scripts: Option<Value>,
    /// Transient GraphQL body ({ mode: "graphql", query, variables }); persisted
    /// to the endpoint's data file, never serialized into collection.json.
    #[serde(skip_serializing, default)]
    pub graphql_data: Option<Value>,
    /// Transient query rows ({ key, value, enabled }) in source order, disabled
    /// ones included; seeded into the request's saved state on import.
    #[serde(skip_serializing, default)]
    pub query_rows: Vec<Value>,
    /// Transient header rows, same shape and purpose as `query_rows`.
    #[serde(skip_serializing, default)]
    pub header_rows: Vec<Value>,
    /// Export-only: the absolute URL a request addresses instead of a path
    /// under the collection's base URL. Filled from the request's live state.
    #[serde(skip)]
    pub url: Option<String>,
    /// Export-only: the body the user last saved (JSON, text, form or binary),
    /// which takes precedence over the spec's `requestBody` example.
    #[serde(skip)]
    pub live_body: Option<export::LiveBody>,
    /// Export-only: the response schema the user defined for validation.
    #[serde(skip)]
    pub response_schema: Option<Value>,
    /// Saved example responses carried over from the source (Postman saved
    /// responses, HAR entries); seeded into the request file on import.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub examples: Vec<resonance_collections::model::ExampleDoc>,
}

/// An environment carried inside an Insomnia export or read from a Postman
/// environment file, returned to the frontend for creation through the
/// environment manager (environment storage is frontend-owned).
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedEnvironmentResult {
    pub name: String,
    pub variables: Value,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub secret_keys: Vec<String>,
}

/// Result of the consolidated file import: the created collection tagged with
/// the detected source format, plus the format-specific extras the frontend
/// surfaces in the success toast. Environment files (Postman environment,
/// standalone Insomnia environment export) yield no collection, only
/// `environments`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CollectionImportResult {
    pub format: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collection: Option<Collection>,
    pub environments: Vec<ImportedEnvironmentResult>,
    pub skipped_requests: usize,
    pub skipped_assets: usize,
    pub skipped_files: usize,
    pub deduped: usize,
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum ImportFormat {
    OpenApi,
    Postman,
    Insomnia,
    Har,
    PostmanEnvironment,
    InsomniaEnvironment,
}

/// Detect the import format from the document's distinguishing markers. The
/// markers are mutually exclusive across the supported formats, so detection
/// never needs heuristics.
fn detect_import_format(doc: &Value) -> Result<ImportFormat, String> {
    if doc.get("openapi").is_some() || doc.get("swagger").is_some() {
        return Ok(ImportFormat::OpenApi);
    }
    if doc
        .pointer("/info/schema")
        .and_then(|s| s.as_str())
        .is_some_and(|s| s.contains("getpostman.com"))
    {
        return Ok(ImportFormat::Postman);
    }
    if doc.get("_type").and_then(|t| t.as_str()) == Some("export")
        || doc
            .get("__export_format")
            .and_then(|f| f.as_i64())
            .is_some()
    {
        return Ok(ImportFormat::Insomnia);
    }
    if let Some(doc_type) = doc.get("type").and_then(|t| t.as_str()) {
        if doc_type.starts_with("collection.insomnia.rest/5") {
            return Ok(ImportFormat::Insomnia);
        }
        if doc_type.starts_with("environment.insomnia.rest/5") {
            return Ok(ImportFormat::InsomniaEnvironment);
        }
    }
    if doc.pointer("/log/entries").is_some() {
        return Ok(ImportFormat::Har);
    }
    if doc.get("values").is_some() && doc.get("name").is_some() && doc.get("info").is_none() {
        return Ok(ImportFormat::PostmanEnvironment);
    }
    Err("Unrecognized import format. Supported: OpenAPI/Swagger, Postman collection or environment, Insomnia export (v4 JSON or v5 YAML) or environment export, HAR.".to_string())
}

#[tauri::command]
pub async fn import_collection_file(
    app: AppHandle,
    file_path: Option<String>,
    storage_parent_path: Option<String>,
) -> Result<Option<CollectionImportResult>, String> {
    let resolved_file_path = if let Some(file_path) = file_path {
        let path = PathBuf::from(file_path);
        save_last_import_directory(&app, &path);
        path
    } else {
        let Some(path) = pick_import_file_with_kind(&app, "collection").await? else {
            return Ok(None);
        };
        path
    };

    let content = std::fs::read_to_string(&resolved_file_path)
        .map_err(|e| format!("Failed to read file: {}", e))?;

    // Some captures (Chrome, Fiddler) prepend a UTF-8 BOM.
    let content = content.trim_start_matches('\u{feff}');

    // YAML parsing also handles JSON, so one parse covers every format.
    let doc: Value = serde_yaml_ng::from_str(content)
        .map_err(|e| format!("Failed to parse import file: {}", e))?;

    let source_name = resolved_file_path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let result = convert_import(doc, &source_name)?;

    if let Some(collection) = &result.collection {
        save_collection_to_files(&app, collection, storage_parent_path)?;
    }

    Ok(Some(result))
}

/// Turn a parsed import document into the import result for its detected
/// format. `source_name` is the file stem, used where the document carries no
/// usable name of its own.
fn convert_import(doc: Value, source_name: &str) -> Result<CollectionImportResult, String> {
    let collection_only = |format: &str, collection: Collection| CollectionImportResult {
        format: format.to_string(),
        collection: Some(collection),
        environments: Vec::new(),
        skipped_requests: 0,
        skipped_assets: 0,
        skipped_files: 0,
        deduped: 0,
    };
    let environments_only =
        |format: &str, environments: Vec<ImportedEnvironmentResult>| CollectionImportResult {
            format: format.to_string(),
            collection: None,
            environments,
            skipped_requests: 0,
            skipped_assets: 0,
            skipped_files: 0,
            deduped: 0,
        };
    let insomnia_environment = |env: insomnia::ImportedEnvironment| ImportedEnvironmentResult {
        name: env.name,
        variables: Value::Object(env.variables),
        secret_keys: env.secret_keys,
    };

    Ok(match detect_import_format(&doc)? {
        ImportFormat::OpenApi => collection_only("openapi", parse_openapi_spec(doc)?),
        ImportFormat::Postman => {
            let import = parse_postman_collection(doc)?;
            CollectionImportResult {
                skipped_files: import.skipped_files,
                ..collection_only("postman", import.collection)
            }
        }
        ImportFormat::Insomnia => {
            let import = parse_insomnia_export(doc)?;
            CollectionImportResult {
                format: "insomnia".to_string(),
                collection: Some(import.collection),
                environments: import
                    .environments
                    .into_iter()
                    .map(insomnia_environment)
                    .collect(),
                skipped_requests: import.skipped_requests,
                skipped_assets: 0,
                skipped_files: import.skipped_files,
                deduped: 0,
            }
        }
        ImportFormat::Har => {
            let import = parse_har(doc, source_name)?;
            CollectionImportResult {
                format: "har".to_string(),
                collection: Some(import.collection),
                environments: Vec::new(),
                skipped_requests: 0,
                skipped_assets: import.skipped_assets,
                skipped_files: 0,
                deduped: import.deduped,
            }
        }
        ImportFormat::PostmanEnvironment => {
            let fallback_name = if source_name.is_empty() {
                "Imported Environment"
            } else {
                source_name
            };
            environments_only(
                "postman_environment",
                vec![parse_postman_environment(&doc, fallback_name)?],
            )
        }
        ImportFormat::InsomniaEnvironment => environments_only(
            "insomnia_environment",
            parse_insomnia_environment_export(&doc)?
                .into_iter()
                .map(insomnia_environment)
                .collect(),
        ),
    })
}

/// Pick and parse a cookie-jar export. Shape validation happens on the
/// frontend, which owns the jar; this command only reads and parses.
#[tauri::command]
pub async fn import_cookie_file(app: AppHandle) -> Result<Option<Value>, String> {
    let Some(file_path) = pick_import_file_with_kind(&app, "cookie_jar").await? else {
        return Ok(None);
    };

    let content =
        std::fs::read_to_string(file_path).map_err(|e| format!("Failed to read file: {}", e))?;
    let content = content.trim_start_matches('\u{feff}');

    let doc: Value =
        serde_json::from_str(content).map_err(|e| format!("Failed to parse cookie file: {}", e))?;

    Ok(Some(doc))
}

/// Postman marks secrets with `type: "secret"`; disabled entries are skipped
/// and scalar values are kept as strings.
fn parse_postman_environment(
    env: &Value,
    fallback_name: &str,
) -> Result<ImportedEnvironmentResult, String> {
    let values = env
        .get("values")
        .and_then(Value::as_array)
        .ok_or_else(|| "Not a Postman environment file".to_string())?;

    let name = env
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .unwrap_or(fallback_name)
        .to_string();

    let mut variables = serde_json::Map::new();
    let mut secret_keys = Vec::new();

    for entry in values {
        if entry.get("enabled").and_then(Value::as_bool) == Some(false) {
            continue;
        }
        let Some(key) = entry.get("key").and_then(Value::as_str) else {
            continue;
        };
        let value = match entry.get("value") {
            Some(Value::String(text)) => text.clone(),
            Some(Value::Number(number)) => number.to_string(),
            Some(Value::Bool(flag)) => flag.to_string(),
            _ => String::new(),
        };
        if entry.get("type").and_then(Value::as_str) == Some("secret")
            && !secret_keys.iter().any(|existing| existing == key)
        {
            secret_keys.push(key.to_string());
        }
        variables.insert(key.to_string(), Value::String(value));
    }

    Ok(ImportedEnvironmentResult {
        name,
        variables: Value::Object(variables),
        secret_keys,
    })
}

#[tauri::command]
pub async fn collections_pick_import_file(
    app: AppHandle,
    import_kind: String,
) -> Result<Option<String>, String> {
    Ok(pick_import_file_with_kind(&app, &import_kind)
        .await?
        .map(|path| path.to_string_lossy().to_string()))
}

/// The payload every export command returns when the user dismisses the save
/// dialog. Distinct from an error: cancelling is a normal outcome.
fn cancelled_export() -> Value {
    serde_json::json!({ "success": false, "cancelled": true })
}

/// Run a save dialog seeded with the last used directory, returning `None` when
/// the user cancels.
///
/// Callers do their own work *after* this resolves, so a cancelled dialog never
/// pays for serializing an export that is about to be thrown away.
async fn pick_save_path(
    app: &AppHandle,
    default_file_name: String,
    filter_name: &str,
    extensions: &[&str],
) -> Result<Option<PathBuf>, String> {
    let (tx, rx) = oneshot::channel::<Option<FilePath>>();

    let mut dialog = app
        .dialog()
        .file()
        .set_file_name(default_file_name)
        .add_filter(filter_name, extensions);

    if let Some(last_dir) = get_last_import_directory(app) {
        dialog = dialog.set_directory(last_dir);
    }

    dialog.save_file(move |file_path| {
        let _ = tx.send(file_path);
    });

    let Some(path) = rx.await.map_err(|e| format!("Dialog error: {}", e))? else {
        return Ok(None);
    };

    let path = path.as_path().ok_or("Invalid file path")?.to_path_buf();
    Ok(Some(path))
}

/// Write an export and remember its directory for the next dialog. Returns the
/// path as the frontend reports it.
fn write_export(app: &AppHandle, path: &Path, content: &str) -> Result<String, String> {
    save_last_import_directory(app, path);
    std::fs::write(path, content).map_err(|e| format!("Failed to write file: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn export_openapi(
    app: AppHandle,
    collection_id: String,
    format: String,
) -> Result<Value, String> {
    let collection = load_collection_for_export(&app, &collection_id)?;

    let is_yaml = format == "yaml";
    let file_ext = if is_yaml { "yaml" } else { "json" };
    let filter_name = if is_yaml { "YAML Files" } else { "JSON Files" };

    let Some(path) = pick_save_path(
        &app,
        format!("{}.openapi.{}", collection.name, file_ext),
        filter_name,
        &[file_ext],
    )
    .await?
    else {
        return Ok(cancelled_export());
    };

    let (openapi_spec, skipped) = collection_to_openapi(&collection);
    let content = if is_yaml {
        serde_yaml_ng::to_string(&openapi_spec).map_err(|e| e.to_string())?
    } else {
        serde_json::to_string_pretty(&openapi_spec).map_err(|e| e.to_string())?
    };

    let file_path = write_export(&app, &path, &content)?;

    Ok(serde_json::json!({
        "success": true,
        "filePath": file_path,
        "format": format,
        "skipped": {
            "count": skipped.len(),
            "items": skipped
        }
    }))
}

#[tauri::command]
pub async fn save_json_export(
    app: AppHandle,
    default_file_name: String,
    content: String,
) -> Result<Value, String> {
    let Some(path) = pick_save_path(&app, default_file_name, "JSON Files", &["json"]).await? else {
        return Ok(cancelled_export());
    };

    let file_path = write_export(&app, &path, &content)?;

    Ok(serde_json::json!({
        "success": true,
        "filePath": file_path
    }))
}

#[tauri::command]
pub async fn save_documentation(
    app: AppHandle,
    default_file_name: String,
    content: String,
    mime_type: String,
) -> Result<Value, String> {
    let (filter_name, extensions): (&str, &[&str]) = match mime_type.as_str() {
        "text/html" => ("HTML Files", &["html"]),
        "text/markdown" => ("Markdown Files", &["md"]),
        _ => ("All Files", &["*"]),
    };

    let Some(path) = pick_save_path(&app, default_file_name, filter_name, extensions).await? else {
        return Ok(cancelled_export());
    };

    let file_path = write_export(&app, &path, &content)?;

    Ok(serde_json::json!({
        "success": true,
        "filePath": file_path
    }))
}

#[tauri::command]
pub async fn save_runner_report(
    app: AppHandle,
    default_file_name: String,
    format: String,
    summary: Value,
) -> Result<Value, String> {
    let content = runner_report::render(&format, &summary)?;
    let (filter_name, extension) = if format == "junit" {
        ("JUnit XML", "xml")
    } else {
        ("JSON", "json")
    };
    let Some(path) = pick_save_path(&app, default_file_name, filter_name, &[extension]).await?
    else {
        return Ok(cancelled_export());
    };

    let file_path = write_export(&app, &path, &content)?;

    Ok(serde_json::json!({
        "success": true,
        "filePath": file_path
    }))
}

/// Upper bound for a collection-runner data file. Every row becomes an
/// iteration held in memory, so anything larger is almost certainly a mistake.
const MAX_RUNNER_DATA_FILE_BYTES: u64 = 10 * 1024 * 1024;

/// Read a collection-runner data file. Only `.csv` and `.json` are accepted
/// because the path is stored with the runner and re-read on later runs.
pub(crate) fn read_runner_data(path: &Path) -> Result<Value, String> {
    let extension = path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase);
    if !matches!(extension.as_deref(), Some("csv") | Some("json")) {
        return Err("Data files must be .csv or .json".to_string());
    }

    let metadata = std::fs::metadata(path)
        .map_err(|e| format!("Cannot read data file {}: {}", path.display(), e))?;
    if metadata.len() > MAX_RUNNER_DATA_FILE_BYTES {
        return Err("Data file is larger than 10 MB".to_string());
    }

    let content = std::fs::read_to_string(path)
        .map_err(|e| format!("Cannot read data file {}: {}", path.display(), e))?;
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string())
        .unwrap_or_default();

    Ok(serde_json::json!({
        "path": path.to_string_lossy(),
        "name": name,
        "content": content.trim_start_matches('\u{feff}')
    }))
}

#[tauri::command]
pub async fn pick_runner_data_file(app: AppHandle) -> Result<Option<Value>, String> {
    let Some(file_path) = pick_import_file_with_kind(&app, "runner_data").await? else {
        return Ok(None);
    };
    read_runner_data(&file_path).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn postman_environment_keeps_name_values_and_secret_keys() {
        let env = json!({
            "name": "Staging",
            "values": [
                { "key": "baseUrl", "value": "https://staging.example.com", "enabled": true },
                { "key": "token", "value": "s3cret", "type": "secret", "enabled": true },
                { "key": "unused", "value": "x", "enabled": false },
                { "key": "port", "value": 8080 },
                { "key": "debug", "value": true },
                { "value": "no key" }
            ]
        });

        let result = parse_postman_environment(&env, "file").unwrap();

        assert_eq!(result.name, "Staging");
        assert_eq!(
            result.variables,
            json!({
                "baseUrl": "https://staging.example.com",
                "token": "s3cret",
                "port": "8080",
                "debug": "true"
            })
        );
        assert_eq!(result.secret_keys, vec!["token".to_string()]);
    }

    #[test]
    fn postman_environment_without_a_name_uses_the_fallback() {
        let env = json!({ "name": "  ", "values": [] });

        let result = parse_postman_environment(&env, "dev.postman_environment").unwrap();

        assert_eq!(result.name, "dev.postman_environment");
    }

    #[test]
    fn postman_environment_rejects_other_json() {
        let error = parse_postman_environment(&json!({ "info": {}, "item": [] }), "x").unwrap_err();

        assert_eq!(error, "Not a Postman environment file");
    }

    #[test]
    fn imported_environment_omits_empty_secret_keys() {
        let result = ImportedEnvironmentResult {
            name: "Env".to_string(),
            variables: json!({}),
            secret_keys: Vec::new(),
        };

        assert_eq!(
            serde_json::to_value(result).unwrap(),
            json!({ "name": "Env", "variables": {} })
        );
    }

    #[test]
    fn runner_data_is_read_with_the_bom_stripped() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("users.csv");
        std::fs::write(&path, "\u{feff}email\nada@example.com\n").unwrap();

        let data = read_runner_data(&path).unwrap();

        assert_eq!(data["name"], "users.csv");
        assert_eq!(data["content"], "email\nada@example.com\n");
    }

    #[test]
    fn runner_data_rejects_other_extensions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("secrets.txt");
        std::fs::write(&path, "x").unwrap();

        assert!(
            read_runner_data(&path)
                .unwrap_err()
                .contains(".csv or .json")
        );
    }

    #[test]
    fn runner_data_reports_a_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let err = read_runner_data(&dir.path().join("gone.json")).unwrap_err();

        assert!(err.contains("Cannot read data file"));
    }

    #[test]
    fn detection_routes_every_supported_format() {
        let detect = |doc: Value| detect_import_format(&doc).unwrap();

        assert_eq!(detect(json!({ "openapi": "3.0.3" })), ImportFormat::OpenApi);
        assert_eq!(detect(json!({ "swagger": "2.0" })), ImportFormat::OpenApi);
        assert_eq!(
            detect(
                json!({ "info": { "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" } })
            ),
            ImportFormat::Postman
        );
        assert_eq!(detect(json!({ "_type": "export" })), ImportFormat::Insomnia);
        assert_eq!(
            detect(json!({ "__export_format": 4 })),
            ImportFormat::Insomnia
        );
        assert_eq!(
            detect(json!({ "type": "collection.insomnia.rest/5.0" })),
            ImportFormat::Insomnia
        );
        assert_eq!(
            detect(json!({ "type": "environment.insomnia.rest/5.0" })),
            ImportFormat::InsomniaEnvironment
        );
        assert_eq!(
            detect(json!({ "log": { "entries": [] } })),
            ImportFormat::Har
        );
        assert_eq!(
            detect(json!({ "name": "Prod", "values": [] })),
            ImportFormat::PostmanEnvironment
        );
    }

    #[test]
    fn environment_files_convert_to_environments_without_a_collection() {
        let postman = convert_import(
            json!({ "name": " ", "values": [
                { "key": "host", "value": "api.example.com", "enabled": true },
                { "key": "token", "value": "t0k", "type": "secret", "enabled": true }
            ] }),
            "dev.postman_environment",
        )
        .unwrap();
        assert_eq!(postman.format, "postman_environment");
        assert!(postman.collection.is_none());
        assert_eq!(postman.environments.len(), 1);
        assert_eq!(postman.environments[0].name, "dev.postman_environment");
        assert_eq!(postman.environments[0].variables["host"], "api.example.com");
        assert_eq!(
            postman.environments[0].secret_keys,
            vec!["token".to_string()]
        );

        let insomnia = convert_import(
            json!({
                "type": "environment.insomnia.rest/5.0",
                "name": "Petstore",
                "environments": {
                    "data": { "host": "base" },
                    "subEnvironments": [{ "name": "Prod", "data": { "host": "prod" }, "confidentialKeys": ["host"] }]
                }
            }),
            "petstore",
        )
        .unwrap();
        assert_eq!(insomnia.format, "insomnia_environment");
        assert!(insomnia.collection.is_none());
        assert_eq!(insomnia.environments[0].name, "Prod");
        assert_eq!(insomnia.environments[0].variables["host"], "prod");
        assert_eq!(
            insomnia.environments[0].secret_keys,
            vec!["host".to_string()]
        );

        let serialized = serde_json::to_value(&postman).unwrap();
        assert!(serialized.get("collection").is_none());
        assert_eq!(
            serialized["environments"][0]["secretKeys"],
            json!(["token"])
        );
    }

    #[test]
    fn collection_files_still_convert_to_a_collection() {
        let result = convert_import(
            json!({ "openapi": "3.0.3", "info": { "title": "Pets", "version": "1" }, "paths": {} }),
            "pets",
        )
        .unwrap();
        assert_eq!(result.format, "openapi");
        assert_eq!(
            result.collection.as_ref().map(|c| c.name.as_str()),
            Some("Pets")
        );
        assert!(result.environments.is_empty());
    }

    #[test]
    fn endpoints_without_a_method_or_path_still_deserialize() {
        let endpoints: Vec<Endpoint> = serde_json::from_value(json!([
            { "id": "a", "name": "Fresh gRPC" },
            { "id": "b", "name": "List", "method": "GET", "path": "/b" }
        ]))
        .unwrap();

        assert_eq!(endpoints.len(), 2);
        assert_eq!(endpoints[0].method, "");
        assert_eq!(endpoints[0].path, "");
        assert_eq!(endpoints[1].path, "/b");
    }

    #[test]
    fn unrecognized_documents_error_with_the_supported_list() {
        let err = detect_import_format(&json!({ "foo": 1 })).unwrap_err();
        assert!(err.contains("OpenAPI/Swagger"));
        assert!(err.contains("HAR"));
    }
}
