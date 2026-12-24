---
name: invest-connector
description: "Portfolio management, signal generation, risk assessment, multi-broker trading, and pie allocation builder for Cindy."
---

# Invest Connector

A local Rust engine (bundled MCP server) answers every tool call. Nothing is
sent to a cloud model. Data lives under `%APPDATA%\invest-connector`
(`config.yaml`, `alerts.json`, `reports/`, `runs/`).

## When to use

- Review the portfolio, its value, P&L and allocation
- Generate trading signals and assess portfolio risk
- Check market indices, breadth, sector performance and VIX
- Build a pie allocation from a risk profile
- Set, list, check or remove price alerts (take profit, stop loss, trailing stop)
- Check upcoming earnings for holdings
- Read recent news for holdings or given symbols
- Sync positions from a broker account
- Read earlier analysis reports

## Tools

### `invest_status` / `invest_health`
Engine status, configured brokers, connectivity, portfolio value and position
count. Call these first when something looks wrong.

### `invest_analyze`
Run a full analysis cycle: refresh portfolio, fetch market data, generate
signals, assess risk, build a report.

**Parameters:**
- `format`: `"markdown"` | `"json"` | `"html"` (default `"markdown"`)
- `save_report`: boolean (default `true`) - when false nothing is written to disk

### `invest_portfolio`
Current portfolio with positions and performance.

**Parameters:**
- `detail`: boolean (default `false`) - include one line per position

### `invest_market`
Market overview: SPY/QQQ/DIA/IWM, VIX, breadth across tracked symbols, and
sector performance from the sector ETFs.

### `invest_signals`
Generate signals from held positions.

**Parameters:**
- `symbol`: string (optional) - keep only that held symbol
- `min_strength`: number 0-1 (default `0.3`)

### `invest_risk`
Portfolio risk: VaR 95/99, concentration, correlation, leverage, liquidity.

### `invest_earnings`
Upcoming earnings for holdings.

**Parameters:**
- `days`: integer (default `7`)

### `invest_build_pie`
Score market candidates and propose allocations summing to 100 for review.

**Parameters:**
- `risk_profile`: `"conservative"` | `"moderate"` | `"aggressive"` (required)
- `max_stocks`: integer (default `20`)
- `preferred_sectors`: string[]
- `preferred_symbols`: string[]
- `excluded_symbols`: string[]

### `invest_alerts`
**Parameters:**
- `action`: `"set"` | `"list"` | `"check"` | `"remove"` (default `"list"`)
- `symbol`: string (required for `set` and `remove`)
- `take_profit`: string, e.g. `"+500"` (default `500`)
- `stop_loss`: string, e.g. `"-100"` (default `-100`)
- `trailing_stop`: string percentage

### `invest_news`
Recent news.

**Parameters:**
- `hours`: integer (default `28`)
- `symbols`: string[] (default: holdings)

### `invest_broker_sync`
Sync positions from brokers.

**Parameters:**
- `account`: name of the account as shown in the settings UI, or `all` to sync every account

Without API keys the engine reports which key is missing; put keys in
`config.yaml`.

### `invest_reports`
List recent reports, or read the latest one.

**Parameters:**
- `limit`: integer (default `10`) - how many to list
- `read`: boolean (default `false`) - return the latest report's content
- `format`: `"markdown"` | `"json"` | `"html"` (default `"markdown"`)

### `invest_tax`
Slovak (SK) tax estimator and tax-loss harvesting plan for securities held
one year or less (strict calendar test: the exact anniversary is still taxable;
admission to a regulated market for >1 year is assumed for older listings).
Returns the tax base after the 500 EUR exemption, 2026 progressive income tax
(19 / 25 / 30 / 35 % stacked on other taxable income) and 16 % health
contribution (confirm with your health insurer), the bill before/after
harvesting, and which open loss positions are useful to sell before
31 December. Excess losses are disregarded - no carry-forward.

**Parameters:**
- `realized_gains` / `realized_losses`: number (EUR, short-term sales this year)
- `exemption`: number (default 500)
- `other_taxable_income`: number (default 0) - rest of annual tax base for progressive bands
- `tax_rate`: optional flat % override (omit for 2026 bands 19/25/30/35)
- `health_rate`: number % (default 16)
- `year`, `as_of` (`YYYY-MM-DD`), `format` (`markdown` | `json`)

Informational only, not tax advice.

## Notes

- The portfolio is empty until a broker is synced or positions exist; most
  signals and risk numbers are then zero, which is correct rather than an error.
- The settings page can show engine status and test broker connections; engine
  configuration itself is edited in `config.yaml` (or with the invest CLI).
