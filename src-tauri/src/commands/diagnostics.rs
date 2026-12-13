//! The desktop log file, the panic hook and the diagnostics report.
//!
//! Request URLs, headers and bodies are never logged. Text that arrives from
//! the webview, and panic payloads, pass through [`scrub`] first; the report
//! never includes store contents.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use regex::{Captures, Regex};
use resonance_core::redaction::REDACTED;
use tauri::{AppHandle, Manager, Runtime};
use tracing::Level;
use tracing_appender::rolling::{RollingFileAppender, Rotation};
use tracing_subscriber::filter::{LevelFilter, Targets};
use tracing_subscriber::fmt::time::ChronoLocal;
use tracing_subscriber::fmt::writer::BoxMakeWriter;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

use super::data_migrations::{CURRENT_DATA_VERSION, MigrationIssue, stored_version};
use super::fs_secure::restrict_dir;

/// Log files are named `resonance.YYYY-MM-DD.log`.
const LOG_FILE_PREFIX: &str = "resonance";
const LOG_FILE_SUFFIX: &str = "log";
const MAX_LOG_FILES: usize = 7;
const MAX_MESSAGE_BYTES: usize = 8 * 1024;
const MAX_SCOPE_CHARS: usize = 64;
const REPORT_LOG_LINES: usize = 200;
const TAIL_READ_BYTES: u64 = 256 * 1024;
const TRUNCATED: &str = "… [truncated]";
/// Every app crate shares this prefix; other crates only log warnings and up.
const APP_TARGET_PREFIX: &str = "resonance";
const WEBVIEW_TARGET: &str = "resonance::webview";
const TIMESTAMP_FORMAT: &str = "%Y-%m-%dT%H:%M:%S%.3f%:z";

static URL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?i)\b([a-z][a-z0-9+.-]{1,15}://)(?:[^\s/@"'<>]*@)?([^\s?#"'<>]*)(\?[^\s#"'<>]*)?(#[^\s"'<>]*)?"#,
    )
    .expect("URL pattern compiles")
});

static CREDENTIAL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(bearer|basic)\s+[a-z0-9._~+/=-]{8,}").expect("credential pattern compiles")
});

/// What the data migration chain left unconverted at startup.
#[derive(Default)]
pub struct MigrationIssues(pub Vec<MigrationIssue>);

/// Logs panics before handing them to the previous hook. Script worker
/// panics, which the sandbox recovers from, are logged the same way.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let message = payload
            .downcast_ref::<&str>()
            .map(|message| (*message).to_string())
            .or_else(|| payload.downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "non-string panic payload".to_string());
        let location = info
            .location()
            .map(|location| format!("{}:{}", location.file(), location.line()))
            .unwrap_or_else(|| "unknown".to_string());
        tracing::error!(
            thread = std::thread::current().name().unwrap_or("unnamed"),
            %location,
            "panic: {}",
            scrub(&message)
        );
        previous(info);
    }));
}

/// Installs the global log subscriber: a daily-rotated file in the app log
/// directory, written synchronously so nothing is lost on a crash. Falls back
/// to stderr when the directory cannot be used.
pub fn init_logging<R: Runtime>(app: &AppHandle<R>) {
    let appender = app
        .path()
        .app_log_dir()
        .ok()
        .and_then(|dir| open_appender(&dir));
    let to_file = appender.is_some();
    let writer = match appender {
        Some(appender) => BoxMakeWriter::new(appender),
        None => BoxMakeWriter::new(std::io::stderr),
    };
    let filter = Targets::new()
        .with_default(LevelFilter::WARN)
        .with_target(APP_TARGET_PREFIX, LevelFilter::INFO);
    let layer = tracing_subscriber::fmt::layer()
        .with_ansi(false)
        .with_timer(ChronoLocal::new(TIMESTAMP_FORMAT.to_string()))
        .with_writer(writer);

    if let Err(error) = tracing_subscriber::registry()
        .with(filter)
        .with(layer)
        .try_init()
    {
        eprintln!("logging could not be initialised: {error}");
        return;
    }
    if !to_file {
        tracing::warn!("Log directory unavailable; logging to stderr");
    }
    tracing::info!(
        version = %app.package_info().version,
        os = std::env::consts::OS,
        arch = std::env::consts::ARCH,
        webview = %webview_version(),
        install = %install_type(),
        "Resonance started"
    );
}

