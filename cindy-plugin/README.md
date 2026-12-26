# Invest Connector

Your Trading 212 portfolio in Cindy: value, risk, simple signals, alerts, news and a Slovak tax estimate. A bundled Rust engine works on your computer. It reads the account and proposes; it never sends an order.

## Install

The plugin is not in a public marketplace. Install the `invest-connector-<version>.cindy` file (Windows) or, for development, this folder with `invest-mcp` in `bin/`. Needs Cindy 0.1.143 or newer.

Then open the plugin settings, add your Trading 212 account under *Brokers* and save. Use an API key that allows reading only.

## Tools

| Tool | Purpose |
|---|---|
| `invest_status` / `invest_health` | Engine status, portfolio value, connectivity |
| `invest_analyze` | Full analysis run: refresh, signals, risk, report (`format`: markdown/json/html, `save_report`) |
| `invest_portfolio` | Positions and performance (`detail`) |
| `invest_market` | Indices, VIX, breadth, sector performance |
| `invest_signals` | Signals from held positions (`symbol`, `min_strength`) |
| `invest_risk` | Concentration, limits and rough estimates of daily loss |
| `invest_earnings` | Earnings dates; no source in this version |
| `invest_build_pie` | Propose a pie from a fixed list of shares and ETFs (`risk_profile`, `max_stocks`) |
| `invest_alerts` | `action`: set / list / check / remove, with `symbol`, `take_profit`, `stop_loss`, `trailing_stop` |
| `invest_news` | Recent news (`hours`, `symbols`) |
| `invest_broker_sync` | Read positions and cash (`account`: name, or `all`) |
| `invest_reports` | List or read recent reports (`limit`, `read`, `format`) |
| `invest_tax` | Slovak tax and tax-loss harvesting estimate (`realized_gains`, `realized_losses`, `exemption`, `other_taxable_income`, `tax_rate`, `health_rate`, `format`) |

`config_read` and `config_write` belong to the settings page; the assistant cannot call them.

## Settings page

Slovak or English by the system language, light or dark by the system theme. The page sends only what you changed, and the engine keeps everything else in `config.yaml`. Stored keys never reach the page; an empty key field keeps the stored one. Turning safe mode off needs a second tick.

## Good to know

- The portfolio is empty until the first sync. Signals and risk are then zero.
- VaR and correlation are rough rules of thumb, not measured from your shares.
- There is no source of earnings dates in this version; `invest_earnings` says so.
- Alerts are compared with your positions when you ask. Nothing is sent to you.
- Alpaca and Interactive Brokers accounts stay in the file but cannot be read yet.

## Privacy

The engine contacts only Yahoo Finance (prices, news) and Trading 212 (with your key). No telemetry. Keys are stored unencrypted in `config.yaml` in your user profile. What the assistant reads from the tools is processed by the model you use in Cindy.
