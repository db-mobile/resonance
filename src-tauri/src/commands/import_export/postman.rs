//! Postman collection parsing: converts a Postman export `Value` into a `Collection`.

use super::common::{
    CollectionBuilder, ParsedBody, derive_base_url, example_header_value, example_headers,
    grouped_params, imported_example, key_value_row, param_map_entry,
};
use super::{Collection, Endpoint, VariableEntry};
use crate::commands::scripts::ScriptData;
use resonance_collections::model::ExampleDoc;
use serde_json::Value;
use std::sync::LazyLock;

/// Script blocks inherited from the Postman collection and ancestor folders,
/// already prefixed with provenance banners. Postman executes collection,
/// folder, then request scripts; prepending inherited blocks reproduces that
/// order in the app's per-request script model.
#[derive(Default, Clone)]
struct InheritedScripts {
    pre: Vec<String>,
    test: Vec<String>,
}

impl InheritedScripts {
    fn push_labeled(&mut self, owner: &Value, scope: &str) {
        let (pre, test) = extract_postman_events(owner);
        if !pre.is_empty() {
            self.pre.push(format!(
                "// [Imported: Postman {} pre-request script]\n{}",
                scope, pre
            ));
        }
        if !test.is_empty() {
            self.test.push(format!(
                "// [Imported: Postman {} test script]\n{}",
                scope, test
            ));
        }
    }
}

/// A parsed Postman collection plus what the importer could not carry over.
pub(crate) struct PostmanImport {
    pub collection: Collection,
    /// File form fields and binary bodies, which reference files on the
    /// exporting machine and are left out.
    pub skipped_files: usize,
}

pub(crate) fn parse_postman_collection(postman: Value) -> Result<PostmanImport, String> {
    let info = postman
        .get("info")
        .ok_or("Missing 'info' in Postman collection")?;

    let name = info
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("Imported Collection")
        .to_string();

    let description = info
        .get("description")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let mut inherited = InheritedScripts::default();
    inherited.push_labeled(&postman, "collection-level");

    let mut builder = CollectionBuilder::default();
    let mut skipped_files = 0usize;
    if let Some(items) = postman.get("item").and_then(|i| i.as_array()) {
        collect_items(
            items,
            &[],
            &inherited,
            None,
            &mut builder,
            &mut skipped_files,
        );
    }
    let (endpoints, folders) = builder.finish();

    let base_url = extract_postman_base_url(&postman, &endpoints);
    let variables = extract_postman_variables(&postman, base_url.as_deref());

    Ok(PostmanImport {
        collection: Collection {
            id: uuid::Uuid::new_v4().to_string(),
            name,
            description,
            base_url,
            endpoints,
            folders,
            variables,
            auth_config: extract_postman_auth(postman.get("auth")),
        },
        skipped_files,
    })
}

/// Walk Postman items recursively. Nested folders stay nested; every endpoint
/// is pushed to both its folder and the flat `endpoints` list (the storage
/// model expects that duplication).
fn collect_items(
    items: &[Value],
    name_chain: &[String],
    inherited: &InheritedScripts,
    folder_auth: Option<&Value>,
    builder: &mut CollectionBuilder,
    skipped_files: &mut usize,
) {
    for item in items {
        if let Some(nested_items) = item.get("item").and_then(|i| i.as_array()) {
            let folder_name = item
                .get("name")
                .and_then(|n| n.as_str())
                .unwrap_or("Folder")
                .to_string();

            let mut chain = name_chain.to_vec();
            chain.push(folder_name.clone());

            let mut child_inherited = inherited.clone();
            child_inherited.push_labeled(item, &format!("folder-level ({})", folder_name));

            // Nearest folder auth wins; nested folders without their own auth
            // materialize the ancestor's.
            let own_auth = extract_postman_auth(item.get("auth"));
            let child_auth = own_auth.as_ref().or(folder_auth);

            collect_items(
                nested_items,
                &chain,
                &child_inherited,
                child_auth,
                builder,
                skipped_files,
            );
        } else if let Some(request) = item.get("request")
            && let Some(endpoint) = parse_postman_request(item, request, inherited, skipped_files)
        {
            builder.place(endpoint, name_chain, folder_auth);
        }
    }
}

/// Extract base URL from Postman collection
/// Checks collection variables first, then derives from first request URL
fn extract_postman_base_url(postman: &Value, endpoints: &[Endpoint]) -> Option<String> {
    if let Some(variables) = postman.get("variable").and_then(|v| v.as_array()) {
        for var in variables {
            let key = var.get("key").and_then(|k| k.as_str()).unwrap_or_default();
            if (key.eq_ignore_ascii_case("baseurl") || key.eq_ignore_ascii_case("base_url"))
                && let Some(value) = var.get("value").and_then(|v| v.as_str())
                && !value.is_empty()
            {
                return Some(value.to_string());
            }
        }
    }

    derive_base_url(endpoints)
}

