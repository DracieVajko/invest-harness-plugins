//! Shared state, persistence and small helpers for the local WebUI.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, Utc};
use invest_core::InvestEngine;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

/// The key in `internal_keys.json` that protects the WebUI API.
pub const API_KEY_NAMES: [&str; 2] = ["webui_api_key", "engine_api_key"];

/// Placeholder shown instead of stored secrets; sending it back keeps the value.
pub const SECRET_MASK: &str = "\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}";

/// Paths in an `EngineConfig` JSON tree that hold credentials.
pub const SECRET_PATHS: [&[&str]; 5] = [
    &["broker", "trading212", "api_key"],
    &["broker", "trading212", "api_secret"],
    &["broker", "alpaca", "api_key"],
    &["broker", "alpaca", "api_secret"],
    &["storage", "redis_url"],
];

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
    /// Runtime only - not written to disk.
    #[serde(skip)]
    pub last_run_at: Option<DateTime<Utc>>,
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
            }
        }
        state
    }

    /// Persist the schedule; failures are logged, never fatal.
    pub fn persist(&self, dir: &Path) {
        if let Err(e) = std::fs::create_dir_all(dir) {
            tracing::warn!(error = %e, "webui state directory could not be created");
            return;
        }
        match serde_json::to_string_pretty(&self) {
            Ok(text) => {
                if let Err(e) = std::fs::write(Self::path(dir), text) {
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
    pub engine: Arc<InvestEngine>,
    pub config_path: PathBuf,
    pub ui: Arc<Mutex<UiState>>,
    /// `None` means the API is open (only allowed on a loopback bind).
    pub api_key: Option<String>,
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

/// Read the WebUI key from `internal_keys.json` (written by `invest init`).
pub fn load_api_key() -> Option<String> {
    let path = dirs::config_dir()?
        .join("invest-connector")
        .join("internal_keys.json");
    let text = std::fs::read_to_string(path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    pick_api_key(&value)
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

/// Replace stored secrets in a serialized config with [`SECRET_MASK`].
pub fn mask_secrets(value: &mut serde_json::Value) {
    for path in SECRET_PATHS {
        if let Some(slot) = value.pointer_mut(&format!("/{}", path.join("/"))) {
            if slot.as_str().map(|s| !s.is_empty()).unwrap_or(false) {
                *slot = serde_json::Value::String(SECRET_MASK.into());
            }
        }
    }
}

/// Put the existing secrets back where the client sent the mask or nothing.
pub fn unmask_secrets(incoming: &mut serde_json::Value, existing: &serde_json::Value) {
    for path in SECRET_PATHS {
        let pointer = format!("/{}", path.join("/"));
        let current = existing
            .pointer(&pointer)
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        let sent = incoming
            .pointer(&pointer)
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        let keep = sent.is_null()
            || sent
                .as_str()
                .map(|s| s.is_empty() || s == SECRET_MASK)
                .unwrap_or(false);
        if keep {
            if let Some(slot) = incoming.pointer_mut(&pointer) {
                *slot = current;
            } else if !current.is_null() {
                insert_pointer(incoming, &pointer, current);
            }
        }
    }
}

/// Set a JSON pointer, creating intermediate objects.
fn insert_pointer(value: &mut serde_json::Value, pointer: &str, new: serde_json::Value) {
    let parts: Vec<&str> = pointer.trim_start_matches('/').split('/').collect();
    let mut current = value;
    for (i, part) in parts.iter().enumerate() {
        if i + 1 == parts.len() {
            if let Some(map) = current.as_object_mut() {
                map.insert((*part).into(), new);
            }
            return;
        }
        if !current.is_object() {
            *current = serde_json::json!({});
        }
        current = current
            .as_object_mut()
            .unwrap()
            .entry(*part)
            .or_insert(serde_json::json!({}));
    }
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
    fn masking_hides_secrets_but_keeps_other_fields() {
        let mut cfg = serde_json::json!({
            "broker": {"trading212": {"api_key": "key-123", "api_secret": "sec-456", "demo": true}},
            "storage": {"redis_url": "redis://user:pass@host"},
            "general": {"log_level": "INFO"}
        });
        mask_secrets(&mut cfg);
        assert_eq!(cfg["broker"]["trading212"]["api_key"], SECRET_MASK);
        assert_eq!(cfg["broker"]["trading212"]["api_secret"], SECRET_MASK);
        assert_eq!(cfg["storage"]["redis_url"], SECRET_MASK);
        assert_eq!(cfg["broker"]["trading212"]["demo"], true);
        assert_eq!(cfg["general"]["log_level"], "INFO");
        assert!(!cfg.to_string().contains("key-123"));
        assert!(!cfg.to_string().contains("sec-456"));
        assert!(!cfg.to_string().contains("user:pass"));
    }

    #[test]
    fn unmasking_restores_secrets_the_client_did_not_change() {
        let existing = serde_json::json!({
            "broker": {"trading212": {"api_key": "key-123", "api_secret": "sec-456"}},
            "storage": {"redis_url": null}
        });
        let mut incoming = serde_json::json!({
            "broker": {"trading212": {"api_key": SECRET_MASK, "api_secret": "", "demo": true}},
            "storage": {"redis_url": null}
        });
        unmask_secrets(&mut incoming, &existing);
        assert_eq!(incoming["broker"]["trading212"]["api_key"], "key-123");
        assert_eq!(incoming["broker"]["trading212"]["api_secret"], "sec-456");
        assert_eq!(incoming["broker"]["trading212"]["demo"], true);
    }

    #[test]
    fn unmasking_keeps_a_new_secret_the_client_typed() {
        let existing = serde_json::json!({"broker": {"trading212": {"api_key": "old"}}});
        let mut incoming = serde_json::json!({"broker": {"trading212": {"api_key": "new-key"}}});
        unmask_secrets(&mut incoming, &existing);
        assert_eq!(incoming["broker"]["trading212"]["api_key"], "new-key");
    }

    #[test]
    fn unmasking_creates_missing_paths_from_the_existing_config() {
        let existing = serde_json::json!({"broker": {"alpaca": {"api_key": "a1"}}});
        let mut incoming = serde_json::json!({});
        unmask_secrets(&mut incoming, &existing);
        assert_eq!(incoming["broker"]["alpaca"]["api_key"], "a1");
    }
}
