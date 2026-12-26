//! Invest MCP HTTP server.
//!
//! Serves MCP over HTTP: POST a JSON-RPC message to `/mcp` and get the
//! JSON-RPC response back. Useful when the client cannot spawn a process.
//!
//! Auth: when `internal_keys.json` contains an `mcp_api_key` (created by
//! `invest init`), requests must send `Authorization: Bearer <key>`.
//! `--no-auth` disables the check (only sensible on 127.0.0.1).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::{
    extract::State,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use clap::Parser;
use invest_core::EngineConfig;
use invest_mcp::McpServer;
use serde_json::Value;
use tokio::sync::Mutex;

#[derive(Parser)]
#[command(name = "invest-mcp-http", version)]
#[command(about = "Investment engine MCP server (HTTP)")]
struct Cli {
    #[arg(short, long)]
    config: Option<PathBuf>,
    #[arg(long)]
    data_dir: Option<PathBuf>,
    #[arg(long, default_value = "127.0.0.1:8080")]
    bind: String,
    /// Disable bearer-token auth even if a key exists
    #[arg(long)]
    no_auth: bool,
}

struct AppState {
    server: Mutex<McpServer>,
    api_key: Option<String>,
    /// Bound to this computer only: refuse requests addressed to another name.
    loopback: bool,
}

/// Browsers send `Origin`, MCP clients do not. Refusing it, and any foreign
/// `Host`, keeps web pages (also through DNS rebinding) away from the server.
fn from_web_page(headers: &HeaderMap, loopback: bool) -> bool {
    let host = headers
        .get("host")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let with_port = if host
        .rsplit_once(':')
        .is_some_and(|(_, p)| p.parse::<u16>().is_ok())
    {
        host.to_string()
    } else {
        format!("{host}:0")
    };
    headers.contains_key("origin") || (loopback && !is_loopback_bind(&with_port))
}

/// The key from `internal_keys.json` next to the configuration file.
fn load_api_key(config: &Path) -> Option<String> {
    let text = std::fs::read_to_string(config.with_file_name("internal_keys.json")).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    pick_mcp_key(&v)
}

/// The `mcp_api_key` value, ignoring a blank one: an empty string must not be
/// treated as configured auth.
fn pick_mcp_key(value: &Value) -> Option<String> {
    value
        .get("mcp_api_key")
        .and_then(|k| k.as_str())
        .map(str::trim)
        .filter(|key| !key.is_empty())
        .map(String::from)
}

/// Compare two byte strings without short-circuiting on the first mismatch.
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// True when the bind address only accepts connections from this machine.
fn is_loopback_bind(bind: &str) -> bool {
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

async fn mcp_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(msg): Json<Value>,
) -> Response {
    if from_web_page(&headers, state.loopback) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "requests from web pages are refused" })),
        )
            .into_response();
    }
    if let Some(expected) = &state.api_key {
        let auth = headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        let wanted = format!("Bearer {}", expected);
        if !constant_time_eq(auth.as_bytes(), wanted.as_bytes()) {
            return (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({ "error": "unauthorized" })),
            )
                .into_response();
        }
    }

    let mut server = state.server.lock().await;
    match server.handle(&msg).await {
        Some(resp) => (StatusCode::OK, Json(resp)).into_response(),
        None => (StatusCode::ACCEPTED, Json(serde_json::json!({}))).into_response(),
    }
}

async fn health() -> impl IntoResponse {
    Json(serde_json::json!({ "status": "ok", "server": "invest-mcp-http" }))
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    let path = cli.config.unwrap_or_else(invest_core::default_config_path);
    let mut config = EngineConfig::load_or_default(&path)?;
    if let Some(dir) = cli.data_dir {
        config.use_data_dir(dir);
    }
    config.validate()?;

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new(&config.general.log_level)),
        )
        .init();

    let api_key = if cli.no_auth {
        None
    } else {
        load_api_key(&path)
    };
    if cli.no_auth {
        if !is_loopback_bind(&cli.bind) {
            anyhow::bail!(
                "--no-auth is only allowed with a loopback bind address, not {}",
                cli.bind
            );
        }
        tracing::warn!(
            "--no-auth given: HTTP endpoint on {} requires no bearer token",
            cli.bind
        );
    } else if api_key.is_some() {
        tracing::info!("Bearer-token auth enabled (mcp_api_key from internal_keys.json)");
    } else {
        anyhow::bail!(
            "No mcp_api_key found in internal_keys.json: HTTP server requires bearer auth. \
             Create the key (e.g. via `invest init`), or pass --no-auth together with a loopback bind address for local use."
        );
    }

    let server = McpServer::new(config).await?;
    let state = Arc::new(AppState {
        server: Mutex::new(server),
        api_key,
        loopback: is_loopback_bind(&cli.bind),
    });

    let app = Router::new()
        .route("/mcp", post(mcp_handler))
        .route("/health", axum::routing::get(health))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(&cli.bind).await?;
    tracing::info!(
        "Invest MCP HTTP server listening on http://{}/mcp",
        cli.bind
    );
    axum::serve(listener, app).await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{constant_time_eq, from_web_page, is_loopback_bind, pick_mcp_key};
    use axum::http::HeaderMap;

    #[test]
    fn web_pages_and_foreign_hosts_are_refused() {
        let headers = |pairs: &[(&'static str, &'static str)]| {
            let mut map = HeaderMap::new();
            for (k, v) in pairs {
                map.insert(*k, v.parse().unwrap());
            }
            map
        };
        assert!(!from_web_page(
            &headers(&[("host", "127.0.0.1:8080")]),
            true
        ));
        assert!(!from_web_page(&headers(&[("host", "localhost")]), true));
        assert!(!from_web_page(&headers(&[("host", "[::1]:8080")]), true));
        assert!(from_web_page(
            &headers(&[("host", "evil.example:8080")]),
            true
        ));
        assert!(from_web_page(&headers(&[]), true));
        assert!(!from_web_page(
            &headers(&[("host", "nas.local:8080")]),
            false
        ));
        let page = headers(&[
            ("host", "127.0.0.1:8080"),
            ("origin", "https://evil.example"),
        ]);
        assert!(from_web_page(&page, true));
    }

    #[test]
    fn blank_mcp_key_does_not_count_as_configured_auth() {
        assert_eq!(pick_mcp_key(&serde_json::json!({"mcp_api_key": ""})), None);
        assert_eq!(
            pick_mcp_key(&serde_json::json!({"mcp_api_key": "   "})),
            None
        );
        assert_eq!(pick_mcp_key(&serde_json::json!({})), None);
        assert_eq!(
            pick_mcp_key(&serde_json::json!({"mcp_api_key": " key "})),
            Some("key".into())
        );
    }

    #[test]
    fn token_comparison_checks_full_value() {
        assert!(constant_time_eq(b"Bearer abc", b"Bearer abc"));
        assert!(!constant_time_eq(b"Bearer abc", b"Bearer abd"));
        assert!(!constant_time_eq(b"Bearer abc", b"Bearer ab"));
    }

    #[test]
    fn loopback_detection_covers_localhost_v4_and_v6() {
        assert!(is_loopback_bind("127.0.0.1:8080"));
        assert!(is_loopback_bind("localhost:8080"));
        assert!(is_loopback_bind("[::1]:8080"));
        assert!(!is_loopback_bind("0.0.0.0:8080"));
        assert!(!is_loopback_bind("192.168.1.5:8080"));
        assert!(!is_loopback_bind("example.com:8080"));
    }
}
