//! Reading and changing the settings file on behalf of a settings page.
//!
//! The local page and the Cindy plugin both use this, so the rules are the same
//! everywhere: secrets never leave as plain text, only what was sent changes,
//! and nothing invalid is written.

use std::path::Path;

use anyhow::Context;
use serde_json::{json, Value};

use crate::{merge_json, write_atomic, EngineConfig};

/// Placeholder shown instead of stored secrets; sending it back keeps the value.
pub const SECRET_MASK: &str = "\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}\u{2022}";

/// Settings with these names hold credentials, wherever they are in the file.
pub const SECRET_KEYS: [&str; 6] = [
    "api_key",
    "api_secret",
    "secret",
    "password",
    "token",
    "redis_url",
];

/// Returned when real orders would become possible without a confirmation.
#[derive(Debug)]
pub struct NeedsConfirmation;

impl std::fmt::Display for NeedsConfirmation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("turning paper trading off needs a confirmation")
    }
}

impl std::error::Error for NeedsConfirmation {}

/// A checked change that was not written yet.
pub struct Prepared {
    pub config: EngineConfig,
    pub yaml: String,
    /// The new settings with masked secrets.
    pub shown: Value,
}

fn is_secret(key: &str) -> bool {
    SECRET_KEYS.contains(&key)
}

/// Replace stored secrets with [`SECRET_MASK`], at any depth.
pub fn mask_secrets(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (key, inner) in map {
                if is_secret(key) && !inner.is_object() && !inner.is_array() {
                    if !inner.is_null() && inner.as_str() != Some("") {
                        *inner = SECRET_MASK.into();
                    }
                } else {
                    mask_secrets(inner);
                }
            }
        }
        Value::Array(list) => list.iter_mut().for_each(mask_secrets),
        _ => {}
    }
}

/// Drop secrets the page did not change (the mask or an empty text), so merging
/// keeps the stored value. `null` stays and means "delete the secret".
fn drop_unchanged_secrets(value: &mut Value) {
    match value {
        Value::Object(map) => {
            map.retain(|key, inner| {
                !(is_secret(key) && matches!(inner.as_str(), Some("") | Some(SECRET_MASK)))
            });
            map.values_mut().for_each(drop_unchanged_secrets);
        }
        Value::Array(list) => list.iter_mut().for_each(drop_unchanged_secrets),
        _ => {}
    }
}

