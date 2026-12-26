//! Invest CLI - Command line interface for the investment engine

use anyhow::Result;
use clap::{Parser, Subcommand};
use invest_core::{
    default_config_path, money, money_signed, AlertRule, EarningsTracker, EngineConfig,
    InvestEngine,
};
use std::path::{Path, PathBuf};
use tracing::info;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

#[derive(Parser)]
#[command(name = "invest")]
#[command(
    about = "Portfolio overview, analysis and alerts on your own computer",
    long_about = "Portfolio overview, analysis and alerts on your own computer.\n\nWithout a command, Invest opens its page in your browser."
)]
#[command(version)]
struct Cli {
    /// Configuration file (default: config.yaml in the user profile)
    #[arg(short, long, global = true)]
    config: Option<PathBuf>,

    /// Folder for the portfolio, alerts, analyses and reports
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,

    /// Log level: error, warn, info, debug (default: from the settings)
    #[arg(long, global = true)]
    log_level: Option<String>,

    #[command(subcommand)]
    command: Option<Commands>,
}

#[derive(Subcommand)]
enum Commands {
    /// Run a full analysis cycle
    Analyze {
        #[arg(short, long, default_value = "markdown")]
        format: String,
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Quick health check
    Health,
    /// Show portfolio summary
    Portfolio {
        #[arg(short, long)]
        detail: bool,
    },
    /// Show market overview
    Market,
    /// Generate signals for portfolio
    Signals {
        #[arg(short, long)]
        symbol: Option<String>,
    },
    /// Show risk assessment
    Risk,
    /// Show upcoming earnings
    Earnings {
        #[arg(short, long, default_value = "7")]
        days: u32,
    },
    /// Check a trade idea against the limits (never sends an order)
    Trade {
        symbol: String,
        action: String,
        quantity: rust_decimal::Decimal,
    },
    /// Show configuration
    Config {
        #[arg(long)]
        effective: bool,
    },
    /// Load positions and cash from the broker accounts that are switched on
    Sync {
        /// Name of one account (default: all)
        account: Option<String>,
    },
    /// Ask GitHub whether a newer version exists (downloads nothing)
    Update,
    /// Show recent reports
    Reports {
        #[arg(short, long, default_value = "10")]
        limit: usize,
    },
    /// Build a pie allocation (a proposal; nothing is ordered)
    Pie {
        /// Risk profile: conservative, moderate, aggressive (default: from the settings)
        #[arg(short, long)]
        risk: Option<String>,
        /// Maximum number of positions (default: from the settings)
        #[arg(short, long)]
        max_stocks: Option<usize>,
        /// Preferred sectors (comma separated)
        #[arg(short, long, value_delimiter = ',')]
        sectors: Vec<String>,
        /// Symbols to exclude (comma separated)
        #[arg(short, long, value_delimiter = ',')]
        exclude: Vec<String>,
        /// Save the plan as JSON in the data directory
        #[arg(long)]
        save: bool,
    },
    /// Manage boundary alerts (take profit / stop loss / trailing stop)
    Alerts {
        /// Action: list, set, check, remove
        #[arg(default_value = "check")]
        action: String,
        /// Symbol (required for set/remove)
        symbol: Option<String>,
        /// Take profit in the portfolio currency (default: from the settings)
        #[arg(long)]
        tp: Option<rust_decimal::Decimal>,
        /// Stop loss, a negative amount (default: from the settings)
        #[arg(long, allow_hyphen_values = true)]
        sl: Option<rust_decimal::Decimal>,
        /// Trailing stop percentage
        #[arg(long)]
        trailing: Option<rust_decimal::Decimal>,
    },
    /// Recent news for portfolio or given symbols
    News {
        /// How many past hours (default: from the settings)
        #[arg(long)]
        hours: Option<u32>,
        /// Symbols (default: holdings and followed symbols)
        #[arg(short, long, value_delimiter = ',')]
        symbols: Vec<String>,
    },
    /// Create config, directories and API keys in the user profile (outside the project)
    Init {
        /// Overwrite an existing configuration
        #[arg(long)]
        force: bool,
    },
    /// Start the page with the overview, settings and reports
    Serve {
        /// Address to listen on (default: 127.0.0.1 and the first free port from 8765)
        #[arg(long)]
        bind: Option<String>,
        /// Do not open the browser
        #[arg(long)]
        no_open: bool,
        /// Disable the API token check (loopback bind only)
        #[arg(long)]
        no_auth: bool,
    },
    /// Run analysis repeatedly on a schedule (Ctrl-C to stop)
    Daemon {
        /// Minutes between runs
        #[arg(long, default_value = "360")]
        interval_minutes: u64,
        /// Stop after N runs (default: run forever)
        #[arg(long)]
        max_runs: Option<u32>,
        /// Run exactly once (equivalent to --max-runs 1)
        #[arg(long)]
        once: bool,
        /// Check boundary alerts after each run
        #[arg(long, default_value = "true")]
        check_alerts: bool,
    },
}

#[tokio::main]
async fn main() {
    let cli = Cli::parse();
    // Started by a double click: the window would vanish with the message.
    let double_click = cfg!(windows) && std::env::args_os().len() == 1;
    if let Err(e) = run(cli).await {
        eprintln!("Error: {e:#}");
        if double_click {
            eprintln!("Press Enter to close this window.");
            let _ = std::io::stdin().read_line(&mut String::new());
        }
        std::process::exit(1);
    }
}

async fn run(cli: Cli) -> Result<()> {
    let config_path = cli.config.clone().unwrap_or_else(default_config_path);
    let command = match cli.command {
        Some(command) => command,
        None => {
            if !config_path.exists() {
                run_init(&config_path, false)?;
            }
            Commands::Serve {
                bind: None,
                no_open: false,
                no_auth: false,
            }
        }
    };
    if let Commands::Init { force } = &command {
        return run_init(&config_path, *force);
    }

    let mut config = EngineConfig::load_or_default(&config_path)?;
    if let Some(dir) = &cli.data_dir {
        config.use_data_dir(dir.clone());
    }

    let level = cli
        .log_level
        .as_deref()
        .unwrap_or(&config.general.log_level);
    let log_level: tracing::Level = level
        .parse()
        .map_err(|_| anyhow::anyhow!("unknown log level '{level}'"))?;
    // Logs go to stderr, so `invest analyze -f json > file` stays valid JSON.
    tracing_subscriber::registry()
        .with(tracing_subscriber::EnvFilter::new(format!(
            "invest={log_level},invest_core={log_level},invest_webui={log_level}"
        )))
        .with(
            tracing_subscriber::fmt::layer()
                .with_target(false)
                .with_writer(std::io::stderr),
        )
        .init();

    config.validate()?;

    let engine = InvestEngine::new(config).await?;

    let cur = engine.config().portfolio.base_currency.clone();

    match command {
        Commands::Analyze { format, output } => {
            info!("Running analysis cycle...");
            let result = engine.run_analysis().await?;

            let output_str = match format.as_str() {
                "json" => serde_json::to_string_pretty(&result)?,
                "markdown" | "md" => invest_core::ReportGenerator::render_markdown(&result.report),
                _ => return Err(anyhow::anyhow!("Unknown format: {}", format)),
            };

            if let Some(path) = output {
                tokio::fs::write(&path, &output_str).await?;
                info!("Report saved to {}", path.display());
            } else {
                println!("{}", output_str);
            }
        }

        Commands::Health => {
            info!("Running health check...");
            let health = engine.health_check().await?;
            println!("Portfolio Value: {}", money(health.portfolio_value, &cur));
            println!("Positions: {}", health.positions_count);
            println!(
                "Last Update: {}",
                health.last_update.format("%Y-%m-%d %H:%M:%S UTC")
            );
            println!("Market Data Fresh: {}", health.market_data_fresh);
            println!(
                "Connectivity: {}",
                if health.connectivity_ok {
                    "OK"
                } else {
                    "FAILED"
                }
            );
        }

        Commands::Portfolio { detail } => {
            let portfolio = engine.portfolio.refresh().await?;
            println!("Total Value: {}", money(portfolio.total_value, &cur));
            println!("Cash: {}", money(portfolio.cash, &cur));
            println!("Invested: {}", money(portfolio.invested, &cur));
            println!(
                "Unrealized P&L: {}",
                money_signed(portfolio.unrealized_pnl, &cur)
            );
            println!(
                "Day Change: {} ({:+.2}%)",
                money_signed(portfolio.day_change, &cur),
                portfolio.day_change_pct
            );
            println!("Positions: {}", portfolio.positions.len());

            if detail {
                println!("\nPositions:");
                for (symbol, pos) in &portfolio.positions {
                    println!(
                        "  {}: {} shares @ {} = {} ({:+.2}%)",
                        symbol,
                        pos.quantity,
                        money(pos.current_price, &pos.currency),
                        money(pos.market_value, &cur),
                        pos.unrealized_pnl_pct
                    );
                }
            }
        }

        Commands::Market => {
            let portfolio = engine.portfolio.refresh().await?;
            let market = engine.market_data.fetch_snapshot(&portfolio).await?;

            println!(
                "Market Snapshot ({}):",
                market.timestamp.format("%Y-%m-%d %H:%M:%S UTC")
            );
            if let Some(spy) = market.indices.get("SPY") {
                println!("  SPY: {:+.2}%", spy.change_pct);
            }
            if let Some(qqq) = market.indices.get("QQQ") {
                println!("  QQQ: {:+.2}%", qqq.change_pct);
            }
            if let Some(vix) = market.vix {
                println!("  VIX: {:.2}", vix);
            }
            println!(
                "  Breadth: {} advancing / {} declining",
                market.market_breadth.advancing, market.market_breadth.declining
            );
        }

        Commands::Signals { symbol } => {
            let portfolio = engine.portfolio.refresh().await?;
            let market = engine.market_data.fetch_snapshot(&portfolio).await?;
            let signals = engine.signal_engine.generate(&portfolio, &market).await?;

            let filtered: Vec<_> = if let Some(sym) = symbol {
                signals.into_iter().filter(|s| s.symbol == sym).collect()
            } else {
                signals
            };

            if filtered.is_empty() {
                println!("No signals generated.");
            } else {
                for signal in filtered {
                    println!(
                        "{} | {:?} | {:?} | Strength: {:.0}% | Confidence: {:.0}% | {}",
                        signal.symbol,
                        signal.signal_type,
                        signal.source,
                        signal.strength * rust_decimal::Decimal::from(100),
                        signal.confidence * rust_decimal::Decimal::from(100),
                        signal.rationale
                    );
                }
            }
        }

        Commands::Risk => {
            let portfolio = engine.portfolio.refresh().await?;
            let market = engine.market_data.fetch_snapshot(&portfolio).await?;
            let signals = engine.signal_engine.generate(&portfolio, &market).await?;
            let risk = engine.risk_manager.assess(&portfolio, &signals).await?;

            println!("Portfolio Risk Score: {:.1}/100", risk.portfolio_risk_score);
            println!("Largest Position: {:.1}%", risk.max_position_risk);
            println!(
                "VaR 95% 1d (rough, assumes 15% yearly volatility): {}",
                money(risk.var_95_1d, &cur)
            );

            if !risk.violations.is_empty() {
                println!("\nViolations:");
                for v in &risk.violations {
                    println!("  [{:?}] {}", v.severity, v.message);
                }
            }
        }

        Commands::Earnings { days } => {
            let portfolio = engine.portfolio.refresh().await?;
            let earnings = engine
                .earnings_tracker
                .check_upcoming(&portfolio, days)
                .await?;

            if earnings.is_empty() {
                println!("{}", EarningsTracker::UNAVAILABLE);
            } else {
                println!("Upcoming Earnings ({} days):", days);
                for e in earnings {
                    println!(
                        "  {} ({}) - {} | Est: {:?} | Prev: {:?}",
                        e.symbol,
                        e.name,
                        e.date.format("%Y-%m-%d"),
                        e.estimate,
                        e.previous
                    );
                }
            }
        }

        Commands::Trade {
            symbol,
            action,
            quantity,
        } => {
            let action = match action.to_lowercase().as_str() {
                "buy" => invest_core::TradeAction::Buy,
                "sell" => invest_core::TradeAction::Sell,
                other => anyhow::bail!("Unknown action '{other}'. Use buy or sell."),
            };
            if quantity <= rust_decimal::Decimal::ZERO {
                anyhow::bail!("The quantity must be greater than zero.");
            }
            engine.portfolio.refresh().await?;
            let quote = engine.market_data.get_quote(&symbol).await?;
            let price_currency = quote.currency.clone().unwrap_or_else(|| cur.clone());
            println!(
                "{action} {quantity} {symbol} @ {}",
                money(quote.price, &price_currency)
            );
            let check = engine
                .risk_manager
                .check_pre_trade(&symbol, action, quantity, quote.price)
                .await?;
            if check.passed {
                println!("Within your limits.");
            } else {
                println!("Outside your limits:");
            }
            for w in check.warnings {
                println!("  {w}");
            }
            println!("Nothing was ordered: Invest only checks. Place orders in your broker's app.");
        }

        Commands::Config { effective } => {
            if effective {
                let mut shown = serde_json::to_value(engine.config())?;
                invest_core::settings::mask_secrets(&mut shown);
                println!("{}", serde_yaml::to_string(&shown)?);
            } else {
                println!("Config file: {}", config_path.display());
                println!(
                    "Data folder: {}",
                    engine.config().general.data_dir.display()
                );
            }
        }

        Commands::Sync { account } => {
            let results = engine.sync_accounts(account.as_deref()).await?;
            for r in &results {
                match &r.error {
                    Some(e) => println!("{}: failed - {e}", r.account),
                    None => println!(
                        "{}: {} positions, cash {}",
                        r.account,
                        r.positions,
                        money(r.cash, &r.currency)
                    ),
                }
            }
            if results.iter().all(|r| r.error.is_some()) {
                anyhow::bail!("nothing was synced; the stored portfolio was not changed");
            }
        }

        Commands::Update => {
            let r = invest_webui::update::check().await;
            let text = |key: &str| r[key].as_str().unwrap_or("").to_string();
            if r["checked"] != true {
                anyhow::bail!("the check failed: {}", text("error"));
            } else if r["no_release"] == true {
                println!(
                    "You have {}. No release has been published yet.",
                    text("current")
                );
            } else if r["update_available"] == true {
                let link = r["download"]
                    .as_str()
                    .map_or_else(|| text("url"), String::from);
                println!(
                    "Version {} is available (you have {}).",
                    text("latest"),
                    text("current")
                );
                println!("Download: {link}");
            } else {
                println!("You have the latest version ({}).", text("current"));
            }
        }

        Commands::Reports { limit } => {
            let reports = engine.storage.get_recent_runs(limit).await?;
            if reports.is_empty() {
                println!("No reports found.");
            }
            for run in reports {
                println!(
                    "{} | {} | {}",
                    run.id,
                    run.started_at.format("%Y-%m-%d %H:%M"),
                    run.completed_at.format("%H:%M:%S")
                );
            }
        }

        Commands::Pie {
            risk,
            max_stocks,
            sectors,
            exclude,
            save,
        } => {
            let defaults = &engine.config().pie_builder;
            let risk = risk.unwrap_or_else(|| defaults.default_risk_profile.clone());
            let max_stocks = max_stocks.unwrap_or(defaults.max_stocks);
            let sectors = if sectors.is_empty() {
                defaults.preferred_sectors.clone()
            } else {
                sectors
            };
            let mut exclude = exclude;
            exclude.extend(defaults.excluded_symbols.iter().cloned());
            println!(
                "Scanning market for {} stocks (risk: {})...",
                max_stocks, risk
            );
            let plan = engine
                .build_pie(&risk, max_stocks, &sectors, &[], &exclude)
                .await?;

            println!(
                "\nProposed allocation ({} positions, total {:.1}%):",
                plan.slices.len(),
                plan.total_pct
            );
            println!(
                "{:<8} {:>8} {:>10} {:>12}",
                "Symbol", "Score", "Price", "Allocation"
            );
            for s in &plan.slices {
                println!(
                    "{:<8} {:>8.1} {:>10.2} {:>11.1}%",
                    s.symbol, s.score, s.price, s.allocation_pct
                );
            }
            for n in &plan.notes {
                println!("\n  {}", n);
            }
            if save {
                let path = plan.save(&engine.config().general.data_dir)?;
                println!("\nSaved: {}", path.display());
            }
        }

        Commands::Alerts {
            action,
            symbol,
            tp,
            sl,
            trailing,
        } => {
            let store = engine.alert_store();
            match action.as_str() {
                "list" => {
                    let rules = store.list().await;
                    if rules.is_empty() {
                        println!("No alert rules. Use: invest alerts set AAPL --tp 500 --sl -100");
                    }
                    for r in rules {
                        let amount = |v: Option<rust_decimal::Decimal>| {
                            v.map(|d| d.to_string()).unwrap_or_else(|| "off".into())
                        };
                        let trailing = r
                            .trailing_stop_pct
                            .map(|t| format!("{t}%"))
                            .unwrap_or_else(|| "off".into());
                        println!(
                            "{} | TP: {} | SL: {} | Trailing: {} | enabled: {}",
                            r.symbol,
                            amount(r.take_profit),
                            amount(r.stop_loss),
                            trailing,
                            r.enabled
                        );
                    }
                }
                "set" => {
                    let sym = symbol.ok_or_else(|| anyhow::anyhow!("Symbol required"))?;
                    let mut rule = AlertRule::from_config(&sym, engine.config());
                    rule.take_profit = tp.or(rule.take_profit);
                    rule.stop_loss = sl.or(rule.stop_loss);
                    rule.trailing_stop_pct = trailing.or(rule.trailing_stop_pct);
                    let amount = |v: Option<rust_decimal::Decimal>| {
                        v.map_or_else(|| "off".into(), |v| money(v, &cur))
                    };
                    println!(
                        "Alert for {}: take profit {}, stop loss {}, trailing {}",
                        sym,
                        amount(rule.take_profit),
                        amount(rule.stop_loss),
                        rule.trailing_stop_pct
                            .map_or_else(|| "off".into(), |t| format!("{t}%"))
                    );
                    store.set(rule).await?;
                }
                "remove" => {
                    let sym = symbol.ok_or_else(|| anyhow::anyhow!("Symbol required"))?;
                    println!("Removed: {}", store.remove(&sym).await?);
                }
                "check" => {
                    let portfolio = engine.portfolio.refresh().await?;
                    let hits = store.check(&portfolio.positions).await;
                    if hits.is_empty() {
                        println!("No alerts triggered.");
                    }
                    for h in hits {
                        println!("[{}] {}", h.kind, h.message);
                    }
                }
                other => anyhow::bail!("Unknown action '{other}'. Use list, set, check or remove."),
            }
        }

        Commands::News { hours, symbols } => {
            let hours = hours
                .unwrap_or(engine.config().news.lookahead_hours)
                .clamp(1, 720);
            let syms = if symbols.is_empty() {
                engine.news_symbols().await?
            } else {
                symbols
            };
            if syms.is_empty() {
                println!("No symbols: pass --symbols or add positions first.");
            } else {
                let items = engine.get_news(&syms, hours).await?;
                if items.is_empty() {
                    println!("No news in the last {} hours.", hours);
                }
                for it in items {
                    println!(
                        "[{}] {} - {} ({})",
                        it.symbol,
                        it.published_at.format("%m-%d %H:%M"),
                        it.title,
                        it.publisher
                    );
                    if !it.link.is_empty() {
                        println!("    {}", it.link);
                    }
                }
            }
        }

        Commands::Serve {
            bind,
            no_open,
            no_auth,
        } => {
            invest_webui::serve(
                std::sync::Arc::new(engine),
                invest_webui::ServeOptions {
                    bind,
                    no_auth,
                    config_path,
                    data_dir: cli.data_dir,
                    open: !no_open,
                },
            )
            .await?;
        }

        Commands::Daemon {
            interval_minutes,
            max_runs,
            once,
            check_alerts,
        } => {
            let max = if once { Some(1) } else { max_runs };
            let store = engine.alert_store();
            let mut count: u32 = 0;

            loop {
                info!("Daemon run {}", count + 1);
                match engine.run_analysis().await {
                    Ok(result) => {
                        println!(
                            "Run {} complete: portfolio {} | signals {} | decisions {}",
                            result.run_id,
                            money(result.report.portfolio_summary.total_value, &cur),
                            result.signals.len(),
                            result.decisions.len()
                        );
                        if check_alerts {
                            let portfolio = engine.portfolio.refresh().await?;
                            for hit in store.check(&portfolio.positions).await {
                                println!("  [ALERT][{}] {}", hit.kind, hit.message);
                            }
                        }
                    }
                    Err(e) => println!("Run failed: {}", e),
                }

                count += 1;
                if let Some(m) = max {
                    if count >= m {
                        break;
                    }
                }

                println!(
                    "Next run in {} minutes (Ctrl-C to stop)...",
                    interval_minutes
                );
                tokio::select! {
                    _ = tokio::time::sleep(std::time::Duration::from_secs(interval_minutes * 60)) => {}
                    _ = tokio::signal::ctrl_c() => {
                        println!("Daemon stopped.");
                        break;
                    }
                }
            }
        }

        Commands::Init { .. } => unreachable!("init handled before engine creation"),
    }

    Ok(())
}

/// Create the settings file and the access keys next to it.
fn run_init(config_file: &Path, force: bool) -> Result<()> {
    if config_file.exists() && !force {
        println!("Settings already exist: {}", config_file.display());
    } else {
        if config_file.exists() {
            let backup = config_file.with_extension("yaml.bak");
            std::fs::copy(config_file, &backup)?;
            println!("Previous settings kept in {}", backup.display());
        }
        let text = include_str!("../../../config.example.yaml");
        invest_core::write_atomic(config_file, text, true)?;
        println!("Settings: {}", config_file.display());
    }
    invest_webui::state::ensure_api_key(config_file)?;
    println!(
        "Access keys: {}",
        config_file.with_file_name("internal_keys.json").display()
    );
    println!("Next: run `invest` to open the page in your browser.");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_line_is_consistent() {
        use clap::CommandFactory;
        Cli::command().debug_assert();
        assert!(Cli::parse_from(["invest"]).command.is_none());
    }

    #[test]
    fn init_keeps_existing_settings_unless_forced() {
        let dir =
            std::env::temp_dir().join(format!("invest-init-{}", invest_webui::state::random_key()));
        let file = dir.join("config.yaml");
        run_init(&file, false).unwrap();
        EngineConfig::load(&file).unwrap().validate().unwrap();
        std::fs::write(&file, "portfolio: {base_currency: CZK}\n").unwrap();
        run_init(&file, false).unwrap();
        assert!(std::fs::read_to_string(&file).unwrap().contains("CZK"));
        run_init(&file, true).unwrap();
        assert!(std::fs::read_to_string(dir.join("config.yaml.bak"))
            .unwrap()
            .contains("CZK"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
