//! Invest MCP stdio server.
//!
//! Speaks MCP (JSON-RPC 2.0) over stdin/stdout, one JSON message per line.
//! Works with Claude Desktop, Codex, Cursor and any other MCP client.

use std::io::{BufRead, Write};
use std::path::PathBuf;

use clap::Parser;
use invest_core::EngineConfig;
use invest_mcp::McpServer;
use serde_json::Value;

#[derive(Parser)]
#[command(name = "invest-mcp", version)]
#[command(about = "Investment engine MCP server (stdio)")]
struct Cli {
    /// Configuration file (default: config.yaml in the user profile)
    #[arg(short, long)]
    config: Option<PathBuf>,

    /// Data directory
    #[arg(long)]
    data_dir: Option<PathBuf>,

    /// Print the settings as JSON (keys masked) or save changes read as JSON
    /// from stdin, then stop. Used by the settings page of the Cindy plugin.
    #[arg(long, value_enum)]
    settings: Option<SettingsAction>,
}

#[derive(Clone, Copy, clap::ValueEnum)]
enum SettingsAction {
    Read,
    Save,
}

#[derive(serde::Deserialize)]
struct Changes {
    config: Value,
    #[serde(default)]
    confirm_live: bool,
}

/// One JSON line: `{"ok":true,...}` or `{"ok":false,"error":"..."}`.
fn settings(action: SettingsAction, path: &std::path::Path) -> Value {
    let run = || match action {
        SettingsAction::Read => invest_core::settings::read(path),
        SettingsAction::Save => {
            let sent: Changes = serde_json::from_reader(std::io::stdin().lock())?;
            let config = invest_core::settings::save(path, sent.config, sent.confirm_live)?;
            Ok(serde_json::json!({ "config": config }))
        }
    };
    match run() {
        Ok(mut answer) => {
            answer["ok"] = true.into();
            answer
        }
        Err(e) => serde_json::json!({ "ok": false, "error": format!("{e:#}") }),
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let cli = Cli::parse();
    let path = cli.config.unwrap_or_else(invest_core::default_config_path);
    if let Some(action) = cli.settings {
        println!("{}", settings(action, &path));
        return Ok(());
    }
    let mut config = EngineConfig::load_or_default(&path)?;
    if let Some(dir) = cli.data_dir {
        config.use_data_dir(dir);
    }
    config.validate()?;

    // Logs must go to stderr: stdout carries the MCP protocol.
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new(&config.general.log_level)),
        )
        .init();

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
