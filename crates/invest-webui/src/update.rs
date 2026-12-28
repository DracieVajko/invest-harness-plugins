//! Updates from GitHub releases.
//!
//! Checking and installing are separate and happen only when a person asks.
//! The requests go to GitHub and carry no user data. Installing replaces the
//! programs of an unpacked release; settings, accounts and reports are kept
//! elsewhere and are never touched.
//!
//! Security: HTTPS only, one fixed repository, and the archive must match the
//! SHA-256 published next to it. The checksum protects against damaged
//! downloads; it lives in the same release, so it does not protect against a
//! stolen GitHub account. The page's routes need the token and refuse other
//! web sites (see `guard` and `require_token`).

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use anyhow::{bail, Context};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

const MAX_BYTES: usize = 200 * 1024 * 1024;
/// What a release archive contains, without the ending of programs.
const PROGRAMS: [&str; 3] = ["invest", "invest-mcp", "invest-mcp-http"];
const TEXTS: [&str; 3] = ["README.md", "LICENSE", "config.example.yaml"];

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
/// Folder of an unpacked release, or `None` for a copy built from source.
fn install_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    release_dir(exe.parent()?)
}

fn release_dir(dir: &Path) -> Option<PathBuf> {
    let complete = program_files().iter().all(|name| dir.join(name).is_file());
    (complete && dir.join("config.example.yaml").is_file()).then(|| dir.to_path_buf())
}

fn program_files() -> [String; 3] {
    PROGRAMS.map(|name| format!("{name}{}", std::env::consts::EXE_SUFFIX))
}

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
    let file = |name: &str| {
        body["assets"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|item| item["name"] == name)
            .and_then(|item| own(&item["browser_download_url"]))
    };
    let download = file(asset);
    let checksum = file(&format!("{asset}.sha256"));
    json!({
        "checked": true,
        "current": current,
        "latest": latest,
        "update_available": is_newer(latest, current),
        "url": own(&body["html_url"]).unwrap_or_else(releases_page),
        "can_install": download.is_some() && checksum.is_some() && install_dir().is_some(),
        "download": download,
        "checksum": checksum,
    })
}

async fn fetch(url: &str) -> anyhow::Result<Vec<u8>> {
    let mut answer = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(60))
        .user_agent("invest-update-check")
        .https_only(true)
        .build()?
        .get(url)
        .send()
        .await?
        .error_for_status()?;
    let mut bytes = Vec::new();
    while let Some(part) = answer.chunk().await? {
        if bytes.len() + part.len() > MAX_BYTES {
            bail!("the download is larger than expected");
        }
        bytes.extend_from_slice(&part);
    }
    Ok(bytes)
}

fn verify(bytes: &[u8], checksum: &str) -> anyhow::Result<()> {
    let expected = checksum.split_whitespace().next().unwrap_or("");
    let actual: String = Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if !actual.eq_ignore_ascii_case(expected) {
        bail!("the download is damaged: its checksum does not match");
    }
    Ok(())
}

/// Install the newest release over this one. Returns its version.
pub async fn install() -> anyhow::Result<String> {
    let dir = install_dir().context("this copy was not unpacked from a release")?;
    install_to(dir, env!("CARGO_PKG_VERSION")).await
}

async fn install_to(dir: PathBuf, current: &str) -> anyhow::Result<String> {
    static RUNNING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let Ok(_running) = RUNNING.try_lock() else {
        bail!("an update is already running");
    };
    let release = check_from(current).await;
    if let Some(error) = release["error"].as_str() {
        bail!("{error}");
    }
    if release["update_available"] != true {
        bail!("this is already the latest version");
    }
    let (Some(download), Some(checksum)) =
        (release["download"].as_str(), release["checksum"].as_str())
    else {
        bail!("this release has no verified download for your system");
    };
    let version = release["latest"].as_str().unwrap_or("").to_string();
    let archive = fetch(download).await?;
    verify(&archive, &String::from_utf8_lossy(&fetch(checksum).await?))?;
    let wanted = version.clone();
    tokio::task::spawn_blocking(move || unpack_and_swap(&archive, &dir, &wanted)).await??;
    Ok(version)
}

fn unpack_and_swap(archive: &[u8], dir: &Path, version: &str) -> anyhow::Result<()> {
    // In the program folder: same disk, so replacing is a plain rename.
    let work = dir.join(format!(".update-{}", std::process::id()));
    std::fs::create_dir(&work).context("the program folder cannot be written")?;
    let result = (|| {
        let file = work.join(asset_name());
        std::fs::write(&file, archive)?;
        let tar = if cfg!(windows) {
            let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
            PathBuf::from(root).join("System32").join("tar.exe")
        } else {
            PathBuf::from("tar")
        };
        let unpacked = Command::new(tar)
            .arg("-xf")
            .arg(&file)
            .arg("-C")
            .arg(&work)
            .output()
            .context("cannot unpack the update")?;
        if !unpacked.status.success() {
            bail!(
                "cannot unpack the update: {}",
                String::from_utf8_lossy(&unpacked.stderr).trim()
            );
        }
        let fresh = work.join("Invest");
        let names: Vec<String> = program_files()
            .into_iter()
            .chain(TEXTS.map(String::from))
            .collect();
        for name in &names {
            // `symlink_metadata`: a link would point outside the archive.
            if !std::fs::symlink_metadata(fresh.join(name)).is_ok_and(|meta| meta.is_file()) {
                bail!("the update has an unexpected content; nothing was changed");
            }
        }
        // The new program has to start here before it replaces the old one.
        let started = Command::new(fresh.join(&names[0]))
            .arg("--version")
            .output();
        let answer = started.map_or_else(
            |_| String::new(),
            |out| String::from_utf8_lossy(&out.stdout).into_owned(),
        );
        if answer.split_whitespace().last() != Some(version) {
            bail!("the new version does not start on this computer; nothing was changed");
        }
        swap(&fresh, dir, &names)
    })();
    let _ = std::fs::remove_dir_all(&work);
    result
}