/// Import the full Postman `variable[]` list, skipping disabled and empty-key
/// entries (the app has no disabled flag; importing them active would change
/// resolution behavior). Appends a `baseUrl` entry when one was derived and
/// the list does not already define it.
fn extract_postman_variables(
    postman: &Value,
    base_url: Option<&str>,
) -> Option<Vec<VariableEntry>> {
    let mut entries: Vec<VariableEntry> = Vec::new();

    if let Some(variables) = postman.get("variable").and_then(|v| v.as_array()) {
        for var in variables {
            if var.get("disabled").and_then(|d| d.as_bool()) == Some(true) {
                continue;
            }
            let Some(key) = var
                .get("key")
                .and_then(|k| k.as_str())
                .filter(|k| !k.is_empty())
            else {
                continue;
            };
            let value = match var.get("value") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Null) | None => String::new(),
                Some(other) => serde_json::to_string(other).unwrap_or_default(),
            };
            entries.push(VariableEntry {
                key: key.to_string(),
                value,
            });
        }
    }

    if let Some(base_url) = base_url.filter(|s| !s.is_empty()) {
        let has_base_url = entries.iter().any(|e| {
            e.key.eq_ignore_ascii_case("baseurl") || e.key.eq_ignore_ascii_case("base_url")
        });
        if !has_base_url {
            entries.push(VariableEntry {
                key: "baseUrl".to_string(),
                value: base_url.to_string(),
            });
        }
    }

    if entries.is_empty() {
        None
    } else {
        Some(entries)
    }
}

/// Join a Postman event's `script.exec` (string array or plain string) into a
/// single script body. Returns None for missing or blank scripts.
fn extract_event_script(event: &Value) -> Option<String> {
    let exec = event.get("script")?.get("exec")?;
    let content = match exec {
        Value::String(s) => s.clone(),
        Value::Array(lines) => lines
            .iter()
            .filter_map(|l| l.as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    if content.trim().is_empty() {
        None
    } else {
        Some(content)
    }
}

/// Extract (pre-request, test) scripts from an item's `event[]` array.
/// Disabled events are skipped; multiple events with the same `listen` are
/// concatenated with a blank line.
fn extract_postman_events(owner: &Value) -> (String, String) {
    let mut pre: Vec<String> = Vec::new();
    let mut test: Vec<String> = Vec::new();

    if let Some(events) = owner.get("event").and_then(|e| e.as_array()) {
        for event in events {
            if event.get("disabled").and_then(|d| d.as_bool()) == Some(true) {
                continue;
            }
            let Some(script) = extract_event_script(event) else {
                continue;
            };
            match event.get("listen").and_then(|l| l.as_str()) {
                Some("prerequest") => pre.push(script),
                Some("test") => test.push(script),
                _ => {}
            }
        }
    }

    (pre.join("\n\n"), test.join("\n\n"))
}

/// Combine inherited (collection/folder) script blocks with the request's own
/// events into the `ScriptData` shape, or None when everything is empty.
fn build_request_scripts(item: &Value, inherited: &InheritedScripts) -> Option<Value> {
    let (own_pre, own_test) = extract_postman_events(item);

    let mut pre_blocks = inherited.pre.clone();
    if !own_pre.is_empty() {
        pre_blocks.push(own_pre);
    }
    let mut test_blocks = inherited.test.clone();
    if !own_test.is_empty() {
        test_blocks.push(own_test);
    }

    let pre_request_script = pre_blocks.join("\n\n");
    let test_script = test_blocks.join("\n\n");

    if pre_request_script.is_empty() && test_script.is_empty() {
        return None;
    }

    serde_json::to_value(ScriptData {
        pre_request_script,
        test_script,
    })
    .ok()
}

/// Parse a single Postman request into an Endpoint
fn parse_postman_request(
    item: &Value,
    request: &Value,
    inherited: &InheritedScripts,
    skipped_files: &mut usize,
) -> Option<Endpoint> {
    let name = item
        .get("name")
        .and_then(|n| n.as_str())
        .unwrap_or("Unnamed Request")
        .to_string();

    let method = request
        .get("method")
        .and_then(|m| m.as_str())
        .unwrap_or("GET")
        .to_uppercase();

    let url = request.get("url");
    let path = extract_postman_url(url);
    let parameters = extract_postman_parameters(url, request);
    let (query_rows, header_rows) = extract_postman_rows(url, request);
    let (request_body, graphql_data) =
        match extract_postman_body(request.get("body"), skipped_files) {
            ParsedBody::RequestBody(body) => (Some(body), None),
            ParsedBody::GraphQL(graphql) => (None, Some(graphql)),
            ParsedBody::Empty => (None, None),
        };
    let security = extract_postman_auth(request.get("auth"));
    let scripts = build_request_scripts(item, inherited);

    Some(Endpoint {
        id: uuid::Uuid::new_v4().to_string(),
        name,
        method,
        path,
        description: request
            .get("description")
            .and_then(|d| d.as_str())
            .map(|s| s.to_string()),
        parameters,
        request_body,
        security,
        scripts,
        graphql_data,
        query_rows,
        header_rows,
        examples: extract_postman_examples(item.get("response")),
        ..Default::default()
    })
}

/// Content type implied by a Postman `_postman_previewlanguage` hint.
fn preview_language_content_type(language: Option<&Value>) -> Option<String> {
    match language
        .and_then(|l| l.as_str())?
        .to_ascii_lowercase()
        .as_str()
    {
        "json" => Some("application/json".to_string()),
        "xml" => Some("application/xml".to_string()),
        "html" => Some("text/html".to_string()),
        "text" => Some("text/plain".to_string()),
        _ => None,
    }
}

/// Postman saved responses (`item.response[]`) become examples on the request.
fn extract_postman_examples(responses: Option<&Value>) -> Vec<ExampleDoc> {
    responses
        .and_then(|r| r.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|response| {
                    let headers = example_headers(
                        response
                            .get("header")
                            .and_then(|h| h.as_array())
                            .into_iter()
                            .flatten()
                            .filter_map(|h| {
                                Some((h.get("key")?.as_str()?, h.get("value")?.as_str()?))
                            }),
                    );
                    let content_type =
                        example_header_value(&headers, "content-type").or_else(|| {
                            preview_language_content_type(response.get("_postman_previewlanguage"))
                        });
                    imported_example(
                        response.get("code").and_then(|c| c.as_u64()),
                        response.get("status").and_then(|s| s.as_str()),
                        response.get("name").and_then(|n| n.as_str()),
                        headers,
                        content_type,
                        response.get("body").and_then(|b| b.as_str()),
                        false,
                    )
                })
                .collect()
        })
        .unwrap_or_default()
}

