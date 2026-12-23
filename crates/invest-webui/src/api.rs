//! JSON API behind the WebUI.

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::{
    extract::{Path as UrlPath, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use chrono::Utc;
use invest_core::{AlertRule, EngineConfig};
use rust_decimal::Decimal;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::state::{mask_secrets, unmask_secrets, AppState};

/// GitHub repository this app is developed in.
const GITHUB_URL: &str = "https://github.com/DracieVajko/invest-harness-plugins";
const RELEASES_URL: &str = "https://github.com/DracieVajko/invest-harness-plugins/releases";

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
        .route("/update", get(update_check))
        .route("/overview", get(overview))
        .route("/portfolio", get(portfolio))
        .route("/market", get(market))
        .route("/signals", get(signals))
        .route("/risk", get(risk))
        .route("/earnings", get(earnings))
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
        "github": GITHUB_URL,
        "releases": RELEASES_URL,
        "support": {
            "github": GITHUB_URL,
            "author": "https://github.com/DracieVajko",
            "how": "Star, share or open an issue on GitHub; funding links are published in the PC app repository."
        }
    }))
}

async fn health() -> ApiResult {
    ok(json!({ "ok": true, "time": Utc::now() }))
}

/// Compare the local version with the latest GitHub release (best effort).
async fn update_check() -> ApiResult {
    let current = env!("CARGO_PKG_VERSION");
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent(format!("invest-webui/{current}"))
        .build()
    {
        Ok(client) => client,
        Err(e) => {
            return ok(json!({ "checked": false, "current": current, "error": e.to_string() }))
        }
    };
    let url = format!(
        "https://api.github.com/repos/{}/releases/latest",
        GITHUB_URL.trim_start_matches("https://github.com/")
    );
    match client.get(url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let body: Value = resp.json().await.unwrap_or_default();
            let latest = body
                .get("tag_name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim_start_matches('v')
                .to_string();
            let available = !latest.is_empty() && latest != current;
            ok(json!({
                "checked": true,
                "current": current,
                "latest": latest,
                "update_available": available,
                "url": body.get("html_url").and_then(|v| v.as_str()).unwrap_or(RELEASES_URL),
                "notes": body.get("body").and_then(|v| v.as_str()).unwrap_or(""),
                "how": "Replace the binary (or reinstall the Cindy plugin), then restart the WebUI."
            }))
        }
        Ok(resp) if resp.status() == StatusCode::NOT_FOUND => ok(json!({
            "checked": true, "current": current, "latest": Value::Null,
            "update_available": false,
            "note": "No GitHub releases published yet.",
            "url": RELEASES_URL
        })),
        Ok(resp) => ok(json!({
            "checked": false, "current": current,
            "error": format!("GitHub returned HTTP {}", resp.status()),
            "url": RELEASES_URL
        })),
        Err(e) => ok(json!({
            "checked": false, "current": current,
            "error": format!("Update check failed: {e}"),
            "url": RELEASES_URL
        })),
    }
}

/* -------------------------------------------------------------- overview --- */

async fn overview(State(state): State<AppState>) -> ApiResult {
    let health = state.engine.health_check().await.map_err(engine_err)?;
    let portfolio = state.engine.portfolio.refresh().await.map_err(engine_err)?;
    let alerts = state.engine.alert_store().list().await;
    let runs = state
        .engine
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
        "runs": run_list,
        "schedule": schedule,
        "brokers": state.engine.broker_manager.names(),
    }))
}

async fn portfolio(State(state): State<AppState>) -> ApiResult {
    ok(state.engine.portfolio.refresh().await.map_err(engine_err)?)
}

async fn market(State(state): State<AppState>) -> ApiResult {
    let p = state.engine.portfolio.refresh().await.map_err(engine_err)?;
    ok(state
        .engine
        .market_data
        .fetch_snapshot(&p)
        .await
        .map_err(engine_err)?)
}

