# Invest

See your Trading 212 portfolio on your own computer: value, risk, simple buy and sell signals, alerts, news and an estimate of Slovak tax. Invest proposes and warns; it has no button or command that sends an order.

Use it three ways, all with the same Rust engine:

- **Page in your browser** (`invest`): Slovak and English, light and dark.
- **AI assistants**: an MCP server for Claude, Codex, Cursor and other MCP clients.
- **Cindy plugin** (`cindy-plugin/`).

![Overview](docs/showcase/overview-light.png)

| Portfolio | Analysis |
|---|---|
| ![Portfolio](docs/showcase/portfolio.png) | ![Analysis](docs/showcase/analysis.png) |

| Dark, Slovak | Settings |
|---|---|
| ![Dark theme in Slovak](docs/showcase/overview-dark-sk.png) | ![Settings](docs/showcase/settings.png) |

The pictures show invented data. `node scripts/showcase.mjs` makes them again.

## Install

There is no release yet. After the first one, [Releases](https://github.com/DracieVajko/invest-harness-plugins/releases) will have these files, and you will not need Rust:

| Computer | File |
|---|---|
| Windows | `invest-windows-x86_64.zip` |
| Mac with Apple chip | `invest-macos-aarch64.tar.gz` |
| Mac with Intel chip | `invest-macos-x86_64.tar.gz` |
| Linux | `invest-linux-x86_64.tar.gz` or `invest-linux-aarch64.tar.gz` |

1. Unpack the file.
2. Windows: double-click `invest.exe`. Mac and Linux: run `./invest` in a terminal in that folder.
3. The page opens in your browser. The first start creates the settings.

The programs are not signed, so the system warns you the first time:

- **Windows** (SmartScreen): *More info* → *Run anyway*.
- **macOS** (Gatekeeper): try to open it once, then *System Settings* → *Privacy & Security* → *Open Anyway*.

Each file has a `.sha256` next to it to check the download (`Get-FileHash file` on Windows, `shasum -a 256 file` elsewhere).

**Updates:** *Help* → *Check for updates*, or `invest update`. Both ask GitHub for the newest version. On the page, *Install the update* downloads it, checks its SHA-256 and replaces the programs; then start Invest again. Settings and accounts stay. Nothing happens by itself.

### Build it yourself

With [Rust](https://rustup.rs) installed:

```bash
cargo build --release
./target/release/invest
```

## Connect Trading 212

1. In the Trading 212 app: *Settings* → *API*, create a key and allow **reading only** (account data, portfolio).
2. In Invest: *Settings* → *Broker accounts*. Choose practice or real account, enter the key and secret, save.
3. *Overview* → *Sync broker*.

Alpaca and Interactive Brokers accounts can stay in the settings file, but this version cannot read them.

## AI assistants (MCP)

`invest-mcp` talks over stdio. Example for Claude Desktop (`claude_desktop_config.json`), Cursor (`.cursor/mcp.json`) and similar:

```json
{
  "mcpServers": {
    "invest": { "command": "C:\\Invest\\invest-mcp.exe" }
  }
}
```

Claude Code: `claude mcp add invest -- /path/to/invest-mcp`

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.invest]
command = "/path/to/invest-mcp"
```

`invest-mcp-http` offers the same over HTTP (`POST /mcp` on `127.0.0.1:8080`). Every request needs `Authorization: Bearer <mcp_api_key>`; `invest init` creates the key in `internal_keys.json` next to the settings. Without a key the server does not start. `--no-auth` works only on this computer (loopback).

Tools (16): `analyze`, `health_check`, `get_portfolio`, `get_market_overview`, `generate_signals`, `assess_risk`, `check_earnings`, `get_reports`, `sync_broker`, `build_pie`, `set_alert`, `list_alerts`, `check_alerts`, `remove_alert`, `get_news`, `tax_harvest`.

What the assistant reads from these tools is processed by the assistant you chose, which may run in the cloud.

## Cindy plugin

The plugin is not in a public marketplace. The Windows build also makes `invest-connector-<version>.cindy`; for development install the `cindy-plugin` folder and put `invest-mcp` into `cindy-plugin/bin`. Needs Cindy 0.1.143 or newer. Details: [cindy-plugin/README.md](cindy-plugin/README.md).

## Command line

```bash
invest                  # open the page
invest sync             # read positions and cash from the broker
invest analyze          # analysis with a saved report
invest trade --help     # check a trade idea against your limits, sends nothing
invest --help           # everything else
```

## Settings

Everything is on the *Settings* page. The file is `config.yaml`:

- Windows: `%APPDATA%\invest-connector\`
- macOS: `~/Library/Application Support/invest-connector/`
- Linux: `~/.config/invest-connector/`

[config.example.yaml](config.example.yaml) lists the settings the engine uses, with their defaults. `--config <file>` and `--data-dir <folder>` select other places. An environment variable such as `INVEST__GENERAL__LOG_LEVEL=DEBUG` wins over the file.

## What the numbers mean

- **Prices and news** come from Yahoo Finance's public website interface. It can be delayed or stop working.
- **Signals** use RSI and moving averages of daily prices. They are not advice.
- **Likely worst day** (VaR) and **correlation** are rough rules of thumb. They assume average market movement and are not measured from your shares.
- **Earnings dates**: there is no source for them in this version, and the tool says so.
- **Slovak tax** (`invest_tax`, `tax_harvest`, page *Slovak tax*): income tax 19 / 25 / 30 / 35 % for 2026 and 16 % health contribution on shares sold within one year, after the 500 € exemption. A share held exactly one year is still taxed. A loss lowers only profits of the same kind in the same year. Check the result and the health contribution with an adviser and your insurer.

## Privacy and security

- Invest contacts Yahoo Finance, Trading 212 (when you add an account) and GitHub (when you check for updates). No telemetry.
- The page listens only on your computer and needs a key that `invest` passes to the browser by itself.
- Trading 212 keys are stored **unencrypted** in `config.yaml`, readable by your user account. Use a read-only key.
- Safe mode (paper trading) is on by default, and accounts are read-only by default. The engine library contains code that could send an order; no page, command or tool calls it.

Last check: [SECURITY_AUDIT_REPORT.md](SECURITY_AUDIT_REPORT.md).

## Development

```
crates/invest-core/     engine: prices, portfolio, signals, risk, tax, settings
crates/invest-cli/      program `invest`
crates/invest-webui/    the page and its API
crates/invest-mcp/      MCP servers (stdio and HTTP)
cindy-plugin/           Cindy plugin
tests/                  plugin and browser tests
```

```bash
cargo test --workspace
npm ci && npx playwright install chromium firefox webkit
npm run test:js
npm run test:ui
```

More in [README-TESTING.md](README-TESTING.md). A tag `v<version>` builds and publishes a release; running the *Release* workflow by hand only builds the files.

A separate project with a desktop app: [Trading212-AI-Assistant](https://github.com/DracieVajko/Trading212-AI-Assistant).

## License

MIT
