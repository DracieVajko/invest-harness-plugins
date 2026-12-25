# Security Audit Report

Date: 2026-12-17
Scope: `D:\AI\Plugins\invest-harness-plugins` and `D:\AI\Plugins\invest-standalone`
Auditor: autonomous application security audit (static analysis + manual review; no active exploitation)

## A. Executive summary

Overall security posture: **reasonable for a local desktop/agent plugin**. No Critical or High
vulnerabilities were found. The engine runs locally, stores data under the user profile, uses
TLS (`rustls`) for outbound HTTP, requires bearer auth on the HTTP MCP endpoint when a key is
configured, and the plugin transport spawns the bundled engine with argument arrays (no shell).

Five concrete weaknesses were found and fixed:

1. HTTP MCP server started unauthenticated when `internal_keys.json` had no `mcp_api_key`
   (and `--no-auth` could be combined with a non-loopback bind).
2. Trading212 `base_url` could be set to cleartext `http://` for a remote host, which would
   send Basic-auth API credentials over the network unencrypted.
3. GitHub Actions were referenced by mutable tags instead of pinned commit SHAs, and the CI
   JS job still syntax-checked the deleted `settings.js`.
4. The worker wrote `config.yaml` (which stores broker API keys) with default file
   permissions on POSIX.
5. A symbol was interpolated into the Yahoo history URL without URL-encoding.

Two informational dependency advisories remain (unmaintained `chrono` and `unsafe-libyaml`
via `serde_yaml`; no fixed version available). No secrets were found in either working tree
or git history.

## B. Scan coverage

Tools executed:

| Tool | Version | Modes |
|---|---|---|
| Gitleaks | 8.30.1 | `gitleaks dir` (working tree) + `gitleaks git` (history) on both repos |
| Semgrep | 1.189.0 | `--config p/rust --config p/javascript --config p/secrets --metrics off` on both repos |
| OSV-Scanner | 2.7.1 | `osv-scanner scan source -r` on both repos (Cargo.lock, package-lock.json) |
| Trivy | 0.77.0 | `trivy fs --scanners vuln,secret,misconfig` (excluding `target/`, `node_modules/`, `.git/`) on both repos |
| Cargo test / node --test / Playwright+axe | cargo 1.99.1, node v26.15.0 | build/tests after fixes |

Not available / not performed:
- Nuclei — not installed; no dynamic HTTP scanning. HTTP auth was verified with direct curl
  requests against a locally bound `127.0.0.1:18080` instance instead.
- Shannon / Strix — not installed and not run; active exploitation requires explicit approval
  and an isolated environment.
- Container/IaC scanning not applicable (no Dockerfile, Kubernetes, Terraform in these repos).
- GitHub Actions workflow was reviewed statically; not executed on GitHub.

Exclusions: Rust `target/`, `node_modules/`, `.git/` (generated/vendor; lockfiles and manifests
were still scanned by OSV/Trivy).

## C. Findings summary

| Severity | Initial | Fixed | Remaining |
|---|---|---|---|
| Critical | 0 | 0 | 0 |
| High | 0 | 0 | 0 |
| Medium | 2 | 2 | 0 |
| Low | 3 | 3 | 0 |
| Informational | 6 | 0 | 6 (2 unmaintained-crate advisories + 4 Semgrep test-only `temp_dir` INFO) |

## D. Detailed findings

### SEC-01 — HTTP MCP endpoint started unauthenticated without a key; `--no-auth` allowed on public binds
- Severity: Medium (confidentiality/integrity of portfolio tools on shared machines or misconfigured binds)
- Files: `crates/invest-mcp/src/http_main.rs`
- Root cause: `load_api_key()` returning `None` only logged a warning and the server still
  served `/mcp` without auth; `--no-auth` did not check the bind address. Token comparison used
  `!=` on the full header string.
- Evidence (before): `if api_key.is_some() {...} else if !cli.no_auth { tracing::warn!(...); }`
  with handler skipping auth entirely when `state.api_key` was `None`.