async fn signals(State(state): State<AppState>) -> ApiResult {
    let p = state.engine.portfolio.refresh().await.map_err(engine_err)?;
    let m = state
        .engine
        .market_data
        .fetch_snapshot(&p)
        .await
        .map_err(engine_err)?;
    ok(state
        .engine
        .signal_engine
        .generate(&p, &m)
        .await
        .map_err(engine_err)?)
}

async fn risk(State(state): State<AppState>) -> ApiResult {
    let p = state.engine.portfolio.refresh().await.map_err(engine_err)?;
    let m = state
        .engine
        .market_data
        .fetch_snapshot(&p)
        .await
        .map_err(engine_err)?;
    let sigs = state
        .engine
        .signal_engine
        .generate(&p, &m)
        .await
        .map_err(engine_err)?;
    ok(state
        .engine
        .risk_manager
        .assess(&p, &sigs)
        .await
        .map_err(engine_err)?)
}

#[derive(Deserialize)]
struct DaysQuery {
    days: Option<u32>,
}

async fn earnings(State(state): State<AppState>, Query(q): Query<DaysQuery>) -> ApiResult {
    let p = state.engine.portfolio.refresh().await.map_err(engine_err)?;
    ok(state
        .engine
        .earnings_tracker
        .check_upcoming(&p, q.days.unwrap_or(7))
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
        None => {
            let p = state.engine.portfolio.refresh().await.map_err(engine_err)?;
            p.positions.keys().cloned().collect()
        }
    };
    ok(state
        .engine
        .get_news(&symbols, q.hours.unwrap_or(28))
        .await
        .map_err(engine_err)?)
}

/* ----------------------------------------------------------------- alerts --- */

async fn alerts_list(State(state): State<AppState>) -> ApiResult {
    ok(state.engine.alert_store().list().await)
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
    let symbol = body.symbol.trim().to_uppercase();
    if symbol.is_empty() {
        return Err(bad_request("symbol is required"));
    }
    let rule = AlertRule {
        symbol: symbol.clone(),
        take_profit: body.take_profit.and_then(Decimal::from_f64_retain),
        stop_loss: body.stop_loss.and_then(Decimal::from_f64_retain),
        trailing_stop_pct: body.trailing_stop_pct.and_then(Decimal::from_f64_retain),
        enabled: body.enabled.unwrap_or(true),
        peak_pnl: None,
        note: body.note,
    };
    state.engine.alert_store().set(rule).await;
    ok(json!({ "ok": true, "symbol": symbol }))
}

async fn alerts_remove(
    State(state): State<AppState>,
    UrlPath(symbol): UrlPath<String>,
) -> ApiResult {
    let removed = state.engine.alert_store().remove(&symbol).await;
    ok(json!({ "ok": removed, "symbol": symbol }))
}

/* ---------------------------------------------------------------- reports --- */

#[derive(Deserialize)]
struct LimitQuery {
    limit: Option<usize>,
}

async fn reports(State(state): State<AppState>, Query(q): Query<LimitQuery>) -> ApiResult {
    let runs = state
        .engine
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
                "positions": report.pointer("/portfolio_summary/positions_count"),
            })
        })
        .collect();
    ok(list)
}

async fn report(State(state): State<AppState>, UrlPath(id): UrlPath<String>) -> ApiResult {
    let runs = state
        .engine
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
    let p = state.engine.portfolio.refresh().await.map_err(engine_err)?;
    let plan = invest_core::tax::plan_harvest(&p.positions, &args, Utc::now());
    let markdown = invest_core::tax::render_markdown(&plan);
    ok(json!({ "plan": plan, "markdown": markdown }))
}

/* ---------------------------------------------------------------- brokers --- */

async fn brokers(State(state): State<AppState>) -> ApiResult {
    ok(json!({ "brokers": state.engine.broker_manager.names() }))
}

#[derive(Deserialize)]
struct SyncBody {
    broker: Option<String>,
}