fn open_appender(dir: &Path) -> Option<RollingFileAppender> {
    fs::create_dir_all(dir).ok()?;
    restrict_dir(dir);
    RollingFileAppender::builder()
        .rotation(Rotation::DAILY)
        .filename_prefix(LOG_FILE_PREFIX)
        .filename_suffix(LOG_FILE_SUFFIX)
        .max_log_files(MAX_LOG_FILES)
        .build(dir)
        .ok()
}

fn webview_version() -> String {
    tauri::webview_version().unwrap_or_else(|_| "unknown".to_string())
}

fn install_type() -> String {
    super::updater::updater_get_install_info().install_type
}

/// Removes what must not reach the log from free-form text: URL credentials,
/// query strings and fragments, and bearer/basic credentials. Long text is cut.
pub fn scrub(message: &str) -> String {
    let scrubbed = URL.replace_all(message, |caps: &Captures| {
        let mut url = format!("{}{}", &caps[1], &caps[2]);
        if caps.get(3).is_some() {
            url.push('?');
            url.push_str(REDACTED);
        }
        if caps.get(4).is_some() {
            url.push('#');
            url.push_str(REDACTED);
        }
        url
    });
    let scrubbed = CREDENTIAL.replace_all(&scrubbed, |caps: &Captures| {
        format!("{} {}", &caps[1], REDACTED)
    });
    truncate(&scrubbed)
}

fn truncate(message: &str) -> String {
    if message.len() <= MAX_MESSAGE_BYTES {
        return message.to_string();
    }
    let mut end = MAX_MESSAGE_BYTES;
    while !message.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}{}", &message[..end], TRUNCATED)
}

fn parse_level(level: &str) -> Level {
    match level {
        "error" => Level::ERROR,
        "warn" => Level::WARN,
        "debug" => Level::DEBUG,
        _ => Level::INFO,
    }
}

/// Writes one webview log entry to the log file.
#[tauri::command]
pub fn log_write(level: String, scope: String, message: String) {
    let scope: String = scope
        .chars()
        .filter(|c| !c.is_control())
        .take(MAX_SCOPE_CHARS)
        .collect();
    let message = scrub(&message);
    let level = parse_level(&level);
    if level == Level::ERROR {
        tracing::error!(target: WEBVIEW_TARGET, %scope, "{message}");
    } else if level == Level::WARN {
        tracing::warn!(target: WEBVIEW_TARGET, %scope, "{message}");
    } else if level == Level::DEBUG {
        tracing::debug!(target: WEBVIEW_TARGET, %scope, "{message}");
    } else {
        tracing::info!(target: WEBVIEW_TARGET, %scope, "{message}");
    }
}

/// Everything the diagnostics report is built from.
pub struct ReportInput {
    pub generated: String,
    pub version: String,
    pub os: String,
    pub arch: String,
    pub webview: String,
    pub install_type: String,
    pub data_version: Option<u32>,
    pub keychain_available: bool,
    pub migration_issues: Vec<String>,
    pub log_file: Option<String>,
    pub log_tail: Vec<String>,
}

/// Renders the plain-text report a user reviews and pastes into an issue.
pub fn build_report(input: &ReportInput) -> String {
    let mut report = String::from("Resonance diagnostics\n\n");
    report.push_str(&format!("Generated: {}\n", input.generated));
    report.push_str(&format!("Version: {}\n", input.version));
    report.push_str(&format!("OS: {} ({})\n", input.os, input.arch));
    report.push_str(&format!("Webview: {}\n", input.webview));
    report.push_str(&format!("Install type: {}\n", input.install_type));
    match input.data_version {
        Some(version) => report.push_str(&format!(
            "Data version: {} (current: {})\n",
            version, CURRENT_DATA_VERSION
        )),
        None => report.push_str("Data version: unknown\n"),
    }
    report.push_str(&format!(
        "Keychain: {}\n",
        if input.keychain_available {
            "available"
        } else {
            "unavailable"
        }
    ));

    report.push_str("\nMigration issues:");
    if input.migration_issues.is_empty() {
        report.push_str(" none\n");
    } else {
        report.push('\n');
        for issue in &input.migration_issues {
            report.push_str(&format!("- {}\n", issue));
        }
    }

    match &input.log_file {
        Some(file) => {
            report.push_str(&format!(
                "\nLog (last {} lines of {}):\n",
                input.log_tail.len(),
                file
            ));
            for line in &input.log_tail {
                report.push_str(line);
                report.push('\n');
            }
        }
        None => report.push_str("\nLog: no log file found\n"),
    }
    report
}

