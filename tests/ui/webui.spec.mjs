// WebUI tests: the real assets from crates/invest-webui/assets served by a
// deterministic Node host that stubs the JSON API (no engine, no network).

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const axeSource = require('axe-core').source;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ASSETS = path.resolve(HERE, '..', '..', 'crates', 'invest-webui', 'assets');

const CONFIG = {
  general: { data_dir: 'C:\\data\\invest-connector', log_level: 'INFO', timezone: 'UTC', run_id_prefix: 'run' },
  broker: {
    default: 'trading212',
    trading212: { api_key: '••••••••', api_secret: '••••••••', base_url: 'https://demo.trading212.com/api/v0', demo: true, timeout_seconds: 30 },
    alpaca: { api_key: null, api_secret: null, base_url: 'https://paper-api.alpaca.markets', paper: true },
    ibkr: { host: '127.0.0.1', port: 4002, client_id: 1, readonly: true },
  },
  portfolio: { base_currency: 'EUR', rebalance_threshold_pct: 5.0, min_cash_reserve_pct: 5.0, max_positions: 20 },
  market_data: { primary_provider: 'yahoo', fallback_providers: [], cache_ttl_seconds: 300, rate_limit_per_minute: 60, enable_premarket: false, enable_afterhours: false },
  signals: { lookback_days: 252, min_signal_strength: 0.3, enable_technical: true, enable_fundamental: false, enable_sentiment: false, enable_ml: false, rsi_period: 14, rsi_oversold: 30, rsi_overbought: 70, macd_fast: 12, macd_slow: 26, macd_signal: 9, bb_period: 20, bb_std_dev: 2, ma_short: 20, ma_long: 50 },
  risk: { max_position_pct: 10, max_sector_pct: 25, max_correlation: 70, stop_loss_pct: 8, trailing_stop_pct: 5, max_daily_trades: 10, var_confidence: 0.95, var_horizon_days: 1 },
  trading: { paper_trading: true, max_daily_loss_pct: 2, max_open_orders: 20, order_timeout_seconds: 300, slippage_tolerance_bps: 10, enable_fractional: true, min_order_value: 10 },
  reporting: { output_dir: 'C:\\data\\reports', template_dir: null, formats: ['json', 'markdown'], include_charts: false, chart_theme: 'light', retention_days: 90 },
  storage: { backend: 'file', sqlite_path: 'C:\\data\\invest.db', redis_url: null, backup_enabled: true, backup_interval_hours: 24, backup_retention_days: 7 },
  earnings: { enabled: true, lookahead_days: 7, track_holdings_only: true, alert_on_surprise: false, surprise_threshold_pct: 5 },
  advanced: { enable_experimental: false, debug_mode: false, profile_performance: false },
};

const PORTFOLIO = {
  account_id: 'invest_main',
  total_value: '50023.73',
  cash: '49694.37',
  invested: '329.36',
  unrealized_pnl: '2.82',
  realized_pnl: '0',
  day_change: '2.29',
  day_change_pct: '0.0045',
  positions: {
    AAPL: { symbol: 'AAPL', quantity: '1', avg_cost: '326.54', current_price: '329.36', market_value: '329.36', unrealized_pnl: '2.82', unrealized_pnl_pct: '0.86' },
  },
};

const MARKET = {
  indices: { SPY: { symbol: 'SPY', change_pct: '1.42' }, QQQ: { symbol: 'QQQ', change_pct: '1.37' } },
  vix: '17.52',
  sector_performance: { Technology: '1.45', Energy: '2.18', Healthcare: '0.27', Utilities: '0.76' },
  market_breadth: { advancing: 16, declining: 0, advancing_pct: '100' },
};

const daysAgo = (days) => new Date(Date.now() - days * 86400_000).toISOString();
const RUNS = [
  { id: 'c3721ebf-0991-4959-843c-15ebfc40ebfc', generated_at: daysAgo(1), total_value: '50023.73', risk_score: '7.47', positions: 1 },
  { id: '2f4ed5df-236f-4983-93d3-685a56da8fbd', generated_at: daysAgo(10), total_value: '49820.10', risk_score: '7.50', positions: 1 },
  { id: '35cd9d61-280f-496d-a746-2fc9c687774d', generated_at: daysAgo(45), total_value: '49240.42', risk_score: '7.40', positions: 1 },
];

const HEALTH = { portfolio_value: '50023.73', positions_count: 1, last_update: '2026-12-17T19:46:04Z', market_data_fresh: true, connectivity_ok: true, warnings: [] };

const SCHEDULE = { enabled: true, interval_minutes: 360, run_on_start: false };

