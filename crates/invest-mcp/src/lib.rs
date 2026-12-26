//! Invest MCP - Model Context Protocol server logic (JSON-RPC 2.0)
//!
//! Implements the MCP handshake, tools/list and tools/call over a plain
//! JSON-RPC envelope so it works with any MCP client (Claude, Codex, Cursor...).

use std::sync::Arc;

use invest_core::{money, money_signed, AlertRule, EarningsTracker, EngineConfig, InvestEngine};
use rust_decimal::Decimal;
use serde_json::{json, Value};

/// Format an optional amount without Rust's `Some(...)` wrapper.
fn fmt_amount(value: Option<Decimal>) -> String {
    value.map(|v| v.to_string()).unwrap_or_else(|| "off".into())
}

fn fmt_percent(value: Option<Decimal>) -> String {
    value
        .map(|v| format!("{v}%"))
        .unwrap_or_else(|| "off".into())
}

/// Read a decimal argument given either as a JSON number or as a string.
/// A present but unparsable value is an error, never a silent default.
fn decimal_arg(args: &Value, key: &str) -> anyhow::Result<Option<Decimal>> {
    let Some(value) = args.get(key) else {
        return Ok(None);
    };
    if value.is_null() {
        return Ok(None);
    }
    let parsed = match value {
        Value::String(text) => text.trim().parse::<Decimal>().ok(),
        Value::Number(number) => number.to_string().parse::<Decimal>().ok(),
        _ => None,
    };
    parsed
        .map(Some)
        .ok_or_else(|| anyhow::anyhow!("{key} must be a decimal number, got {value}"))
}

pub struct McpServer {
    engine: Arc<InvestEngine>,
    initialized: bool,
}

impl McpServer {
    pub async fn new(config: EngineConfig) -> anyhow::Result<Self> {
        let engine = InvestEngine::new(config).await?;
        Ok(Self {
            engine: Arc::new(engine),
            initialized: false,
        })
    }

    pub fn engine(&self) -> &InvestEngine {
        &self.engine
    }

