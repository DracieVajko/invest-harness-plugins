# Testing

| What | Command | Where |
|---|---|---|
| Engine, page API, MCP, command line | `cargo test --workspace` | `crates/*` |
| Plugin script and worker | `npm run test:js` | `tests/js` |
| Plugin worker with the real engine | `cargo build -p invest-mcp`, then `INVEST_TEST_ENGINE=target/debug npm run test:js` | `tests/js/worker.test.cjs` |
| Page and plugin settings in a browser | `npm run test:ui` | `tests/ui` |

Setup: `npm ci`, then `npx playwright install chromium firefox webkit`.

No test uses the internet, a real broker or your settings. The browser tests run the real pages against an invented API (`webui.spec.mjs`) or an invented Cindy bridge (`fixtures/fake-bridge.mjs`).

## Browser tests

- `webui.spec.mjs`: the page: sign-in with the key in the address, every tab, settings, safe-mode confirmation, both languages, themes, keyboard, WCAG 2.2 AA (axe), no overflow from 320 to 1920 px, no holes in the overview. It runs under the real Content-Security-Policy, read from the server source.
- `settings.spec.mjs`, `accessibility.spec.mjs`, `responsive.spec.mjs`, `security.spec.mjs`: the settings page of the Cindy plugin.
- `visual.spec.mjs`: pictures of the plugin settings (Chromium). The text is hidden so that fonts of different systems do not matter.

Selectors are in `tests/ui/selectors.mjs`. Tags select a part: `npm run test:ui:smoke`, `test:ui:a11y`, `test:ui:visual`, `test:ui:security`.

After an intended visual change run `npm run test:ui:visual:update`, look at every changed PNG in `tests/ui/__screenshots__` and commit them with the change.

## CI

`ci.yml` runs formatting, clippy, all Rust and Node tests, the browser tests in Chromium, Firefox and WebKit, `cargo audit` and gitleaks on every push. `release.yml` tests and builds the downloads on Windows, Linux and macOS.

## By hand before a release

- [ ] Start the downloaded program on Windows and macOS, get past the system warning, open the page.
- [ ] Practice account of Trading 212: add a key, sync, compare with the app.
- [ ] Install the plugin in Cindy, change a setting, rename an account, sync.
- [ ] Read the page and the plugin settings with a screen reader (NVDA or VoiceOver). Automatic checks do not find everything.
