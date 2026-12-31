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

const MASK = '••••••••';
const DEFAULTS = {
  general: { data_dir: 'C:\\data\\invest-connector', log_level: 'INFO' },
  broker: { default: 'Trading212', accounts: [{ name: 'Trading212', kind: 'trading212', enabled: false, api_key: null, api_secret: null, base_url: 'https://live.trading212.com/api/v0', demo: false, readonly: true, timeout_seconds: 30 }] },
  portfolio: { base_currency: 'USD', min_cash_reserve_pct: 5.0, max_positions: 30 },
  market_data: { cache_ttl_seconds: 300 },
  signals: { lookback_days: 252, min_signal_strength: 0.3, enable_technical: true, rsi_period: 14, rsi_oversold: 30, rsi_overbought: 70, ma_short: 50, ma_long: 200 },
  risk: { max_position_pct: 10, stop_loss_pct: 8, trailing_stop_pct: 5, max_daily_trades: 10 },
  trading: { paper_trading: true, max_daily_loss_pct: 2, enable_fractional: true, min_order_value: 10 },
  alerts: { default_take_profit: 500, default_stop_loss: -100 },
  news: { lookahead_hours: 28, track_symbols: [] },
  pie_builder: { default_risk_profile: 'moderate', max_stocks: 10, preferred_sectors: [], excluded_symbols: [] },
  reporting: { output_dir: 'C:\\data\\reports', formats: ['markdown', 'json'] },
};
const CONFIG = {
  ...DEFAULTS,
  broker: {
    default: 'Main',
    accounts: [
      { name: 'Main', kind: 'trading212', enabled: true, api_key: MASK, api_secret: MASK, base_url: 'https://demo.trading212.com/api/v0', demo: true, readonly: true, timeout_seconds: 30 },
      { name: 'Old Alpaca', kind: 'alpaca', enabled: false, api_key: MASK, api_secret: MASK, base_url: 'https://paper-api.alpaca.markets', demo: true, readonly: true, timeout_seconds: 30 },
    ],
  },
};

const PORTFOLIO = {
  account_id: 'invest_main',
  base_currency: 'USD',
  total_value: '50023.73',
  cash: '49694.37',
  invested: '329.36',
  unrealized_pnl: '2.82',
  realized_pnl: '0',
  day_change: '2.29',
  day_change_pct: '0.0045',
  positions: {
    AAPL: { symbol: 'AAPL', currency: 'USD', quantity: '1', avg_cost: '326.54', current_price: '329.36', market_value: '329.36', unrealized_pnl: '2.82', unrealized_pnl_pct: '0.86' },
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
  { id: 'c3721ebf-0991-4959-843c-15ebfc40ebfc', generated_at: daysAgo(1), total_value: '50023.73', risk_score: '7.47', positions: 1, currency: 'USD' },
  { id: '2f4ed5df-236f-4983-93d3-685a56da8fbd', generated_at: daysAgo(10), total_value: '49820.10', risk_score: '7.50', positions: 1, currency: 'USD' },
  { id: '35cd9d61-280f-496d-a746-2fc9c687774d', generated_at: daysAgo(45), total_value: '49240.42', risk_score: '7.40', positions: 1, currency: 'USD' },
];

const REPORT = {
  id: RUNS[0].id,
  generated_at: RUNS[0].generated_at,
  portfolio_summary: { total_value: '50023.73', unrealized_pnl: '2.82', base_currency: 'USD', top_holdings: [{ symbol: 'AAPL', market_value: '329.36', weight_pct: '0.66', unrealized_pnl: '2.82' }] },
  risk_assessment: { portfolio_risk_score: '7.47', var_95_1d: '5.12', violations: [{ rule: 'max_pos', current_value: '12.5', limit: '10', severity: 'warning', message: 'Max position 12.5% exceeds 10.0%' }] },
  decisions: [{ symbol: 'AAPL', action: 'trim', quantity: '0.5', estimated_price: '329.36', rationale: '<img src=x onerror=alert(1)>', priority: 5 }],
};
const NEWS = [
  { symbol: 'AAPL', title: '<b>Bold</b> claim', publisher: 'Example', link: 'https://example.com/a', published_at: daysAgo(0) },
  { symbol: 'AAPL', title: 'Bad link', publisher: 'Example', link: 'javascript:alert(1)', published_at: daysAgo(0) },
];

const HEALTH = { portfolio_value: '50023.73', positions_count: 1, last_update: '2026-12-17T19:46:04Z', market_data_fresh: true, connectivity_ok: true, warnings: [] };

const SCHEDULE = { enabled: true, interval_minutes: 360, run_on_start: false };

const CSP = /"(default-src 'none'[^"]+)"/.exec(fs.readFileSync(path.join(ASSETS, '..', 'src', 'lib.rs'), 'utf8'))[1].replace(/\\\s+/g, '');