- Remediation: fail closed when no `mcp_api_key` exists (clear error suggesting `invest init`
  or `--no-auth`); restrict `--no-auth` to loopback bind addresses (`127.0.0.1`, `localhost`,
  `::1`); compare bearer tokens with a constant-time byte comparison; added unit tests.
- Verification: unit tests pass; live run on `127.0.0.1:18080` returned `401` with no/wrong
  token and `200` with the valid token; `--no-auth --bind 0.0.0.0:18081` was refused.

### SEC-02 — Cleartext remote Trading212 base URL
- Severity: Medium (credential exposure if misconfigured)
- Files: `crates/invest-core/src/lib.rs` (mirrored in `invest-standalone`)
- Root cause: `Trading212Broker::new` accepted any `base_url`, and `with_auth` sends HTTP Basic
  credentials (API key + secret) to it.
- Remediation: reject non-`https://` base URLs; allow `http://127.0.0.1` / `localhost` / `[::1]`
  only for local tests. Added regression test `t212_rejects_cleartext_remote_base_url`.
- Verification: tests pass; existing wiremock tests on `http://127.0.0.1` still pass.

### SEC-03 — CI actions not pinned; stale `settings.js` syntax check
- Severity: Low (supply-chain hardening / CI reliability)
- Files: `.github/workflows/ci.yml`
- Remediation: pinned `actions/checkout`, `actions/setup-node`, `Swatinem/rust-cache`,
  `dtolnay/rust-toolchain`, and `gitleaks/gitleaks-action` to commit SHAs with version comments;
  replaced the deleted `cindy-plugin/settings.js` syntax check with `settings-ui.js`.
- Verification: `node --check` passes for main.js, settings-ui.js, worker.cjs; JSON/YAML
  reviewed manually. Workflow not executed in GitHub Actions from this session.

### SEC-04 — `config.yaml` written with default permissions
- Severity: Low (secrets-at-rest on shared POSIX hosts)
- Files: `cindy-plugin/node/worker.cjs`
- Root cause: settings page saves broker API keys into `config.yaml`; `fs.writeFileSync` with
  default mode leaves it readable per umask.
- Remediation: create config dir `0o700`, write file with `mode: 0o600`, and `chmodSync(0o600)`
  on POSIX (best effort on Windows, where `%APPDATA%` already has per-user ACLs).
- Verification: `node --test tests/js/` pass; worker `config_read` config parsing tests pass.

### SEC-05 — Unencoded symbol in Yahoo history URL
- Severity: Low (input handling hardening)
- Files: `crates/invest-core/src/lib.rs` (mirrored in `invest-standalone`)
- Root cause: `format!("...chart/{}?...", s, p1, p2)` interpolated a symbol raw; other Yahoo
  call sites already used `urlencoding::encode`.
- Remediation: encode symbol with `urlencoding::encode`.
- Verification: existing tests pass.

### Informational — unmaintained dependency advisories
- RUSTSEC-2026-0543: `chrono 0.4.46` unmaintained; no fixed version. Used throughout for
  timestamps. Migration to `time`/`jiff` is a major refactor (not done).
- RUSTSEC-2024-0449: `unsafe-libyaml 0.2.11` (via deprecated `serde_yaml`) unmaintained; no
  fixed version and no known CVE. It parses local config YAML only.
- Semgrep `rust.lang.security.temp-dir.temp-dir` (4 INFO hits per repo): test-only code creates
  `temp_dir()/invest-test-<uuid>` and `invest-cfg-<uuid>` with UUIDv4-unique names; not a
  product code path.

### False positives / verified safe
- No hardcoded secrets in working tree or git history (Gitleaks clean, 14/9 commits scanned).
- HTML report rendering in `format_report_html` escapes every interpolated symbol/name/text
  field with `escape_html`; settings UI writes DOM via `textContent` except constant SVG icons.
- No `unsafe` blocks in Rust code; no `eval`/`new Function`/`document.write` in plugin JS.
- The worker spawns the engine with an argument array and no `shell: true`; no command
  injection surface found.