/// Find the value of a `{ key, value }` entry in a Postman auth parameter array.
fn auth_param<'a>(params: Option<&'a Vec<Value>>, key: &str) -> Option<&'a str> {
    params?
        .iter()
        .find(|item| item.get("key").and_then(|k| k.as_str()) == Some(key))
        .and_then(|item| item.get("value"))
        .and_then(|v| v.as_str())
}

/// Extract authentication configuration from Postman auth format
/// Converts Postman's auth object to { type, config } format expected by frontend
fn extract_postman_auth(auth: Option<&Value>) -> Option<Value> {
    let auth_obj = auth?.as_object()?;

    let auth_type = auth_obj.get("type").and_then(|t| t.as_str())?;

    match auth_type {
        "bearer" => {
            let params = auth_obj.get("bearer").and_then(|b| b.as_array());
            Some(serde_json::json!({
                "type": "bearer",
                "config": {
                    "token": auth_param(params, "token").unwrap_or_default()
                }
            }))
        }
        "basic" | "digest" => {
            let params = auth_obj.get(auth_type).and_then(|b| b.as_array());
            Some(serde_json::json!({
                "type": auth_type,
                "config": {
                    "username": auth_param(params, "username").unwrap_or_default(),
                    "password": auth_param(params, "password").unwrap_or_default()
                }
            }))
        }
        "apikey" => {
            let params = auth_obj.get("apikey").and_then(|a| a.as_array());
            Some(serde_json::json!({
                "type": "api-key",
                "config": {
                    "keyName": auth_param(params, "key").unwrap_or_default(),
                    "keyValue": auth_param(params, "value").unwrap_or_default(),
                    "location": auth_param(params, "in").unwrap_or("header")
                }
            }))
        }
        "ntlm" => {
            let params = auth_obj.get("ntlm").and_then(|n| n.as_array());
            Some(serde_json::json!({
                "type": "ntlm",
                "config": {
                    "username": auth_param(params, "username").unwrap_or_default(),
                    "password": auth_param(params, "password").unwrap_or_default(),
                    "domain": auth_param(params, "domain").unwrap_or_default(),
                    "workstation": auth_param(params, "workstation").unwrap_or_default()
                }
            }))
        }
        "oauth2" => Some(extract_postman_oauth2(
            auth_obj.get("oauth2").and_then(|o| o.as_array()),
        )),
        "noauth" | "none" => Some(serde_json::json!({ "type": "none", "config": {} })),
        _ => None,
    }
}

