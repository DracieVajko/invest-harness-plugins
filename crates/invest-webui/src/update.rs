//! Is there a newer release on GitHub?
//!
//! Only asks: nothing is downloaded or installed. The request goes to
//! api.github.com, carries no user data and happens only when a person asks.

use std::time::Duration;

use serde_json::{json, Value};

pub const REPOSITORY_URL: &str = "https://github.com/DracieVajko/invest-harness-plugins";
const LATEST: &str =
    "https://api.github.com/repos/DracieVajko/invest-harness-plugins/releases/latest";

pub fn releases_page() -> String {
    format!("{REPOSITORY_URL}/releases")
}

/// File name of the download for this computer, as release.yml packs it.
pub fn asset_name() -> String {
    let (os, ext) = if cfg!(windows) {
        ("windows", "zip")
    } else if cfg!(target_os = "macos") {
        ("macos", "tar.gz")
    } else {
        ("linux", "tar.gz")
    };
    format!("invest-{os}-{}.{ext}", std::env::consts::ARCH)
}

/// `1.10.0` is newer than `1.9.9`; anything unreadable is never newer.
pub fn is_newer(candidate: &str, current: &str) -> bool {
    let numbers = |version: &str| -> Option<Vec<u64>> {
        let core = version.trim().trim_start_matches('v');
        let core = core.split(['-', '+']).next()?;
        core.split('.').map(|part| part.parse().ok()).collect()
    };
    matches!((numbers(candidate), numbers(current)), (Some(a), Some(b)) if a > b)
}

/// Turn GitHub's answer into what the page and the command show.
fn read_release(body: &Value, current: &str, asset: &str) -> Value {
    let latest = body["tag_name"]
        .as_str()
        .unwrap_or("")
        .trim_start_matches('v');
    // Links are shown to the user, so accept only our own repository.
    let own = |url: &Value| {
        url.as_str()
            .filter(|url| url.starts_with(&format!("{REPOSITORY_URL}/releases/")))
            .map(String::from)
    };
    let download = body["assets"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|item| item["name"] == asset)
        .and_then(|item| own(&item["browser_download_url"]));
    json!({
        "checked": true,
        "current": current,
        "latest": latest,
        "update_available": is_newer(latest, current),
        "url": own(&body["html_url"]).unwrap_or_else(releases_page),
        "download": download,
    })
}

pub async fn check() -> Value {
    let current = env!("CARGO_PKG_VERSION");
    let failed = |error: String| json!({ "checked": false, "current": current, "error": error, "url": releases_page() });
    let answer = async {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(8))
            .user_agent("invest-update-check")
            .https_only(true)
            .build()?
            .get(LATEST)
            .send()
            .await
    }
    .await;
    match answer {
        Ok(response) if response.status() == reqwest::StatusCode::NOT_FOUND => json!({
            "checked": true, "current": current, "latest": null,
            "update_available": false, "no_release": true, "url": releases_page(),
        }),
        Ok(response) if response.status().is_success() => match response.json::<Value>().await {
            Ok(body) => read_release(&body, current, &asset_name()),
            Err(e) => failed(e.to_string()),
        },
        Ok(response) => failed(format!("GitHub answered HTTP {}", response.status())),
        Err(e) => failed(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_as_numbers() {
        assert!(is_newer("v0.10.0", "0.9.9"));
        assert!(is_newer("1.0.1", "1.0.0"));
        assert!(!is_newer("0.2.0", "0.2.0"));
        assert!(!is_newer("0.1.9", "0.2.0"));
        assert!(!is_newer("", "0.2.0"));
        assert!(!is_newer("nightly", "0.2.0"));
    }

    #[test]
    fn only_links_to_our_releases_are_passed_on() {
        let base = format!("{REPOSITORY_URL}/releases");
        let body = json!({ "tag_name": "v9.0.0", "html_url": format!("{base}/tag/v9.0.0"), "assets": [
            { "name": "a.zip", "browser_download_url": format!("{base}/download/v9.0.0/a.zip") },
            { "name": "b.zip", "browser_download_url": "https://evil.example/b.zip" },
        ]});
        let good = read_release(&body, "0.1.0", "a.zip");
        assert_eq!(good["update_available"], true);
        assert_eq!(good["download"], format!("{base}/download/v9.0.0/a.zip"));
        assert!(read_release(&body, "0.1.0", "b.zip")["download"].is_null());
        let odd = json!({ "tag_name": "v9.0.0", "html_url": "javascript:alert(1)" });
        assert_eq!(read_release(&odd, "0.1.0", "a.zip")["url"], base);
    }
}