/// The newest log file in `dir`; the date in the name sorts chronologically.
fn latest_log_file(dir: &Path) -> Option<PathBuf> {
    let prefix = format!("{}.", LOG_FILE_PREFIX);
    let suffix = format!(".{}", LOG_FILE_SUFFIX);
    fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(&prefix) && name.ends_with(&suffix))
        })
        .max()
}

/// The last `max_lines` lines of a file, reading at most its final
/// [`TAIL_READ_BYTES`]; a file that cannot be read yields nothing.
fn tail_lines(path: &Path, max_lines: usize) -> Vec<String> {
    let Ok(mut file) = File::open(path) else {
        return Vec::new();
    };
    let len = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    let start = len.saturating_sub(TAIL_READ_BYTES);
    if file.seek(SeekFrom::Start(start)).is_err() {
        return Vec::new();
    }
    let mut bytes = Vec::new();
    if file.read_to_end(&mut bytes).is_err() {
        return Vec::new();
    }
    let text = String::from_utf8_lossy(&bytes);
    let mut lines: Vec<&str> = text.lines().collect();
    if start > 0 && !lines.is_empty() {
        lines.remove(0);
    }
    let skip = lines.len().saturating_sub(max_lines);
    lines[skip..]
        .iter()
        .map(|line| (*line).to_string())
        .collect()
}

fn redact_home(text: &str, home: &str) -> String {
    if home.len() <= 1 {
        return text.to_string();
    }
    text.replace(home, "~")
}

/// Builds the diagnostics report: app and platform facts, migration issues
/// and the tail of the current log file.
#[tauri::command]
pub async fn diagnostics_report(app: AppHandle) -> String {
    let keychain_available = super::secrets::secret_keychain_available().await;
    let paths = app.path();
    let log_file = paths
        .app_log_dir()
        .ok()
        .and_then(|dir| latest_log_file(&dir));
    let input = ReportInput {
        generated: chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false),
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        webview: webview_version(),
        install_type: install_type(),
        data_version: paths.app_data_dir().ok().map(|dir| stored_version(&dir)),
        keychain_available,
        migration_issues: app
            .try_state::<MigrationIssues>()
            .map(|issues| {
                issues
                    .0
                    .iter()
                    .map(|issue| format!("{:?}", issue))
                    .collect()
            })
            .unwrap_or_default(),
        log_file: log_file
            .as_deref()
            .and_then(Path::file_name)
            .map(|name| name.to_string_lossy().into_owned()),
        log_tail: log_file
            .as_deref()
            .map(|path| tail_lines(path, REPORT_LOG_LINES))
            .unwrap_or_default(),
    };
    let report = build_report(&input);
    match paths.home_dir() {
        Ok(home) => redact_home(&report, &home.to_string_lossy()),
        Err(_) => report,
    }
}

/// Opens the log directory in the platform file manager.
#[tauri::command]
pub fn diagnostics_open_log_dir(app: AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_log_dir()
        .map_err(|error| error.to_string())?;
    open_dir(&dir)
}

/// Opens the application data directory in the platform file manager.
#[tauri::command]
pub fn diagnostics_open_data_dir(app: AppHandle) -> Result<(), String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    open_dir(&dir)
}