function startHost() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (req.method === 'GET' && (url.pathname === '/' )) return send(200, fs.readFileSync(path.join(ASSETS, 'index.html')), 'text/html');
    if (req.method === 'GET' && url.pathname === '/styles.css') return send(200, fs.readFileSync(path.join(ASSETS, 'styles.css')), 'text/css');
    if (req.method === 'GET' && url.pathname === '/app.js') return send(200, fs.readFileSync(path.join(ASSETS, 'app.js')), 'text/javascript');

    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const payload = body ? JSON.parse(body) : null;
      requests.push({ method: req.method, path: url.pathname + url.search, body: payload });

      const schedule = { ...SCHEDULE, next_run_at: '2026-12-17T23:46:00Z', last_run_at: null, last_run_ok: null, last_run_error: null, running: false };
      if (req.method === 'GET' && url.pathname === '/api/meta') return send(200, { name: 'Invest WebUI', version: '0.1.0', github: 'https://github.com/DracieVajko/invest-harness-plugins' });
      if (url.pathname === '/api/overview') return send(200, { health: HEALTH, portfolio: PORTFOLIO, alerts: [{ symbol: 'MSFT', take_profit: '100', stop_loss: '-50', trailing_stop_pct: null, enabled: true }], runs: RUNS, schedule, brokers: ['trading212'] });
      if (url.pathname === '/api/portfolio') return send(200, PORTFOLIO);
      if (url.pathname === '/api/market') return send(200, MARKET);
      if (url.pathname === '/api/reports') return send(200, RUNS);
      if (url.pathname.startsWith('/api/reports/')) return send(200, { id: RUNS[0].id, report: { id: RUNS[0].id, portfolio_summary: { total_value: '50023.73' } } });
      if (url.pathname === '/api/config' && req.method === 'GET') return send(200, { config: CONFIG, schedule, path: 'C:\\data\\config.yaml' });
      if (url.pathname === '/api/config' && req.method === 'PUT') return send(200, { ok: true, config: payload.config, path: 'C:\\data\\config.yaml', restart_required: true });
      // Mirrors the real API: the editable fields are nested under `schedule`.
      if (url.pathname === '/api/schedule' && req.method === 'GET') return send(200, { schedule, running: false, next_run_at: schedule.next_run_at, last_run_at: null, last_run_ok: null, last_run_error: null });
      if (url.pathname === '/api/schedule' && req.method === 'PUT') return send(200, { schedule: { ...schedule, ...payload }, running: false, next_run_at: schedule.next_run_at, last_run_at: null, last_run_ok: null, last_run_error: null });
      if (url.pathname === '/api/training') return send(200, { runs: 2, merged_records: 5, path: 'C:\\data\\training\\merged.jsonl', pack_repository: 'https://github.com/DracieVajko/portfolio-training-pack' });
      if (url.pathname === '/api/training/merge') return send(200, { ok: true, added: payload.items.length, skipped: 0, total: payload.items.length });
      if (url.pathname === '/api/update') return send(200, { checked: true, current: '0.1.0', latest: '0.2.0', update_available: true, url: 'https://github.com/DracieVajko/invest-harness-plugins/releases' });
      if (url.pathname === '/api/analyze') return send(200, { run_id: 'new-run-id', report: { id: 'new-run-id' }, markdown: '# Report' });
      if (url.pathname === '/api/tax') return send(200, { plan: { year: 2026, as_of: '2026-12-23', sell_by: '2026-12-31', tax_without_harvest: { tax_base: 1480, total_levies: 518, income_tax: 281.2, health_contribution: 236.8, net_short_term: 1980, exemption_used: 500 }, tax_with_harvest: { tax_base: 480, total_levies: 168, income_tax: 91.2, health_contribution: 76.8, net_short_term: 980, exemption_used: 500 }, max_savings: 350, candidates: [{ symbol: 'LOSS', quantity: 10, unrealized_loss: 1000, held_days: 100, short_term: true, useful_loss: 1000, status: 'useful' }], notes: ['Informational estimate, not tax advice.'] }, markdown: '# Tax estimate' });
      if (url.pathname === '/api/sync') return send(200, { results: [{ broker: 'trading212', positions: 1, cash: '49694.37' }] });
      return send(404, { error: 'not found: ' + url.pathname });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, requests, url: `http://127.0.0.1:${port}/` });
    });
  });
}

let host;
test.beforeAll(async () => {
  host = await startHost();
});
test.afterAll(async () => {
  await new Promise((resolve) => host.server.close(resolve));
});

async function open(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto(host.url);
  await expect(page.locator('#connState')).toHaveText('Connected');
  return errors;
}

