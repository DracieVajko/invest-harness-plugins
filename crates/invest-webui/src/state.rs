//! Shared state, persistence and small helpers for the local WebUI.

use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use anyhow::Context;
use chrono::{DateTime, Utc};
use invest_core::{write_atomic, InvestEngine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::Mutex;

/// The key in `internal_keys.json` that protects the WebUI API.
pub const API_KEY_NAMES: [&str; 2] = ["webui_api_key", "engine_api_key"];

/// User-editable settings owned by the WebUI (not the engine config).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScheduleSettings {
    /// Run an analysis automatically on the interval below.
    pub enabled: bool,
    /// Minutes between automatic runs (1..=1440).
    pub interval_minutes: u32,
    /// Run once as soon as the schedule is enabled.
    pub run_on_start: bool,
}

impl Default for ScheduleSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            interval_minutes: 360,
            run_on_start: false,
        }
    }
}

/// Persisted WebUI state plus runtime scheduler status.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct UiState {
    #[serde(default)]
    pub schedule: ScheduleSettings,
    #[serde(default)]
    pub last_run_at: Option<DateTime<Utc>>,
    /// Runtime only - not written to disk.
    #[serde(skip)]
    pub last_run_ok: Option<bool>,
    #[serde(skip)]
    pub last_run_error: Option<String>,
    #[serde(skip)]
    pub next_run_at: Option<DateTime<Utc>>,
    #[serde(skip)]
    pub running: bool,
}

impl UiState {
    fn path(dir: &Path) -> PathBuf {
        dir.join("webui-state.json")
    }

    /// Load the persisted part; a missing or corrupt file means defaults.
    pub fn load(dir: &Path) -> Self {
        let mut state = Self::default();
        if let Ok(text) = std::fs::read_to_string(Self::path(dir)) {
            if let Ok(loaded) = serde_json::from_str::<UiState>(&text) {
                state.schedule = loaded.schedule;
                state.last_run_at = loaded.last_run_at;
            }
        }
        state.next_run_at = state.plan_next(Utc::now(), state.schedule.run_on_start);
        state
    }

    /// When the next automatic run is due: one interval after the last run, or
    /// right away when that time has passed or `now_first` asks for it.
    pub fn plan_next(&self, now: DateTime<Utc>, now_first: bool) -> Option<DateTime<Utc>> {
        if !self.schedule.enabled {
            return None;
        }
        let interval = chrono::Duration::minutes(self.schedule.interval_minutes.max(1) as i64);
        Some(match self.last_run_at {
            _ if now_first => now,
            Some(last) => (last + interval).max(now),
            None => now + interval,
        })
    }

    /// Persist the schedule; failures are logged, never fatal.
    pub fn persist(&self, dir: &Path) {
        match serde_json::to_string_pretty(&self) {
            Ok(text) => {
                if let Err(e) = write_atomic(&Self::path(dir), &text, true) {
                    tracing::warn!(error = %e, "webui state could not be saved");
                }
            }
            Err(e) => tracing::warn!(error = %e, "webui state could not be serialized"),
        }
    }
}

/// Everything an API handler needs.
#[derive(Clone)]
pub struct AppState {
    /// Replaced as a whole when the settings are saved, so no restart is needed.
    engine: Arc<RwLock<Arc<InvestEngine>>>,
    pub config_path: PathBuf,
    /// `--data-dir` from the command line; wins over the file.
    pub data_dir: Option<PathBuf>,
    pub ui: Arc<Mutex<UiState>>,
    /// Accepted bearer tokens. `None` means the API is open (loopback only);
    /// an empty list accepts nobody.
    pub tokens: Option<Vec<String>>,
    /// Serve only requests addressed to this computer (stops DNS rebinding).
    pub loopback: bool,
    /// Held while the settings file is read, changed and written.
    pub saving: Arc<Mutex<()>>,
}

impl AppState {
    pub fn new(
        engine: Arc<InvestEngine>,
        config_path: PathBuf,
        data_dir: Option<PathBuf>,
        tokens: Option<Vec<String>>,
        loopback: bool,
    ) -> Self {
        let ui = UiState::load(&engine.config.general.data_dir);
        Self {
            engine: Arc::new(RwLock::new(engine)),
            config_path,
            data_dir,
            ui: Arc::new(Mutex::new(ui)),
            tokens,
            loopback,
            saving: Arc::new(Mutex::new(())),
        }
    }

