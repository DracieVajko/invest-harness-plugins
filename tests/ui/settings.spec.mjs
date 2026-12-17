// UI test for cindy-plugin/settings.html
// Run: NODE_PATH=$(npm root -g) node tests/ui/settings.spec.mjs
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const axeSource = require('axe-core').source;

const file = pathToFileURL(
  path.resolve(process.cwd(), 'cindy-plugin/settings.html')
).href;

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -- ' + detail : ''}`);
  if (!ok) failures++;
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const pageErrors = [];
const consoleErrors = [];
let dialogs = 0;
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('dialog', (d) => { dialogs += 1; d.accept(); });

// Fake the plugin bridge so the page gets answers without the Cindy host.
await page.addInitScript(() => {
  const FAKE_CONFIG = {
    general: { data_dir: 'C:\\Users\\Randall\\AppData\\Roaming\\invest-connector', log_level: 'INFO', timezone: 'UTC' },
    broker: {
      default: 'trading212',
      trading212: { api_key: null, api_secret: null, base_url: 'https://live.trading212.com/api/v0', demo: false },
      alpaca: { api_key: null, api_secret: null, base_url: 'https://paper-api.alpaca.markets', paper: true },
      ibkr: { host: '127.0.0.1', port: 4002, client_id: 1, readonly: true },
    },
    alerts: { default_take_profit: 500, default_stop_loss: -100, check_interval_minutes: 15 },
    risk: { trailing_stop_pct: 5, max_position_pct: 10, max_sector_pct: 25, stop_loss_pct: 8, max_daily_trades: 10 },
    news: { lookahead_hours: 28, enabled_yahoo: true, enabled_alpha_vantage: false, enabled_finnhub: false, track_symbols: [] },
    pie_builder: { default_risk_profile: 'moderate', max_stocks: 20, preferred_sectors: [], excluded_symbols: [] },
    market_data: { primary_provider: 'yahoo', cache_ttl_seconds: 300 },
    signals: { lookback_days: 252, min_signal_strength: 0.3, enable_technical: true, enable_fundamental: false, enable_sentiment: false, enable_ml: false },
    trading: { paper_trading: true, min_order_value: 10, slippage_tolerance_bps: 10 },
    reporting: { multi_run_per_day: true, run_schedule: '0 6,12,18 * * *' },
  };
  window.__fakeConfig = FAKE_CONFIG;
  window.__writes = [];
  window.__alerts = [];

  class FakeBroadcastChannel {
    constructor(name) { this.name = name; this.onmessage = null; this._listeners = []; }
    postMessage(msg) {
      if (!msg || msg.type !== 'settings-request') return;
      const reqId = msg.reqId;
      const respond = (payload) => {
        payload.type = 'settings-response';
        payload.reqId = reqId;
        const ev = { data: payload };
        if (typeof this.onmessage === 'function') this.onmessage(ev);
        this._listeners.forEach((fn) => fn(ev));
      };
      setTimeout(() => {
        const args = msg.args || {};
        if (msg.action === 'config_read') respond({ ok: true, config: window.__fakeConfig });
        else if (msg.action === 'config_write') { window.__writes.push(args); window.__fakeConfig = args; respond({ ok: true }); }
        else if (msg.action === 'status') respond({ ok: true, status: 'Portfolio Value: $0.00\nConnectivity: OK' });
        else if (msg.action === 'health') respond({ ok: true, health: 'Portfolio Value: $0.00\nPositions: 0' });
        else if (msg.action === 'broker') respond({ ok: true, result: 'Synced 0 positions from 1 broker(s), 0 failed' });
        else if (msg.action === 'alerts') {
          if (args.action === 'list') {
            const result = window.__alerts.length
              ? window.__alerts.map((a) => a.symbol + ' | TP Some(' + a.take_profit + ') | SL Some(' + a.stop_loss + ') | trailing None% | enabled').join('\n')
              : 'No alert rules set.';
            respond({ ok: true, result });
          } else if (args.action === 'set') {
            window.__alerts.push(args);
            respond({ ok: true, result: 'Alert set for ' + args.symbol });
          } else if (args.action === 'remove') {
            window.__alerts = window.__alerts.filter((a) => a.symbol !== args.symbol);
            respond({ ok: true, result: 'Alert removed for ' + args.symbol });
          } else {
            respond({ ok: true, result: 'No alerts triggered.' });
          }
        } else respond({ ok: false, error: { message: 'unknown action' } });
      }, 5);
    }
    addEventListener(type, fn) { if (type === 'message') this._listeners.push(fn); }
    removeEventListener(type, fn) { this._listeners = this._listeners.filter((l) => l !== fn); }
    close() {}
  }
  window.BroadcastChannel = FakeBroadcastChannel;

  // The wake fetch is a Cindy-host route; keep the console clean in Chromium.
  const realFetch = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (url, opts) {
    if (typeof url === 'string' && url.indexOf('cindy-ghost://') === 0) {
      return Promise.resolve(new Response('{}', { status: 200 }));
    }
    return realFetch ? realFetch(url, opts) : Promise.reject(new Error('fetch unavailable'));
  };
});