/// Move the files over the old ones. A running program can be renamed but not
/// overwritten. When one step fails, the replaced files are put back.
fn swap(from: &Path, to: &Path, names: &[String]) -> anyhow::Result<()> {
    let old = |name: &str| to.join(format!("{name}.old"));
    let mut done = Vec::new();
    for name in names {
        let target = to.join(name);
        let _ = std::fs::remove_file(old(name));
        let result = if target.exists() {
            std::fs::rename(&target, old(name))
        } else {
            Ok(())
        }
        .and_then(|()| {
            done.push(name);
            std::fs::rename(from.join(name), &target)
        });
        if let Err(error) = result {
            for name in done {
                if old(name).exists() {
                    let _ = std::fs::remove_file(to.join(name));
                    let _ = std::fs::rename(old(name), to.join(name));
                }
            }
            bail!("cannot replace {name}: {error}. The old version stays.");
        }
    }
    Ok(())
}

/// Remove the files replaced by the last update. Call once at start.
pub fn clean_up() {
    if let Some(dir) = install_dir() {
        for name in program_files().iter().map(String::as_str).chain(TEXTS) {
            let _ = std::fs::remove_file(dir.join(format!("{name}.old")));
        }
    }
}

pub async fn check() -> Value {
    check_from(env!("CARGO_PKG_VERSION")).await
}

/// Tests on GitHub's shared machines: the release description fetched by the
/// workflow, for the times when anonymous questions are over the limit.
#[cfg(test)]
fn prepared_release() -> Option<Value> {
    let path = std::env::var_os("UPDATE_TEST_RELEASE")?;
    println!("GitHub's limit is used up; the prepared release description is used");
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

async fn check_from(current: &str) -> Value {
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
        Ok(response) => {
            #[cfg(test)]
            if matches!(response.status().as_u16(), 403 | 429) {
                if let Some(body) = prepared_release() {
                    return read_release(&body, current, &asset_name());
                }
            }
            failed(format!("GitHub answered HTTP {}", response.status()))
        }
        Err(e) => failed(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("invest-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_damaged_download_is_refused() {
        let good = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  a.zip";
        assert!(verify(b"abc", good).is_ok());
        assert!(verify(b"abd", good).is_err());
        assert!(verify(b"abc", "").is_err());
    }

    #[test]
    fn only_an_unpacked_release_is_updated() {
        let dir = temp("release-dir");
        assert_eq!(release_dir(&dir), None);
        for name in program_files() {
            std::fs::write(dir.join(name), "").unwrap();
        }
        assert_eq!(
            release_dir(&dir),
            None,
            "a build folder has no settings example"
        );
        std::fs::write(dir.join("config.example.yaml"), "").unwrap();
        assert_eq!(release_dir(&dir).as_deref(), Some(dir.as_path()));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_failed_swap_puts_everything_back() {
        let dir = temp("swap");
        let (from, to) = (dir.join("from"), dir.join("to"));
        std::fs::create_dir_all(&from).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        for name in ["a", "b"] {
            std::fs::write(to.join(name), "old").unwrap();
        }
        std::fs::write(to.join("settings"), "mine").unwrap();
        std::fs::write(from.join("a"), "new").unwrap();
        let names = ["a".to_string(), "b".to_string()];
        assert!(swap(&from, &to, &names).is_err());
        let read = |name: &str| std::fs::read_to_string(to.join(name)).unwrap();
        assert_eq!((read("a"), read("b")), ("old".into(), "old".into()));
        std::fs::write(from.join("a"), "new").unwrap();
        std::fs::write(from.join("b"), "new").unwrap();
        swap(&from, &to, &names).unwrap();
        assert_eq!((read("a"), read("b")), ("new".into(), "new".into()));
        assert_eq!(read("settings"), "mine");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Installs the newest published release; needs the internet.
    #[tokio::test(flavor = "multi_thread")]
    #[ignore = "downloads the newest release from GitHub"]
    async fn real_update_replaces_an_old_version() {
        let dir = temp("real");
        for name in program_files().iter().map(String::as_str).chain(TEXTS) {
            std::fs::write(dir.join(name), "old").unwrap();
        }
        std::fs::write(dir.join("mine.txt"), "mine").unwrap();
        let version = install_to(dir.clone(), "0.0.1").await.unwrap();
        for name in program_files() {
            assert!(std::fs::metadata(dir.join(&name)).unwrap().len() > 100_000);
            assert_eq!(
                std::fs::read(dir.join(format!("{name}.old"))).unwrap(),
                b"old"
            );
        }
        let out = Command::new(dir.join(&program_files()[0]))
            .arg("--version")
            .output()
            .unwrap();
        assert!(String::from_utf8_lossy(&out.stdout).contains(&version));
        assert_eq!(std::fs::read(dir.join("mine.txt")).unwrap(), b"mine");
        std::fs::remove_dir_all(&dir).unwrap();
    }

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