    pub fn engine(&self) -> Arc<InvestEngine> {
        self.engine
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn replace_engine(&self, engine: InvestEngine) {
        *self.engine.write().unwrap_or_else(|e| e.into_inner()) = Arc::new(engine);
    }
}

/// True when the bind address only accepts connections from this machine.
pub fn is_loopback_bind(bind: &str) -> bool {
    let host = match bind.rsplit_once(':') {
        Some((h, _)) => h.trim_matches(['[', ']']),
        None => bind,
    };
    host == "localhost"
        || host
            .parse::<std::net::IpAddr>()
            .map(|ip| ip.is_loopback())
            .unwrap_or(false)
}

/// A random key with 244 bits of randomness.
pub fn random_key() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// Read the WebUI key from `internal_keys.json` next to the configuration and
/// create the missing keys. A file that cannot be read stays untouched.
pub fn ensure_api_key(config_path: &Path) -> anyhow::Result<String> {
    let path = config_path.with_file_name("internal_keys.json");
    let mut keys = match std::fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str::<Value>(&text)
            .ok()
            .filter(Value::is_object)
            .with_context(|| {
                format!(
                    "{} is damaged; fix or remove it and start again",
                    path.display()
                )
            })?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
        Err(e) => return Err(e).with_context(|| format!("cannot read {}", path.display())),
    };
    if let Some(key) = pick_api_key(&keys) {
        return Ok(key);
    }
    let key = random_key();
    keys["engine_api_key"] = key.clone().into();
    if keys["mcp_api_key"].as_str().unwrap_or("").trim().is_empty() {
        keys["mcp_api_key"] = random_key().into();
    }
    keys["created_at"] = Utc::now().to_rfc3339().into();
    write_atomic(&path, &serde_json::to_string_pretty(&keys)?, true)
        .with_context(|| format!("cannot write {}", path.display()))?;
    Ok(key)
}

/// First non-blank key among [`API_KEY_NAMES`]. A blank string is not a key:
/// treating it as configured would accept requests without Authorization.
fn pick_api_key(value: &serde_json::Value) -> Option<String> {
    API_KEY_NAMES.iter().find_map(|name| {
        value
            .get(*name)
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|key| !key.is_empty())
            .map(String::from)
    })
}

/// Compare two byte strings without short-circuiting on the first mismatch.
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_detection_covers_localhost_v4_and_v6() {
        assert!(is_loopback_bind("127.0.0.1:8765"));
        assert!(is_loopback_bind("localhost:8765"));
        assert!(is_loopback_bind("[::1]:8765"));
        assert!(!is_loopback_bind("0.0.0.0:8765"));
        assert!(!is_loopback_bind("192.168.1.5:8765"));
        assert!(!is_loopback_bind("example.com:8765"));
    }

    #[test]
    fn blank_keys_do_not_count_as_configured_auth() {
        let key = |json: serde_json::Value| pick_api_key(&json);
        assert_eq!(key(serde_json::json!({"webui_api_key": "  "})), None);
        assert_eq!(key(serde_json::json!({"webui_api_key": ""})), None);
        assert_eq!(key(serde_json::json!({})), None);
        assert_eq!(
            key(serde_json::json!({"webui_api_key": " ", "engine_api_key": "real"})),
            Some("real".into())
        );
        assert_eq!(
            key(serde_json::json!({"webui_api_key": " spaced "})),
            Some("spaced".into())
        );
    }

    #[test]
    fn token_comparison_checks_the_whole_value() {
        assert!(constant_time_eq(b"secret", b"secret"));
        assert!(!constant_time_eq(b"secret", b"secreT"));
        assert!(!constant_time_eq(b"secret", b"secre"));
    }

    #[test]
    fn keys_are_created_once_and_a_damaged_file_is_not_overwritten() {
        let dir = std::env::temp_dir().join(format!("invest-keys-{}", random_key()));
        let config = dir.join("config.yaml");
        let key = ensure_api_key(&config).unwrap();
        assert_eq!(key.len(), 64);
        assert_eq!(ensure_api_key(&config).unwrap(), key);
        std::fs::write(dir.join("internal_keys.json"), "{broken").unwrap();
        assert!(ensure_api_key(&config).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn schedule_continues_after_a_restart() {
        let now = Utc::now();
        let mut ui = UiState::default();
        assert_eq!(ui.plan_next(now, true), None, "switched off");
        ui.schedule.enabled = true;
        ui.schedule.interval_minutes = 60;
        assert_eq!(
            ui.plan_next(now, false),
            Some(now + chrono::Duration::hours(1))
        );
        assert_eq!(ui.plan_next(now, true), Some(now));
        ui.last_run_at = Some(now - chrono::Duration::minutes(20));
        assert_eq!(
            ui.plan_next(now, false),
            Some(now + chrono::Duration::minutes(40))
        );
        ui.last_run_at = Some(now - chrono::Duration::days(2));
        assert_eq!(ui.plan_next(now, false), Some(now), "overdue");
    }
}
