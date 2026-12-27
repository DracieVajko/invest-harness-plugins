//! JSON API behind the WebUI.

use std::path::{Path, PathBuf};

use axum::{
    extract::{Path as UrlPath, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use chrono::Utc;
use invest_core::{write_atomic, AlertRule, InvestEngine};
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::state::AppState;
use crate::update;
use invest_core::settings;

/// One API failure rendered as `{"error": "..."}`.
pub struct ApiError(StatusCode, String);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

type ApiResult = Result<Response, ApiError>;

fn ok<T: serde::Serialize>(value: T) -> ApiResult {
    Ok(Json(value).into_response())
}

fn engine_err(error: impl std::fmt::Display) -> ApiError {
    ApiError(StatusCode::BAD_GATEWAY, error.to_string())
}

fn bad_request(message: impl Into<String>) -> ApiError {
    ApiError(StatusCode::BAD_REQUEST, message.into())
}

/// Routes mounted under `/api`.
pub fn router(_state: AppState) -> Router<AppState> {
    Router::new()
        .route("/meta", get(meta))
        .route("/health", get(health))
        .route("/update", get(update_check).post(update_install))
        .route("/overview", get(overview))
        .route("/portfolio", get(portfolio))
        .route("/market", get(market))
        .route("/signals", get(signals))
        .route("/risk", get(risk))
        .route("/news", get(news))
        .route("/alerts", get(alerts_list).post(alerts_set))
        .route("/alerts/{symbol}", delete(alerts_remove))
        .route("/reports", get(reports))
        .route("/reports/{id}", get(report))
        .route("/brokers", get(brokers))
        .route("/sync", post(sync))
        .route("/analyze", post(analyze))
        .route("/config", get(config).put(config_save))
        .route("/schedule", get(schedule).put(schedule_save))
        .route("/training", get(training_stats))
        .route("/training/export", get(training_export))
        .route("/training/merge", post(training_merge))
        .route("/tax", get(tax_harvest))
}

/* ------------------------------------------------------------------ meta --- */

async fn meta() -> ApiResult {
    ok(json!({
        "name": "Invest WebUI",
        "version": env!("CARGO_PKG_VERSION"),
        "engine": "invest-core",
        "github": update::REPOSITORY_URL,
        "releases": update::releases_page(),
    }))
}

async fn health() -> ApiResult {
    ok(json!({ "ok": true, "time": Utc::now() }))
}

/// Compare the local version with the latest GitHub release.
async fn update_check() -> ApiResult {
    ok(update::check().await)
}

/// Install the latest release; it runs after the next start.
async fn update_install() -> ApiResult {
    ok(match update::install().await {
        Ok(version) => json!({ "installed": version }),
        Err(error) => json!({ "error": format!("{error:#}") }),
    })
}

/* -------------------------------------------------------------- overview --- */

async fn overview(State(state): State<AppState>) -> ApiResult {
    let health = state.engine().health_check().await.map_err(engine_err)?;
    let portfolio = state
        .engine()
        .portfolio
        .refresh()
        .await
        .map_err(engine_err)?;
    let store = state.engine().alert_store();
    let hits = store.check(&portfolio.positions).await;
    let alerts = store.list().await;
    let runs = state
        .engine()
        .storage
        .get_recent_runs(10)
        .await
        .unwrap_or_default();
    let run_list: Vec<Value> = runs
        .iter()
        .filter_map(|run| {
            let report: Value = serde_json::from_str(&run.report_json).ok()?;
            Some(json!({
                "id": run.id,
                "at": report.get("generated_at"),
                "total_value": report.pointer("/portfolio_summary/total_value"),
                "risk_score": report.pointer("/risk_assessment/portfolio_risk_score"),
                "currency": report.pointer("/portfolio_summary/base_currency"),
            }))
        })
        .collect();
    let schedule = {
        let ui = state.ui.lock().await;
        json!({
            "enabled": ui.schedule.enabled,
            "interval_minutes": ui.schedule.interval_minutes,
            "running": ui.running,
            "next_run_at": ui.next_run_at,
            "last_run_at": ui.last_run_at,
            "last_run_ok": ui.last_run_ok,
            "last_run_error": ui.last_run_error,
        })
    };
    ok(json!({
        "health": health,
        "portfolio": portfolio,
        "alerts": alerts,
        "alert_hits": hits,
        "defaults": {
            "take_profit": state.engine().config.alerts.default_take_profit,
            "stop_loss": state.engine().config.alerts.default_stop_loss,
            "trailing_stop_pct": state.engine().config.risk.trailing_stop_pct,
        },
        "paper_trading": state.engine().config.trading.paper_trading,
        "runs": run_list,
        "schedule": schedule,
        "brokers": state.engine().broker_manager.names(),
        "usable_brokers": state.engine().broker_manager.enabled_names(),
    }))
}

async fn portfolio(State(state): State<AppState>) -> ApiResult {
    ok(state
        .engine()
        .portfolio
        .refresh()
        .await
        .map_err(engine_err)?)
}

async fn market(State(state): State<AppState>) -> ApiResult {
    let p = state
        .engine()
        .portfolio
        .refresh()
        .await
        .map_err(engine_err)?;
    ok(state
        .engine()
        .market_data
        .fetch_snapshot(&p)
        .await
        .map_err(engine_err)?)
}

async fn signals(State(state): State<AppState>) -> ApiResult {
    let p = state
        .engine()
        .portfolio
        .refresh()
        .await
        .map_err(engine_err)?;
    let m = state
        .engine()
        .market_data
        .fetch_snapshot(&p)
        .await
        .map_err(engine_err)?;
    ok(state
        .engine()
        .signal_engine
        .generate(&p, &m)
        .await
        .map_err(engine_err)?)
}

async fn risk(State(state): State<AppState>) -> ApiResult {
    let p = state
        .engine()
        .portfolio
        .refresh()
        .await
        .map_err(engine_err)?;
    let m = state
        .engine()
        .market_data
        .fetch_snapshot(&p)
        .await
        .map_err(engine_err)?;
    let sigs = state
        .engine()
        .signal_engine
        .generate(&p, &m)
        .await
        .map_err(engine_err)?;
    ok(state
        .engine()
        .risk_manager
        .assess(&p, &sigs)
        .await
        .map_err(engine_err)?)
}

#[derive(Deserialize)]
struct NewsQuery {
    hours: Option<u32>,
    symbols: Option<String>,
}

async fn news(State(state): State<AppState>, Query(q): Query<NewsQuery>) -> ApiResult {
    let symbols: Vec<String> = match q.symbols {
        Some(list) => list
            .split(',')
            .map(|s| s.trim().to_uppercase())
            .filter(|s| !s.is_empty())
            .collect(),
        None => state.engine().news_symbols().await.map_err(engine_err)?,
    };
    let hours = q
        .hours
        .unwrap_or(state.engine().config.news.lookahead_hours)
        .clamp(1, 720);
    ok(state
        .engine()
        .get_news(&symbols, hours)
        .await
        .map_err(engine_err)?)
}

/* ----------------------------------------------------------------- alerts --- */

async fn alerts_list(State(state): State<AppState>) -> ApiResult {
    ok(state.engine().alert_store().list().await)
}

#[derive(Deserialize)]
struct AlertBody {
    symbol: String,
    take_profit: Option<f64>,
    stop_loss: Option<f64>,
    trailing_stop_pct: Option<f64>,
    enabled: Option<bool>,
    note: Option<String>,
}

async fn alerts_set(State(state): State<AppState>, Json(body): Json<AlertBody>) -> ApiResult {
    let typed = body.symbol.trim();
    if typed.is_empty() || typed.len() > 32 || typed.chars().any(char::is_whitespace) {
        return Err(bad_request("symbol is required, for example AAPL"));
    }
    // Trading 212 tickers such as SAPd_EQ depend on upper and lower case.
    let symbol = if typed.ends_with("_EQ") {
        typed.to_string()
    } else {
        typed.to_uppercase()
    };
    let amount = |v: Option<f64>| v.and_then(|v| Decimal::try_from(v).ok());
    let rule = AlertRule {
        symbol: symbol.clone(),
        take_profit: amount(body.take_profit),
        stop_loss: amount(body.stop_loss),
        trailing_stop_pct: amount(body.trailing_stop_pct).filter(|v| *v > Decimal::ZERO),
        enabled: body.enabled.unwrap_or(true),
        peak_pnl: None,
        note: body.note,
    };
    if rule.take_profit.is_none() && rule.stop_loss.is_none() && rule.trailing_stop_pct.is_none() {
        return Err(bad_request("set at least one limit"));
    }
    if rule.stop_loss.is_some_and(|v| v > Decimal::ZERO) {
        return Err(bad_request("stop_loss is a loss, so it must be negative"));
    }
    let engine = state.engine();
    engine.alert_store().set(rule).await.map_err(engine_err)?;
    ok(json!({ "ok": true, "symbol": symbol }))
}

async fn alerts_remove(
    State(state): State<AppState>,
    UrlPath(symbol): UrlPath<String>,
) -> ApiResult {
    let engine = state.engine();
    let removed = engine
        .alert_store()
        .remove(&symbol)
        .await
        .map_err(engine_err)?;
    ok(json!({ "ok": removed, "symbol": symbol }))
}

/* ---------------------------------------------------------------- reports --- */

#[derive(Deserialize)]
struct LimitQuery {
    limit: Option<usize>,
}

async fn reports(State(state): State<AppState>, Query(q): Query<LimitQuery>) -> ApiResult {
    let runs = state
        .engine()
        .storage
        .get_recent_runs(q.limit.unwrap_or(10).clamp(1, 200))
        .await
        .map_err(engine_err)?;
    let list: Vec<Value> = runs
        .iter()
        .map(|run| {
            let report: Value = serde_json::from_str(&run.report_json).unwrap_or_default();
            json!({
                "id": run.id,
                "generated_at": report.get("generated_at"),
                "total_value": report.pointer("/portfolio_summary/total_value"),
                "risk_score": report.pointer("/risk_assessment/portfolio_risk_score"),
                "currency": report.pointer("/portfolio_summary/base_currency"),
                "positions": report.pointer("/portfolio_summary/positions_count"),
            })
        })
        .collect();
    ok(list)
}

async fn report(State(state): State<AppState>, UrlPath(id): UrlPath<String>) -> ApiResult {
    let runs = state
        .engine()
        .storage
        .get_recent_runs(200)
        .await
        .map_err(engine_err)?;
    match runs.into_iter().find(|run| run.id == id) {
        Some(run) => ok(json!({
            "id": run.id,
            "started_at": run.started_at,
            "completed_at": run.completed_at,
            "report": serde_json::from_str::<Value>(&run.report_json).unwrap_or_default(),
        })),
        None => Err(ApiError(
            StatusCode::NOT_FOUND,
            format!("report {id} not found"),
        )),
    }
}

/* ------------------------------------------------------------------ tax --- */

#[derive(Deserialize)]
struct TaxQuery {
    realized_gains: Option<f64>,
    realized_losses: Option<f64>,
    exemption: Option<f64>,
    tax_rate: Option<f64>,
    other_taxable_income: Option<f64>,
    health_rate: Option<f64>,
    year: Option<i32>,
    as_of: Option<String>,
}

/// Slovak capital-gains estimate + tax-loss harvesting plan from the live portfolio.
async fn tax_harvest(State(state): State<AppState>, Query(q): Query<TaxQuery>) -> ApiResult {
    let defaults = invest_core::tax::TaxArgs::default();
    let args = invest_core::tax::TaxArgs {
        realized_gains: q.realized_gains.unwrap_or(defaults.realized_gains),
        realized_losses: q.realized_losses.unwrap_or(defaults.realized_losses),
        exemption: q.exemption.unwrap_or(defaults.exemption),
        tax_rate: q.tax_rate.or(defaults.tax_rate),
        other_taxable_income: q
            .other_taxable_income
            .unwrap_or(defaults.other_taxable_income),
        health_rate: q.health_rate.unwrap_or(defaults.health_rate),
        year: q.year,
        as_of: q.as_of,
    };
    let plan = state.engine().tax_plan(&args).await.map_err(engine_err)?;
    let markdown = invest_core::tax::render_markdown(&plan);
    ok(json!({ "plan": plan, "markdown": markdown }))
}

/* ---------------------------------------------------------------- brokers --- */

async fn brokers(State(state): State<AppState>) -> ApiResult {
    ok(json!({ "brokers": state.engine().broker_manager.names() }))
}

#[derive(Deserialize)]
struct SyncBody {
    broker: Option<String>,
}

async fn sync(State(state): State<AppState>, Json(body): Json<SyncBody>) -> ApiResult {
    let only = body.broker.as_deref().filter(|name| *name != "all");
    let results = state.engine().sync_accounts(only).await;
    ok(json!({ "results": results.map_err(|e| bad_request(e.to_string()))? }))
}

/* ---------------------------------------------------------------- analyze --- */

async fn analyze(State(state): State<AppState>) -> ApiResult {
    match crate::run_analysis(&state).await {
        None => Err(ApiError(
            StatusCode::CONFLICT,
            "an analysis is already running".into(),
        )),
        Some(result) => {
            let result = result.map_err(engine_err)?;
            ok(json!({ "run_id": result.run_id, "report": result.report }))
        }
    }
}

/* ----------------------------------------------------------------- config --- */

/// Names of settings that an environment variable overrides.
fn environment_overrides() -> Vec<String> {
    let mut names: Vec<String> = std::env::vars_os()
        .filter_map(|(name, _)| name.into_string().ok())
        .filter_map(|name| name.strip_prefix("INVEST__").map(str::to_lowercase))
        .map(|name| name.replace("__", "."))
        .collect();
    names.sort();
    names
}

async fn config(State(state): State<AppState>) -> ApiResult {
    let mut answer =
        settings::read(&state.config_path).map_err(|e| bad_request(format!("{e:#}")))?;
    answer["environment"] = environment_overrides().into();
    ok(answer)
}

#[derive(Deserialize)]
struct ConfigBody {
    /// Only the settings that changed.
    config: Value,
    /// Must be true to switch paper trading off or let an account send orders.
    #[serde(default)]
    confirm_live: bool,
}

async fn config_save(State(state): State<AppState>, Json(body): Json<ConfigBody>) -> ApiResult {
    let _guard = state.saving.lock().await;
    let bad = |e: anyhow::Error| bad_request(format!("{e:#}"));
    let ready =
        settings::prepare(&state.config_path, body.config, body.confirm_live).map_err(|e| {
            match e.downcast_ref::<settings::NeedsConfirmation>() {
                Some(reason) => ApiError(StatusCode::CONFLICT, reason.to_string()),
                None => bad(e),
            }
        })?;

    // Start an engine with the new settings first: a file it cannot use is
    // never written.
    let mut config = ready.config;
    if let Some(dir) = &state.data_dir {
        config.use_data_dir(dir.clone());
    }
    let engine = InvestEngine::new(config).await.map_err(bad)?;
    write_atomic(&state.config_path, &ready.yaml, true).map_err(engine_err)?;
    state.replace_engine(engine);

    ok(json!({ "ok": true, "config": ready.shown, "path": state.config_path }))
}

/* --------------------------------------------------------------- schedule --- */

async fn schedule(State(state): State<AppState>) -> ApiResult {
    let ui = state.ui.lock().await;
    ok(json!({
        "schedule": ui.schedule,
        "running": ui.running,
        "next_run_at": ui.next_run_at,
        "last_run_at": ui.last_run_at,
        "last_run_ok": ui.last_run_ok,
        "last_run_error": ui.last_run_error,
    }))
}

async fn schedule_save(
    State(state): State<AppState>,
    Json(incoming): Json<crate::state::ScheduleSettings>,
) -> ApiResult {
    let data_dir = state.engine().config.general.data_dir.clone();
    let snapshot = {
        let mut ui = state.ui.lock().await;
        ui.schedule = incoming;
        ui.schedule.interval_minutes = ui.schedule.interval_minutes.clamp(1, 1440);
        let run_now = ui.schedule.run_on_start;
        ui.next_run_at = ui.plan_next(Utc::now(), run_now);
        ui.persist(&data_dir);
        json!({
            "schedule": ui.schedule,
            "next_run_at": ui.next_run_at,
            "running": ui.running,
            "last_run_at": ui.last_run_at,
            "last_run_ok": ui.last_run_ok,
            "last_run_error": ui.last_run_error,
        })
    };
    ok(snapshot)
}

/* --------------------------------------------------------------- training --- */

fn training_path(data_dir: &Path) -> PathBuf {
    data_dir.join("training").join("merged.jsonl")
}

fn read_training(path: &Path) -> Vec<Value> {
    std::fs::read_to_string(path)
        .map(|text| {
            text.lines()
                .filter(|line| !line.trim().is_empty())
                .filter_map(|line| serde_json::from_str::<Value>(line).ok())
                .collect()
        })
        .unwrap_or_default()
}

async fn training_stats(State(state): State<AppState>) -> ApiResult {
    let data_dir = &state.engine().config.general.data_dir.clone();
    let runs = state
        .engine()
        .storage
        .get_recent_runs(200)
        .await
        .unwrap_or_default();
    let merged = read_training(&training_path(data_dir));
    ok(json!({
        "runs": runs.len(),
        "merged_records": merged.len(),
        "export_url": "/api/training/export",
        "merge_endpoint": "POST /api/training/merge",
        "path": training_path(data_dir),
    }))
}

async fn training_export(State(state): State<AppState>) -> ApiResult {
    let data_dir = &state.engine().config.general.data_dir.clone();
    let runs = state
        .engine()
        .storage
        .get_recent_runs(200)
        .await
        .unwrap_or_default();
    let mut lines: Vec<String> = runs
        .iter()
        .filter_map(|run| {
            let report: Value = serde_json::from_str(&run.report_json).ok()?;
            Some(
                json!({ "source": "run", "run_id": run.id, "exported_at": Utc::now(), "report": report })
                    .to_string(),
            )
        })
        .collect();
    lines.extend(
        read_training(&training_path(data_dir))
            .iter()
            .map(|v| v.to_string()),
    );
    let body = if lines.is_empty() {
        String::new()
    } else {
        lines.join("\n") + "\n"
    };
    let filename = format!(
        "invest-training-{}.jsonl",
        Utc::now().format("%Y%m%d_%H%M%S")
    );
    Ok((
        [
            (header::CONTENT_TYPE, "application/x-ndjson".to_string()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{filename}\""),
            ),
        ],
        body,
    )
        .into_response())
}

#[derive(Deserialize)]
struct MergeBody {
    items: Vec<Value>,
}

async fn training_merge(State(state): State<AppState>, Json(body): Json<MergeBody>) -> ApiResult {
    let path = training_path(&state.engine().config.general.data_dir);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(engine_err)?;
    }
    let existing = read_training(&path);
    let key = |value: &Value| -> Option<String> {
        value
            .get("run_id")
            .or_else(|| value.get("id"))
            .and_then(|v| v.as_str())
            .map(String::from)
    };
    let mut known: std::collections::HashSet<String> = existing.iter().filter_map(key).collect();
    let mut added = 0usize;
    let mut skipped = 0usize;
    let mut lines: Vec<String> = existing.iter().map(|v| v.to_string()).collect();
    for item in body.items {
        match key(&item) {
            Some(id) if known.contains(&id) => skipped += 1,
            Some(id) => {
                known.insert(id);
                lines.push(item.to_string());
                added += 1;
            }
            None => {
                lines.push(item.to_string());
                added += 1;
            }
        }
    }
    let text = if lines.is_empty() {
        String::new()
    } else {
        lines.join("\n") + "\n"
    };
    write_atomic(&path, &text, true).map_err(engine_err)?;
    ok(json!({ "ok": true, "added": added, "skipped": skipped, "total": lines.len() }))
}

