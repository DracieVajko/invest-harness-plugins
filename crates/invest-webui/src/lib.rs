//! Local WebUI for the Invest engine.
//!
//! Serves a small single-page app plus a JSON API over `InvestEngine` on a
//! loopback address. The API is protected by the engine key from
//! `internal_keys.json` unless `--no-auth` is used on a loopback bind.

mod api;
pub mod state;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use axum::{
    body::Body,
    extract::{Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::get,
    Router,
};
use invest_core::InvestEngine;
use tokio::sync::Mutex;

pub use state::{ScheduleSettings, UiState};

/// How the WebUI is started.
pub struct ServeOptions {
    /// Address to listen on, e.g. `127.0.0.1:8765`.
    pub bind: String,
    /// Disable the bearer-token check (loopback binds only).
    pub no_auth: bool,
    /// `config.yaml` that the settings page reads and writes.
    pub config_path: PathBuf,
}

/// Start the WebUI server and run until the process is stopped.
pub async fn serve(engine: Arc<InvestEngine>, options: ServeOptions) -> anyhow::Result<()> {
    if options.no_auth && !state::is_loopback_bind(&options.bind) {
        anyhow::bail!(
            "--no-auth is only allowed with a loopback bind address, not {}",
            options.bind
        );
    }
    let api_key = if options.no_auth {
        None
    } else {
        state::load_api_key()
    };
    if !options.no_auth && api_key.is_none() {
        anyhow::bail!(
            "No WebUI API key found in internal_keys.json ({}). \
             Run `invest init`, or pass --no-auth with a loopback bind address for local use.",
            state::API_KEY_NAMES.join(" / ")
        );
    }

    let ui = Arc::new(Mutex::new(UiState::load(&engine.config.general.data_dir)));
    let app_state = state::AppState {
        engine,
        config_path: options.config_path,
        ui,
        api_key,
    };

    tokio::spawn(scheduler(app_state.clone()));

    let app = router(app_state);
    let listener = tokio::net::TcpListener::bind(&options.bind).await?;
    tracing::info!("Invest WebUI listening on http://{}/", options.bind);
    println!("Invest WebUI: http://{}/", options.bind);
    axum::serve(listener, app).await?;
    Ok(())
}

/// Build the router; exposed for tests.
pub fn router(state: state::AppState) -> Router {
    let api = api::router(state.clone())
        .layer(middleware::from_fn_with_state(state.clone(), require_token));

    Router::new()
        .route("/", get(index))
        .route("/app.js", get(app_js))
        .route("/styles.css", get(styles_css))
        .nest("/api", api)
        .with_state(state)
}

async fn index() -> Html<&'static str> {
    Html(include_str!("../assets/index.html"))
}

async fn app_js() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        include_str!("../assets/app.js"),
    )
}

async fn styles_css() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/css; charset=utf-8")],
        include_str!("../assets/styles.css"),
    )
}

/// Reject API requests without the bearer token when one is configured.
async fn require_token(
    State(state): State<state::AppState>,
    headers: HeaderMap,
    request: Request<Body>,
    next: Next,
) -> Response {
    if let Some(expected) = &state.api_key {
        let sent = headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .unwrap_or("");
        if !state::constant_time_eq(sent.as_bytes(), expected.as_bytes()) {
            return (
                StatusCode::UNAUTHORIZED,
                axum::Json(serde_json::json!({
                    "error": "unauthorized",
                    "hint": "Send Authorization: Bearer <webui_api_key or engine_api_key from internal_keys.json>."
                })),
            )
                .into_response();
        }
    }
    next.run(request).await
}

/// Runs an analysis on the configured interval while the schedule is enabled.
async fn scheduler(state: state::AppState) {
    loop {
        tokio::time::sleep(Duration::from_secs(30)).await;

        let due = {
            let ui = state.ui.lock().await;
            if !ui.schedule.enabled || ui.running {
                false
            } else {
                ui.next_run_at
                    .map(|at| chrono::Utc::now() >= at)
                    .unwrap_or(true)
            }
        };
        if !due {
            continue;
        }

        let interval = {
            let mut ui = state.ui.lock().await;
            ui.running = true;
            let interval = ui.schedule.interval_minutes.max(1) as i64;
            ui.next_run_at = Some(chrono::Utc::now() + chrono::Duration::minutes(interval));
            interval
        };

        tracing::info!(interval_minutes = interval, "scheduled analysis started");
        let outcome = state.engine.run_analysis_with(false).await;

        let mut ui = state.ui.lock().await;
        ui.running = false;
        ui.last_run_at = Some(chrono::Utc::now());
        match outcome {
            Ok(result) => {
                ui.last_run_ok = Some(true);
                ui.last_run_error = None;
                tracing::info!(run_id = %result.run_id, "scheduled analysis finished");
            }
            Err(error) => {
                ui.last_run_ok = Some(false);
                ui.last_run_error = Some(error.to_string());
                tracing::warn!(error = %error, "scheduled analysis failed");
            }
        }
    }
}