async fn sync(State(state): State<AppState>, Json(body): Json<SyncBody>) -> ApiResult {
    let names = state.engine.broker_manager.names();
    let targets: Vec<String> = match body.broker.as_deref() {
        Some("all") | None => names,
        Some(name) => vec![name.to_string()],
    };
    let mut results = Vec::new();
    for name in targets {
        match state.engine.sync_broker_into_portfolio(&name, true).await {
            Ok((count, cash)) => {
                results.push(json!({ "broker": name, "positions": count, "cash": cash }))
            }
            Err(e) => results.push(json!({ "broker": name, "error": e.to_string() })),
        }
    }
    ok(json!({ "results": results }))
}

/* ---------------------------------------------------------------- analyze --- */

async fn analyze(State(state): State<AppState>) -> ApiResult {
    let result = state
        .engine
        .run_analysis_with(true)
        .await
        .map_err(engine_err)?;
    let markdown = invest_core::ReportGenerator::render_markdown(&result.report);
    ok(json!({ "run_id": result.run_id, "report": result.report, "markdown": markdown }))
}

/* ----------------------------------------------------------------- config --- */

async fn config(State(state): State<AppState>) -> ApiResult {
    let mut value = serde_json::to_value(&*state.engine.config).map_err(engine_err)?;
    mask_secrets(&mut value);
    let schedule = state.ui.lock().await.schedule.clone();
    ok(json!({ "config": value, "schedule": schedule, "path": state.config_path }))
}

async fn config_save(State(state): State<AppState>, Json(incoming): Json<Value>) -> ApiResult {
    let existing = serde_json::to_value(&*state.engine.config).map_err(engine_err)?;
    let mut merged = incoming
        .get("config")
        .cloned()
        .unwrap_or_else(|| incoming.clone());
    unmask_secrets(&mut merged, &existing);

    let cfg: EngineConfig =
        serde_json::from_value(merged).map_err(|e| bad_request(format!("invalid config: {e}")))?;
    cfg.validate().map_err(|e| bad_request(e.to_string()))?;
    let yaml = serde_yaml::to_string(&cfg).map_err(engine_err)?;
    write_private(&state.config_path, &yaml).map_err(engine_err)?;

    let mut shown = serde_json::to_value(&cfg).map_err(engine_err)?;
    mask_secrets(&mut shown);
    ok(json!({
        "ok": true,
        "config": shown,
        "path": state.config_path,
        "restart_required": true,
        "note": "Saved. Broker, market-data and risk settings apply after the plugin/WebUI restarts; the schedule applies immediately."
    }))
}

/// Write a file only the current user can read (the config may hold API keys).
fn write_private(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)?;
        file.write_all(text.as_bytes())?;
    }
    #[cfg(not(unix))]
    {
        std::fs::write(path, text)?;
    }
    Ok(())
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
    let data_dir = state.engine.config.general.data_dir.clone();
    let snapshot = {
        let mut ui = state.ui.lock().await;
        let mut next = incoming;
        next.interval_minutes = next.interval_minutes.clamp(1, 1440);
        let run_now = next.enabled && next.run_on_start;
        ui.schedule = next.clone();
        ui.next_run_at = if next.enabled {
            let at = Utc::now()
                + chrono::Duration::minutes(if run_now {
                    0
                } else {
                    next.interval_minutes as i64
                });
            Some(at)
        } else {
            None
        };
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
    let data_dir = &state.engine.config.general.data_dir;
    let runs = state
        .engine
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
        "pack_repository": "https://github.com/DracieVajko/portfolio-training-pack",
        "path": training_path(data_dir),
    }))
}

async fn training_export(State(state): State<AppState>) -> ApiResult {
    let data_dir = &state.engine.config.general.data_dir;
    let runs = state
        .engine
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
    let path = training_path(&state.engine.config.general.data_dir);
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
    write_private(&path, &text).map_err(engine_err)?;
    ok(json!({ "ok": true, "added": added, "skipped": skipped, "total": lines.len() }))
}