fn open_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    open::that_detached(dir).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn input() -> ReportInput {
        ReportInput {
            generated: "2026-12-12T10:00:00+01:00".to_string(),
            version: "3.7.0".to_string(),
            os: "linux".to_string(),
            arch: "x86_64".to_string(),
            webview: "2.54.0".to_string(),
            install_type: "flatpak".to_string(),
            data_version: Some(4),
            keychain_available: true,
            migration_issues: Vec::new(),
            log_file: Some("resonance.2026-12-12.log".to_string()),
            log_tail: vec!["first".to_string(), "second".to_string()],
        }
    }

    #[test]
    fn scrub_drops_url_credentials_query_and_fragment() {
        let scrubbed = scrub(
            "GET https://user:hunter2@api.example.com/v1/items?token=secret#access=abc failed",
        );
        assert_eq!(
            scrubbed,
            "GET https://api.example.com/v1/items?[redacted]#[redacted] failed"
        );
    }

    #[test]
    fn scrub_keeps_a_plain_url_and_an_at_sign_in_the_path() {
        let message = "loading tauri://localhost/assets/app.js and https://example.com/users/@me";
        assert_eq!(scrub(message), message);
    }

    #[test]
    fn scrub_redacts_bearer_and_basic_credentials() {
        assert_eq!(
            scrub("Authorization: Bearer eyJhbGciOi.payload.sig rejected"),
            "Authorization: Bearer [redacted] rejected"
        );
        assert_eq!(scrub("basic dXNlcjpwYXNz"), "basic [redacted]");
    }

    #[test]
    fn scrub_truncates_long_text_on_a_char_boundary() {
        let message = "é".repeat(MAX_MESSAGE_BYTES);
        let scrubbed = scrub(&message);
        assert!(scrubbed.ends_with(TRUNCATED));
        assert!(scrubbed.len() <= MAX_MESSAGE_BYTES + TRUNCATED.len());
    }

    #[test]
    fn parse_level_maps_known_names_and_defaults_to_info() {
        assert_eq!(parse_level("error"), Level::ERROR);
        assert_eq!(parse_level("warn"), Level::WARN);
        assert_eq!(parse_level("debug"), Level::DEBUG);
        assert_eq!(parse_level("info"), Level::INFO);
        assert_eq!(parse_level("anything"), Level::INFO);
    }

    #[test]
    fn report_lists_facts_and_the_log_tail() {
        let report = build_report(&input());
        assert!(report.starts_with("Resonance diagnostics\n"));
        assert!(report.contains("Version: 3.7.0\n"));
        assert!(report.contains("OS: linux (x86_64)\n"));
        assert!(report.contains("Install type: flatpak\n"));
        assert!(report.contains(&format!(
            "Data version: 4 (current: {})\n",
            CURRENT_DATA_VERSION
        )));
        assert!(report.contains("Keychain: available\n"));
        assert!(report.contains("Migration issues: none\n"));
        assert!(
            report.ends_with("Log (last 2 lines of resonance.2026-12-12.log):\nfirst\nsecond\n")
        );
    }

    #[test]
    fn report_lists_migration_issues_and_a_missing_log() {
        let report = build_report(&ReportInput {
            data_version: None,
            keychain_available: false,
            migration_issues: vec!["TooOld { found: 1, min: 3 }".to_string()],
            log_file: None,
            log_tail: Vec::new(),
            ..input()
        });
        assert!(report.contains("Data version: unknown\n"));
        assert!(report.contains("Keychain: unavailable\n"));
        assert!(report.contains("Migration issues:\n- TooOld { found: 1, min: 3 }\n"));
        assert!(report.ends_with("Log: no log file found\n"));
    }

    #[test]
    fn latest_log_file_picks_the_newest_date_and_ignores_other_files() {
        let dir = tempfile::tempdir().unwrap();
        for name in [
            "resonance.2026-12-10.log",
            "resonance.2026-12-12.log",
            "resonance.2026-12-11.log",
            "zzz.txt",
        ] {
            File::create(dir.path().join(name)).unwrap();
        }
        assert_eq!(
            latest_log_file(dir.path()),
            Some(dir.path().join("resonance.2026-12-12.log"))
        );
        assert_eq!(latest_log_file(&dir.path().join("missing")), None);
    }

    #[test]
    fn tail_lines_returns_the_last_lines() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("resonance.2026-12-12.log");
        let mut file = File::create(&path).unwrap();
        for index in 0..10 {
            writeln!(file, "line {}", index).unwrap();
        }
        assert_eq!(tail_lines(&path, 3), vec!["line 7", "line 8", "line 9"]);
        assert_eq!(tail_lines(&path, 50).len(), 10);
        assert!(tail_lines(&dir.path().join("missing.log"), 3).is_empty());
    }

    #[test]
    fn tail_lines_drops_the_partial_first_line_of_a_large_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("resonance.2026-12-12.log");
        let mut file = File::create(&path).unwrap();
        let line = "x".repeat(1023);
        for _ in 0..300 {
            writeln!(file, "{}", line).unwrap();
        }
        writeln!(file, "last").unwrap();
        let lines = tail_lines(&path, 1000);
        assert!(lines.len() < 300);
        assert!(lines.iter().rev().skip(1).all(|line| line.len() == 1023));
        assert_eq!(lines.last().map(String::as_str), Some("last"));
    }

    #[test]
    fn redact_home_replaces_the_home_directory() {
        assert_eq!(
            redact_home("open /home/sam/collections/a.yaml", "/home/sam"),
            "open ~/collections/a.yaml"
        );
        assert_eq!(redact_home("a/b", "/"), "a/b");
    }
}
