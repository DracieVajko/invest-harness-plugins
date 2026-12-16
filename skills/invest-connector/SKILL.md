# Invest Connector Skill

Portfolio management, signal generation, risk assessment, multi-broker trading, and pie allocation builder for Cindy.

## When to Use

Use this skill when the user wants to:
- Analyze their investment portfolio
- Generate trading signals (technical, fundamental, sentiment)
- Assess portfolio risk (VaR, concentration, correlation)
- Build portfolio pie allocations interactively
- Set and check price alerts (take profit, stop loss, trailing stop)
- Check upcoming earnings for holdings
- Screen stocks by fundamental/technical criteria
- Sync with broker accounts (Trading212, Alpaca, IBKR)
- Place trades (paper or live)
- Get market overview and news
- Manage watchlists
- Configure the engine

## Tools

### `invest_status`
Check engine status, configured brokers, data freshness, and connectivity.

### `invest_analyze`
Run a full investment analysis cycle: refresh portfolio, fetch market data, generate signals, assess risk, build report.

**Parameters:**
- `format`: "markdown" | "json" | "html" (default: "markdown")
- `save_report`: boolean (default: true)

### `invest_health`
Quick health check: portfolio value, position count, data freshness, connectivity.

### `invest_portfolio`
Get current portfolio with positions, performance, and allocation.

**Parameters:**
- `detail`: boolean (default: false)
- `account`: string (for multi-account setups)

### `invest_market`
Get market overview: indices, breadth, sector performance, VIX.

### `invest_signals`
Generate trading signals for portfolio or specific symbol.

**Parameters:**
- `symbol`: string (optional)
- `min_strength`: number 0-1 (default: 0.3)

### `invest_risk`
Assess portfolio risk: VaR, concentration, correlation, leverage, liquidity.

### `invest_earnings`
Check upcoming earnings for portfolio holdings.

**Parameters:**
- `days`: integer (default: 7)
- `holdings_only`: boolean (default: true)

### `invest_screen`
Screen stocks by fundamental and technical criteria.

**Parameters:**
- `min_market_cap`, `max_market_cap`: string
- `min_price`, `max_price`: string
- `sectors`: string[]
- `exchanges`: string[]
- `technical_filters`: object

### `invest_build_pie`
Interactive pie allocation builder: scan market, review candidates, allocate percentages.

**Parameters:**
- `risk_profile`: "conservative" | "moderate" | "aggressive" (required)
- `max_stocks`: integer (default: 20)
- `preferred_sectors`: string[]
- `preferred_symbols`: string[]
- `excluded_symbols`: string[]
- `target_allocation`: object (symbol -> percentage)
- `interactive`: boolean (default: true)

### `invest_alerts`
Set or check price alerts: take profit, stop loss, trailing stop.

**Parameters:**
- `action`: "set" | "list" | "check" | "remove" (default: "list")
- `symbol`: string
- `take_profit`: string (e.g. "+500" or "+10%")
- `stop_loss`: string (e.g. "-100" or "-5%")
- `trailing_stop`: string (percentage)
- `account`: string

### `invest_news`
Get recent news for portfolio or specific symbols (last 28-48 hours).

**Parameters:**
- `hours`: integer (default: 28)
- `symbols`: string[]

### `invest_broker_sync`
Sync portfolio with broker account(s).

**Parameters:**
- `broker`: "trading212" | "alpaca" | "ibkr" | "all"
- `account`: string (for multi-account)

### `invest_place_order`
Place an order (paper or live). Requires confirmation for live trades.

**Parameters:**
- `symbol`: string
- `side`: "buy" | "sell"
- `quantity`: string
- `order_type`: "market" | "limit" | "stop" | "stop_limit" (default: "market")
- `limit_price`: string
- `stop_price`: string
- `broker`: "trading212" | "alpaca" | "ibkr"
- `account`: string
- `paper`: boolean (default: true)

### `invest_reports`
List and read recent analysis reports.

**Parameters:**
- `limit`: integer (default: 10)
- `read`: boolean (default: false)
- `format`: "markdown" | "json" | "html" (default: "markdown")

### `invest_watchlist`
Manage watchlists with price alerts.

**Parameters:**
- `action`: "list" | "create" | "add" | "remove" | "show" | "check" (default: "list")
- `name`: string
- `symbol`: string
- `target_price`: string
- `stop_loss`: string

### `invest_config`
Read or modify engine configuration.

**Parameters:**
- `action`: "show" | "set" | "reset" | "generate_keys" (default: "show")
- `key`: string
- `value`: string
- `broker`: string

### `invest_init`
Initialize configuration: create config file in user profile, generate API keys, set up directories.

**Parameters:**
- `data_dir`: string
- `brokers`: string[]
- `generate_keys`: boolean (default: true)

## Recommendations

### Daily Analysis
Run full analysis with portfolio summary, top signals, risk assessment, earnings, and alert check.

### Build New Pie
Interactive pie builder: risk profile → market scan → candidate review → allocation adjustment → confirmation.

### Check Alerts
Check if take profit (+500 EUR) or stop loss (-100 EUR) boundaries were hit.

### Sync All Brokers
Sync all configured brokers and show consolidated portfolio view.

### Screen Opportunities
Screen for new opportunities with preferred criteria.

## Configuration

All settings stored in user profile:
- Linux/macOS: `~/.config/invest-connector/`
- Windows: `%APPDATA%\invest-connector\`

API keys stored in system keyring (never in project directory):
- macOS: Keychain
- Windows: Credential Manager
- Linux: Secret Service

## Multi-Broker, Multi-Account, Multi-Run

- Multiple brokers simultaneously (Trading212, Alpaca, IBKR)
- Multiple accounts per broker
- Multiple runs per day (configurable schedule, default 3x: 6:00, 12:00, 18:00)
- Each run processes current day + previous day data for continuity

## News Window

Default 28 hours (covers overnight US session). Configurable up to 48+ hours.

## Pie Builder Flow

1. User specifies risk profile, max stocks, preferred sectors, exclusions
2. Engine scans market for sector leaders & promising stocks
3. Presents candidates with scores and rationale
4. User reviews and adjusts allocations (must total 100%)
5. User confirms before saving to portfolio

## Alert System

Default rules (configurable per position):
- 🟢 Take Profit +500 EUR → Notify, suggest selling
- 🔴 Stop Loss -100 EUR → Notify, suggest selling/reducing
- 🟡 Trailing Stop 5% → Auto-adjusts as price moves up

Checked on every analysis run.