#[cfg(test)]
mod tests {
    use invest_core::EngineConfig;

    /// Every setting on the settings page must exist in the engine, otherwise
    /// the page would offer something that does nothing.
    #[test]
    fn settings_page_offers_only_engine_settings() {
        let defaults = serde_json::to_value(EngineConfig::default()).unwrap();
        let page = include_str!("../assets/settings.js");
        let mut count = 0;
        for part in page.split("path: '").skip(1) {
            let path = part.split('\'').next().unwrap();
            let pointer = format!("/{}", path.replace('.', "/"));
            assert!(
                defaults.pointer(&pointer).is_some(),
                "unknown setting {path}"
            );
            count += 1;
        }
        assert!(count > 20, "found only {count} settings");

        // The same for the settings page of the Cindy plugin.
        let page = include_str!("../../../cindy-plugin/settings-ui.js");
        let fields = page.split("const FIELDS = {").nth(1).unwrap();
        let fields = fields.split("};").next().unwrap();
        let paths: Vec<_> = fields.split('\'').skip(1).step_by(2).collect();
        assert!(paths.len() > 20, "found only {} settings", paths.len());
        for path in paths {
            let pointer = format!("/{}", path.replace('.', "/"));
            assert!(
                defaults.pointer(&pointer).is_some(),
                "unknown setting {path}"
            );
        }
    }
}