await page.goto(file);
await page.waitForLoadState('domcontentloaded');
await page.waitForFunction(() => {
  const n = document.getElementById('dataDir');
  return n && n.value.includes('invest-connector');
}, null, { timeout: 5000 }).catch(() => {});

// 1. Loads without uncaught JS errors
check('page loads without uncaught errors', pageErrors.length === 0, pageErrors.join('; '));

// 2. Title and main sections present
check('has settings title', (await page.title()).includes('Invest'));

// 3. All six tabs exist
const tabs = await page.locator('.tab').count();
check('six tabs rendered', tabs === 6, `found ${tabs}`);

// 4. Tab switching works for every tab
for (const name of ['general', 'brokers', 'alerts', 'news', 'pie', 'advanced']) {
  await page.click(`.tab[data-tab="${name}"]`);
  const visible = await page.locator(`#tab-${name}`).isVisible();
  check(`tab "${name}" switches and shows content`, visible);
}

// 5. Broker toggle shows/hides its fields (checkbox is visually hidden; click the slider)
await page.click('.tab[data-tab="brokers"]');
await page.click('#trading212Enabled + .toggle-slider');
check('trading212 fields shown when enabled', await page.locator('#trading212Fields').isVisible());
await page.click('#trading212Enabled + .toggle-slider');
check('trading212 fields hidden when disabled', !(await page.locator('#trading212Fields').isVisible()));

// 6. Config loads from the bridge into the form
check('config loads into form (log level)', (await page.inputValue('#logLevel')) === 'INFO');
check('config loads into form (timezone)', (await page.inputValue('#timezone')) === 'UTC');

// 7. Every tab has its own visible save button
for (const name of ['general', 'brokers', 'alerts', 'news', 'pie', 'advanced']) {
  await page.click(`.tab[data-tab="${name}"]`);
  const visible = await page.locator(`#tab-${name} [id^="btn-save-"]`).first().isVisible();
  check(`tab "${name}" has a visible save button`, visible);
}

// 8. Saving shows an animated toast, not a dialog, and writes config
const writesBefore = await page.evaluate(() => window.__writes.length);
await page.click('.tab[data-tab="alerts"]');
await page.click('#btn-save-alerts');
await page.waitForFunction(() => document.getElementById('toast').classList.contains('show'), null, { timeout: 5000 }).catch(() => {});
const toastText = await page.locator('#toast .toast-text').textContent();
const writesAfter = await page.evaluate(() => window.__writes.length);
check('saving shows the toast', (toastText || '').toLowerCase().includes('saved'), toastText || 'no toast');
check('saving writes the config', writesAfter > writesBefore, `${writesBefore} -> ${writesAfter}`);
check('saving does not open a dialog', dialogs === 0, `${dialogs} dialog(s)`);

// 9. Alert preview updates live from the fields
await page.fill('#defaultTakeProfit', '750');
check('alert preview updates take profit', (await page.locator('#ruleTp').textContent()) === '+750');
await page.fill('#defaultStopLoss', '-50');
check('alert preview updates stop loss', (await page.locator('#ruleSl').textContent()) === '-50');
await page.fill('#trailingStop', '7');
check('alert preview updates trailing stop', (await page.locator('#ruleTrail').textContent()) === '7');
await page.fill('#alertInterval', '30');
check('alert preview updates interval', (await page.locator('#ruleInterval').textContent()) === '30');

