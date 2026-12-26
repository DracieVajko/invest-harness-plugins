---
name: invest-connector
description: "Trading 212 portfolio overview, simple signals, risk, alerts, news, pie proposals and a Slovak tax estimate with the local Invest engine. Never places orders."
---

# Invest Connector

A local Rust engine (bundled MCP server) answers every tool call. It reads the
broker account and proposes; it cannot place orders. Never tell the user that
something was bought, sold or changed at the broker.

## When to use

- Review the portfolio, its value, P&L and allocation
- Generate trading signals and assess portfolio risk
- Check market indices, breadth, sector performance and VIX
- Build a pie allocation from a risk profile
- Set, list, check or remove price alerts (take profit, stop loss, trailing stop)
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
Concentration, limits from the settings, and rough estimates of daily loss (VaR)
and correlation. The estimates assume average market movement; say so.

### `invest_earnings`
Earnings dates. This version has no source for them and says so; do not guess.

**Parameters:**
- `days`: integer (default `7`)

### `invest_build_pie`
Score a fixed list of well-known shares and ETFs and propose percentages that sum
to 100. Nothing is saved or ordered.

**Parameters:**
- `risk_profile`: `"conservative"` | `"moderate"` | `"aggressive"` (default from the settings)
- `max_stocks`: integer (default from the settings)
- `preferred_sectors`: string[]
- `preferred_symbols`: string[]
- `excluded_symbols`: string[]

### `invest_alerts`
**Parameters:**
- `action`: `"set"` | `"list"` | `"check"` | `"remove"` (default `"list"`)
- `symbol`: string (required for `set` and `remove`)
- `take_profit`: amount, e.g. `500` (default from the settings)
- `stop_loss`: negative amount, e.g. `-100` (default from the settings)
- `trailing_stop`: percent, e.g. `5`

### `invest_news`
Recent news.

**Parameters:**
- `hours`: integer (default from the settings)
- `symbols`: string[] (default: holdings)

### `invest_broker_sync`
Read positions and cash from Trading 212.

**Parameters:**
- `account`: name of the account as shown in the settings UI, or `all` to sync every account

Without API keys the engine says which key is missing. The user enters keys on the
plugin settings page; never ask for a key in the chat.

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
- Settings are changed on the plugin settings page.