## E. Changes implemented (uncommitted; awaiting approval to commit)

| File | Change |
|---|---|
| `invest-harness-plugins/crates/invest-mcp/src/http_main.rs` | Fail-closed HTTP auth, loopback-only `--no-auth`, constant-time token compare, tests |
| `invest-harness-plugins/crates/invest-core/src/lib.rs` | Trading212 https-only base URL validation + test; URL-encode history symbol |
| `invest-standalone/crates/invest-core/src/lib.rs` | Mirrored core fixes |
| `invest-harness-plugins/.github/workflows/ci.yml` | Pin actions to SHAs; fix JS syntax-check target |
| `invest-harness-plugins/cindy-plugin/node/worker.cjs` | 0700 dir / 0600 config file on POSIX |
| `invest-harness-plugins/SECURITY_AUDIT_REPORT.md` | This report |

Tests added: `constant_time_eq` + loopback bind unit tests (2), `t212_rejects_cleartext_remote_base_url`.

## F. Remaining risks

- Broker API keys are stored in plaintext inside `config.yaml` (by design of the plugin settings
  page). File permissions/ACL mitigate local other-user access; OS keyring/DPAPI integration
  would be a larger change and is recommended if the machine is shared or backed up unencrypted.
- `chrono` and `serde_yaml`/`unsafe-libyaml` are unmaintained (no known exploitable CVE here);
  plan a future migration.
- The plugin settings bridge uses `BroadcastChannel` inside the Cindy webview without message
  authentication; trust relies on the host webview boundary. Any page in that webview context
  could issue settings requests (same-origin host trust).
- Dynamic testing (Nuclei/Shannon/Strix) was not performed; no network scan of third-party
  services (Trading212/Yahoo) was done.
- GitHub Actions workflow hardening is unverified in a live runner.

## G. Verification (final)

- `gitleaks dir` + `gitleaks git` (both repos): **no leaks found**.
- `semgrep` (both repos): 4 INFO `temp-dir` hits in test modules only; no Medium/High.
- `osv-scanner`: 2 advisories, both unmaintained-crate informational, 0 fix versions.
- `trivy fs` (both repos): Cargo.lock + package-lock: **0 vulnerabilities, 0 secrets, 0 misconfigurations**.
- `cargo test --workspace`:
  - invest-harness-plugins: 23 core tests + 2 http-bin tests passed.
  - invest-standalone: 23 core tests passed.
- `npm run test:js` (harness): 4/4 pass.
- `node tests/ui/settings.spec.mjs`: all UI + axe WCAG checks passed.
- Live HTTP auth check: no token 401, wrong token 401, valid token 200; `--no-auth` on `0.0.0.0` refused with error.
- Plugin reinstalled from built binary; `invest_health` through Cindy returned portfolio OK.

## H. Recommendations

1. Approve and commit the uncommitted security fixes (or review the diff first).
2. Move broker credentials out of `config.yaml` into OS keyring/DPAPI (reuse `InvestSettings`
   keyring ideas) if the profile directory may be accessed by other users or synced.
3. Add OSV-Scanner (or `cargo audit` already present) and Semgrep/Trivy to the security CI job
   once pinned action SHAs are confirmed; keep `permissions: contents: read`.
4. Schedule a dependency migration from `chrono`/`serde_yaml` to maintained crates.
5. Treat dynamic/active pentesting as a separate approved exercise in an isolated test environment.

---

## Re-verification 2026-12-22 (WebUI release)

Scope: `invest-harness-plugins` at `1dc5ee4` (+ local WebUI fixes), harness-plugin
workspace (`invest-core`, `invest-mcp`, `invest-cli`, `invest-webui`, `cindy-plugin`).
No active pentest was run (`ACTIVE_PENTEST = no`; no Nuclei/Shannon/Strix/XBOW in
this environment).

### Scan results (re-run today)