// 10. Position alerts can be added inline and removed
await page.fill('#alertSymbol', 'AAPL');
await page.click('#btn-add-alert');
await page.waitForFunction(() => document.getElementById('positionAlerts').textContent.includes('AAPL'), null, { timeout: 5000 }).catch(() => {});
check('position alert added inline', (await page.locator('#positionAlerts').textContent()).includes('AAPL'));
await page.click('button[aria-label="Remove alert for AAPL"]');
await page.waitForFunction(() => !document.getElementById('positionAlerts').textContent.includes('AAPL'), null, { timeout: 5000 }).catch(() => {});
check('position alert removed inline', !(await page.locator('#positionAlerts').textContent()).includes('AAPL'));

// 11. Test Connections button shows result in-page
await page.click('.tab[data-tab="general"]');
await page.click('text=Test Connections');
await page.waitForFunction(() => {
  const d = document.getElementById('engineDetail');
  return d && !d.hidden && d.textContent.includes('Portfolio Value');
}, null, { timeout: 5000 }).catch(() => {});
check('"Test Connections" shows health in page', await page.evaluate(() => {
  const d = document.getElementById('engineDetail');
  return !!d && !d.hidden && d.textContent.includes('Portfolio Value');
}));

// 12. Reset to defaults restores the field values
await page.click('.tab[data-tab="advanced"]');
await page.fill('#lookbackDays', '100');
await page.click('#btn-reset-advanced');
check('reset restores defaults', (await page.inputValue('#lookbackDays')) === '252');

// 13. Every input that matters has an accessible name (label or aria)
const unnamed = await page.evaluate(() => {
  const out = [];
  for (const el of document.querySelectorAll('input:not([type=hidden]), select, textarea')) {
    const id = el.id;
    const labelled =
      (id && document.querySelector(`label[for="${id}"]`)) ||
      el.closest('label') ||
      el.getAttribute('aria-label') ||
      el.getAttribute('placeholder');
    if (!labelled) out.push(id || el.outerHTML.slice(0, 60));
  }
  return out;
});
check('all form controls have an accessible name', unnamed.length === 0, unnamed.join(', '));

// 14. Touch targets >= 44px for buttons
const smallButtons = await page.evaluate(() => {
  const out = [];
  for (const b of document.querySelectorAll('button')) {
    const r = b.getBoundingClientRect();
    if (r.height > 0 && r.height < 44) out.push(`${b.textContent.trim()} (${Math.round(r.height)}px)`);
  }
  return out;
});
check('buttons are at least 44px tall', smallButtons.length === 0, smallButtons.join(', '));

// 15. Responsive: renders at mobile width without horizontal overflow
await page.setViewportSize({ width: 375, height: 812 });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
check('no horizontal overflow at 375px', overflow <= 1, `overflow ${overflow}px`);

// 16. Password-type inputs for secrets
const secretTypes = await page.evaluate(() => {
  const bad = [];
  for (const [id, label] of [['trading212ApiKey', 'api'], ['trading212ApiSecret', 'secret'], ['alpacaApiKey', 'api'], ['alpacaApiSecret', 'secret']]) {
    const el = document.getElementById(id);
    if (el && el.type !== 'password') bad.push(`${id}=${el.type}`);
  }
  return bad;
});
check('API key inputs are masked (type=password)', secretTypes.length === 0, secretTypes.join(', '));

// 17. axe-core WCAG 2.2 AA scan
await page.setViewportSize({ width: 1280, height: 900 });
await page.addScriptTag({ content: axeSource });
for (const tab of ['general', 'brokers', 'alerts', 'news', 'pie', 'advanced']) {
  await page.click(`.tab[data-tab="${tab}"]`);
  const result = await page.evaluate(async () => {
    const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.map((v) => `${v.id} (${v.impact}, ${v.nodes.length} nodes): ${v.help}`);
  });
  check(`axe wcag2aa clean on "${tab}"`, result.length === 0, result.join('; '));
}

console.log(`\nconsole errors: ${consoleErrors.length ? consoleErrors.join(' | ') : 'none'}`);
await browser.close();

console.log(failures === 0 ? '\nALL UI CHECKS PASSED' : `\n${failures} UI CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