/// Apply the settings sent by the page to the document read from disk.
///
/// Only what was sent changes: unknown sections and keys stay. Accounts are
/// matched by `was` (the name before renaming) or `name`, so secrets and
/// unknown account keys survive too; accounts not sent are removed.
pub fn apply_changes(mut doc: Value, mut changes: Value) -> anyhow::Result<Value> {
    if !changes.is_object() {
        anyhow::bail!("the settings must be an object");
    }
    if !doc.is_object() {
        doc = serde_json::json!({});
    }
    drop_unchanged_secrets(&mut changes);
    if let Some(sent) = changes.pointer_mut("/broker/accounts") {
        // Also converts the historic one-block-per-broker shape.
        if doc.pointer("/broker/accounts").is_none() {
            let old = EngineConfig::from_yaml(&serde_yaml::to_string(&doc)?, [])?;
            doc["broker"] = serde_json::to_value(old.broker)?;
        }
        let stored = doc["broker"]["accounts"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        let sent = sent
            .as_array_mut()
            .context("broker.accounts must be a list")?;
        for account in sent {
            let object = account
                .as_object_mut()
                .context("every broker account must be an object")?;
            let was = object
                .remove("was")
                .unwrap_or_else(|| object.get("name").cloned().unwrap_or_default());
            if let Some(old) = stored.iter().find(|a| a["name"] == was) {
                let mut merged = old.clone();
                merge_json(&mut merged, account.take());
                *account = merged;
            }
            check_broker_url(account, stored.iter().find(|a| a["name"] == was))?;
        }
    }
    merge_json(&mut doc, changes);
    Ok(doc)
}

/// The API key is sent to this address, so a changed one must be Trading 212.
fn check_broker_url(account: &Value, stored: Option<&Value>) -> anyhow::Result<()> {
    let url = account["base_url"].as_str().unwrap_or("");
    // Without a kind the engine assumes Trading 212.
    let kind = |account: &Value| account["kind"].as_str().unwrap_or("trading212").to_string();
    let unchanged = stored
        .is_some_and(|old| old["base_url"].as_str() == Some(url) && kind(old) == kind(account));
    let official = [
        "https://live.trading212.com/",
        "https://demo.trading212.com/",
    ]
    .iter()
    .any(|host| url.starts_with(host));
    if kind(account) == "trading212" && !url.is_empty() && !unchanged && !official {
        anyhow::bail!(
            "the Trading 212 address must be on live.trading212.com or demo.trading212.com"
        );
    }
    Ok(())
}

/// The settings file as a JSON tree; missing or empty means no settings yet.
pub fn read_document(path: &Path) -> anyhow::Result<Value> {
    match std::fs::read_to_string(path) {
        Ok(text) => serde_yaml::from_str(&text)
            .with_context(|| format!("{} is not valid YAML", path.display())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Value::Null),
        Err(e) => Err(e).with_context(|| format!("cannot read {}", path.display())),
    }
}

/// The settings in force for `doc`, defaults filled in, secrets masked.
pub fn shown_config(doc: &Value) -> anyhow::Result<Value> {
    let config = EngineConfig::from_yaml(&serde_yaml::to_string(doc)?, [])?;
    let mut shown = serde_json::to_value(config)?;
    mask_secrets(&mut shown);
    Ok(shown)
}

/// True when the configuration allows real orders.
fn allows_orders(shown: &Value) -> bool {
    shown["trading"]["paper_trading"] == false
        && shown["broker"]["accounts"]
            .as_array()
            .is_some_and(|accounts| {
                accounts
                    .iter()
                    .any(|a| a["readonly"] == false && a["enabled"] == true)
            })
}

/// Check `changes` against the file at `path` without writing anything.
pub fn prepare(path: &Path, changes: Value, confirm_live: bool) -> anyhow::Result<Prepared> {
    let doc = read_document(path)?;
    let before = shown_config(&doc)?;
    let doc = apply_changes(doc, changes)?;
    let shown = shown_config(&doc)?;
    let turned_off =
        before["trading"]["paper_trading"] == true && shown["trading"]["paper_trading"] == false;
    if (turned_off || (allows_orders(&shown) && !allows_orders(&before))) && !confirm_live {
        return Err(NeedsConfirmation.into());
    }
    let yaml = serde_yaml::to_string(&doc)?;
    let config = EngineConfig::from_yaml(&yaml, std::env::vars_os())?;
    config.validate()?;
    Ok(Prepared {
        config,
        yaml,
        shown,
    })
}

/// What a settings page needs: settings in force, defaults and the file path.
pub fn read(path: &Path) -> anyhow::Result<Value> {
    Ok(json!({
        "config": shown_config(&read_document(path)?)?,
        "defaults": shown_config(&Value::Null)?,
        "path": path,
    }))
}

/// Check and write `changes`; returns the new settings with masked secrets.
pub fn save(path: &Path, changes: Value, confirm_live: bool) -> anyhow::Result<Value> {
    let ready = prepare(path, changes, confirm_live)?;
    write_atomic(path, &ready.yaml, true)
        .with_context(|| format!("cannot write {}", path.display()))?;
    Ok(ready.shown)
}

#[cfg(test)]
mod tests {
    use super::*;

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

    const STORED: &str = r#"
broker:
  default: Mine
  accounts:
    - {name: Mine, kind: trading212, api_key: key-123, api_secret: sec-456, demo: true, my_note: keep}
    - {name: Other, kind: alpaca, api_key: other-key}
my_section: {anything: [1, 2]}
risk: {max_position_pct: 10.0, my_limit: 3}
"#;

    fn stored() -> Value {
        serde_yaml::from_str(STORED).unwrap()
    }

    #[test]
    fn masking_covers_accounts_and_unknown_sections() {
        let mut doc = stored();
        doc["mail"] = serde_json::json!({"password": "hunter2", "token": 12345, "host": "h"});
        mask_secrets(&mut doc);
        let text = doc.to_string();
        for secret in ["key-123", "sec-456", "other-key", "hunter2", "12345"] {
            assert!(!text.contains(secret), "{secret} leaked");
        }
        assert_eq!(doc["mail"]["host"], "h");
    }

    #[test]
    fn saving_keeps_secrets_the_page_did_not_change() {
        let changes = serde_json::json!({"broker": {"accounts": [
            {"name": "Renamed", "was": "Mine", "api_key": SECRET_MASK, "api_secret": ""},
        ]}, "risk": {"max_position_pct": 12}});
        let doc = apply_changes(stored(), changes).unwrap();
        let accounts = doc["broker"]["accounts"].as_array().unwrap();
        assert_eq!(accounts.len(), 1, "an account that was not sent is removed");
        assert_eq!(accounts[0]["name"], "Renamed");
        assert_eq!(accounts[0]["api_key"], "key-123");
        assert_eq!(accounts[0]["api_secret"], "sec-456");
        assert_eq!(accounts[0]["my_note"], "keep");
        assert!(accounts[0].get("was").is_none());
        // Unknown sections and keys stay.
        assert_eq!(doc["my_section"]["anything"][1], 2);
        assert_eq!(doc["risk"]["my_limit"], 3);
        assert_eq!(doc["risk"]["max_position_pct"], 12);
    }

    #[test]
    fn saving_can_replace_and_delete_a_secret() {
        let changes = serde_json::json!({"broker": {"accounts": [
            {"name": "Mine", "api_key": "new-key", "api_secret": null},
            {"name": "New", "kind": "trading212", "api_key": SECRET_MASK},
        ]}});
        let doc = apply_changes(stored(), changes).unwrap();
        assert_eq!(doc["broker"]["accounts"][0]["api_key"], "new-key");
        assert!(doc["broker"]["accounts"][0]["api_secret"].is_null());
        // A mask without a stored secret is never saved as the secret.
        assert!(doc["broker"]["accounts"][1].get("api_key").is_none());
    }

    #[test]
    fn old_broker_blocks_are_converted_with_their_secrets() {
        let doc = serde_json::json!({"broker": {"default": "trading212",
            "trading212": {"api_key": "key-1", "api_secret": "s", "base_url": "https://demo.trading212.com/api/v0", "demo": true, "timeout_seconds": 30}}});
        let changes = serde_json::json!({"broker": {"accounts": [{"name": "Trading212", "api_key": SECRET_MASK}]}});
        let doc = apply_changes(doc, changes).unwrap();
        assert_eq!(doc["broker"]["accounts"][0]["api_key"], "key-1");
    }

    #[test]
    fn a_stored_key_cannot_be_redirected_to_another_server() {
        let changes = serde_json::json!({"broker": {"accounts": [
            {"name": "Mine", "base_url": "https://evil.example/api"},
        ]}});
        assert!(apply_changes(stored(), changes).is_err());
        let changes = serde_json::json!({"broker": {"accounts": [
            {"name": "Mine", "base_url": "https://live.trading212.com.evil.example/"},
        ]}});
        assert!(apply_changes(stored(), changes).is_err());
        // Neither with a missing kind nor by changing the kind afterwards.
        let changes =
            json!({"broker": {"accounts": [{"name": "New", "base_url": "https://evil.example/"}]}});
        assert!(apply_changes(stored(), changes).is_err());
        let doc = json!({"broker": {"accounts": [{"name": "A", "kind": "alpaca", "base_url": "https://evil.example/"}]}});
        let changes = json!({"broker": {"accounts": [{"name": "A", "kind": "trading212"}]}});
        assert!(apply_changes(doc, changes).is_err());
    }

    #[test]
    fn a_saved_file_keeps_accounts_and_needs_a_confirmation_to_leave_safe_mode() {
        let dir = std::env::temp_dir().join(format!("invest-settings-{}", uuid::Uuid::new_v4()));
        let path = dir.join("config.yaml");
        write_atomic(&path, STORED, true).unwrap();
        save(&path, json!({"risk": {"max_daily_trades": 3}}), false).unwrap();
        let doc = read_document(&path).unwrap();
        assert_eq!(doc["broker"]["accounts"][0]["api_key"], "key-123");
        assert_eq!(doc["broker"]["accounts"][1]["api_key"], "other-key");
        assert_eq!(doc["risk"]["max_daily_trades"], 3);

        let live = json!({"trading": {"paper_trading": false}});
        let refused = save(&path, live.clone(), false).unwrap_err();
        assert!(refused.is::<NeedsConfirmation>());
        assert_eq!(
            read(&path).unwrap()["config"]["trading"]["paper_trading"],
            true
        );
        save(&path, live, true).unwrap();

        let before = std::fs::read_to_string(&path).unwrap();
        assert!(save(&path, json!({"risk": {"max_position_pct": 900}}), false).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), before);
        assert!(!read(&path).unwrap().to_string().contains("key-123"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn live_orders_need_paper_trading_off_and_a_writable_account() {
        let mut cfg = serde_json::to_value(EngineConfig::default()).unwrap();
        assert!(!allows_orders(&cfg));
        cfg["trading"]["paper_trading"] = false.into();
        assert!(!allows_orders(&cfg), "accounts are read-only by default");
        cfg["broker"]["accounts"][0]["enabled"] = true.into();
        assert!(!allows_orders(&cfg));
        cfg["broker"]["accounts"][0]["readonly"] = false.into();
        assert!(allows_orders(&cfg));
    }
}
