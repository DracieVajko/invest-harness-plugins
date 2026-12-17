# Invest Harness Plugins

Portfolio assistant delivered to **agent harnesses**: a Cindy plugin and an MCP server for Claude, Codex, Cursor and any other MCP client.

Part of the Invest family:

- [Trading212-AI-Assistant](https://github.com/DracieVajko/Trading212-AI-Assistant) - the standalone portfolio app
- **invest-harness-plugins** (this repo) - Cindy plugin + MCP servers

## What's inside

```
cindy-plugin/           Cindy plugin (ghost.json, main.js, settings.html, settings-ui.js, worker.cjs)
crates/invest-mcp/      MCP server: stdio (invest-mcp) + HTTP (invest-mcp-http)
crates/invest-core/     Engine library (vendored)
skills/                 Cindy skill
tests/js/               Plugin unit tests (node --test)
tests/ui/               Playwright specs: functional, security, axe a11y, responsive, visual
.github/workflows/      CI: rust, js, ui-smoke, ui-regression, security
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

MCP tools (15): `analyze`, `health_check`, `get_portfolio`, `get_market_overview`, `generate_signals`, `assess_risk`, `check_earnings`, `get_reports`, `sync_broker`, `build_pie`, `set_alert`, `list_alerts`, `check_alerts`, `remove_alert`, `get_news`.

## Cindy plugin

Tools (15): `invest_status`, `invest_analyze`, `invest_health`, `invest_portfolio`, `invest_market`, `invest_signals`, `invest_risk`, `invest_earnings`, `invest_build_pie`, `invest_alerts`, `invest_news`, `invest_broker_sync`, `invest_reports`, plus `config_read` and `config_write` (internal settings-page tools, not callable by the assistant).

The plugin bridges to the Rust engine over JSON-RPC stdio (`cindy-plugin/node/worker.cjs`). It expects the engine binary on PATH or next to the plugin.

## Tests

See [README-TESTING.md](README-TESTING.md) for the VISTA tool selection, test architecture, quality gates and manual release checklist.

```bash
cargo test --workspace          # 25 Rust tests (23 core + 2 HTTP auth)
npm run test:js                 # 7 plugin tests (main.js security/bridge + worker/config)
npm ci && npx playwright install --with-deps chromium firefox webkit
npm run test:ui:smoke           # Chromium smoke (@smoke)
npm run test:ui                 # full matrix: Chromium, Firefox, WebKit + visual baselines
npm run test:ui:a11y            # WCAG 2.2 AA / keyboard / reduced-motion subset
npm run test:ui:visual          # Chromium visual regression
npm run test:ui:security        # hostile config/alert/error text (DOM XSS probes)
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