function startHost() {
  const requests = [];
  const state = { token: null, overview: {}, portfolio: {} };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const send = (status, body, type = 'application/json') => {
      // The same policy as the real server: an inline style or script must fail here too.
      res.writeHead(status, { 'Content-Type': type, 'Content-Security-Policy': CSP });
      res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (req.method === 'GET' && (url.pathname === '/' )) return send(200, fs.readFileSync(path.join(ASSETS, 'index.html')), 'text/html');
    const asset = { '/styles.css': 'text/css', '/app.js': 'text/javascript', '/i18n.js': 'text/javascript', '/i18n-extra.js': 'text/javascript', '/settings.js': 'text/javascript', '/icon.svg': 'image/svg+xml' }[url.pathname];
    if (req.method === 'GET' && asset) return send(200, fs.readFileSync(path.join(ASSETS, url.pathname.slice(1))), asset);

    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const payload = body ? JSON.parse(body) : null;
      requests.push({ method: req.method, path: url.pathname + url.search, body: payload, authorization: req.headers.authorization, url: req.url });
      if (state.token && req.headers.authorization !== 'Bearer ' + state.token) return send(401, { error: 'unauthorized' });

      const schedule = { ...SCHEDULE, next_run_at: '2026-12-17T23:46:00Z', last_run_at: null, last_run_ok: null, last_run_error: null, running: false };
      if (req.method === 'GET' && url.pathname === '/api/meta') return send(200, { name: 'Invest WebUI', version: '0.1.0', github: 'https://github.com/DracieVajko/invest-harness-plugins' });
      if (url.pathname === '/api/overview') return send(200, { health: HEALTH, portfolio: { ...PORTFOLIO, ...state.portfolio }, alert_hits: [], paper_trading: true, usable_brokers: ['Main'], defaults: { take_profit: 500, stop_loss: -100, trailing_stop_pct: 5 }, alerts: [{ symbol: 'MSFT', take_profit: '100', stop_loss: '-50', trailing_stop_pct: null, enabled: true }], runs: RUNS, schedule, brokers: ['Main'], ...state.overview });
      if (url.pathname === '/api/portfolio') return send(200, PORTFOLIO);
      if (url.pathname === '/api/market') return send(200, MARKET);
      if (url.pathname === '/api/reports') return send(200, RUNS);
      if (url.pathname.startsWith('/api/reports/')) return send(200, { id: RUNS[0].id, report: REPORT });
      if (url.pathname === '/api/alerts' && req.method === 'POST') return send(200, { ok: true, symbol: payload.symbol.toUpperCase() });
      if (url.pathname.startsWith('/api/alerts/') && req.method === 'DELETE') return send(200, { ok: true });
      if (url.pathname === '/api/news') return send(200, NEWS);
      if (url.pathname === '/api/config' && req.method === 'GET') return send(200, { config: CONFIG, defaults: DEFAULTS, environment: ['general.log_level'], path: 'C:\\data\\config.yaml' });
      if (url.pathname === '/api/config' && req.method === 'PUT') {
        if (payload.config.trading?.paper_trading === false && !payload.confirm_live) return send(409, { error: 'confirmation needed' });
        const merged = structuredClone(CONFIG);
        for (const [section, values] of Object.entries(payload.config)) if (section !== 'broker') Object.assign(merged[section], values);
        return send(200, { ok: true, config: merged, path: 'C:\\data\\config.yaml' });
      }
      // Mirrors the real API: the editable fields are nested under `schedule`.
      if (url.pathname === '/api/schedule' && req.method === 'GET') return send(200, { schedule, running: false, next_run_at: schedule.next_run_at, last_run_at: null, last_run_ok: null, last_run_error: null });
      if (url.pathname === '/api/schedule' && req.method === 'PUT') return send(200, { schedule: { ...schedule, ...payload }, running: false, next_run_at: schedule.next_run_at, last_run_at: null, last_run_ok: null, last_run_error: null });
      if (url.pathname === '/api/training') return send(200, { runs: 2, merged_records: 5, path: 'C:\\data\\training\\merged.jsonl' });
      if (url.pathname === '/api/training/merge') return send(200, { ok: true, added: payload.items.length, skipped: 0, total: payload.items.length });
      if (url.pathname === '/api/update') return send(200, { checked: true, current: '0.1.0', latest: '0.2.0', update_available: true, url: 'https://github.com/DracieVajko/invest-harness-plugins/releases' });
      if (url.pathname === '/api/analyze') return send(200, { run_id: 'new-run-id', report: { id: 'new-run-id' }, markdown: '# Report' });
      if (url.pathname === '/api/tax') return send(200, { plan: { year: 2026, as_of: '2026-12-23', sell_by: '2026-12-31', tax_without_harvest: { tax_base: 1480, total_levies: 518, income_tax: 281.2, health_contribution: 236.8, net_short_term: 1980, exemption_used: 500 }, tax_with_harvest: { tax_base: 480, total_levies: 168, income_tax: 91.2, health_contribution: 76.8, net_short_term: 980, exemption_used: 500 }, max_savings: 350, candidates: [{ symbol: 'LOSS', quantity: 10, unrealized_loss: 1000, held_days: 100, short_term: true, useful_loss: 1000, status: 'useful' }], notes: ['Informational estimate, not tax advice.'] }, markdown: '# Tax estimate' });
      if (url.pathname === '/api/sync') return send(200, { results: [{ account: 'Main', positions: 1, cash: '49694.37', currency: 'USD', error: null }] });
      return send(404, { error: 'not found: ' + url.pathname });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, requests, state, url: `http://127.0.0.1:${port}/` });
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