| Check | Tool / version | Result |
|---|---|---|
| Secrets (tree + history) | Gitleaks 8.30.1 | 0 leaks |
| SAST | Semgrep 1.189.0 (`p/rust`, `p/javascript`, `p/secrets`) | 5 INFO `temp-dir` in `#[cfg(test)]` only, 0 Medium+ |
| Dependencies | OSV-Scanner 2.7.1 / `cargo audit` 0.23 | 2 unmaintained advisories (chrono, unsafe-libyaml), 0 exploitable CVE, 0 fix versions |
| Filesystem / secrets / config | Trivy 0.77.0 (cached DB) | 0 vulnerabilities, 0 secrets, 0 misconfigurations |
| JS dependencies | `npm audit` (root + cindy-plugin) | 0 |
| Rust checks | `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test --workspace` | clean, **36 tests passed** |
| Plugin JS | `npm run test:js` | **13 passed** |
| UI | Playwright (Chromium, Firefox, WebKit), axe WCAG 2.2 AA light/dark | **118 passed**, 8 skipped (visual on non-Chromium) |

### New attack surface reviewed: `invest-webui` (`invest serve`)

- API token from `internal_keys.json` (`webui_api_key` / `engine_api_key`),
  constant-time comparison, server refuses to start without a key; `--no-auth`
  is accepted only on a loopback bind (same policy as the HTTP MCP server).
- Static assets are compile-time constants - no user path reaches the
  filesystem. Report lookup goes through the stored-run list; training merge
  writes a fixed path; config writes are validated and written 0600 on POSIX.
- Broker secrets are masked in every API response and preserved when the mask
  is sent back; the mask/merge logic is unit tested (6 WebUI tests).
- WebUI renders untrusted values with `textContent`; hostile config/alert/error
  payloads are covered by the DOM-XSS Playwright spec.
- Residual: the token lives in browser `localStorage` - an XSS in the WebUI
  would be able to read it. Mitigations: no inline scripts, no `innerHTML` for
  data, CSP would be a further hardening step.

### Reliability fix found while re-running the UI suite

The schedule form could be overwritten by a late `/api/schedule` reply while the
user was editing it (Firefox caught it). `fillSchedule` now skips the inputs once
they were edited, and the flag resets after a successful save.

### Code quality snapshot

Desloppify (v7) after the 20-batch holistic review: **strict 70.7/100**
(overall 73.6, objective 76.1, verified 76.1). Remaining work is tracked in the
desloppify plan; nothing security-critical is open.

## Re-verification 2026-12-23 (overnight maintenance run)

Scope: `D:\AI\Plugins\PortfolioAI\harness-plugin` (branch `master`, HEAD `d80c6ed` at start,
clean tree). Static scanners only - no active exploitation.

| Tool | Command | Result |
|---|---|---|
| Gitleaks | `gitleaks detect --source .` | 1 historical finding: false positive in commit `7203b6c` - `TAX_PREFS_KEY` is a localStorage key name, not a secret. Source trees scan clean (`gitleaks dir crates cindy-plugin skills`). Constant renamed to `TAX_PREFS_STORE`. |
| Semgrep | `semgrep --config auto` | 2 warnings: `prototype-pollution-loop` in `settings-ui.js` and `invest-webui/assets/app.js`. Both path walkers now reject `__proto__` / `prototype` / `constructor` segments; the rule still matches the loop syntactically, so the findings stay visible as accepted, mitigated warnings. |
| Trivy | `trivy fs --scanners vuln,secret,misconfig` | 0 vulnerabilities in `Cargo.lock`, no secrets, no misconfigurations. |
| npm audit | `npm audit --omit=dev` | 0 vulnerabilities. |
| cargo audit | `cargo audit` | 2 unmaintained warnings only: `chrono 0.4.46` (RUSTSEC-2026-0543), `unsafe-libyaml 0.2.11` (RUSTSEC-2024-0449); no fixed version available. |

