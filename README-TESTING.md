# Testing Guide — Invest Connector Settings UI

This project applies the **Unified UI Testing Strategy (VISTA)** to the single UI
surface in this repository: `cindy-plugin/settings.html` + `cindy-plugin/settings-ui.js`,
the settings page rendered in Cindy's plugin settings webview.

The page talks to the plugin brain through a `BroadcastChannel` bridge and receives
YAML config over `config_read` / `config_write`. UI tests run the **real page markup,
CSS and script** against a deterministic in-page fake bridge; the Rust engine, MCP
server and worker YAML I/O have their own suites (`cargo test --workspace`,
`npm run test:js`).

---

## 1. Tool selection — VISTA framework

| Dimension | Weight | Score (1–5) | Why |
|---|---:|---:|---|
| Visual Coverage | 20% | 4 | Structural screenshots across tabs, viewports, themes and states; cloud visual AI (Percy/Applitools) not wired. |
| Interface Scope | 25% | 5 | One web settings surface (HTML/CSS/JS). No native Android/iOS/desktop UI to drive with Espresso/XCUITest/Appium. |
| Scripting Model Fit | 20% | 5 | Team is code-first; Playwright JS keeps selectors, fixtures and assertions in one codebase. |
| Team Model Fit | 20% | 4 | Developers run `npm run test:ui` locally and in CI; no codeless QA handoff needed. |
| Architecture for Change | 15% | 4 | Role/label/text/data-tab selectors centralised in `tests/ui/selectors.mjs`; avoid brittle CSS/XPath chains. |

**Decision:** Playwright Test (`@playwright/test` 1.66) + `axe-core` + Playwright's
built-in `toHaveScreenshot` visual snapshots.

- **No Percy / Applitools / Chromatic:** they require a cloud account/token and this
  is a local open-source plugin with one small surface. Revisit if the plugin grows
  multiple UI surfaces or design review needs visual AI.
- **No Appium / Maestro / Espresso / XCUITest:** nothing native to drive. Revisit if
  the engine ever ships a native mobile/desktop client.
- **Test tiers (below) are implemented with Playwright tags and a browser matrix in
  `.github/workflows/ci.yml`.**

---

## 2. Test architecture

```
tests/ui/
├── selectors.mjs                 # shared selectors + tab names (single source of truth)
├── fixtures/
│   └── fake-bridge.mjs           # deterministic BroadcastChannel host + config store
├── helpers/
│   └── settings-page.mjs         # page object: goto, openTab, save, toast, writes
├── settings.spec.mjs             # functional / smoke / error handling  (@smoke, @regression)
├── accessibility.spec.mjs        # axe WCAG 2.2 AA, keyboard, targets, motion (@a11y)
├── responsive.spec.mjs           # 320–1920 overflow, zoom/text spacing, toast fit
├── security.spec.mjs             # hostile config/alert/error text DOM-XSS probes (@security)
├── webui.spec.mjs               # local WebUI console against a stubbed API host
├── visual.spec.mjs               # Chromium screenshot baselines            (@visual)
└── __screenshots__/chromium/     # reviewed visual baselines (32 PNGs)
playwright.config.mjs             # projects: chromium, firefox, webkit
```

- **Shared selectors:** element ids live in `tests/ui/selectors.mjs`; update a
  selector there when markup changes instead of grepping specs.
- **Fake bridge** (`fake-bridge.mjs`): mocks `BroadcastChannel` (`config_read`,
  `config_write`, `status`, `health`, `broker`, `alerts`) and the `cindy-ghost://`
  wake fetch. Configurable read/write/status/health errors, initial alerts and
  credentials. Replies are delivered with a 5 ms timer; no sleeps or network.
- **Page object**: `SettingsPage` wraps navigation, tab switching, saving, toast
  assertions and recorded writes/requests.
- **Console/page errors fail tests:** functional specs assert zero uncaught errors,
  zero console errors and zero native dialogs.
- **Plugin-brain guards:** `tests/js/main.test.cjs` asserts the assistant tool-call path
  rejects internal `config_read`/`config_write` while the settings BroadcastChannel still
  reads/writes config; `npm run test:js` runs it with the worker/config tests.
- **Security probes:** hostile `<img>/<svg>/<script>` payloads in config values,
  position alerts and bridge error messages must stay inert text in the DOM
  (`window.__xss` undefined, no injected elements/scripts).

### Running