async function open(page, hash = '') {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto(host.url + hash);
  await expect(page.locator('#connState')).toHaveText(/^(Connected|Pripojené)$/);
  return errors;
}
const tab = (page, name) => page.locator(`.tab[data-tab="${name}"]`).click();
const lastRequest = (method, prefix) => host.requests.filter((r) => r.method === method && r.path.startsWith(prefix)).pop();
const TABS = ['overview', 'portfolio', 'alerts', 'reports', 'tax', 'schedule', 'settings', 'training', 'support'];
const look = async (page, id, value) => {
  await page.locator('#lookMenu summary').click();
  await page.locator(id).selectOption(value);
  await page.keyboard.press('Escape');
};

test.describe('webui', () => {
  test.afterEach(() => { Object.assign(host.state, { token: null, overview: {}, portfolio: {} }); });

  test('loads with no errors and renders every overview widget', async ({ page }) => {
    const errors = await open(page);
    await expect(page).toHaveTitle(/Invest/);
    await expect(page.locator('.tab')).toHaveCount(TABS.length);
    for (const id of ['health', 'value', 'trend', 'pnl', 'risk', 'allocation', 'market', 'alerts', 'schedule', 'runs']) {
      await expect(page.locator(`.widget[data-widget="${id}"]`)).toBeVisible();
    }
    await expect(page.locator('.widget[data-widget="value"] .widget-main')).toHaveText('$50,023.73');
    await expect(page.locator('.widget[data-widget="allocation"] .slice')).toHaveCount(2);
    await expect(page.locator('#modePill')).toHaveText('Safe mode');
    await expect(page.locator('#getStarted')).toBeEmpty();
    expect(errors).toEqual([]);
  });

  test('the token from the address signs in, leaves the address and stays in this tab', async ({ page }) => {
    host.state.token = 'session-token-123';
    await open(page, '#token=session-token-123');
    expect(page.url()).toBe(host.url);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('session-token-123');
    expect(lastRequest('GET', '/api/overview').authorization).toBe('Bearer session-token-123');
    expect(host.requests.some((r) => r.url.includes('session-token-123'))).toBe(false);
    await page.reload();
    await expect(page.locator('#connState')).toHaveText('Connected');
  });

  test('without a token the page asks for it and accepts a typed key', async ({ page }) => {
    host.state.token = 'typed-key';
    await page.goto(host.url);
    await expect(page.locator('#tokenDialog')).toBeVisible();
    await expect(page.locator('#connState')).toHaveText('Sign-in needed');
    await page.locator('#tokenManual summary').click();
    await page.locator('#tokenInput').fill('typed-key');
    await page.locator('#tokenManual button').click();
    await expect(page.locator('#connState')).toHaveText('Connected');
    await expect(page.locator('#tokenDialog')).toBeHidden();
  });

  test('first run shows the three steps', async ({ page }) => {
    host.state.overview = { usable_brokers: [], runs: [], alerts: [] };
    host.state.portfolio = { total_value: '0', cash: '0', invested: '0', positions: {} };
    await open(page);
    await expect(page.locator('#getStarted li')).toHaveCount(3);
    await page.locator('#getStarted button', { hasText: 'Add account' }).click();
    await expect(page.locator('#set-brokers')).toBeInViewport();
  });

  test('a reached alert is shown on top', async ({ page }) => {
    host.state.overview = { alert_hits: [{ symbol: 'AAPL', kind: 'stop_loss', pnl: '-120', threshold: '-100', message: 'x' }] };
    await open(page);
    await expect(page.locator('#hits')).toContainText('AAPL: loss -$120.00 reached the limit -$100.00');
  });

  test('language, theme and colour can be chosen and are remembered', async ({ page }) => {
    await open(page);
    await look(page, '#lookLang', 'sk');
    await expect(page.locator('html')).toHaveAttribute('lang', 'sk');
    await expect(page.locator('#btn-analyze')).toHaveText('Spustiť analýzu');
    await expect(page.locator('.widget[data-widget="value"] .widget-title')).toHaveText('Celková hodnota');
    await look(page, '#lookTheme', 'dark');
    await page.locator('#lookMenu summary').click();
    await page.locator('#accent-violet').check();
    await page.reload();
    await expect(page.locator('#connState')).toHaveText('Pripojené');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-accent', 'violet');
  });

  test('system language and theme are the default', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'sk-SK', colorScheme: 'dark' });
    const page = await context.newPage();
    await page.goto(host.url);
    await expect(page.locator('#connState')).toHaveText('Pripojené');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await context.close();
  });

  test('every text exists in both languages and nothing is left untranslated', async ({ page }) => {
    await open(page);
    const problems = await page.evaluate(() => {
      const bad = [];
      for (const [key, pair] of Object.entries(window.UI.TEXT)) {
        if (pair.length !== 2 || !pair[0] || !pair[1]) bad.push(key);
        const names = (text) => (text.match(/\{\w+\}/g) || []).sort().join();
        if (names(pair[0]) !== names(pair[1])) bad.push('placeholders ' + key);
      }
      for (const el of document.querySelectorAll('[data-t]')) if (!window.UI.has(el.dataset.t)) bad.push('missing ' + el.dataset.t);
      for (const s of window.SETTINGS) for (const x of [s.title, s.lead, ...s.fields.flatMap((f) => [f.label, f.help])]) if (x && (x.length !== 2 || !x[0] || !x[1])) bad.push(String(x));
      return bad;
    });
    expect(problems).toEqual([]);
  });

  test('widgets are customizable and the choice persists', async ({ page }) => {
    await open(page);
    await page.locator('details.customizer summary').click();
    await page.locator('#w-market').uncheck();
    await expect(page.locator('.widget[data-widget="market"]')).toHaveCount(0);

    await page.locator('[aria-label="Move Market today up"]').click();
    await page.reload();
    await expect(page.locator('#connState')).toHaveText('Connected');
    await expect(page.locator('.widget[data-widget="market"]')).toHaveCount(0);
    const order = await page.evaluate(() => JSON.parse(localStorage.getItem('invest.widgets.v2')).order);
    expect(order.indexOf('market')).toBeLessThan(order.indexOf('allocation'));
  });

  test('widget rows leave no holes, also after hiding some', async ({ page }) => {
    await open(page);
    const gaps = () => page.evaluate(() => {
      const grid = document.querySelector('#widgets').getBoundingClientRect();
      const rows = {};
      for (const w of document.querySelectorAll('.widget')) {
        const box = w.getBoundingClientRect();
        rows[Math.round(box.top)] = Math.max(rows[Math.round(box.top)] || 0, box.right);
      }
      return Object.values(rows).filter((right) => grid.right - right > 2).length;
    });
    for (const width of [375, 768, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await gaps(), `at ${width}`).toBe(0);
    }
    await page.locator('details.customizer summary').click();
    await page.locator('#w-risk').uncheck();
    await page.locator('#w-allocation').uncheck();
    expect(await gaps()).toBe(0);
  });

  test('trend chart has a time-range picker and a tooltip with min/max and P&L', async ({ page }) => {
    await open(page);
    const trend = page.locator('.widget[data-widget="trend"]');
    await expect(trend.locator('.trend-chart path.trend-line')).toHaveCount(1);
    await expect(trend.locator('.range-btn')).toHaveCount(7);
    await expect(trend.locator('.range-btn[aria-pressed="true"]')).toHaveText('1M');

    // Only runs inside the range count: 1M shows 2 of the 3 fixture runs.
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('2 runs');
    await trend.locator('.range-btn', { hasText: 'MAX' }).click();
    await expect(trend.locator('.range-btn[aria-pressed="true"]')).toHaveText('MAX');
    await expect(trend.locator('.range-btn[aria-pressed="true"]')).toBeFocused();
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('3 runs');
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('min');
    await expect(trend.locator('.trend-summary .widget-sub')).toContainText('max');

    await trend.locator('.trend-chart').scrollIntoViewIfNeeded();
    const box = await trend.locator('.trend-chart').boundingBox();
    await page.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.5);
    await expect(trend.locator('.trend-tooltip')).toBeVisible();
    await expect(trend.locator('.trend-tooltip')).toContainText('since');
    await expect(trend.locator('.trend-tooltip .delta')).toHaveCount(1);
    await expect(trend.locator('.trend-dot')).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(trend.locator('.trend-tooltip')).toBeHidden();

    // The same values are reachable with the keyboard.
    await trend.locator('.trend-chart').focus();
    await page.keyboard.press('ArrowLeft');
    await expect(trend.locator('.trend-tooltip')).toContainText('$50,023.73');

    // The chosen range survives a reload.
    await page.reload();
    await expect(page.locator('#connState')).toHaveText('Connected');
    await expect(page.locator('.widget[data-widget="trend"] .range-btn[aria-pressed="true"]')).toHaveText('MAX');
  });

  test('portfolio tab shows summary and positions; news is escaped', async ({ page }) => {
    await open(page);
    await tab(page, 'portfolio');
    await expect(page.locator('#portfolioSummary .stat')).toHaveCount(5);
    await expect(page.locator('#positionsTable tbody tr')).toHaveCount(1);
    await expect(page.locator('#positionsTable tbody')).toContainText('AAPL');
    await expect(page.locator('#portfolioSummary')).toContainText('$50,023.73');
    await page.locator('#btn-news').click();
    await expect(page.locator('#newsList li')).toHaveCount(2);
    await expect(page.locator('#newsList')).toContainText('<b>Bold</b> claim');
    await expect(page.locator('#newsList a')).toHaveCount(1); // no javascript: link
  });

  test('alerts can be added with the defaults from the settings and removed', async ({ page }) => {
    await open(page);
    await tab(page, 'alerts');
    await expect(page.locator('#alertTp')).toHaveValue('500');
    await page.locator('#alertSymbol').fill('nvda');
    await page.locator('#alertSl').fill('-50');
    await page.locator('#alertForm button').click();
    await expect(page.locator('#toast')).toContainText('Alert for NVDA saved');
    expect(lastRequest('POST', '/api/alerts').body).toEqual({ symbol: 'nvda', take_profit: 500, stop_loss: -50, trailing_stop_pct: 5 });
    await page.locator('[aria-label="Remove alert for MSFT"]').click();
    await expect(page.locator('#toast')).toContainText('Alert for MSFT removed');
    expect(lastRequest('DELETE', '/api/alerts').path).toBe('/api/alerts/MSFT');
  });

  test('a stored run opens as a readable report', async ({ page }) => {
    await open(page);
    await tab(page, 'reports');
    await expect(page.locator('#reportList')).not.toContainText('c3721ebf'); // dates, not ids
    await page.locator('#reportList button').first().click();
    await expect(page.locator('#reportTitle')).toContainText('Analysis from');
    await expect(page.locator('#reportView')).toContainText('12.5 % of the portfolio is in one position (limit 10.0 %)');
    await expect(page.locator('#reportView')).toContainText('Reduce');
    await expect(page.locator('#reportView')).toContainText('<img src=x onerror=alert(1)>');
    await expect(page.locator('#reportView img')).toHaveCount(0);
    await expect(page.locator('#reportBody')).toContainText('portfolio_summary');
  });

  test('settings are grouped, searchable and send only what changed', async ({ page }) => {
    await open(page);
    await tab(page, 'settings');
    await expect(page.locator('#settingsForm .settings-section')).toHaveCount(7);
    await expect(page.locator('#saveBar')).toBeHidden();
    await expect(page.locator('#cfg-risk-max-daily-trades')).toBeHidden(); // advanced
    await expect(page.locator('#cfg-general-log-level')).toBeDisabled(); // set by the environment

    await page.locator('#settingsSearch').fill('proposals per analysis');
    await expect(page.locator('.settings-section:visible')).toHaveCount(1);
    await page.locator('#cfg-risk-max-daily-trades').fill('7');
    await page.locator('#settingsSearch').fill('');
    await page.locator('#cfg-portfolio-base-currency').selectOption('EUR');
    await page.locator('#cfg-news-track-symbols').fill('MSFT, NVDA');
    await expect(page.locator('#saveCount')).toHaveText('Unsaved changes: 3');

    // Changing the language keeps the edits.
    await look(page, '#lookLang', 'sk');
    await expect(page.locator('#cfg-risk-max-daily-trades')).toHaveValue('7');
    await expect(page.locator('#saveCount')).toHaveText('Neuložené zmeny: 3');
    await look(page, '#lookLang', 'en');

    await page.locator('#btn-save-config').click();
    await expect(page.locator('#toast .toast-text')).toContainText('saved');
    await expect(page.locator('#saveBar')).toBeHidden();
    expect(lastRequest('PUT', '/api/config').body).toEqual({
      config: { risk: { max_daily_trades: 7 }, portfolio: { base_currency: 'EUR' }, news: { track_symbols: ['MSFT', 'NVDA'] } },
      confirm_live: false,
    });
  });

  test('a wrong value is not sent and the field is named', async ({ page }) => {
    await open(page);
    await tab(page, 'settings');
    const before = host.requests.filter((r) => r.method === 'PUT').length;
    await page.locator('#cfg-risk-max-position-pct').fill('250');
    await page.locator('#btn-save-config').click();
    await expect(page.locator('#toast')).toContainText('Largest single position');
    await expect(page.locator('#cfg-risk-max-position-pct')).toBeFocused();
    expect(host.requests.filter((r) => r.method === 'PUT').length).toBe(before);
    await page.locator('[title="Use default for Largest single position"]').click();
    await expect(page.locator('#cfg-risk-max-position-pct')).toHaveValue('10');
    await expect(page.locator('#saveBar')).toBeHidden();
  });

  test('broker accounts can be edited and stored keys never leave the server', async ({ page }) => {
    await open(page);
    await tab(page, 'settings');
    await expect(page.locator('.account')).toHaveCount(2);
    await expect(page.locator('#acc-0-api_key')).toHaveValue('');
    await expect(page.locator('#acc-0-api_key')).toHaveAttribute('type', 'password');
    await expect(page.locator('#acc-0-api_key')).toHaveAttribute('placeholder', /Stored/);
    await expect(page.locator('.account').nth(1)).toContainText('cannot be read in this version');

    await page.locator('#acc-0-name').fill('Practice');
    await page.locator('#btn-add-account').click();
    await page.locator('#acc-2-api_key').fill('new-key');
    await page.locator('#acc-2-api_secret').fill('new-secret');
    await page.locator('#btn-save-config').click();
    await expect(page.locator('#toast .toast-text')).toContainText('saved');
    const sent = lastRequest('PUT', '/api/config').body.config.broker;
    expect(sent.default).toBe('Practice');
    expect(sent.accounts[0]).toEqual({ was: 'Main', name: 'Practice', kind: 'trading212', enabled: true, demo: true, base_url: 'https://demo.trading212.com/api/v0', readonly: true });
    expect(sent.accounts[1].was).toBe('Old Alpaca');
    expect(sent.accounts[2]).toMatchObject({ name: 'Trading 212', api_key: 'new-key', api_secret: 'new-secret', readonly: true });
  });

  test('turning safe mode off needs a second confirmation', async ({ page }) => {
    await open(page);
    await tab(page, 'settings');
    await page.locator('#cfg-trading-paper-trading').uncheck();
    await page.locator('#btn-save-config').click();
    await expect(page.locator('#liveDialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#cfg-trading-paper-trading')).toBeChecked();
    expect(lastRequest('PUT', '/api/config').body.confirm_live).toBe(false);

    await page.locator('#cfg-trading-paper-trading').uncheck();
    await page.locator('#btn-save-config').click();
    await page.locator('#btn-live-confirm').click();
    await expect(page.locator('#toast .toast-text')).toContainText('saved');
    expect(lastRequest('PUT', '/api/config').body).toEqual({ config: { trading: { paper_trading: false } }, confirm_live: true });
  });

  test('schedule loads from the API and saves changes', async ({ page }) => {
    await open(page);
    await tab(page, 'schedule');
    await expect(page.locator('#scheduleEnabled')).toBeChecked();
    await expect(page.locator('#scheduleInterval')).toHaveValue('360');
    await page.locator('#scheduleInterval').selectOption('60');
    await page.locator('#scheduleRunOnStart').check();
    await page.locator('#scheduleForm button[type="submit"]').click();
    await expect(page.locator('#toast .toast-text')).toContainText('Schedule saved');
    expect(lastRequest('PUT', '/api/schedule').body).toEqual({ enabled: true, interval_minutes: 60, run_on_start: true });
  });

  test('training data can be merged from pasted JSONL', async ({ page }) => {
    await open(page);
    await tab(page, 'training');
    await expect(page.locator('#trainingStats')).toContainText('Merged records');
    await expect(page.locator('#trainingStats')).toContainText('5');
    await page.locator('#trainingText').fill('{"run_id":"a"}\n{broken');
    await page.locator('#btn-merge-training').click();
    await expect(page.locator('#toast .toast-text')).toContainText('Line 2');
    await page.locator('#trainingText').fill('{"run_id":"a"}\n{"run_id":"b"}');
    await page.locator('#btn-merge-training').click();
    await expect(page.locator('#toast .toast-text')).toContainText('2 added');
    expect(lastRequest('POST', '/api/training/merge').body.items).toEqual([{ run_id: 'a' }, { run_id: 'b' }]);
  });

  test('update check shows the latest release', async ({ page }) => {
    await open(page);
    await tab(page, 'support');
    await page.locator('#btn-update').click();
    await expect(page.locator('#updateText')).toContainText('Update available: 0.2.0');
    await expect(page.locator('#updateText')).toContainText('0.1.0');
  });

  test('tax tab calculates levies and harvest plan from the API', async ({ page }) => {
    await open(page);
    await tab(page, 'tax');
    await page.locator('#taxGains').fill('1980');
    await page.locator('#taxLosses').fill('1000');
    await page.locator('#taxForm button[type="submit"]').click();
    await expect(page.locator('#taxResult')).toBeVisible();
    await expect(page.locator('#taxSummary')).toContainText('€518.00');
    await expect(page.locator('#taxSummary')).toContainText('€350.00');
    await expect(page.locator('#taxCandidates tbody')).toContainText('LOSS');
    await expect(page.locator('#taxCandidates tbody')).toContainText('Helps');
    await expect(page.locator('#taxMarkdown')).toContainText('Tax estimate');
    await look(page, '#lookLang', 'sk');
    await expect(page.locator('#taxSummary')).toContainText(/518,00\s€/);
    const request = lastRequest('GET', '/api/tax?');
    expect(request.path).toContain('realized_gains=1980');
    expect(request.path).toContain('realized_losses=1000');
  });

  test('tabs work with the keyboard', async ({ page }) => {
    await open(page);
    await page.locator('.tab[data-tab="overview"]').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.tab[data-tab="portfolio"]')).toBeFocused();
    await expect(page.locator('#tab-portfolio')).toBeVisible();
    await page.keyboard.press('End');
    await expect(page.locator('.tab[data-tab="support"]')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.tab[data-tab="overview"]')).toBeFocused();
  });

  for (const scheme of ['light', 'dark']) {
    test(`axe WCAG 2.2 AA passes in ${scheme}, both languages and every colour`, async ({ page }) => {
      test.slow();
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await open(page);
      // Outside the page's own security policy, so the scanner can be loaded.
      await page.evaluate(axeSource + '; undefined');
      const failures = [];
      const scan = async (where) => {
        const found = await page.evaluate(async () => {
          const result = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
          return result.violations.map((v) => `${v.id} (${v.impact}): ${v.help} [${v.nodes.map((n) => n.target.join(' ')).join(', ')}]`);
        });
        failures.push(...found.map((v) => `${scheme}/${where}: ${v}`));
      };
      for (const lang of ['en', 'sk']) {
        await look(page, '#lookLang', lang);
        for (const name of TABS) {
          await tab(page, name);
          if (name === 'reports') await page.locator('#reportList button').first().click();
          if (name === 'tax') await page.locator('#taxForm button[type="submit"]').click();
          if (name === 'portfolio') await page.locator('#btn-news').click();
          await page.waitForTimeout(100);
          await scan(`${lang}/${name}`);
        }
      }
      await tab(page, 'overview');
      await page.locator('#lookMenu summary').click();
      for (const accent of ['blue', 'violet', 'orange']) {
        await page.locator('#accent-' + accent).check();
        await scan(accent);
      }
      expect(failures, failures.join('\n')).toEqual([]);
    });
  }

  test('no horizontal overflow at 320-1920 across every tab and language', async ({ page }) => {
    test.slow();
    await open(page);
    for (const lang of ['en', 'sk']) {
      await look(page, '#lookLang', lang);
      for (const width of [320, 375, 768, 1280, 1920]) {
        await page.setViewportSize({ width, height: 900 });
        for (const name of TABS) {
          await tab(page, name);
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
          expect(overflow, `${name} at ${width}px in ${lang}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});
