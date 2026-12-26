// Pictures for docs/showcase, made from the real page and INVENTED data.
//   npm ci && npx playwright install chromium && node scripts/showcase.mjs [out-dir]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { installFakeBridge, MASK } from '../tests/ui/fixtures/fake-bridge.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'crates', 'invest-webui', 'assets');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'docs', 'showcase'));
const VERSION = /^version = "([^"]+)"/m.exec(fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8'))[1];
const NOW = new Date('2026-06-15T14:30:00Z');

// symbol, currency, shares, average cost, price, rate to EUR
const HOLDINGS = [
  ['VUAA', 'EUR', 62, 84.1, 101.4, 1], ['MSFT', 'USD', 7, 380, 465, 0.9], ['SAPd_EQ', 'EUR', 11, 171, 214.5, 1],
  ['ASMLa_EQ', 'EUR', 3, 790, 702, 1], ['KO', 'USD', 32, 59.5, 66.2, 0.9], ['NVDA', 'USD', 12, 98, 131, 0.9],
  ['JNJ', 'USD', 7, 161, 149, 0.9], ['V', 'USD', 3, 262, 301, 0.9], ['XOM', 'USD', 6, 112, 108, 0.9],
];
const positions = Object.fromEntries(HOLDINGS.map(([symbol, currency, q, cost, price, fx]) => {
  const value = q * price * fx, pnl = q * (price - cost) * fx;
  return [symbol, { symbol, currency, quantity: q, avg_cost: cost, current_price: price, market_value: value.toFixed(2), unrealized_pnl: pnl.toFixed(2), unrealized_pnl_pct: ((price / cost - 1) * 100).toFixed(2) }];
}));
const sum = (key) => Object.values(positions).reduce((a, p) => a + Number(p[key]), 0);
const cash = 1840.55, invested = sum('market_value'), total = invested + cash;
const portfolio = { base_currency: 'EUR', total_value: total, cash, invested, unrealized_pnl: sum('unrealized_pnl'), day_change: 86.4, day_change_pct: 0.44, positions };
const runs = Array.from({ length: 60 }, (_, i) => ({
  id: `demo-${i}`, currency: 'EUR', risk_score: 24 + (i % 5), positions: 9,
  generated_at: new Date(NOW - i * 2 * 86400000 - 3600000).toISOString(),
  total_value: (total - i * 31 - Math.sin(i / 3) * 190 - Math.sin(i * 1.7) * 45).toFixed(2),
}));
const schedule = { enabled: true, interval_minutes: 360, run_on_start: false, running: false, next_run_at: new Date(+NOW + 5 * 3600000).toISOString(), last_run_at: runs[0].generated_at, last_run_ok: true, last_run_error: null };
const quote = (change_pct) => ({ change_pct });
const defaults = {
  general: { data_dir: '/home/demo/invest', log_level: 'INFO' }, broker: { default: 'Trading212', accounts: [] },
  portfolio: { base_currency: 'USD', min_cash_reserve_pct: 5, max_positions: 30 }, market_data: { cache_ttl_seconds: 300 },
  signals: { lookback_days: 252, min_signal_strength: 0.3, enable_technical: true, rsi_period: 14, rsi_oversold: 30, rsi_overbought: 70, ma_short: 50, ma_long: 200 },
  risk: { max_position_pct: 10, stop_loss_pct: 8, trailing_stop_pct: 5, max_daily_trades: 10 },
  trading: { paper_trading: true, max_daily_loss_pct: 2, enable_fractional: true, min_order_value: 10 },
  alerts: { default_take_profit: 500, default_stop_loss: -100 }, news: { lookahead_hours: 28, track_symbols: [] },
  pie_builder: { default_risk_profile: 'moderate', max_stocks: 10, preferred_sectors: [], excluded_symbols: [] },
  reporting: { output_dir: '/home/demo/invest/reports', formats: ['markdown', 'json'] },
};
const config = { ...defaults, portfolio: { ...defaults.portfolio, base_currency: 'EUR' }, broker: { default: 'Demo', accounts: [{ name: 'Demo', kind: 'trading212', enabled: true, api_key: MASK, api_secret: MASK, base_url: 'https://demo.trading212.com/api/v0', demo: true, readonly: true }] } };
const levies = (tax_base) => ({ tax_base, total_levies: +(tax_base * 0.35).toFixed(2) });
const API = {
  '/api/meta': { version: VERSION },
  '/api/overview': {
    health: { connectivity_ok: true, market_data_fresh: true, last_update: NOW.toISOString(), warnings: [] }, portfolio, schedule, runs: runs.slice(0, 10),
    alerts: [{ symbol: 'ASMLa_EQ', stop_loss: -200, take_profit: 500, trailing_stop_pct: 5, enabled: true }, { symbol: 'NVDA', stop_loss: -100, take_profit: 600, trailing_stop_pct: 5, enabled: true }, { symbol: 'MSFT', stop_loss: -150, take_profit: 800, enabled: true }],
    alert_hits: [{ symbol: 'ASMLa_EQ', kind: 'stop_loss', pnl: -264, threshold: -200 }], defaults: { take_profit: 500, stop_loss: -100, trailing_stop_pct: 5 }, paper_trading: true, brokers: ['Demo'], usable_brokers: ['Demo'],
  },
  '/api/market': { vix: 16.2, indices: { SPY: quote(0.62), QQQ: quote(0.91) }, sector_performance: { Technology: 1.32, Financials: 0.41, Energy: -0.86, Healthcare: -0.22, Industrials: 0.35, Utilities: -0.51, Materials: 0.12, 'Real Estate': -0.38 } },
  '/api/reports': runs,
  '/api/reports/demo-0': { id: 'demo-0', report: { generated_at: runs[0].generated_at,
    portfolio_summary: { base_currency: 'EUR', total_value: total, unrealized_pnl: portfolio.unrealized_pnl, top_holdings: Object.values(positions).sort((a, b) => b.market_value - a.market_value).slice(0, 5).map((p) => ({ ...p, weight_pct: (p.market_value / total) * 100 })) },
    risk_assessment: { portfolio_risk_score: 24, var_95_1d: invested * 0.0155, violations: [{ rule: 'max_pos', current_value: (62 * 101.4 / total) * 100, limit: 10 }, { rule: 'stop_loss', current_value: 11.1, limit: 8, message: 'ASMLa_EQ is down' }] },
    decisions: [{ symbol: 'VUAA', action: 'trim', quantity: 12, rationale: 'RSI 74.2 is above 70 (overbought)' }, { symbol: 'KO', action: 'add', quantity: 4.5, rationale: 'RSI 28.6 is below 30 (oversold)' }] } },
  '/api/config': { config, defaults, environment: [], path: '/home/demo/.config/invest-connector/config.yaml' },
  '/api/schedule': { schedule, ...schedule },
  '/api/training': { runs: 60, merged_records: 0, path: '/home/demo/invest/training/merged.jsonl' },
  '/api/tax': { markdown: '', plan: { year: 2026, sell_by: '2026-12-31', tax_without_harvest: levies(1480), tax_with_harvest: levies(1186), max_savings: 102.9, candidates: [{ symbol: 'ASMLa_EQ', quantity: 3, unrealized_loss: 264, held_days: 143, short_term: true, useful_loss: 264 }, { symbol: 'XOM', quantity: 6, unrealized_loss: 21.6, held_days: 402, short_term: false, useful_loss: 0 }] } },
  '/api/news': [{ symbol: 'MSFT', title: 'Example headline about a company in the portfolio', publisher: 'Example News', link: 'https://example.com', published_at: NOW.toISOString() }],
};
const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

