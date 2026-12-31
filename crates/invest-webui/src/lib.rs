//! Local WebUI for the Invest engine.
//!
//! Serves a small single-page app plus a JSON API over `InvestEngine` on a
//! loopback address. The API needs a bearer token: either the key from
//! `internal_keys.json` or the token of this run, which the printed address
//! carries in its fragment (browsers never send that part to a server).
//! `--no-auth` switches the check off and works only on a loopback bind.

mod api;
pub mod state;
pub mod update;

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use axum::{
    body::Body,
    extract::{DefaultBodyLimit, Request, State},
    http::{header, HeaderMap, StatusCode},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::get,
    Router,
};
use invest_core::InvestEngine;

pub use state::{ScheduleSettings, UiState};

/// How the WebUI is started.
pub struct ServeOptions {
    /// Address to listen on; `None` tries 127.0.0.1:8765 and the next ports.
    pub bind: Option<String>,
    /// Disable the bearer-token check (loopback binds only).
    pub no_auth: bool,
    /// `config.yaml` that the settings page reads and writes.
    pub config_path: PathBuf,
    /// Data folder given on the command line.
    pub data_dir: Option<PathBuf>,
    /// Open the page in the default browser.
    pub open: bool,
}

const DEFAULT_PORT: u16 = 8765;

async fn listen(bind: Option<&str>) -> anyhow::Result<tokio::net::TcpListener> {
    if let Some(bind) = bind {
        return tokio::net::TcpListener::bind(bind)
            .await
            .with_context(|| format!("cannot listen on {bind}"));
    }
    for port in DEFAULT_PORT..DEFAULT_PORT + 10 {
        if let Ok(listener) = tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
            return Ok(listener);
        }
    }
    anyhow::bail!(
        "ports {DEFAULT_PORT} to {} are all in use",
        DEFAULT_PORT + 9
    )
}

/// Start the WebUI server and run until the process is stopped.
pub async fn serve(engine: Arc<InvestEngine>, options: ServeOptions) -> anyhow::Result<()> {
    update::clean_up();
    let loopback = options.bind.as_deref().is_none_or(state::is_loopback_bind);
    if options.no_auth && !loopback {
        anyhow::bail!(
            "--no-auth is only allowed with a loopback bind address, not {}",
            options.bind.unwrap_or_default()
        );
    }
    let session = state::random_key();
    let tokens = if options.no_auth {
        None
    } else {
        Some(vec![
            state::ensure_api_key(&options.config_path)?,
            session.clone(),
        ])
    };
    let listener = listen(options.bind.as_deref()).await?;
    let address = listener.local_addr()?;
    let app_state = state::AppState::new(
        engine,
        options.config_path,
        options.data_dir,
        tokens,
        loopback,
    );
    tokio::spawn(scheduler(app_state.clone()));

    let mut url = format!("http://{address}/");
    if !options.no_auth {
        url.push_str(&format!("#token={session}"));
    }
    println!("\n  Invest is running. Open this address in your browser:\n\n  {url}\n");
    println!("  It signs you in on this computer until you stop the program. Do not share it.");
    println!("  Stop with Ctrl+C or by closing this window.\n");
    if options.open {
        if let Err(e) = open_browser(&url) {
            println!("  The browser did not open ({e}); copy the address yourself.");
        }
    }
    axum::serve(listener, router(app_state)).await?;
    Ok(())
}

fn open_browser(url: &str) -> std::io::Result<()> {
    let (program, args): (&str, &[&str]) = if cfg!(windows) {
        ("rundll32.exe", &["url.dll,FileProtocolHandler"])
    } else if cfg!(target_os = "macos") {
        ("open", &[])
    } else {
        ("xdg-open", &[])
    };
    std::process::Command::new(program)
        .args(args)
        .arg(url)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
}

/// Build the router; exposed for tests.
pub fn router(state: state::AppState) -> Router {
    let api = api::router(state.clone())
        .layer(DefaultBodyLimit::max(32 * 1024 * 1024))
        .layer(middleware::from_fn_with_state(state.clone(), require_token));

    Router::new()
        .route("/", get(index))
        .route("/app.js", get(|| script(include_str!("../assets/app.js"))))
        .route(
            "/i18n-extra.js",
            get(|| script(include_str!("../assets/i18n-extra.js"))),
        )
        .route(
            "/i18n.js",
            get(|| script(include_str!("../assets/i18n.js"))),
        )
        .route(
            "/settings.js",
            get(|| script(include_str!("../assets/settings.js"))),
        )
        .route("/styles.css", get(styles_css))
        .route("/icon.svg", get(icon))
        .nest("/api", api)
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state)
}

