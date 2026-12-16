//! Invest MCP - Model Context Protocol server logic (JSON-RPC 2.0)
//!
//! Implements the MCP handshake, tools/list and tools/call over a plain
//! JSON-RPC envelope so it works with any MCP client (Claude, Codex, Cursor...).

use std::sync::Arc;

use invest_core::{AlertRule, AlertStore, EngineConfig, InvestEngine};
use rust_decimal::Decimal;
use serde_json::{json, Value};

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

    async fn call_tool(&self, name: &str, args: Value) -> anyhow::Result<String> {
        match name {
            "analyze" => {
                let result = self.engine.run_analysis().await?;
                let format = args
                    .get("format")
                    .and_then(|v| v.as_str())
                    .unwrap_or("markdown");
                match format {
                    "json" => Ok(serde_json::to_string_pretty(&result)?),
                    _ => Ok(format_report(&result.report)),
                }
            }
            "health_check" => {
                let h = self.engine.health_check().await?;
                Ok(format!(
                    "Portfolio Value: ${:.2}\nPositions: {}\nLast Update: {}\nMarket Data Fresh: {}\nConnectivity: {}",
                    h.portfolio_value, h.positions_count, h.last_update, h.market_data_fresh,
                    if h.connectivity_ok { "OK" } else { "FAILED" }
                ))
            }
            "get_portfolio" => {
                let p = self.engine.portfolio.refresh().await?;
                let detail = args
                    .get("detail")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);
                let mut out = format!(
                    "Total Value: ${:.2}\nCash: ${:.2}\nInvested: ${:.2}\nUnrealized P&L: ${:+.2}\nDay Change: ${:+.2} ({:+.2}%)\nPositions: {}",
                    p.total_value, p.cash, p.invested, p.unrealized_pnl, p.day_change, p.day_change_pct, p.positions.len()
                );
                if detail {
                    for (sym, pos) in &p.positions {
                        out.push_str(&format!(
                            "\n  {}: {} shares @ ${:.2} = ${:.2} ({:+.2}%)",
                            sym,
                            pos.quantity,
                            pos.current_price,
                            pos.market_value,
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
                Ok(out)
            }
            "generate_signals" => {
                let p = self.engine.portfolio.refresh().await?;
                let m = self.engine.market_data.fetch_snapshot(&p).await?;
                let signals = self.engine.signal_engine.generate(&p, &m).await?;
                let symbol = args.get("symbol").and_then(|v| v.as_str());
                let filtered: Vec<_> = signals
                    .into_iter()
                    .filter(|s| symbol.map(|sym| s.symbol == sym).unwrap_or(true))
                    .collect();
                if filtered.is_empty() {
                    return Ok("No signals generated.".into());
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
                let mut out = format!("Risk Score: {:.1}/100\nMax Position: {:.1}%\nSector Concentration: {:.1}%\nVaR 95% 1d: ${:.2}\nLiquidity: {:.1}/100", r.portfolio_risk_score, r.max_position_risk, r.sector_concentration, r.var_95_1d, r.liquidity_score);
                for v in &r.violations {
                    out.push_str(&format!("\n  [{:?}] {}", v.severity, v.message));
                }
                Ok(out)
            }
            "check_earnings" => {
                let p = self.engine.portfolio.refresh().await?;
                let events = self.engine.earnings_tracker.check_upcoming(&p).await?;
                let days = args.get("days").and_then(|v| v.as_u64()).unwrap_or(7);
                if events.is_empty() {
                    return Ok(format!("No upcoming earnings in {} days.", days));
                }
                Ok(events
                    .iter()
                    .map(|e| {
                        format!(
                            "{} ({}) - {} | Est: {:?}",
                            e.symbol,
                            e.name,
                            e.date.format("%Y-%m-%d"),
                            e.estimate
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "get_reports" => {
                let limit = args.get("limit").and_then(|v| v.as_u64()).unwrap_or(10) as usize;
                let runs = self.engine.storage.get_recent_runs(limit).await?;
                if runs.is_empty() {
                    return Ok("No reports found.".into());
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
                let positions = self.engine.broker_manager.sync_portfolio().await?;
                let mut out = format!("Synced {} positions", positions.len());
                for (sym, pos) in &positions {
                    out.push_str(&format!(
                        "\n  {}: {} @ ${:.2} = ${:.2}",
                        sym, pos.quantity, pos.current_price, pos.market_value
                    ));
                }
                Ok(out)
            }
            "build_pie" => {
                let risk = args
                    .get("risk_profile")
                    .and_then(|v| v.as_str())
                    .unwrap_or("moderate");
                let max_stocks = args
                    .get("max_stocks")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(10) as usize;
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
                let sectors = str_list("preferred_sectors");
                let preferred = str_list("preferred_symbols");
                let excluded = str_list("excluded_symbols");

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
                let parse_dec = |k: &str, default: Option<Decimal>| -> Option<Decimal> {
                    args.get(k)
                        .and_then(|v| v.as_str())
                        .and_then(|s| s.parse::<Decimal>().ok())
                        .or(default)
                };
                let tp = parse_dec("take_profit", Some(Decimal::from(500)));
                let sl = parse_dec("stop_loss", Some(Decimal::from(-100)));
                let trailing = parse_dec("trailing_stop", None);
                let store = AlertStore::new(self.engine.config().general.data_dir.clone());
                let mut rule = AlertRule::with_defaults(
                    symbol,
                    tp.unwrap_or_default(),
                    sl.unwrap_or_default(),
                );
                rule.trailing_stop_pct = trailing;
                store.set(rule).await;
                Ok(format!(
                    "Alert set for {}: TP {:?}, SL {:?}, trailing {:?}%",
                    symbol, tp, sl, trailing
                ))
            }
            "check_alerts" => {
                let store = AlertStore::new(self.engine.config().general.data_dir.clone());
                let p = self.engine.portfolio.refresh().await?;
                let hits = store.check(&p.positions).await;
                if hits.is_empty() {
                    return Ok("No alerts triggered.".into());
                }
                Ok(hits
                    .iter()
                    .map(|h| format!("[{:?}] {}", h.kind, h.message))
                    .collect::<Vec<_>>()
                    .join("\n"))
            }
            "get_news" => {
                let hours = args.get("hours").and_then(|v| v.as_u64()).unwrap_or(28) as u32;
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
                    let p = self.engine.portfolio.refresh().await?;
                    syms = p.positions.keys().cloned().collect();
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
            other => anyhow::bail!("Unknown tool: {}", other),
        }
    }
}

fn tool_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "analyze",
            "description": "Run a full investment analysis cycle and generate a report",
            "inputSchema": { "type": "object", "properties": { "format": { "type": "string", "enum": ["markdown", "json"], "default": "markdown" } } }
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
            "description": "Generate trading signals for portfolio or a specific symbol",
            "inputSchema": { "type": "object", "properties": { "symbol": { "type": "string" } } }
        }),
        json!({
            "name": "assess_risk",
            "description": "Assess portfolio risk with VaR, concentration and correlation",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "check_earnings",
            "description": "Check upcoming earnings for portfolio holdings",
            "inputSchema": { "type": "object", "properties": { "days": { "type": "integer", "default": 7 } } }
        }),
        json!({
            "name": "get_reports",
            "description": "List recent analysis reports",
            "inputSchema": { "type": "object", "properties": { "limit": { "type": "integer", "default": 10 } } }
        }),
        json!({
            "name": "sync_broker",
            "description": "Sync positions from the configured broker account",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "build_pie",
            "description": "Build a pie allocation from a risk profile, scoring market candidates. Returns suggested percentages summing to 100 for review before applying.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "risk_profile": { "type": "string", "enum": ["conservative", "moderate", "aggressive"] },
                    "max_stocks": { "type": "integer", "default": 10 },
                    "preferred_sectors": { "type": "array", "items": { "type": "string" } },
                    "preferred_symbols": { "type": "array", "items": { "type": "string" } },
                    "excluded_symbols": { "type": "array", "items": { "type": "string" } }
                },
                "required": ["risk_profile"]
            }
        }),
        json!({
            "name": "set_alert",
            "description": "Set boundary alerts for a position: take profit (default +500), stop loss (default -100), trailing stop %",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "symbol": { "type": "string" },
                    "take_profit": { "type": "string" },
                    "stop_loss": { "type": "string" },
                    "trailing_stop": { "type": "string" }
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
            "name": "get_news",
            "description": "Recent news (default last 28 hours) for portfolio or given symbols",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "hours": { "type": "integer", "default": 28 },
                    "symbols": { "type": "array", "items": { "type": "string" } }
                }
            }
        }),
    ]
}

fn format_report(report: &invest_core::Report) -> String {
    let mut md = String::new();
    md.push_str(&format!(
        "# Investment Report - {}\n\n**Run ID:** {}\n\n",
        report.generated_at.format("%Y-%m-%d %H:%M UTC"),
        report.id
    ));
    let ps = &report.portfolio_summary;
    md.push_str(&format!("## Portfolio\n- Total: ${:.2}\n- Cash: ${:.2}\n- Invested: ${:.2}\n- Unrealized P&L: ${:+.2}\n- Day Change: ${:+.2} ({:+.2}%)\n- Positions: {}\n\n", ps.total_value, ps.cash, ps.invested, ps.unrealized_pnl, ps.day_change, ps.day_change_pct, ps.positions_count));
    md.push_str(
        "### Top Holdings\n| Symbol | Value | Weight | P&L | P&L % |\n|---|---|---|---|---|\n",
    );
    for h in &ps.top_holdings {
        md.push_str(&format!(
            "| {} | ${:.2} | {:.1}% | ${:+.2} | {:+.2}% |\n",
            h.symbol, h.market_value, h.weight_pct, h.unrealized_pnl, h.unrealized_pnl_pct
        ));
    }
    md.push_str("\n## Signals\n| Symbol | Type | Source | Strength | Confidence | Rationale |\n|---|---|---|---|---|---|\n");
    for s in &report.signals {
        md.push_str(&format!(
            "| {} | {} | {} | {:.0}% | {:.0}% | {} |\n",
            s.symbol,
            s.signal_type,
            s.source,
            s.strength * rust_decimal::Decimal::from(100),
            s.confidence * rust_decimal::Decimal::from(100),
            s.rationale
        ));
    }
    let ra = &report.risk_assessment;
    md.push_str(&format!(
        "\n## Risk\n- Score: {:.1}/100\n- Max Position: {:.1}%\n- VaR 95% 1d: ${:.2}\n",
        ra.portfolio_risk_score, ra.max_position_risk, ra.var_95_1d
    ));
    if !report.decisions.is_empty() {
        md.push_str("\n## Decisions\n| Symbol | Action | Qty | Price | Priority | Rationale |\n|---|---|---|---|---|---|\n");
        for d in &report.decisions {
            md.push_str(&format!(
                "| {} | {} | {} | ${:.2} | {} | {} |\n",
                d.symbol, d.action, d.quantity, d.estimated_price, d.priority, d.rationale
            ));
        }
    }
    md
}