    /// Handle one JSON-RPC message. Returns None for notifications.
    pub async fn handle(&mut self, msg: &Value) -> Option<Value> {
        let id = msg.get("id").cloned();
        let method = msg.get("method").and_then(|m| m.as_str()).unwrap_or("");
        let params = msg.get("params").cloned().unwrap_or(Value::Null);

        // Notifications carry no id and get no response.
        if method.starts_with("notifications/") {
            return None;
        }

        let result: Result<Value, (i64, String)> = match method {
            "initialize" => {
                self.initialized = true;
                Ok(json!({
                    "protocolVersion": params.get("protocolVersion").and_then(|v| v.as_str()).unwrap_or("2024-11-05"),
                    "capabilities": { "tools": { "listChanged": false } },
                    "serverInfo": { "name": "invest-mcp", "version": env!("CARGO_PKG_VERSION") }
                }))
            }
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({ "tools": tool_definitions() })),
            "tools/call" => {
                if !self.initialized {
                    return Some(json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32002, "message": "Server not initialized" }
                    }));
                }
                let name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let args = params
                    .get("arguments")
                    .cloned()
                    .unwrap_or_else(|| json!({}));
                match self.call_tool(name, args).await {
                    Ok(text) => Ok(
                        json!({ "content": [{ "type": "text", "text": text }], "isError": false }),
                    ),
                    Err(e) => Ok(
                        json!({ "content": [{ "type": "text", "text": format!("Error: {}", e) }], "isError": true }),
                    ),
                }
            }
            other => Err((-32601, format!("Method not found: {}", other))),
        };

        match (id, result) {
            (Some(id), Ok(r)) => Some(json!({ "jsonrpc": "2.0", "id": id, "result": r })),
            (Some(id), Err((code, message))) => Some(
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } }),
            ),
            (None, _) => None,
        }
    }

    fn currency(&self) -> &str {
        &self.engine.config().portfolio.base_currency
    }

    async fn call_tool(&self, name: &str, args: Value) -> anyhow::Result<String> {
        match name {
            "analyze" => {
                let format = args
                    .get("format")
                    .and_then(|v| v.as_str())
                    .unwrap_or("markdown");
                if !matches!(format, "markdown" | "json" | "html") {
                    anyhow::bail!(
                        "Unknown report format '{}'. Use markdown, json or html.",
                        format
                    );
                }
                let save = args
                    .get("save_report")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(true);
                let result = self.engine.run_analysis_with(save).await?;
                match format {
                    "json" => Ok(serde_json::to_string_pretty(&result)?),
                    "html" => Ok(format_report_html(&result.report)),
                    _ => Ok(format_report(&result.report)),
                }
            }
            "health_check" => {
                let h = self.engine.health_check().await?;
                let mut out = format!(
                    "Portfolio Value: {}\nPositions: {}\nLast Update: {}\nMarket Data Fresh: {}\nConnectivity: {}",
                    money(h.portfolio_value, self.currency()), h.positions_count, h.last_update, h.market_data_fresh,
                    if h.connectivity_ok { "OK" } else { "FAILED" }
                );
                if !h.warnings.is_empty() {
                    out.push_str(&format!("\nWarnings: {}", h.warnings.join("; ")));
                }
                Ok(out)
            }
            "get_portfolio" => {
                let p = self.engine.portfolio.refresh().await?;
                let detail = args
                    .get("detail")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let cur = p.base_currency.as_str();
                let mut out = format!(
                    "Total Value: {}\nCash: {}\nInvested: {}\nUnrealized P&L: {}\nDay Change: {} ({:+.2}%)\nPositions: {}",
                    money(p.total_value, cur), money(p.cash, cur), money(p.invested, cur),
                    money_signed(p.unrealized_pnl, cur), money_signed(p.day_change, cur),
                    p.day_change_pct, p.positions.len()
                );
                if detail {
                    for (sym, pos) in &p.positions {
                        out.push_str(&format!(
                            "\n  {}: {} shares @ {} = {} ({:+.2}%)",
                            sym,
                            pos.quantity,
                            money(pos.current_price, &pos.currency),
                            money(pos.market_value, cur),
                            pos.unrealized_pnl_pct
                        ));
                    }
                }
                Ok(out)
            }
            "get_market_overview" => {
                let p = self.engine.portfolio.refresh().await?;
                let m = self.engine.market_data.fetch_snapshot(&p).await?;
                let mut out = format!(
                    "Market Snapshot ({}):",
                    m.timestamp.format("%Y-%m-%d %H:%M:%S UTC")
                );
                if let Some(spy) = m.indices.get("SPY") {
                    out.push_str(&format!("\n  SPY: {:+.2}%", spy.change_pct));
                }
                if let Some(qqq) = m.indices.get("QQQ") {
                    out.push_str(&format!("\n  QQQ: {:+.2}%", qqq.change_pct));
                }
                if let Some(vix) = m.vix {
                    out.push_str(&format!("\n  VIX: {:.2}", vix));
                }
                out.push_str(&format!(
                    "\n  Breadth: {} advancing / {} declining",
                    m.market_breadth.advancing, m.market_breadth.declining
                ));
                if !m.sector_performance.is_empty() {
                    let mut sectors: Vec<String> = m
                        .sector_performance
                        .iter()
                        .map(|(name, change)| format!("{} {:+.2}%", name, change))
                        .collect();
                    sectors.sort();
                    out.push_str(&format!("\n  Sectors: {}", sectors.join(", ")));
                }
                Ok(out)
            }
            "generate_signals" => {
                let p = self.engine.portfolio.refresh().await?;
                let m = self.engine.market_data.fetch_snapshot(&p).await?;
                let signals = self.engine.signal_engine.generate(&p, &m).await?;
                let symbol = args.get("symbol").and_then(|v| v.as_str());
                let min_strength = args
                    .get("min_strength")
                    .and_then(|v| v.as_f64())
                    .and_then(|f| Decimal::try_from(f).ok())
                    .unwrap_or(Decimal::ZERO);
                let filtered: Vec<_> = signals
                    .into_iter()
                    .filter(|s| symbol.map(|sym| s.symbol == sym).unwrap_or(true))
                    .filter(|s| s.strength >= min_strength)
                    .collect();
                if filtered.is_empty() {
                    return Ok(match symbol {
                        Some(sym) if !p.positions.contains_key(sym) => format!(
                            "{} is not in the portfolio. Signals are generated from held positions; sync a broker or add a position first.",
                            sym
                        ),
                        Some(sym) => format!(
                            "No signals for {} at or above {:.0}% strength.",
                            sym,
                            min_strength * Decimal::from(100)
                        ),
                        None => "No signals generated.".into(),
                    });
                }
                Ok(filtered
                    .iter()
                    .map(|s| {
                        format!(
                            "{} | {:?} | {:?} | Strength: {:.0}% | Confidence: {:.0}% | {}",
                            s.symbol,
                            s.signal_type,
                            s.source,
                            s.strength * rust_decimal::Decimal::from(100),
                            s.confidence * rust_decimal::Decimal::from(100),
                            s.rationale
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "assess_risk" => {
                let p = self.engine.portfolio.refresh().await?;
                let m = self.engine.market_data.fetch_snapshot(&p).await?;
                let signals = self.engine.signal_engine.generate(&p, &m).await?;
                let r = self.engine.risk_manager.assess(&p, &signals).await?;
                let mut out = format!(
                    "Risk Score: {:.1}/100\nLargest Position: {:.1}%\nVaR 95% 1d (rough, assumes 15% yearly volatility): {}",
                    r.portfolio_risk_score,
                    r.max_position_risk,
                    money(r.var_95_1d, &p.base_currency)
                );
                for v in &r.violations {
                    out.push_str(&format!("\n  [{:?}] {}", v.severity, v.message));
                }
                Ok(out)
            }
            "check_earnings" => {
                let p = self.engine.portfolio.refresh().await?;
                let days = args.get("days").and_then(|v| v.as_u64()).unwrap_or(7);
                let events = self
                    .engine
                    .earnings_tracker
                    .check_upcoming(&p, days as u32)
                    .await?;
                if events.is_empty() {
                    return Ok(EarningsTracker::UNAVAILABLE.into());
                }
                Ok(events
                    .iter()
                    .map(|e| {
                        format!(
                            "{} ({}) - {} | Est: {}",
                            e.symbol,
                            e.name,
                            e.date.format("%Y-%m-%d"),
                            fmt_amount(e.estimate)
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "get_reports" => {
                let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(10) as usize;
                let read = args.get("read").and_then(|v| v.as_bool()).unwrap_or(false);
                let format = args
                    .get("format")
                    .and_then(|v| v.as_str())
                    .unwrap_or("markdown");
                let runs = self
                    .engine
                    .storage
                    .get_recent_runs(if read { 1 } else { limit })
                    .await?;
                if runs.is_empty() {
                    return Ok("No reports found.".into());
                }
                if read {
                    let run = &runs[0];
                    let header = format!(
                        "Report {} | {} | {}",
                        run.id,
                        run.started_at.format("%Y-%m-%d %H:%M"),
                        run.completed_at.format("%H:%M:%S")
                    );
                    let parsed = serde_json::from_str::<invest_core::Report>(&run.report_json);
                    return Ok(match (format, parsed) {
                        ("json", _) => format!("{}\n\n{}", header, run.report_json),
                        ("html", Ok(report)) => {
                            format!(
                                "<p>{}</p>\n{}",
                                escape_html(&header),
                                format_report_html(&report)
                            )
                        }
                        ("html", Err(_)) => format!(
                            "<p>{}</p>\n<pre>{}</pre>",
                            escape_html(&header),
                            escape_html(&run.report_json)
                        ),
                        (_, Ok(report)) => format!("{}\n\n{}", header, format_report(&report)),
                        (_, Err(_)) => format!("{}\n\n{}", header, run.report_json),
                    });
                }
                Ok(runs
                    .iter()
                    .map(|r| {
                        format!(
                            "{} | {} | {}",
                            r.id,
                            r.started_at.format("%Y-%m-%d %H:%M"),
                            r.completed_at.format("%H:%M:%S")
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "sync_broker" => {
                let account = args
                    .get("account")
                    .and_then(|v| v.as_str())
                    .unwrap_or("all");
                let only = Some(account).filter(|name| *name != "all");
                let results = self.engine.sync_accounts(only).await?;
                let lines: Vec<String> = results
                    .iter()
                    .map(|r| match &r.error {
                        Some(e) => format!("[{}] failed: {}", r.account, e),
                        None => format!(
                            "[{}] {} positions, cash {}",
                            r.account,
                            r.positions,
                            money(r.cash, &r.currency)
                        ),
                    })
                    .collect();
                let failed = results.iter().filter(|r| r.error.is_some()).count();
                if failed == results.len() {
                    anyhow::bail!("Nothing was synced. {}", lines.join("; "));
                }
                Ok(format!(
                    "Synced {} positions from {} account(s), {} failed:\n{}",
                    results.iter().map(|r| r.positions).sum::<usize>(),
                    results.len() - failed,
                    failed,
                    lines.join("\n")
                ))
            }
            "build_pie" => {
                let pie = &self.engine.config().pie_builder;
                let risk = args
                    .get("risk_profile")
                    .and_then(|v| v.as_str())
                    .unwrap_or(&pie.default_risk_profile);
                let max_stocks = args
                    .get("max_stocks")
                    .and_then(|v| v.as_u64())
                    .map_or(pie.max_stocks, |v| v as usize);
                let str_list = |k: &str| -> Vec<String> {
                    args.get(k)
                        .and_then(|v| v.as_array())
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.as_str().map(String::from))
                                .collect()
                        })
                        .unwrap_or_default()
                };
                let mut sectors = str_list("preferred_sectors");
                if sectors.is_empty() {
                    sectors = pie.preferred_sectors.clone();
                }
                let preferred = str_list("preferred_symbols");
                let mut excluded = str_list("excluded_symbols");
                excluded.extend(pie.excluded_symbols.iter().cloned());

                let plan = self
                    .engine
                    .build_pie(risk, max_stocks, &sectors, &preferred, &excluded)
                    .await?;
                let mut out = format!(
                    "Pie plan {} (risk: {}, total {:.1}%):\n",
                    plan.id, plan.risk_profile, plan.total_pct
                );
                out.push_str(&format!(
                    "{:<8} {:>8} {:>10} {:>12}\n",
                    "Symbol", "Score", "Price", "Allocation"
                ));
                for s in &plan.slices {
                    out.push_str(&format!(
                        "{:<8} {:>8.1} {:>10.2} {:>11.1}%\n",
                        s.symbol, s.score, s.price, s.allocation_pct
                    ));
                }
                out.push_str("\nReview the allocation before applying it to the broker pie.");
                Ok(out)
            }
            "set_alert" => {
                let symbol = args
                    .get("symbol")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("symbol required"))?;
                let tp = decimal_arg(&args, "take_profit")?;
                let mut rule = AlertRule::from_config(symbol, self.engine.config());
                rule.take_profit = tp.or(rule.take_profit);
                rule.stop_loss = decimal_arg(&args, "stop_loss")?.or(rule.stop_loss);
                rule.trailing_stop_pct =
                    decimal_arg(&args, "trailing_stop")?.or(rule.trailing_stop_pct);
                let (tp, sl, trailing) = (rule.take_profit, rule.stop_loss, rule.trailing_stop_pct);
                self.engine.alert_store().set(rule).await?;
                Ok(format!(
                    "Alert set for {}: TP {}, SL {}, trailing {}",
                    symbol,
                    fmt_amount(tp),
                    fmt_amount(sl),
                    fmt_percent(trailing)
                ))
            }
            "check_alerts" => {
                let store = self.engine.alert_store();
                let p = self.engine.portfolio.refresh().await?;
                let hits = store.check(&p.positions).await;
                if hits.is_empty() {
                    return Ok("No alerts triggered.".into());
                }
                Ok(hits
                    .iter()
                    .map(|h| format!("[{}] {}", h.kind, h.message))
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "list_alerts" => {
                let store = self.engine.alert_store();
                let mut rules = store.list().await;
                rules.sort_by(|a, b| a.symbol.cmp(&b.symbol));
                if rules.is_empty() {
                    return Ok("No alert rules set.".into());
                }
                Ok(rules
                    .iter()
                    .map(|r| {
                        format!(
                            "{} | TP {} | SL {} | trailing {} | {}",
                            r.symbol,
                            fmt_amount(r.take_profit),
                            fmt_amount(r.stop_loss),
                            fmt_percent(r.trailing_stop_pct),
                            if r.enabled { "enabled" } else { "disabled" }
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "remove_alert" => {
                let symbol = args
                    .get("symbol")
                    .and_then(|v| v.as_str())
                    .ok_or_else(|| anyhow::anyhow!("symbol required"))?;
                let store = self.engine.alert_store();
                if store.remove(symbol).await? {
                    Ok(format!("Alert removed for {}.", symbol))
                } else {
                    Ok(format!("No alert rule for {}.", symbol))
                }
            }
            "get_news" => {
                let hours = args
                    .get("hours")
                    .and_then(|v| v.as_u64())
                    .and_then(|v| u32::try_from(v).ok())
                    .unwrap_or(self.engine.config().news.lookahead_hours)
                    .clamp(1, 720);
                let mut syms: Vec<String> = args
                    .get("symbols")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(String::from))
                            .collect()
                    })
                    .unwrap_or_default();
                if syms.is_empty() {
                    syms = self.engine.news_symbols().await?;
                }
                if syms.is_empty() {
                    return Ok("No symbols and no positions to check.".into());
                }
                let items = self.engine.get_news(&syms, hours).await?;
                if items.is_empty() {
                    return Ok(format!("No news in the last {} hours.", hours));
                }
                Ok(items
                    .iter()
                    .map(|i| {
                        format!(
                            "[{}] {} - {} ({})",
                            i.symbol,
                            i.published_at.format("%m-%d %H:%M"),
                            i.title,
                            i.publisher
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "tax_harvest" => {
                let tax_args: invest_core::tax::TaxArgs = serde_json::from_value(args.clone())
                    .map_err(|e| anyhow::anyhow!("invalid tax arguments: {e}"))?;
                let plan = self.engine.tax_plan(&tax_args).await?;
                if args.get("format").and_then(|v| v.as_str()) == Some("json") {
                    Ok(serde_json::to_string_pretty(&plan)?)
                } else {
                    Ok(invest_core::tax::render_markdown(&plan))
                }
            }
            other => anyhow::bail!("Unknown tool: {}", other),
        }
    }
}

fn tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "analyze",
            "description": "Run a full investment analysis cycle and generate a report",
            "inputSchema": { "type": "object", "properties": { "format": { "type": "string", "enum": ["markdown", "json", "html"], "default": "markdown" }, "save_report": { "type": "boolean", "default": true } } }
        }),
        json!({
            "name": "health_check",
            "description": "Quick health check of portfolio and connectivity",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "get_portfolio",
            "description": "Get current portfolio state with positions and performance",
            "inputSchema": { "type": "object", "properties": { "detail": { "type": "boolean", "default": false } } }
        }),
        json!({
            "name": "get_market_overview",
            "description": "Get market overview with indices and breadth",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "generate_signals",
            "description": "Generate trading signals from held positions, optionally filtered to one symbol and a minimum strength",
            "inputSchema": { "type": "object", "properties": { "symbol": { "type": "string" }, "min_strength": { "type": "number", "default": 0.3 } } }
        }),
        json!({
            "name": "assess_risk",
            "description": "Assess portfolio risk with VaR, concentration and correlation",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "check_earnings",
            "description": "Check upcoming earnings for portfolio holdings. This version has no source of earnings dates and says so.",
            "inputSchema": { "type": "object", "properties": { "days": { "type": "integer", "default": 7 } } }
        }),
        json!({
            "name": "get_reports",
            "description": "List recent analysis reports, or read the latest one with read=true",
            "inputSchema": { "type": "object", "properties": { "limit": { "type": "integer", "default": 10 }, "read": { "type": "boolean", "default": false }, "format": { "type": "string", "enum": ["markdown", "json", "html"], "default": "markdown" } } }
        }),
        json!({
            "name": "sync_broker",
            "description": "Sync positions from broker accounts: one named account, or every account that is switched on",
            "inputSchema": { "type": "object", "properties": { "account": { "type": "string", "description": "Name of the account to sync, as shown in the settings UI, or all to sync every account", "default": "all" } } }
        }),
        json!({
            "name": "build_pie",
            "description": "Build a pie allocation from a risk profile, scoring market candidates. Returns suggested percentages summing to 100 for review before applying.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "risk_profile": { "type": "string", "enum": ["conservative", "moderate", "aggressive"], "description": "Default from the settings" },
                    "max_stocks": { "type": "integer", "minimum": 1, "maximum": 50, "description": "Default from the settings" },
                    "preferred_sectors": { "type": "array", "items": { "type": "string" } },
                    "preferred_symbols": { "type": "array", "items": { "type": "string" } },
                    "excluded_symbols": { "type": "array", "items": { "type": "string" } }
                }
            }
        }),
        json!({
            "name": "set_alert",
            "description": "Set boundary alerts for a position: take profit, stop loss, trailing stop %. Omitted limits use the defaults from the settings.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "symbol": { "type": "string" },
                    "take_profit": { "type": "number", "description": "Take profit level in account currency" },
                    "stop_loss": { "type": "number", "description": "Stop loss level in account currency (negative)" },
                    "trailing_stop": { "type": "number", "description": "Trailing stop percentage" }
                },
                "required": ["symbol"]
            }
        }),
        json!({
            "name": "check_alerts",
            "description": "Check all alert rules against current positions and report triggered boundaries",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "list_alerts",
            "description": "List the alert rules that are configured",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "remove_alert",
            "description": "Remove the alert rule for one symbol",
            "inputSchema": { "type": "object", "properties": { "symbol": { "type": "string" } }, "required": ["symbol"] }
        }),
        json!({
            "name": "get_news",
            "description": "Recent news for the portfolio and followed symbols, or for the given symbols",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "hours": { "type": "integer", "description": "How many past hours; default from the settings (28)" },
                    "symbols": { "type": "array", "items": { "type": "string" } }
                }
            }
        }),
        json!({
            "name": "tax_harvest",
            "description": "Slovak (SK) tax estimator and tax-loss harvesting plan: net short-term securities gains and losses, 500 EUR exemption, 2026 progressive income tax 19/25/30/35% stacked on other taxable income plus 16% health contribution, and which open loss positions (held one year or less, strict calendar test) are worth selling before 31 December. Excess losses are disregarded (no carry-forward). Informational only, not tax advice.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "realized_gains": { "type": "number", "description": "Realized short-term securities gains in EUR this year (from broker tax report)", "default": 0 },
                    "realized_losses": { "type": "number", "description": "Realized short-term securities losses in EUR this year", "default": 0 },
                    "exemption": { "type": "number", "description": "Annual exemption on net securities income", "default": 500 },
                    "tax_rate": { "type": "number", "description": "Optional flat income tax rate %; omit to use 2026 progressive bands 19/25/30/35" },
                    "other_taxable_income": { "type": "number", "description": "Rest of annual tax base before this securities gain (for progressive stacking)", "default": 0 },
                    "health_rate": { "type": "number", "description": "Health contribution rate in percent (confirm applicability)", "default": 16 },
                    "year": { "type": "integer", "description": "Tax year (defaults to the current year)" },
                    "as_of": { "type": "string", "description": "Reference date YYYY-MM-DD for holding-period tests (defaults to today)" },
                    "format": { "type": "string", "enum": ["markdown", "json"], "default": "markdown" }
                }
            }
        }),
    ]
}

fn format_report(report: &invest_core::Report) -> String {
    invest_core::ReportGenerator::render_markdown(report)
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn format_report_html(report: &invest_core::Report) -> String {
    let generated = report.generated_at.format("%Y-%m-%d %H:%M UTC").to_string();
    let mut h = String::new();
    h.push_str("<!doctype html>\n<html lang=\"en\"><head><meta charset=\"utf-8\">\n");
    h.push_str(&format!(
        "<title>Investment Report - {}</title>\n",
        escape_html(&generated)
    ));
    h.push_str("<style>body{font-family:system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1a1a1a;line-height:1.45}h1{font-size:1.5rem}h2{margin-top:1.8rem;border-bottom:1px solid #ddd;padding-bottom:.3rem;font-size:1.15rem}table{border-collapse:collapse;width:100%;margin:.5rem 0}th,td{border:1px solid #ddd;padding:.35rem .5rem;text-align:left;font-size:.9rem}th{background:#f5f5f5}dl{display:grid;grid-template-columns:max-content 1fr;gap:.2rem 1rem;margin:.4rem 0}dt{color:#555}.muted{color:#777;font-size:.85rem}</style>\n");
    h.push_str("</head><body>\n");
    h.push_str(&format!(
        "<h1>Investment Report</h1>\n<p class=\"muted\">Generated {} &middot; Run {}</p>\n",
        escape_html(&generated),
        escape_html(&report.id)
    ));

    let ps = &report.portfolio_summary;
    let cur = ps.base_currency.as_str();
    h.push_str("<h2>Portfolio</h2>\n<dl>\n");
    for (label, value) in [
        ("Total", money(ps.total_value, cur)),
        ("Cash", money(ps.cash, cur)),
        ("Invested", money(ps.invested, cur)),
        ("Unrealized P&L", money_signed(ps.unrealized_pnl, cur)),
        (
            "Day change",
            format!(
                "{} ({:+.2}%)",
                money_signed(ps.day_change, cur),
                ps.day_change_pct
            ),
        ),
        ("Positions", ps.positions_count.to_string()),
    ] {
        h.push_str(&format!(
            "<dt>{}</dt><dd>{}</dd>\n",
            label,
            escape_html(&value)
        ));
    }
    h.push_str("</dl>\n");

    if !ps.top_holdings.is_empty() {
        h.push_str("<h2>Top Holdings</h2>\n<table>\n<tr><th>Symbol</th><th>Value</th><th>Weight</th><th>P&amp;L</th><th>P&amp;L %</th></tr>\n");
        for hold in &ps.top_holdings {
            h.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td>{:.1}%</td><td>{}</td><td>{:+.2}%</td></tr>\n",
                escape_html(&hold.symbol),
                escape_html(&money(hold.market_value, cur)),
                hold.weight_pct,
                escape_html(&money_signed(hold.unrealized_pnl, cur)),
                hold.unrealized_pnl_pct
            ));
        }
        h.push_str("</table>\n");
    }

    h.push_str("<h2>Signals</h2>\n");
    if report.signals.is_empty() {
        h.push_str("<p class=\"muted\">No signals.</p>\n");
    } else {
        h.push_str("<table>\n<tr><th>Symbol</th><th>Type</th><th>Source</th><th>Strength</th><th>Confidence</th><th>Rationale</th></tr>\n");
        for sig in &report.signals {
            h.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td>{}</td><td>{:.0}%</td><td>{:.0}%</td><td>{}</td></tr>\n",
                escape_html(&sig.symbol),
                escape_html(&sig.signal_type),
                escape_html(&sig.source),
                sig.strength * Decimal::from(100),
                sig.confidence * Decimal::from(100),
                escape_html(&sig.rationale)
            ));
        }
        h.push_str("</table>\n");
    }

    let ra = &report.risk_assessment;
    h.push_str("<h2>Risk</h2>\n<dl>\n");
    for (label, value) in [
        ("Score", format!("{:.1}/100", ra.portfolio_risk_score)),
        ("Largest position", format!("{:.1}%", ra.max_position_risk)),
        ("VaR 95% 1d (rough)", money(ra.var_95_1d, cur)),
    ] {
        h.push_str(&format!(
            "<dt>{}</dt><dd>{}</dd>\n",
            label,
            escape_html(&value)
        ));
    }
    h.push_str("</dl>\n");

    if !report.decisions.is_empty() {
        h.push_str("<h2>Decisions</h2>\n<table>\n<tr><th>Symbol</th><th>Action</th><th>Qty</th><th>Price</th><th>Priority</th><th>Rationale</th></tr>\n");
        for dec in &report.decisions {
            h.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td>{}</td><td>{:.2}</td><td>{}</td><td>{}</td></tr>\n",
                escape_html(&dec.symbol),
                escape_html(&dec.action),
                dec.quantity,
                dec.estimated_price,
                dec.priority,
                escape_html(&dec.rationale)
            ));
        }
        h.push_str("</table>\n");
    }

    if !report.earnings_calendar.is_empty() {
        h.push_str("<h2>Upcoming Earnings</h2>\n<table>\n<tr><th>Symbol</th><th>Name</th><th>Date</th><th>Estimate</th></tr>\n");
        for event in &report.earnings_calendar {
            h.push_str(&format!(
                "<tr><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>\n",
                escape_html(&event.symbol),
                escape_html(&event.name),
                event.date.format("%Y-%m-%d"),
                event
                    .estimate
                    .map(|value| escape_html(&value.to_string()))
                    .unwrap_or_else(|| "&mdash;".into())
            ));
        }
        h.push_str("</table>\n");
    }

    h.push_str("</body></html>\n");
    h
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn tool_names_are_unique_and_documented() {
        let defs = tool_definitions();
        let names: Vec<&str> = defs
            .iter()
            .filter_map(|d| d.get("name").and_then(|n| n.as_str()))
            .collect();
        let unique: HashSet<&str> = names.iter().copied().collect();
        assert_eq!(names.len(), unique.len(), "duplicate tool name: {names:?}");
        for def in &defs {
            assert!(
                def.get("description").is_some(),
                "missing description for {def}"
            );
            assert_eq!(
                def.get("inputSchema")
                    .and_then(|s| s.get("type"))
                    .and_then(|t| t.as_str()),
                Some("object"),
                "tool {def} must declare an object input schema"
            );
        }
    }

    #[test]
    fn declared_alert_parameters_match_the_dispatch() {
        let defs = tool_definitions();
        let alerts = defs
            .iter()
            .find(|d| d.get("name").and_then(|n| n.as_str()) == Some("set_alert"))
            .expect("set_alert declared");
        let props = alerts["inputSchema"]["properties"].as_object().unwrap();
        for key in ["take_profit", "stop_loss", "trailing_stop"] {
            assert_eq!(props[key]["type"], "number", "{key} must be numeric");
        }
    }

    #[test]
    fn decimal_arguments_accept_numbers_and_strings() {
        let args = serde_json::json!({"a": 500, "b": "-100.5", "c": null, "d": " 7 "});
        assert_eq!(decimal_arg(&args, "a").unwrap(), Some(Decimal::from(500)));
        assert_eq!(
            decimal_arg(&args, "b").unwrap(),
            Some("-100.5".parse::<Decimal>().unwrap())
        );
        assert_eq!(decimal_arg(&args, "c").unwrap(), None);
        assert_eq!(decimal_arg(&args, "d").unwrap(), Some(Decimal::from(7)));
        assert_eq!(decimal_arg(&args, "missing").unwrap(), None);
    }

    #[test]
    fn invalid_decimal_arguments_are_errors_not_defaults() {
        let args = serde_json::json!({"pct": "+10%", "obj": {"x": 1}});
        assert!(decimal_arg(&args, "pct").is_err());
        assert!(decimal_arg(&args, "obj").is_err());
    }

    #[test]
    fn amounts_format_without_debug_wrappers() {
        assert_eq!(fmt_amount(None), "off");
        assert_eq!(fmt_amount(Some(Decimal::from(500))), "500");
        assert_eq!(fmt_percent(None), "off");
        assert_eq!(fmt_percent(Some(Decimal::from(5))), "5%");
    }
}