Fixed in this run (commit `80367b4`): prototype-pollution guards on config paths,
buffered engine stdout parsing with MCP handshake and timer cleanup in `worker.cjs`,
schedule envelope handling, boolean DOM props, legacy tax-preference migration,
and removal of the unused `settings.js` keyring/config stack.

Quality: cargo fmt clean, rust clippy (`--all-targets -D warnings`) clean via the
rustup toolchain, 44 Rust tests, 9 JS tests, 124 Playwright tests (8 skipped:
visual regression is Chromium-only). Desloppify strict score after re-import:
**70.9/100**.

## Re-verification 2026-12-25 (overnight maintenance run)

Scope: `D:\AI\Plugins\PortfolioAI\harness-plugin` (branch `master`, HEAD `570e5d1` at start,
clean tree). Static scanners only - no active exploitation; `PUSH=no` (local commit only).

| Tool | Command | Result |
|---|---|---|
| Gitleaks | git history + working tree | History: 1 false positive (old commit `7203b6ce`, `TAX_PREFS_KEY` localStorage key name, already renamed to `TAX_PREFS_STORE`). Working tree: 2 hits only in gitignored `target/debug/incremental` build artifacts; tracked sources clean. |
| Semgrep | `--config p/security-audit --config p/secrets`, excluding `target`, `node_modules`, `tests`, `test-results` | 0 findings. |
| OSV-Scanner | v2.7.1 `scan source --lockfile Cargo.lock --lockfile package-lock.json` | 328 + 5 packages; only informational unmaintained advisories: `chrono 0.4.46` (RUSTSEC-2026-0543), `unsafe-libyaml 0.2.11` (RUSTSEC-2024-0449); no fixed version. |
| Trivy | `fs --scanners vuln,secret,misconfig` (run from repo root, skipping `target`, `node_modules`, `test-results`, `.desloppify`) | 0 vulnerabilities in `Cargo.lock`, no secrets, no misconfigurations. |
| Cargo tests | `cargo test --workspace --offline` (baseline) | all workspace test binaries green (no Rust code changed in this run). Clippy unavailable on this host: clippy 0.1.100 vs rustc 1.99.1 (E0514 toolchain mismatch). |
| JS tests | `npm run test:js` | 11 passed (was 9; 2 regression tests added). |
| Playwright UI | `npm run test:ui` | 130 passed, 8 skipped (visual regression Chromium-only), 1.4m. |
| Desloppify | `desloppify scan` / `next` / `status` | Strict 70.9/100; objective queue complete; 14 subjective review items remain as backlog. |

### Fixed in this run

- **Settings bridge replayed mutating requests** (desloppify review finding
  `settings-bridge-replay`): the settings page re-posts a request every 1.5 s until the brain
  answers, and `main.js` executed every post - so a slow cold start could run `invest_broker_sync`
  or `config_write` several times. `settings-ui.js` now stamps each request with a per-page-load
  `session` token; `main.js` caches the in-flight/settled reply by `session + reqId` (TTL 5 min,
  max 200 entries) and a re-post only re-sends the stored reply. Regression test:
  `re-posted settings request is answered from cache, not executed twice`.
- **YAML config prototype keys** (`worker.cjs` `parseYaml`): keys named `__proto__`,
  `prototype` or `constructor` are skipped while parsing `config.yaml`. Regression test:
  `config keys never touch Object.prototype`.
- Reviewed recent settings UI/broker-card code: DOM strings are escaped via `escapeHtml`
  (double-quoted attributes), masked secret placeholders show only the last 4 characters,
  `setByPath` already rejects prototype segments, config file stays owner-only (`0600` on POSIX).

### Not tested / remaining

- Semgrep and Trivy exclude `tests/`; test fixtures were not scanned.
- Playwright visual regression snapshots are Chromium-only (8 skipped in webkit/firefox).
- Desloppify subjective findings (e.g. hand-written `renderSettings`/`gatherConfig` field
  pairs, broker field whitelist pruning unknown keys on save, YAML subset parser) remain open
  backlog - not security-critical, larger refactors.
- No secrets leaked in the new code; no HTTP endpoint changes in this run.