/// Map Postman oauth2 parameters to the app's oauth2 config shape
/// (see authManager.js / oauth.rs). Absent keys are omitted so the frontend
/// applies its own defaults. Unknown grant types fall back to "manual" when a
/// token is present, otherwise to Postman's default "authorization_code".
fn extract_postman_oauth2(params: Option<&Vec<Value>>) -> Value {
    let mut config = serde_json::Map::new();

    let access_token = auth_param(params, "accessToken");
    let (grant_type, use_pkce) = match auth_param(params, "grant_type") {
        Some("authorization_code") => ("authorization_code", Some(false)),
        Some("authorization_code_with_pkce") => ("authorization_code", Some(true)),
        Some("client_credentials") => ("client_credentials", None),
        Some("password_credentials") => ("password", None),
        _ if access_token.is_some() => ("manual", None),
        _ => ("authorization_code", None),
    };
    config.insert(
        "grantType".to_string(),
        Value::String(grant_type.to_string()),
    );
    if let Some(use_pkce) = use_pkce {
        config.insert("usePkce".to_string(), Value::Bool(use_pkce));
    }

    for (postman_key, app_key) in super::storage::OAUTH2_KEY_MAP {
        if let Some(value) = auth_param(params, postman_key).filter(|v| !v.is_empty()) {
            config.insert(app_key.to_string(), Value::String(value.to_string()));
        }
    }

    serde_json::json!({
        "type": "oauth2",
        "config": Value::Object(config)
    })
}

/// Extract request body from Postman body format
/// Raw bodies become { example: "..." }.
/// Form bodies become { type: "formdata"|"urlencoded", fields: [{ key, value, enabled, ... }] }.
/// GraphQL bodies become a `graphql_data` payload { mode, query, variables }.
/// File form fields and binary bodies are left out and counted in `skipped_files`.
fn extract_postman_body(body: Option<&Value>, skipped_files: &mut usize) -> ParsedBody {
    let Some(body_obj) = body.and_then(|b| b.as_object()) else {
        return ParsedBody::Empty;
    };

    let mode = body_obj.get("mode").and_then(|m| m.as_str()).unwrap_or("");

    match mode {
        "raw" => {
            let raw_content = body_obj.get("raw").and_then(|r| r.as_str()).unwrap_or("");
            if raw_content.is_empty() {
                return ParsedBody::Empty;
            }

            ParsedBody::RequestBody(serde_json::json!({
                "example": raw_content
            }))
        }
        "formdata" | "urlencoded" => {
            let items: Vec<&Value> = body_obj
                .get(mode)
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .collect();
            let is_file = |item: &Value| item.get("type").and_then(Value::as_str) == Some("file");
            *skipped_files += items.iter().filter(|item| is_file(item)).count();
            let fields: Vec<Value> = items.into_iter()
                .filter(|item| !is_file(item))
                .filter_map(|item| {
                    let key = item.get("key")?.as_str()?;
                    let value = item.get("value").and_then(Value::as_str).unwrap_or("");
                    Some(serde_json::json!({
                        "key": key, "value": value, "type": "text", "filePath": "",
                        "contentType": item.get("contentType").and_then(Value::as_str).unwrap_or(""),
                        "enabled": item.get("disabled").and_then(Value::as_bool) != Some(true)
                    }))
                }).collect();
            ParsedBody::RequestBody(serde_json::json!({"type": mode, "fields": fields}))
        }
        "graphql" => {
            let graphql = body_obj.get("graphql").and_then(|g| g.as_object());
            let query = graphql
                .and_then(|g| g.get("query"))
                .and_then(|q| q.as_str())
                .unwrap_or("")
                .to_string();
            let variables = match graphql.and_then(|g| g.get("variables")) {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Null) | None => String::new(),
                Some(other) => serde_json::to_string(other).unwrap_or_default(),
            };
            if query.is_empty() && variables.is_empty() {
                return ParsedBody::Empty;
            }
            ParsedBody::GraphQL(serde_json::json!({
                "mode": "graphql",
                "query": query,
                "variables": variables
            }))
        }
        "file" => {
            *skipped_files += 1;
            ParsedBody::Empty
        }
        _ => ParsedBody::Empty,
    }
}

