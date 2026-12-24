# Invest Connector

Portfolio analysis for your holdings, running entirely on your computer. A bundled Rust engine answers every request - no cloud model, no telemetry. Your data stays under `%APPDATA%\invest-connector` (Windows) or `~/.config/invest-connector` (Linux/macOS).

## What you can do

- Review your portfolio: value, P&L, allocation, positions
- Generate trading signals and assess portfolio risk (VaR, concentration, liquidity)
- See a market overview: indices, VIX, breadth, sector performance
- Build a pie allocation from a risk profile and review it before applying
- Set, list, check or remove price alerts (take profit, stop loss, trailing stop)
- Check upcoming earnings and recent news for your holdings
- Sync positions from your broker (Trading212)
- Read earlier analysis reports

## Requirements

- Cindy 0.1.143 or newer
- Internet access for market data (Yahoo Finance) and your broker API
- Optional: a broker account (Trading212 API key + secret) if you want live positions

## Install

Install **Invest Connector** from the Cindy Plugin Manager. Then open the plugin's settings page to configure brokers, alerts and engine options.

## Tools

| Tool | Purpose |
|---|---|
| `invest_status` / `invest_health` | Engine status, portfolio value, connectivity |
| `invest_analyze` | Full analysis run: refresh, signals, risk, report (`format`: markdown/json/html, `save_report`) |
| `invest_portfolio` | Positions and performance (`detail`) |
| `invest_market` | Indices, VIX, breadth, sector performance |
| `invest_signals` | Signals from held positions (`symbol`, `min_strength`) |
| `invest_risk` | VaR 95/99, concentration, correlation, leverage, liquidity |
| `invest_earnings` | Upcoming earnings (`days`) |
| `invest_build_pie` | Score candidates and propose a 100% allocation (`risk_profile` required) |
| `invest_alerts` | `action`: set / list / check / remove, with `symbol`, `take_profit`, `stop_loss`, `trailing_stop` |
| `invest_news` | Recent news (`hours`, `symbols`) |
| `invest_broker_sync` | Sync positions (`account`: account name, or `all` for every account) |
| `invest_reports` | List or read recent reports (`limit`, `read`, `format`) |
| `invest_tax` | Slovak tax and tax-loss harvesting estimate (`realized_gains`, `realized_losses`, `exemption`, `other_taxable_income`, `tax_rate`, `health_rate`, `format`) |

`config_read` and `config_write` are internal tools used by the settings page; the assistant cannot call them.

## Settings page

Configure broker accounts — add any number of named accounts (Trading212, Alpaca, IBKR), enable or disable each, mark a default account, and remove unused ones. Also set alert defaults, news window, pie defaults and advanced engine options (market data, signals, risk limits, trading guards, run schedule). Each tab has its own save button and writes `config.yaml`. API secrets are never shown in the page: only a masked hint is displayed, and leaving the field empty keeps the stored key. The page has a sidebar layout on desktop that collapses to a tab bar on mobile, adapts to light and dark themes, and is keyboard accessible.

## Notes

- The portfolio is empty until a broker is synced or positions exist; signals and risk numbers are then zero, which is correct rather than an error.
- Rejecting an order or a broker 401/403 is shown with the broker's message; check that the API key belongs to a demo or live account.
- Alerts are stored in `alerts.json` and evaluated against held positions.

## Privacy

Local-only processing. Outbound requests go only to Yahoo Finance for market data/news and to the broker API you configure with your own credentials. No analytics, no cloud model, no data collection.