/// Host part of a `Host` header or of an `Origin` without its scheme.
fn is_local_name(authority: &str) -> bool {
    let host = match authority.strip_prefix('[') {
        Some(rest) => rest.split(']').next().unwrap_or(""),
        None => authority.split(':').next().unwrap_or(""),
    };
    host.eq_ignore_ascii_case("localhost")
        || host
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback())
}

/// Refuse requests that a foreign web page could cause, and add the headers
/// that keep the page from loading or being embedded by anything else.
async fn guard(
    State(state): State<state::AppState>,
    headers: HeaderMap,
    request: Request<Body>,
    next: Next,
) -> Response {
    let text = |name: header::HeaderName| headers.get(name).and_then(|v| v.to_str().ok());
    let host = text(header::HOST).unwrap_or("");
    // Without this, a page on another domain that resolves to 127.0.0.1 could
    // read the API of a server started with --no-auth.
    let foreign_host = state.loopback && !is_local_name(host);
    let foreign_origin = headers.contains_key(header::ORIGIN)
        && text(header::ORIGIN)
            .and_then(|o| o.split_once("://"))
            .map(|(_, a)| a)
            != Some(host);
    let mut response = if foreign_host || foreign_origin {
        (
            StatusCode::FORBIDDEN,
            axum::Json(serde_json::json!({ "error": "request from another site refused" })),
        )
            .into_response()
    } else {
        next.run(request).await
    };
    let out = response.headers_mut();
    for (name, value) in [
        (
            header::CONTENT_SECURITY_POLICY,
            "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; \
             connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
        ),
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (header::X_FRAME_OPTIONS, "DENY"),
        (header::REFERRER_POLICY, "no-referrer"),
        (header::CACHE_CONTROL, "no-store"),
    ] {
        out.insert(name, header::HeaderValue::from_static(value));
    }
    response
}

async fn index() -> Html<&'static str> {
    Html(include_str!("../assets/index.html"))
}

async fn script(text: &'static str) -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
        text,
    )
}