fn extract_postman_url(url: Option<&Value>) -> String {
    let raw_url = match url {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(obj)) => {
            // Prefer "raw" field if available
            if let Some(raw) = obj.get("raw").and_then(|r| r.as_str()) {
                raw.to_string()
            } else {
                // Fallback: construct URL from host and path arrays
                let host = obj
                    .get("host")
                    .and_then(|h| h.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str())
                            .collect::<Vec<_>>()
                            .join(".")
                    })
                    .unwrap_or_default();

                let path = obj
                    .get("path")
                    .and_then(|p| p.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str())
                            .collect::<Vec<_>>()
                            .join("/")
                    })
                    .unwrap_or_default();

                if host.is_empty() && path.is_empty() {
                    "/".to_string()
                } else if host.is_empty() {
                    format!("/{}", path)
                } else if path.is_empty() {
                    host
                } else {
                    format!("{}/{}", host, path)
                }
            }
        }
        _ => "/".to_string(),
    };

    // Convert Postman :param segments to {{param}}, e.g. /posts/:id ->
    // /posts/{{id}}. Only a segment that starts with `:` is a placeholder, as
    // in Postman: `models/gemini:generateContent`, `user:pass@` and query
    // values keep their colons.
    let split = raw_url.find(['?', '#']).unwrap_or(raw_url.len());
    let (path, rest) = raw_url.split_at(split);
    format!(
        "{}{}",
        PATH_PARAM_PATTERN.replace_all(path, "${1}{{${2}}}"),
        rest
    )
}

/// Postman's `:name` path placeholders, matched only at the start of a path
/// segment. Compiled once: this runs per endpoint, and a large collection
/// re-parsing the pattern thousands of times during an import is pure waste.
static PATH_PARAM_PATTERN: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"(^|/):([a-zA-Z_][a-zA-Z0-9_]*)").expect("valid regex"));

/// Extract parameters from Postman URL object and request headers
fn extract_postman_parameters(url: Option<&Value>, request: &Value) -> Option<Value> {
    let mut path_params: serde_json::Map<String, Value> = serde_json::Map::new();
    let mut query_params: serde_json::Map<String, Value> = serde_json::Map::new();
    let mut header_params: serde_json::Map<String, Value> = serde_json::Map::new();

    // Extract from URL object if present
    if let Some(url_obj) = url.and_then(|u| u.as_object()) {
        // Extract path variables (e.g., :id becomes a path parameter)
        if let Some(variables) = url_obj.get("variable").and_then(|v| v.as_array()) {
            for var in variables {
                let key = var.get("key").and_then(|k| k.as_str()).unwrap_or_default();
                if key.is_empty() {
                    continue;
                }
                let value = var
                    .get("value")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                let desc = var.get("description").and_then(|d| d.as_str());
                path_params.insert(key.to_string(), param_map_entry(value, desc));
            }
        }

        // Extract query parameters
        if let Some(query) = url_obj.get("query").and_then(|q| q.as_array()) {
            for q_param in query {
                let key = q_param
                    .get("key")
                    .and_then(|k| k.as_str())
                    .unwrap_or_default();
                if key.is_empty() {
                    continue;
                }
                if q_param.get("disabled").and_then(|d| d.as_bool()) == Some(true) {
                    continue;
                }
                let value = q_param
                    .get("value")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();
                let desc = q_param.get("description").and_then(|d| d.as_str());
                query_params.insert(key.to_string(), param_map_entry(value, desc));
            }
        }
    }

    // Extract headers from request.header array
    if let Some(headers) = request.get("header").and_then(|h| h.as_array()) {
        for header in headers {
            let key = header
                .get("key")
                .and_then(|k| k.as_str())
                .unwrap_or_default();
            if key.is_empty() {
                continue;
            }
            if header.get("disabled").and_then(|d| d.as_bool()) == Some(true) {
                continue;
            }
            let value = header
                .get("value")
                .and_then(|v| v.as_str())
                .unwrap_or_default();
            let desc = header.get("description").and_then(|d| d.as_str());
            header_params.insert(key.to_string(), param_map_entry(value, desc));
        }
    }

    grouped_params(path_params, query_params, header_params)
}

