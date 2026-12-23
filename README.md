# Invest Harness Plugins

Portfolio assistant for **every harness**: a Cindy plugin, an MCP server for Claude, Codex, Cursor and any other MCP client, and a standalone CLI (`invest`) for Windows, macOS and Linux. Everything runs on your own machine - one shared Rust engine does the analysis, no cloud model is required.

Part of the Invest family:

- [Trading212-AI-Assistant](https://github.com/DracieVajko/Trading212-AI-Assistant) - the standalone PC app (Windows, macOS, Linux)
- **invest-harness-plugins** (this repo) - Cindy plugin + MCP servers for agent harnesses

Same engine and shared data format, different harnesses.

## Showcase

![Invest WebUI tour](docs/showcase/webui-tour.gif)

| WebUI - overview (dark) | WebUI - overview (light) |
|---|---|
| ![Overview dark](docs/showcase/webui-overview-dark.png) | ![Overview light](docs/showcase/webui-overview-light.png) |

| WebUI - settings | Cindy plugin settings |
|---|---|
| ![Settings](docs/showcase/webui-settings-dark.png) | ![Plugin settings](docs/showcase/plugin-settings.png) |

The mobile layout reflows to one column: ![Mobile](docs/showcase/webui-overview-mobile.png)

The PC console (desktop app) is documented in
[Trading212-AI-Assistant](https://github.com/DracieVajko/Trading212-AI-Assistant).

## Install

### Cindy plugin

Install **Invest Connector** from the Cindy Plugin Manager (the plugin is listed in the public marketplace). For development, install the local source through Forge:

```bash
# from this repo, in Cindy
ghost_forge_install(dir="D:\\AI\\Plugins\\invest-harness-plugins\\cindy-plugin")
```

Requires Cindy 0.1.143+. The plugin opens its settings page in Cindy, where you can configure brokers, alerts and the engine options.

### Standalone CLI (PC) and local WebUI

```bash
cargo build --release
./target/release/invest --help                  # analyze, portfolio, market, trade, pie, alerts, ...
./target/release/invest init                    # config + keys in the user profile
./target/release/invest health

# Local WebUI: overview widgets, portfolio charts, every setting, scheduling,
# reports, training-data export/merge and update check in the browser.
./target/release/invest serve                   # http://127.0.0.1:8765/
```

`invest serve` binds to loopback and requires the `engine_api_key` from `internal_keys.json`
(paste it in the WebUI's "API token" dialog); `--no-auth` is only accepted on a loopback bind.
The CLI, the WebUI, the MCP servers and the plugin are built from this one workspace and share
`crates/invest-core`, so a change to the engine applies to all of them at once.

### MCP server (Claude, Codex, Cursor, ...)

```bash
cargo build --release

# stdio transport
./target/release/invest-mcp --config ~/.config/invest-connector/config.yaml

# HTTP transport (POST JSON-RPC to /mcp, GET /health)
./target/release/invest-mcp-http --config ~/.config/invest-connector/config.yaml --bind 127.0.0.1:8080
```

HTTP authentication:

- When `internal_keys.json` (written by `invest init`) contains `mcp_api_key`, every request must send `Authorization: Bearer <key>`; without a key the server refuses to start (fail closed).
- `--no-auth` disables the check but is only accepted together with a loopback bind (`127.0.0.1`, `localhost`, `[::1]`).
- Token comparison is constant-time.

## What's inside

```
cindy-plugin/           Cindy plugin: ghost.json, main.js (sandbox bridge),
                        settings.html + settings-ui.js, node/worker.cjs, bin/invest-mcp.exe
crates/invest-mcp/      MCP server: stdio (invest-mcp) + HTTP (invest-mcp-http)
crates/invest-cli/      Standalone CLI (invest): analyze, portfolio, trade, pie, alerts, daemon, init, serve
crates/invest-webui/    Local WebUI (axum): JSON API + embedded HTML/CSS/JS console
crates/invest-core/     Shared engine library (market data, portfolio, signals, risk, reports)
skills/                 Cindy skill
tests/js/               Plugin unit tests (node --test)
tests/ui/               Playwright: functional, security probes, axe a11y, responsive, visual
.github/workflows/      CI: rust, js, ui-smoke, ui-regression, security
```

## MCP tools (16)

`analyze`, `health_check`, `get_portfolio`, `get_market_overview`, `generate_signals`, `assess_risk`, `check_earnings`, `get_reports`, `sync_broker`, `build_pie`, `set_alert`, `list_alerts`, `check_alerts`, `remove_alert`, `get_news`, `tax_harvest`.

## Cindy plugin

Tools (16): `invest_status`, `invest_health`, `invest_portfolio`, `invest_market`, `invest_signals`, `invest_risk`, `invest_earnings`, `invest_alerts`, `invest_news`, `invest_broker_sync`, `invest_reports`, `invest_build_pie`, `invest_analyze`, `invest_tax`, plus `config_read` and `config_write` (internal settings-page tools, not callable by the assistant).

`main.js` is sandbox code and never touches the engine directly: tool calls go to `node/worker.cjs`, which spawns the bundled `invest-mcp` binary and speaks JSON-RPC over stdio. `config_read`/`config_write` are handled by the worker (YAML file I/O) for the settings page only.

### Slovak tax (SK) - `invest_tax` / `tax_harvest`

Built for Slovak tax residents: an estimate of the tax and health contributions on
securities held at most one year, plus a tax-loss harvesting plan for open losing
positions. Inputs: realized short-term `realized_gains` and `realized_losses` from
the broker tax report. A position is taxable until MORE than one calendar year has
passed; the exact anniversary is still taxable, and the security must also have
been admitted to a regulated market for more than one year (the tool assumes that
for older listings). Defaults: 500 EUR exemption; 2026 progressive income tax
19 / 25 / 30 / 35 % stacked on `other_taxable_income`; 16 % health contribution as
in the press example (confirm applicability/rate with your health insurer). Losses
only offset gains of the same type in the same year - an excess loss is
disregarded (no carry-forward). The plan shows the tax/fee bill before and after
selling eligible loss positions, how much of each loss is useful, and the
deadline (31 December). Informational only - not tax advice.

In the WebUI open the **Tax (SK)** tab. The MCP tool is `tax_harvest`
(`format: markdown|json`); the plugin tool is `invest_tax`.

## Configuration

The engine config is YAML in your user profile:

- Windows: `%APPDATA%\invest-connector\config.yaml`
- Linux/macOS: `~/.config/invest-connector/config.yaml`

It is written by `invest init` (standalone app) or by the Cindy settings page. `--config <path>` selects another file; without a file the engine uses safe defaults (paper trading on, no broker keys). Environment overrides use the `INVEST__` prefix with `__` for nesting, e.g. `INVEST__TRADING__PAPER_TRADING=false`.

Broker API keys are stored in `config.yaml` (owner-only file permissions on POSIX) and are masked in the settings page. Positions, reports and runs live next to it in the data directory.

## Privacy

Everything is local. The engine only contacts Yahoo Finance (market data/news) and the broker API you configure (e.g. Trading212), using your own keys. No telemetry, no cloud model.

## Tests

See [README-TESTING.md](README-TESTING.md) for the tool selection, test architecture, quality gates and release checklist.

```bash
cargo test --workspace          # 36 Rust tests (28 core + 2 HTTP auth + 6 WebUI)
npm run test:js                 # 13 plugin tests (main.js bridge/security, worker YAML, keyring argv safety)
npm ci && npx playwright install --with-deps chromium firefox webkit
npm run test:ui:smoke           # Chromium smoke (@smoke)
npm run test:ui                 # full matrix: Chromium, Firefox, WebKit (+ Chromium visual baselines)
                                 # settings UI + WebUI: 118 checks (functional, security, a11y, responsive, visual)
npm run test:ui:a11y            # WCAG 2.2 AA / keyboard / reduced-motion subset
npm run test:ui:visual          # Chromium visual regression
npm run test:ui:security        # hostile config/alert/error text (DOM XSS probes)
cargo fmt --all -- --check && cargo clippy --workspace --all-targets -- -D warnings
cargo audit                    # 2 unmaintained-crate advisories, no known exploitable CVE
```

## License

MIT