test.describe('webui', () => {
  test('loads with no errors and renders every overview widget', async ({ page }) => {
    const errors = await open(page);
    await expect(page).toHaveTitle(/Invest WebUI/);
    await expect(page.locator('.tab')).toHaveCount(8);
    for (const id of ['health', 'value', 'trend', 'pnl', 'risk', 'allocation', 'market', 'alerts', 'schedule', 'runs']) {
      await expect(page.locator(`.widget[data-widget="${id}"]`)).toBeVisible();
    }
    await expect(page.locator('.widget[data-widget="value"] .widget-main')).toHaveText('$50,023.73');
    await expect(page.locator('.widget[data-widget="allocation"] path.slice')).toHaveCount(2);
    expect(errors).toEqual([]);
  });

  test('widgets are customizable and the choice persists', async ({ page }) => {
    await open(page);
    await page.locator('details.customizer summary').click();
    await page.locator('#w-market').uncheck();
    await expect(page.locator('.widget[data-widget="market"]')).toBeHidden();

    await page.locator('[aria-label="Move Market up"]').click();
    await page.reload();
    await expect(page.locator('#connState')).toHaveText('Connected');
    await expect(page.locator('.widget[data-widget="market"]')).toBeHidden();
    await page.locator('details.customizer summary').click();
    const order = await page.evaluate(() => JSON.parse(localStorage.getItem('invest.widgets')).order);
    expect(order.indexOf('market')).toBeLessThan(order.indexOf('alerts'));
  });

  test('trend chart has a time-range picker and a hover tooltip with min/max and P&L', async ({ page }) => {
    await open(page);
    const trend = page.locator('.widget[data-widget="trend"]');
    await expect(trend).toBeVisible();
    await expect(trend.locator('.trend-chart path.trend-line')).toHaveCount(1);
    await expect(trend.locator('.range-btn')).toHaveCount(7);
    await expect(trend.locator('.range-btn[aria-pressed="true"]')).toHaveText('1M');

    // Only runs inside the range count: 1M shows 2 of the 3 fixture runs.
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('2 runs');
    await trend.locator('.range-btn', { hasText: 'MAX' }).click();
    await expect(trend.locator('.range-btn[aria-pressed="true"]')).toHaveText('MAX');
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('3 runs');
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('min');
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('max');

    // Hovering the plot shows the crosshair and the tooltip for the nearest run.
    const box = await trend.locator('.trend-chart').boundingBox();
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.5);
    await expect(trend.locator('.trend-tooltip')).toBeVisible();
    await expect(trend.locator('.trend-tooltip')).toContainText('since');
    await expect(trend.locator('.trend-tooltip .delta')).toHaveCount(1);
    await expect(trend.locator('.trend-dot')).toBeVisible();

    await page.mouse.move(0, 0);
    await expect(trend.locator('.trend-tooltip')).toBeHidden();

    // The chosen range survives a reload.
    await page.reload();
    await expect(page.locator('#connState')).toHaveText('Connected');
    await expect(page.locator('.widget[data-widget="trend"] .range-btn[aria-pressed="true"]')).toHaveText('MAX');
  });

  test('portfolio tab shows summary, positions and the allocation legend', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="portfolio"]').click();
    await expect(page.locator('#portfolioSummary .stat')).toHaveCount(5);
    await expect(page.locator('#positionsTable tbody tr')).toHaveCount(1);
    await expect(page.locator('#positionsTable tbody')).toContainText('AAPL');
    await expect(page.locator('#portfolioSummary')).toContainText('$50,023.73');
  });

  test('reports list opens a stored run', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="reports"]').click();
    await page.locator('#reportList button').first().click();
    await expect(page.locator('#reportBody')).toContainText('portfolio_summary');
    await expect(page.locator('#reportTitle')).toContainText('Report');
  });

  test('settings render every section and saving sends the edited values', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="settings"]').click();
    await expect(page.locator('#settingsForm .settings-section')).toHaveCount(Object.keys(CONFIG).length);
    await expect(page.locator('#cfg-broker-trading212-api-key')).toHaveValue('••••••••');
    await expect(page.locator('#cfg-broker-trading212-api-key')).toHaveAttribute('type', 'password');

    // Sections are collapsed by default; only general and broker start open.
    await page.locator('#settingsForm summary', { hasText: 'Risk' }).click();
    await page.locator('#cfg-risk-max-daily-trades').fill('7');
    await page.locator('#settingsForm summary', { hasText: 'Trading' }).click();
    await page.locator('#cfg-trading-paper-trading').uncheck();
    await page.locator('#btn-save-config').click();
    await expect(page.locator('#toast')).toHaveClass(/show/);
    await expect(page.locator('#toast .toast-text')).toContainText('saved');

    const put = host.requests.filter((r) => r.method === 'PUT' && r.path === '/api/config').pop();
    expect(put.body.config.risk.max_daily_trades).toBe(7);
    expect(put.body.config.trading.paper_trading).toBe(false);
    expect(put.body.config.broker.trading212.api_key).toBe('••••••••');
  });

  test('schedule loads from the API and saves changes', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="schedule"]').click();
    await expect(page.locator('#scheduleEnabled')).toBeChecked();
    await expect(page.locator('#scheduleInterval')).toHaveValue('360');
    await page.locator('#scheduleInterval').fill('45');
    await page.locator('#scheduleRunOnStart').check();
    await page.locator('#scheduleForm button[type="submit"]').click();
    await expect(page.locator('#toast .toast-text')).toContainText('Schedule saved');

    const put = host.requests.filter((r) => r.method === 'PUT' && r.path === '/api/schedule').pop();
    expect(put.body).toEqual({ enabled: true, interval_minutes: 45, run_on_start: true });
  });

  test('training data can be merged from pasted JSONL', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="training"]').click();
    await expect(page.locator('#trainingStats')).toContainText('Merged records');
    await expect(page.locator('#trainingStats')).toContainText('5');
    await page.locator('#trainingText').fill('{"run_id":"a"}\n{"run_id":"b"}');
    await page.locator('#btn-merge-training').click();
    await expect(page.locator('#toast .toast-text')).toContainText('2 added');

    const post = host.requests.filter((r) => r.method === 'POST' && r.path === '/api/training/merge').pop();
    expect(post.body.items).toEqual([{ run_id: 'a' }, { run_id: 'b' }]);
  });

  test('update check shows the latest release', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="support"]').click();
    await page.locator('#btn-update').click();
    await expect(page.locator('#updateText')).toContainText('Update available: 0.2.0');
    await expect(page.locator('#updateText')).toContainText('0.1.0');
  });

  test('theme toggle switches light and dark and remembers it', async ({ page }) => {
    await open(page);
    const initial = await page.evaluate(() => document.documentElement.dataset.theme || 'auto');
    await page.locator('#btn-theme').click();
    const after = await page.evaluate(() => document.documentElement.dataset.theme);
    expect(after).not.toBe(initial);
    await page.reload();
    await expect(page.locator('#connState')).toHaveText('Connected');
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(after);
  });

  test('tax (SK) tab calculates levies and harvest plan from the API', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="tax"]').click();
    await page.locator('#taxGains').fill('1980');
    await page.locator('#taxLosses').fill('1000');
    await page.locator('#taxForm button[type="submit"]').click();
    await expect(page.locator('#taxResult')).toBeVisible();
    await expect(page.locator('#taxSummary')).toContainText('518,00 EUR');
    await expect(page.locator('#taxSummary')).toContainText('350,00 EUR');
    await expect(page.locator('#taxCandidates tbody')).toContainText('LOSS');
    await expect(page.locator('#taxMarkdown')).toContainText('Tax estimate');
    const request = host.requests.filter((r) => r.path.startsWith('/api/tax?')).pop();
    expect(request.path).toContain('realized_gains=1980');
    expect(request.path).toContain('realized_losses=1000');
  });

  test('axe WCAG 2.2 AA passes in light and dark', async ({ page }) => {
    await open(page);
    await page.addScriptTag({ content: axeSource });
    const failures = [];
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      for (const tab of ['overview', 'portfolio', 'reports', 'settings', 'schedule', 'training', 'tax', 'support']) {
        await page.locator(`.tab[data-tab="${tab}"]`).click();
        await page.waitForTimeout(120);
        const violations = await page.evaluate(async () => {
          const result = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
          return result.violations.map((v) => `${v.id} (${v.impact}): ${v.help} [${v.nodes.map((n) => n.target.join(' ')).join(', ')}]`);
        });
        for (const v of violations) failures.push(`${scheme}/${tab}: ${v}`);
      }
    }
    expect(failures, failures.join('\n')).toEqual([]);
  });

  test('no horizontal overflow at 320-1280 across every tab', async ({ page }) => {
    await open(page);
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      for (const tab of ['overview', 'portfolio', 'reports', 'settings', 'schedule', 'training', 'tax', 'support']) {
        await page.locator(`.tab[data-tab="${tab}"]`).click();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${tab} at ${width}px`).toBeLessThanOrEqual(1);
      }
    }
  });
});
