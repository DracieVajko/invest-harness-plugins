# Invest Harness Plugins

Portfolio assistant delivered to **agent harnesses**: a Cindy plugin and an MCP server for Claude, Codex, Cursor and any other MCP client.

Part of the Invest family:

- [Trading212-AI-Assistant](https://github.com/DracieVajko/Trading212-AI-Assistant) - the standalone portfolio app
- **invest-harness-plugins** (this repo) - Cindy plugin + MCP servers

## What's inside

```
cindy-plugin/           Cindy plugin (ghost.json, main.js, settings.html, worker.cjs)
crates/invest-mcp/      MCP server: stdio (invest-mcp) + HTTP (invest-mcp-http)
crates/invest-core/     Engine library (vendored)
skills/                 Cindy skill
tests/js/               Plugin unit tests (node --test)
tests/ui/               Browser UI tests (Playwright + axe WCAG 2.2 AA)
.github/workflows/      CI: rust, js, ui, security
```

## MCP server (Claude, Codex, Cursor, ...)

```bash
cargo build --release

# stdio transport
./target/release/invest-mcp --config ~/.config/invest-connector/config.yaml

# HTTP transport (POST JSON-RPC to /mcp, GET /health)
./target/release/invest-mcp-http --config ~/.config/invest-connector/config.yaml --bind 127.0.0.1:8080
```

HTTP auth: if `internal_keys.json` (written by `invest init`) contains `mcp_api_key`, requests must send `Authorization: Bearer <key>`; `--no-auth` disables the check on localhost.

MCP tools: `analyze`, `health_check`, `get_portfolio`, `get_market_overview`, `generate_signals`, `assess_risk`, `check_earnings`, `get_reports`, `sync_broker`, `build_pie`, `set_alert`, `check_alerts`, `get_news`.

## Cindy plugin

Tools (18): `invest_status`, `invest_analyze`, `invest_health`, `invest_portfolio`, `invest_market`, `invest_signals`, `invest_risk`, `invest_earnings`, `invest_screen`, `invest_build_pie`, `invest_alerts`, `invest_news`, `invest_broker_sync`, `invest_place_order`, `invest_reports`, `invest_watchlist`, `invest_config`, `invest_init`.

The plugin bridges to the Rust engine over JSON-RPC stdio (`cindy-plugin/node/worker.cjs`). It expects the engine binary on PATH or next to the plugin.

## Tests

```bash
cargo test --workspace                 # 19 core tests
node --test tests/js/                  # 4 plugin tests
NODE_PATH=$(npm root -g) node tests/ui/settings.spec.mjs   # 22 browser checks incl. axe
cargo audit
```

## Configuration

The engine config is YAML, passed with `--config` (default: `./config.yaml`,
merged over safe defaults). Environment overrides use the `INVEST__` prefix
(double underscore for nesting), e.g. `INVEST__TRADING__PAPER_TRADING=false`.
Broker API keys belong in the OS keyring (macOS Keychain, Windows Credential
Manager, Linux Secret Service).

## License

MIT
