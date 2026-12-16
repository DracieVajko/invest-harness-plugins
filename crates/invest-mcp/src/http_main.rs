//! Invest MCP HTTP server.
//!
//! Serves MCP over HTTP: POST a JSON-RPC message to `/mcp` and get the
//! JSON-RPC response back. Useful when the client cannot spawn a process.
//!
//! Auth: when `internal_keys.json` contains an `mcp_api_key` (created by
//! `invest init`), requests must send `Authorization: Bearer <key>`.
//! `--no-auth` disables the check (only sensible on 127.0.0.1).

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
#[command(name = "invest-mcp-http")]
#[command(about = "Investment engine MCP server (HTTP)")]
struct Cli {
    #[arg(short, long)]
    config: Option<String>,
    #[arg(long)]
    data_dir: Option<String>,
    #[arg(long, default_value = "127.0.0.1:8080")]
    bind: String,
    /// Disable bearer-token auth even if a key exists
    #[arg(long)]
    no_auth: bool,
}

struct AppState {
    server: Mutex<McpServer>,
    api_key: Option<String>,
}

fn load_api_key() -> Option<String> {
    let path = dirs::config_dir()?
        .join("invest-connector")
        .join("internal_keys.json");
    let text = std::fs::read_to_string(path).ok()?;
    let v: Value = serde_json::from_str(&text).ok()?;
    v.get("mcp_api_key")
        .and_then(|k| k.as_str())
        .map(String::from)
}

async fn mcp_handler(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(msg): Json<Value>,
) -> Response {
    if let Some(expected) = &state.api_key {
        let auth = headers
            .get("authorization")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if auth != format!("Bearer {}", expected) {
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

    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let mut config = if let Some(path) = cli.config {
        EngineConfig::load(&path)?
    } else {
        EngineConfig::load_or_default("./config.yaml")?
    };
    if let Some(dir) = cli.data_dir {
        config.general.data_dir = dir.into();
    }
    config.validate()?;

    let api_key = if cli.no_auth { None } else { load_api_key() };
    if api_key.is_some() {
        tracing::info!("Bearer-token auth enabled (mcp_api_key from internal_keys.json)");
    } else if !cli.no_auth {
        tracing::warn!("No mcp_api_key found: HTTP endpoint is unauthenticated");
    }

    let server = McpServer::new(config).await?;
    let state = Arc::new(AppState {
        server: Mutex::new(server),
        api_key,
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