async function openPage(browser, { width = 1440, height = 900, lang = 'en', theme = 'light' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, locale: lang === 'sk' ? 'sk-SK' : 'en-US', colorScheme: theme, timezoneId: 'Europe/Bratislava', reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.clock.setFixedTime(NOW);
  await page.route('**/*', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith('/api/')) return API[pathname] ? route.fulfill({ json: API[pathname] }) : route.fulfill({ status: 404, json: { error: 'not in the demo' } });
    const file = path.join(ASSETS, pathname === '/' ? 'index.html' : path.basename(pathname));
    return fs.existsSync(file) ? route.fulfill({ body: fs.readFileSync(file), contentType: TYPES[path.extname(file)] }) : route.fulfill({ status: 404 });
  });
  await page.goto('http://invest.localhost/');
  await page.locator('.widget .slice').first().waitFor();
  return page;
}

async function shot(browser, name, tab, options = {}) {
  const page = await openPage(browser, options);
  if (tab !== 'overview') await page.locator(`.tab[data-tab="${tab}"]`).click();
  if (tab === 'reports') await page.locator('#reportList button').first().click();
  if (tab === 'tax') {
    await page.locator('#taxGains').fill('1980');
    await page.locator('#taxForm button[type="submit"]').click();
    await page.locator('#taxResult').waitFor();
  }
  await page.waitForTimeout(150);
  await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0); });
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: options.full !== false });
  await page.context().close();
}

async function pluginShot(browser, name, tab, { width = 1280, theme = 'light', lang = 'en' } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, locale: lang === 'sk' ? 'sk-SK' : 'en-US', colorScheme: theme, reducedMotion: 'reduce' });
  await installFakeBridge(page, { config: { portfolio: { base_currency: 'EUR' }, broker: { default: 'Demo', accounts: config.broker.accounts } }, initialAlerts: [{ symbol: 'MSFT', take_profit: 800, stop_loss: -150, trailing_stop: 5 }] });
  await page.goto(pathToFileURL(path.join(ROOT, 'cindy-plugin', 'settings.html')).href);
  await page.locator('.broker-card').waitFor({ state: 'attached' });
  await page.locator(`.tab[data-tab="${tab}"]`).click();
  await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });
  await page.close();
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const all = process.argv.includes('--all');
if (all) {
  for (const [width, theme, lang] of [[375, 'light', 'sk'], [768, 'dark', 'en'], [1280, 'light', 'en'], [1920, 'dark', 'sk']])
    for (const tab of ['overview', 'portfolio', 'alerts', 'reports', 'tax', 'schedule', 'settings', 'training', 'support']) await shot(browser, `${width}-${tab}`, tab, { width, theme, lang });
  for (const tab of ['general', 'brokers', 'alerts', 'advanced']) await pluginShot(browser, `plugin-${tab}`, tab, tab === 'advanced' ? { width: 375, lang: 'sk', theme: 'dark' } : { lang: tab === 'alerts' ? 'sk' : 'en' });
} else {
  await shot(browser, 'overview-light', 'overview');
  await shot(browser, 'overview-dark-sk', 'overview', { theme: 'dark', lang: 'sk' });
  await shot(browser, 'portfolio', 'portfolio');
  await shot(browser, 'analysis', 'reports');
  await shot(browser, 'settings', 'settings', { full: false, height: 1000 });
  await pluginShot(browser, 'plugin-settings', 'brokers');
  await shot(browser, 'phone-sk', 'overview', { width: 390, height: 844, lang: 'sk', full: false });
}
await browser.close();