/// The request's query and header rows as the editor shows them: every entry
/// with a key, in source order, duplicates and disabled ones included.
fn extract_postman_rows(url: Option<&Value>, request: &Value) -> (Vec<Value>, Vec<Value>) {
    let rows = |entries: Option<&Value>| -> Vec<Value> {
        entries
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let key = entry.get("key").and_then(Value::as_str)?;
                if key.is_empty() {
                    return None;
                }
                let value = entry
                    .get("value")
                    .and_then(Value::as_str)
                    .unwrap_or_default();
                let enabled = entry.get("disabled").and_then(Value::as_bool) != Some(true);
                Some(key_value_row(key, value, enabled))
            })
            .collect()
    };
    (
        rows(url.and_then(|u| u.get("query"))),
        rows(request.get("header")),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    const FIXTURE: &str = r#"{
        "info": {
            "name": "Fixture",
            "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
        },
        "event": [
            { "listen": "prerequest", "script": { "exec": ["console.log('col pre');"] } },
            { "listen": "test", "script": { "exec": "console.log('col test');" } }
        ],
        "variable": [
            { "key": "baseUrl", "value": "https://api.example.com" },
            { "key": "apiKey", "value": "secret" },
            { "key": "off", "value": "x", "disabled": true },
            { "key": "retries", "value": 3 },
            { "key": "", "value": "ignored" }
        ],
        "item": [
            {
                "name": "Ping",
                "request": { "method": "GET", "url": "https://api.example.com/ping" },
                "response": [
                    {
                        "name": "Pong",
                        "status": "OK",
                        "code": 200,
                        "header": [
                            { "key": "Content-Type", "value": "application/json" },
                            { "key": "Set-Cookie", "value": "s=1" },
                            { "key": "X-Trace", "value": "t1" }
                        ],
                        "body": "{\"pong\":true}"
                    },
                    {
                        "status": "Service Unavailable",
                        "code": 503,
                        "_postman_previewlanguage": "text",
                        "body": "down"
                    },
                    { "name": "No code", "body": "ignored" }
                ]
            },
            {
                "name": "Users",
                "event": [
                    { "listen": "prerequest", "script": { "exec": "console.log('folder pre');" } }
                ],
                "item": [
                    {
                        "name": "List Users",
                        "event": [
                            { "listen": "prerequest", "script": { "exec": ["console.log('req pre');"] } },
                            { "listen": "test", "script": { "exec": ["console.log('req test');"] } },
                            { "listen": "test", "disabled": true, "script": { "exec": ["console.log('disabled');"] } }
                        ],
                        "request": { "method": "GET", "url": "https://api.example.com/users" }
                    },
                    {
                        "name": "Admin",
                        "item": [
                            {
                                "name": "Delete User",
                                "request": { "method": "DELETE", "url": "https://api.example.com/users/1" }
                            }
                        ]
                    }
                ]
            },
            {
                "name": "A - B",
                "item": [
                    { "name": "R1", "request": { "method": "GET", "url": "https://api.example.com/r1" } }
                ]
            },
            {
                "name": "A",
                "item": [
                    {
                        "name": "B",
                        "item": [
                            { "name": "R2", "request": { "method": "GET", "url": "https://api.example.com/r2" } }
                        ]
                    }
                ]
            },
            {
                "name": "GraphQL Query",
                "request": {
                    "method": "POST",
                    "url": "https://api.example.com/graphql",
                    "body": {
                        "mode": "graphql",
                        "graphql": {
                            "query": "query { users { id } }",
                            "variables": "{\"limit\": 10}"
                        }
                    }
                }
            },
            {
                "name": "OAuth Request",
                "request": {
                    "method": "GET",
                    "url": "https://api.example.com/secure",
                    "auth": {
                        "type": "oauth2",
                        "oauth2": [
                            { "key": "grant_type", "value": "authorization_code_with_pkce" },
                            { "key": "accessTokenUrl", "value": "https://auth.example.com/token" },
                            { "key": "authUrl", "value": "https://auth.example.com/authorize" },
                            { "key": "clientId", "value": "client-1" },
                            { "key": "scope", "value": "read write" },
                            { "key": "client_authentication", "value": "header" }
                        ]
                    }
                }
            }
        ]
    }"#;

    fn parse_fixture() -> Collection {
        let postman: Value = serde_json::from_str(FIXTURE).expect("fixture parses");
        parse_postman_collection(postman)
            .expect("collection parses")
            .collection
    }

    fn find_endpoint<'a>(collection: &'a Collection, name: &str) -> &'a Endpoint {
        collection
            .endpoints
            .iter()
            .find(|e| e.name == name)
            .unwrap_or_else(|| panic!("endpoint {} not found", name))
    }

    #[test]
    fn saved_responses_become_examples() {
        let collection = parse_fixture();
        let ping = find_endpoint(&collection, "Ping");

        assert_eq!(ping.examples.len(), 2);
        let pong = &ping.examples[0];
        assert_eq!(pong.name, "Pong");
        assert_eq!(pong.status, 200);
        assert_eq!(pong.status_text.as_deref(), Some("OK"));
        assert_eq!(pong.content_type.as_deref(), Some("application/json"));
        assert_eq!(pong.body.as_deref(), Some("{\"pong\":true}"));
        let keys: Vec<&str> = pong
            .headers
            .iter()
            .map(|h| h["key"].as_str().unwrap())
            .collect();
        assert_eq!(keys, vec!["content-type", "x-trace"]);

        let down = &ping.examples[1];
        assert_eq!(down.name, "503 Service Unavailable");
        assert_eq!(down.content_type.as_deref(), Some("text/plain"));
        assert!(find_endpoint(&collection, "List Users").examples.is_empty());
    }

    #[test]
    fn nested_folders_stay_nested_with_unique_ids() {
        let collection = parse_fixture();

        let names = |folders: &[crate::commands::import_export::Folder]| -> Vec<String> {
            folders.iter().map(|f| f.name.clone()).collect()
        };
        assert_eq!(names(&collection.folders), vec!["A", "A - B", "Users"]);
        let find = |name: &str| collection.folders.iter().find(|f| f.name == name).unwrap();
        assert_eq!(names(&find("A").folders), vec!["B"]);
        assert_eq!(names(&find("Users").folders), vec!["Admin"]);

        let ids: HashSet<&str> = [
            find("A").id.as_str(),
            find("A").folders[0].id.as_str(),
            find("A - B").id.as_str(),
            find("Users").id.as_str(),
            find("Users").folders[0].id.as_str(),
        ]
        .into_iter()
        .collect();
        assert_eq!(ids.len(), 5);
        assert!(ids.contains("folder_A___B"));
        assert!(ids.contains("folder_A___B_2"));

        assert_eq!(collection.endpoints.len(), 7);
        let admin_folder = &find("Users").folders[0];
        assert_eq!(admin_folder.endpoints[0].name, "Delete User");
        assert!(
            collection
                .endpoints
                .iter()
                .any(|e| e.id == admin_folder.endpoints[0].id)
        );
    }

    #[test]
    fn scripts_inherit_collection_and_folder_events_in_order() {
        let collection = parse_fixture();

        let list_users = find_endpoint(&collection, "List Users");
        let scripts: ScriptData =
            serde_json::from_value(list_users.scripts.clone().expect("scripts present")).unwrap();

        let col_pos = scripts
            .pre_request_script
            .find("console.log('col pre');")
            .expect("collection script included");
        let folder_pos = scripts
            .pre_request_script
            .find("console.log('folder pre');")
            .expect("folder script included");
        let own_pos = scripts
            .pre_request_script
            .find("console.log('req pre');")
            .expect("request script included");
        assert!(col_pos < folder_pos && folder_pos < own_pos);
        assert!(
            scripts
                .pre_request_script
                .contains("// [Imported: Postman collection-level pre-request script]")
        );
        assert!(
            scripts
                .pre_request_script
                .contains("// [Imported: Postman folder-level (Users) pre-request script]")
        );

        assert!(scripts.test_script.contains("console.log('col test');"));
        assert!(scripts.test_script.contains("console.log('req test');"));
        assert!(!scripts.test_script.contains("disabled"));

        let ping = find_endpoint(&collection, "Ping");
        let ping_scripts: ScriptData =
            serde_json::from_value(ping.scripts.clone().expect("inherited scripts present"))
                .unwrap();
        assert!(
            ping_scripts
                .pre_request_script
                .contains("console.log('col pre');")
        );
        assert!(!ping_scripts.pre_request_script.contains("folder pre"));
    }

    #[test]
    fn variables_are_imported_in_order_without_duplicates() {
        let collection = parse_fixture();

        let variables = collection.variables.expect("variables present");
        let pairs: Vec<(&str, &str)> = variables
            .iter()
            .map(|v| (v.key.as_str(), v.value.as_str()))
            .collect();
        assert_eq!(
            pairs,
            vec![
                ("baseUrl", "https://api.example.com"),
                ("apiKey", "secret"),
                ("retries", "3")
            ]
        );
    }

    #[test]
    fn graphql_body_maps_to_graphql_data() {
        let collection = parse_fixture();

        let endpoint = find_endpoint(&collection, "GraphQL Query");
        assert!(endpoint.request_body.is_none());
        let graphql = endpoint
            .graphql_data
            .as_ref()
            .expect("graphql data present");
        assert_eq!(graphql["mode"], "graphql");
        assert_eq!(graphql["query"], "query { users { id } }");
        assert_eq!(graphql["variables"], "{\"limit\": 10}");
    }

    #[test]
    fn oauth2_auth_maps_to_app_config() {
        let collection = parse_fixture();

        let endpoint = find_endpoint(&collection, "OAuth Request");
        let security = endpoint.security.as_ref().expect("security present");
        assert_eq!(security["type"], "oauth2");
        let config = &security["config"];
        assert_eq!(config["grantType"], "authorization_code");
        assert_eq!(config["usePkce"], true);
        assert_eq!(config["tokenUrl"], "https://auth.example.com/token");
        assert_eq!(
            config["authorizationUrl"],
            "https://auth.example.com/authorize"
        );
        assert_eq!(config["clientId"], "client-1");
        assert_eq!(config["scope"], "read write");
        assert_eq!(config["clientAuthMethod"], "header");
        assert!(config.get("clientSecret").is_none());
    }

    #[test]
    fn only_colon_prefixed_path_segments_become_variables() {
        let cases = [
            (
                "{{baseUrl}}/posts/:id/comments/:commentId",
                "{{baseUrl}}/posts/{{id}}/comments/{{commentId}}",
            ),
            (
                "{{baseUrl}}/v1/models/gemini:generateContent",
                "{{baseUrl}}/v1/models/gemini:generateContent",
            ),
            (
                "https://user:pass@api.example.com/items/:id",
                "https://user:pass@api.example.com/items/{{id}}",
            ),
            (
                "https://api.example.com/x?t=a:b&u=/:c",
                "https://api.example.com/x?t=a:b&u=/:c",
            ),
            (":id", "{{id}}"),
        ];
        for (raw, expected) in cases {
            let url = serde_json::json!({ "raw": raw });
            assert_eq!(extract_postman_url(Some(&url)), expected, "{raw}");
        }
    }

    #[test]
    fn disabled_query_params_are_skipped() {
        let url = serde_json::json!({
            "raw": "https://api.example.com/items?on=1",
            "query": [
                { "key": "on", "value": "1" },
                { "key": "off", "value": "2", "disabled": true }
            ]
        });
        let params = extract_postman_parameters(Some(&url), &serde_json::json!({})).unwrap();
        let query = params["query"].as_object().unwrap();
        assert!(query.contains_key("on"));
        assert!(!query.contains_key("off"));
    }

    #[test]
    fn rows_keep_disabled_and_duplicate_entries_in_source_order() {
        let url = serde_json::json!({
            "query": [
                { "key": "on", "value": "1" },
                { "key": "off", "value": "2", "disabled": true },
                { "key": "", "value": "ignored" }
            ]
        });
        let request = serde_json::json!({
            "header": [
                { "key": "Accept", "value": "text/plain" },
                { "key": "X-Off", "value": "x", "disabled": true },
                { "key": "Accept", "value": "application/json" }
            ]
        });
        let (query, headers) = extract_postman_rows(Some(&url), &request);
        assert_eq!(
            query,
            vec![
                key_value_row("on", "1", true),
                key_value_row("off", "2", false)
            ]
        );
        assert_eq!(
            headers,
            vec![
                key_value_row("Accept", "text/plain", true),
                key_value_row("X-Off", "x", false),
                key_value_row("Accept", "application/json", true),
            ]
        );
    }

    #[test]
    fn file_fields_and_binary_bodies_are_counted_not_imported() {
        let postman = serde_json::json!({
            "info": {
                "name": "Files",
                "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json"
            },
            "item": [
                {
                    "name": "Upload",
                    "request": {
                        "method": "POST",
                        "url": "https://api.example.com/upload",
                        "body": { "mode": "formdata", "formdata": [
                            { "key": "note", "value": "hello", "type": "text" },
                            { "key": "a", "type": "file", "src": "/tmp/a.png" },
                            { "key": "b", "type": "file", "src": "/tmp/b.png" }
                        ] }
                    }
                },
                {
                    "name": "Folder",
                    "item": [{
                        "name": "Binary",
                        "request": {
                            "method": "PUT",
                            "url": "https://api.example.com/blob",
                            "body": { "mode": "file", "file": { "src": "/tmp/blob.bin" } }
                        }
                    }]
                }
            ]
        });
        let import = parse_postman_collection(postman).expect("collection parses");
        assert_eq!(import.skipped_files, 3);
        let upload = find_endpoint(&import.collection, "Upload");
        let fields = upload.request_body.as_ref().unwrap()["fields"]
            .as_array()
            .unwrap();
        assert_eq!(fields.len(), 1);
        assert_eq!(fields[0]["key"], "note");
    }

    #[test]
    fn basic_and_digest_auth_keep_their_own_type() {
        for kind in ["basic", "digest"] {
            let auth = serde_json::json!({
                "type": kind,
                (kind): [
                    { "key": "username", "value": "ada" },
                    { "key": "password", "value": "pw" }
                ]
            });
            assert_eq!(
                extract_postman_auth(Some(&auth)).unwrap(),
                serde_json::json!({
                    "type": kind,
                    "config": { "username": "ada", "password": "pw" }
                })
            );
        }
    }
}

#[cfg(test)]
mod disabled_form_regressions {
    use super::*;
    #[test]
    fn imported_form_rows_preserve_disabled_duplicates_and_empty_values() {
        for mode in ["formdata", "urlencoded"] {
            let body = serde_json::json!({"mode":mode, mode: [
                {"key":"a", "value":"", "disabled":true},
                {"key":"a", "value":"second", "contentType":"text/plain"}
            ]});
            let ParsedBody::RequestBody(parsed) = extract_postman_body(Some(&body), &mut 0) else {
                panic!("form missing");
            };
            assert_eq!(parsed["fields"][0]["enabled"], false);
            assert_eq!(parsed["fields"][0]["value"], "");
            assert_eq!(parsed["fields"][1]["key"], "a");
            assert_eq!(parsed["fields"][1]["enabled"], true);
        }
    }
}