async fn icon() -> impl IntoResponse {
    (
        [(header::CONTENT_TYPE, "image/svg+xml")],
        include_str!("../assets/icon.svg"),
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
    if let Some(tokens) = &state.tokens {
        let sent = headers
            .get(header::AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.strip_prefix("Bearer "))
            .unwrap_or("");
        let known = tokens.iter().fold(false, |found, token| {
            found
                | (!token.is_empty() && state::constant_time_eq(sent.as_bytes(), token.as_bytes()))
        });
        if !known {
            return (
                StatusCode::UNAUTHORIZED,
                axum::Json(serde_json::json!({
                    "error": "unauthorized",
                    "hint": "Open the address printed by `invest serve`, or send Authorization: Bearer <engine_api_key from internal_keys.json>."
                })),
            )
                .into_response();
        }
    }
    next.run(request).await
}

/// Run and store one analysis; `None` when one is already running.
pub(crate) async fn run_analysis(
    state: &state::AppState,
) -> Option<anyhow::Result<invest_core::AnalysisResult>> {
    {
        let mut ui = state.ui.lock().await;
        if ui.running {
            return None;
        }
        ui.running = true;
    }
    // A task of its own: closing the page must not leave `running` set forever.
    let state = state.clone();
    let task = tokio::spawn(async move {
        let engine = state.engine();
        // Also a panic must release the flag.
        let work = tokio::spawn(async move { engine.run_analysis_with(true).await });
        let outcome = match work.await {
            Ok(outcome) => outcome,
            Err(e) => Err(anyhow::anyhow!("the analysis stopped unexpectedly: {e}")),
        };
        let mut ui = state.ui.lock().await;
        ui.running = false;
        ui.last_run_at = Some(chrono::Utc::now());
        ui.last_run_ok = Some(outcome.is_ok());
        ui.last_run_error = outcome.as_ref().err().map(|e| e.to_string());
        ui.next_run_at = ui.plan_next(chrono::Utc::now(), false);
        ui.persist(&state.engine().config.general.data_dir);
        outcome
    });
    Some(task.await.unwrap_or_else(|e| Err(e.into())))
}

/// Runs an analysis on the configured interval while the schedule is enabled.
async fn scheduler(state: state::AppState) {
    loop {
        tokio::time::sleep(Duration::from_secs(15)).await;
        let due = {
            let ui = state.ui.lock().await;
            ui.schedule.enabled && ui.next_run_at.is_some_and(|at| chrono::Utc::now() >= at)
        };
        if due {
            match run_analysis(&state).await {
                Some(Ok(result)) => tracing::info!(run_id = %result.run_id, "scheduled analysis"),
                Some(Err(e)) => tracing::warn!(error = %e, "scheduled analysis failed"),
                None => {}
            }
        }
    }
}

#[cfg(test)]
mod language_tests {
    /// English texts of i18n.js (before the language list) and settings.js:
    /// the first string of every [en, sk] pair or [value, en, sk] triple.
    fn english_texts() -> std::collections::BTreeSet<String> {
        let i18n = include_str!("../assets/i18n.js");
        let sources = [
            i18n.split("const LANGS").next().unwrap(),
            include_str!("../assets/settings.js"),
        ];
        let mut out = std::collections::BTreeSet::new();
        for src in sources {
            for (start, _) in src.match_indices('[') {
                let strings = quoted_list(&src[start + 1..]);
                let (en, sk) = match strings.as_slice() {
                    [en, sk] => (en, sk),
                    [_, en, sk] => (en, sk),
                    _ => continue,
                };
                if en != sk || en.chars().filter(|c| c.is_alphabetic()).count() >= 3 {
                    out.insert(en.clone());
                }
            }
        }
        out
    }

    /// `'a', 'b']` -> [a, b]; empty when the list holds anything but strings.
    fn quoted_list(text: &str) -> Vec<String> {
        let mut items = Vec::new();
        let mut chars = text.chars();
        loop {
            match chars.find(|c| !c.is_whitespace()) {
                Some('\'') => {}
                _ => return Vec::new(),
            }
            let mut item = String::new();
            loop {
                match chars.next() {
                    Some('\\') => item.extend(chars.next()),
                    Some('\'') => break,
                    Some(c) => item.push(c),
                    None => return Vec::new(),
                }
            }
            items.push(item);
            match chars.find(|c| !c.is_whitespace()) {
                Some(',') => {}
                Some(']') => return items,
                _ => return Vec::new(),
            }
        }
    }

    #[test]
    fn every_text_is_translated_in_every_language() {
        let js = include_str!("../assets/i18n-extra.js");
        let json = &js[js.find("= ").unwrap() + 2..js.rfind(';').unwrap()];
        let extra: std::collections::BTreeMap<String, std::collections::BTreeMap<String, String>> =
            serde_json::from_str(json).unwrap();
        let texts = english_texts();
        assert!(texts.len() > 300, "found only {} texts", texts.len());
        let mut problems = Vec::new();
        for code in ["cs", "de", "pl", "hu", "uk", "es", "fr", "it"] {
            let table = extra.get(code).expect(code);
            for en in &texts {
                match table.get(en) {
                    Some(t) if !t.trim().is_empty() => {}
                    _ => problems.push(format!("{code}: {en}")),
                }
            }
        }
        assert!(problems.is_empty(), "missing translations: {problems:#?}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tower::ServiceExt;

    async fn app(tokens: Option<Vec<String>>) -> (Router, PathBuf) {
        let dir = std::env::temp_dir().join(format!("invest-web-{}", state::random_key()));
        let mut config = invest_core::EngineConfig::default();
        config.use_data_dir(dir.clone());
        let engine = Arc::new(InvestEngine::new(config).await.unwrap());
        let path = dir.join("config.yaml");
        let state = state::AppState::new(engine, path, Some(dir.clone()), tokens, true);
        (router(state), dir)
    }

    async fn call(
        app: &Router,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
        body: serde_json::Value,
    ) -> (StatusCode, serde_json::Value) {
        let mut request = Request::builder()
            .method(method)
            .uri(path)
            .header("content-type", "application/json");
        if !headers.iter().any(|(k, _)| *k == "host") {
            request = request.header("host", "127.0.0.1:8765");
        }
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        let request = request.body(Body::from(body.to_string())).unwrap();
        let response = app.clone().oneshot(request).await.unwrap();
        let status = response.status();
        assert!(response.headers().contains_key("content-security-policy"));
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::Null),
        )
    }

    #[tokio::test]
    async fn api_needs_a_known_token() {
        let null = serde_json::Value::Null;
        let (app_, dir) = app(Some(vec!["key".into(), "session".into(), String::new()])).await;
        for (token, expected) in [
            ("Bearer key", StatusCode::OK),
            ("Bearer session", StatusCode::OK),
            ("Bearer wrong", StatusCode::UNAUTHORIZED),
            ("Bearer ", StatusCode::UNAUTHORIZED),
            ("key", StatusCode::UNAUTHORIZED),
        ] {
            let headers = [("authorization", token)];
            let (status, _) = call(&app_, "GET", "/api/health", &headers, null.clone()).await;
            assert_eq!(status, expected, "{token:?}");
        }
        // The token is never accepted from the query.
        let (status, _) = call(&app_, "GET", "/api/health?token=key", &[], null.clone()).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        // The page itself is public, it contains no data.
        assert_eq!(
            call(&app_, "GET", "/", &[], null.clone()).await.0,
            StatusCode::OK
        );
        let _ = std::fs::remove_dir_all(dir);
        let (closed, dir) = app(Some(vec![])).await;
        let (status, _) = call(&closed, "GET", "/api/health", &[], null).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn other_sites_are_refused_even_without_auth() {
        let (app, dir) = app(None).await;
        let null = serde_json::Value::Null;
        for (headers, expected) in [
            (vec![], StatusCode::OK),
            (vec![("host", "localhost:8765")], StatusCode::OK),
            (vec![("host", "[::1]:8765")], StatusCode::OK),
            (vec![("host", "evil.example:8765")], StatusCode::FORBIDDEN),
            (
                vec![("host", "127.0.0.1.evil.example")],
                StatusCode::FORBIDDEN,
            ),
            (
                vec![("origin", "https://evil.example")],
                StatusCode::FORBIDDEN,
            ),
            (vec![("origin", "null")], StatusCode::FORBIDDEN),
            (vec![("origin", "http://127.0.0.1:8765")], StatusCode::OK),
        ] {
            let (status, _) = call(&app, "GET", "/api/health", &headers, null.clone()).await;
            assert_eq!(status, expected, "{headers:?}");
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn settings_are_saved_used_at_once_and_never_leak_secrets() {
        let (app, dir) = app(None).await;
        let path = dir.join("config.yaml");
        std::fs::write(
            &path,
            "my_section: {x: 1}\nbroker:\n  accounts:\n    - {name: Mine, enabled: false, api_key: key-123}\n",
        )
        .unwrap();
        let save = |config: serde_json::Value| serde_json::json!({ "config": config });

        let (_, shown) = call(&app, "GET", "/api/config", &[], serde_json::Value::Null).await;
        assert!(!shown.to_string().contains("key-123"));

        let mut change = shown["config"].clone();
        change["portfolio"]["base_currency"] = "EUR".into();
        let (status, answer) = call(&app, "PUT", "/api/config", &[], save(change)).await;
        assert_eq!(status, StatusCode::OK, "{answer}");
        assert!(!answer.to_string().contains("key-123"));
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(
            text.contains("key-123") && text.contains("my_section"),
            "{text}"
        );
        // The running engine uses it without a restart.
        let (_, overview) = call(&app, "GET", "/api/portfolio", &[], serde_json::Value::Null).await;
        assert_eq!(overview["base_currency"], "EUR");

        // A wrong value is refused and the file stays as it was.
        let wrong = save(serde_json::json!({"signals": {"rsi_period": 0}}));
        let (status, answer) = call(&app, "PUT", "/api/config", &[], wrong).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(answer["error"]
            .as_str()
            .unwrap()
            .contains("signals.rsi_period"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);

        // Leaving paper trading needs an explicit confirmation.
        let live = serde_json::json!({"trading": {"paper_trading": false}});
        let (status, _) = call(&app, "PUT", "/api/config", &[], save(live.clone())).await;
        assert_eq!(status, StatusCode::CONFLICT);
        let confirmed = serde_json::json!({ "config": live, "confirm_live": true });
        let (status, _) = call(&app, "PUT", "/api/config", &[], confirmed).await;
        assert_eq!(status, StatusCode::OK);
        let _ = std::fs::remove_dir_all(dir);
    }
}