```bash
npm ci                        # installs @playwright/test, axe-core, test font
npx playwright install --with-deps chromium firefox webkit

npm run test:ui:smoke         # Tier 1: Chromium, @smoke only
npm run test:ui               # Tier 2: all specs on chromium, firefox, webkit
npm run test:ui:a11y          # accessibility subset, all browsers
npm run test:ui:visual        # visual comparison, Chromium
npm run test:ui:visual:update # regenerate baselines (review the diff first!)
npm run test:ui:security      # hostile config/alert/error text (no DOM XSS)
npm run test:js               # Node unit tests: main.js security/bridge + worker/config
cargo test --workspace        # Rust engine + MCP tests
```

---

## 3. Tiered test distribution

| Tier | When | Command / CI job | Coverage | Budget |
|---|---|---|---|---|
| **1 — Smoke** | Every PR/push | `ui-smoke` job: `npx playwright test --project=chromium --grep @smoke` | Load + performance budget, 6 tabs & save buttons, config load, save writes config + toast, Test Connections | < 5 min (runs in seconds locally) |
| **2 — Regression** | Every push/PR (project override: suite is small, so the full matrix gates PRs too) | `ui-regression` matrix `chromium`, `firefox`, `webkit`: `npx playwright test --project=<browser>` | Functional + error paths + axe WCAG 2.2 AA light/dark + keyboard + 44px targets + reduced motion + responsive/reflow/text spacing + Chromium visual baselines | < 30 min (local ~45 s) |
| **3 — Release candidate** | Before release | Manual checklist below in the real Cindy host + `cargo test --workspace` + `npm run test:js` + `npm run test:ui` | Real bridge, real engine/config, screen-reader pass, host webview rendering | < 60 min |

CI jobs use pinned action SHAs (`actions/checkout`, `actions/setup-node`,
`actions/upload-artifact`) and upload `test-results/` + `playwright-report/` on
failure.

---

## 4. Quality gates

### Visual regression (Chromium baselines)

`tests/ui/visual.spec.mjs` captures **32 baselines**:

- all 6 tabs at **desktop 1280** and **mobile 375** in **light and dark** themes (24)
- tablet **768** (light general, dark alerts) and wide **1920** (light general, dark brokers)
- interactive states: alerts row present, enabled broker fields + demo mode, success
  toast (light), error toast (dark)

Baseline harness (`prepareVisual` in `visual.spec.mjs`):

- injects a bundled variable test font (`@fontsource-variable/inter`) so metrics and
  wrapping are identical on Windows/Linux/macOS;
- sets `-webkit-text-fill-color: transparent` so cross-OS glyph anti-aliasing cannot
  cause false diffs while **layout, spacing, colours, borders, controls, icons and
  shadows** are still compared;
- emulates reduced motion and disables animations/caret for screenshots.

Playwright compares with `maxDiffPixelRatio: 0.01`, `threshold: 0.2`.
**Text content, contrast and semantics are guarded by functional + axe specs**, not
by pixels.

**Approving a visual change:**
1. Run `npm run test:ui:visual`; open the diff images in `test-results/`.
2. If the change is intentional, run `npm run test:ui:visual:update`.
3. Inspect the changed PNGs in `tests/ui/__screenshots__/chromium/` and commit them
   with the UI change. Do not update baselines in CI.
4. Visual baselines are Chromium-only; cross-browser layout is enforced by the
   geometry/overflow specs that run on all three engines.

### Accessibility (WCAG 2.2 AA)

Automated gates (every browser):

