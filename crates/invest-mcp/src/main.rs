//! Invest MCP stdio server.
//!
//! Speaks MCP (JSON-RPC 2.0) over stdin/stdout, one JSON message per line.
//! Works with Claude Desktop, Codex, Cursor and any other MCP client.

use std::io::{BufRead, Write};

use clap::Parser;
use invest_core::EngineConfig;
use invest_mcp::McpServer;
use serde_json::Value;

#[derive(Parser)]
#[command(name = "invest-mcp")]
#[command(about = "Investment engine MCP server (stdio)")]
struct Cli {
    /// Configuration file path
    #[arg(short, long)]
    config: Option<String>,

    /// Data directory
    #[arg(long)]
    data_dir: Option<String>,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();

    // Logs must go to stderr: stdout carries the MCP protocol.
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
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

    let mut server = McpServer::new(config).await?;

    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();

    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }

        let msg: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                let err = serde_json::json!({ "jsonrpc": "2.0", "id": Value::Null, "error": { "code": -32700, "message": format!("Parse error: {}", e) } });
                writeln!(stdout, "{}", err)?;
                stdout.flush()?;
                continue;
            }
        };

        if msg.get("method").is_none()
            && (msg.get("result").is_some() || msg.get("error").is_some())
        {
            continue; // a response, not a request
        }

        if let Some(response) = server.handle(&msg).await {
            writeln!(stdout, "{}", response)?;
            stdout.flush()?;
        }
    }

    Ok(())
}