- **axe-core** (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa`) on all 6 tabs
  in **light and dark** themes — 12 scans per browser; zero violations.
- **Accessible names:** every visible form control has a label/aria-label; every
  button, link and tab has an accessible name.
- **Touch targets:** every interactive control (including wrapping labels for
  checkboxes and toggles) is at least **44×44 CSS px**.
- **Keyboard:** WAI-ARIA tablist pattern — Left/Right move + activate, Home/End jump,
  wrapping, roving `tabindex`; visible focus rings on tabs, inputs, buttons, toggles
  and checkboxes; alert form submits with Enter; save activates with Enter.
- **Reduced motion:** `prefers-reduced-motion: reduce` removes transitions on toast,
  tabs, buttons, toggles and inputs.
- **Reflow / zoom:** no horizontal overflow at 320–1920 px (320 px = 400% zoom,
  640 px = 200% zoom) across all tabs; WCAG text-spacing overrides at 320 px; long
  error toast stays inside a 320 px viewport.
- **Status announcements:** toast is `role="status"` + `aria-live="polite"`;
  `#positionAlerts` is `aria-live="polite"`; decorative toast icon is `aria-hidden`.
- **Injection safety:** config fields, alert rows and toasts render untrusted values
  with `textContent`/`.value`; `npm run test:ui:security` probes this on all browsers.

**Automated tools catch roughly 30–50% of accessibility issues — a manual
screen-reader pass is required per release:**

- [ ] Windows — NVDA + Firefox/Chrome (Cindy desktop host)
- [ ] macOS — VoiceOver + Safari (if supported)
- [ ] Android/iOS — TalkBack / VoiceOver (only if settings are exposed there)
- [ ] Navigate all 6 tabs with arrow keys/Enter; focus order is logical; focus ring
      visible everywhere.
- [ ] Load settings, change a value, save; toast "Saved to config.yaml." is
      announced; error toast is announced.
- [ ] Add and remove a position alert; row content, Remove button label and live
      update are readable.
- [ ] Test 200% browser zoom, light and dark OS themes, and reduced-motion setting
      in the real Cindy webview.

Record the date, OS/webview version and screen reader in the release notes/PR.

---

## 5. Browser, viewport and theme matrix

| Axis | Covered automatically | Notes |
|---|---|---|
| Browsers | Chromium, Firefox, WebKit (Playwright 1.66, pinned) | Same three engines behind Chrome/Edge/Firefox/Safari; WebKit covers macOS/Linux webview baseline. |
| Viewports | 320, 375, 640, 768, 1280, 1920 px | Full functional + responsive suite sets its own viewport; overflow check loops all tabs × widths. |
| Themes | light, dark (`prefers-color-scheme`) | axe + visual snapshots in both; dark tokens added with `color-scheme` support. |
| States | default, broker enabled/demo, alert row, success toast, error toast, empty/error reads, long toast, reset defaults | `@regression` functional + visual state specs. |
| Host | Fake bridge (automated); real Cindy host (manual) | Fake bridge covers settings UI logic; real host/engine path is the Tier 3 manual gate. |
| RTL | N/A | Page copy is English-only (`lang="en"`); revisit if localized. |
| Native devices | N/A | Web settings surface only; no Appium/Maestro needed. |

---

## 6. Performance and flakiness

- **Performance budget:** initial load + config render + engine connected status must
  complete in **< 3000 ms** in the smoke/load test (local file; check includes browser
  startup of the test page).
- **No arbitrary sleeps:** tests rely on Playwright auto-waiting locators and the 5 ms
  deterministic fake-bridge replies. The 2.8 s toast dismissal test uses an explicit
  condition timeout, not `waitForTimeout`.
- **Retries:** `0` locally, `2` in CI only (Playwright config). Traces and screenshots
  are captured only on failure/retry; CI uploads them as artifacts.
- **Flakiness policy:** if a test fails intermittently twice in a week, quarantine it
  with an issue link/tag and fix or remove within one sprint; do not raise retries or
  blindly accept diffs. Review failed CI artifacts during weekly maintenance.

---

## 7. Maintenance cadence

| Frequency | Action |
|---|---|
| Every PR/push | Tier 1 smoke, then Tier 2 regression matrix (CI `ui-smoke` + `ui-regression`). |
| Weekly | Spot-check failed-test artifacts / flaky reports; keep `npm ci` + Playwright version pinned. |
| Per release | Manual screen-reader + real Cindy host checklist above; `cargo test --workspace`; `npm run test:js`; review visual diff history. |
| Quarterly | Re-score VISTA (new tools/cloud visual service?), review viewport/theme matrix, review visual baselines, refresh test font/Playwright only with reviewed lockfile. |
| Annually | Full strategy review; reconsider Percy/Applitools only if multi-surface/QA team requires it. |

---

## 8. Escalation path

```
UI test failure
  ├─ Page/console error or functional assert → fix settings-ui.js/settings.html; re-run affected spec
  ├─ Visual diff → review test-results diff → intentional? update baselines & commit; regression? fix UI or selector
  ├─ axe violation → fix immediately (blocks merge); re-run all tabs in light+dark
  ├─ Layout/overflow at any width → fix CSS; re-run responsive spec on all browsers
  ├─ Flaky under CI retries → open issue, quarantine with tracking link, fix within one sprint
  └─ Real-host or screen-reader issue → not caught by automated bridge → reproduce in Cindy host, add regression test if possible
```

---

## 9. Known limitations

- UI tests use a fake bridge; the real `main.js` ↔ `worker.cjs` ↔ `invest-mcp`
  round-trip is covered by `tests/js/worker.test.cjs`, Rust tests and the manual
  Tier 3 host smoke — not by Playwright E2E.
- Visual baselines are Chromium-rendered; exceptions: glyph painting is hidden for
  cross-OS stability and text visual verification is via DOM/axe checks.
- No cloud visual AI / cross-device farm: no budget or need for a single-page web
  settings surface.
- Screen-reader verification is manual per the checklists above.
