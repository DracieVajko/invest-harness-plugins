// Fake Cindy plugin bridge + config store injected before settings.html runs.
// The real bridge is main.js <-> worker.cjs <-> invest-mcp; UI tests run the
// actual settings.html/settings-ui.js against this deterministic in-page fake.

export const MASK = '••••••••';

// What the engine sends: every setting filled in, stored keys masked.
export const DEFAULT_CONFIG = {
  general: { data_dir: 'C:\\data\\invest-connector', log_level: 'INFO' },
  portfolio: { base_currency: 'USD', min_cash_reserve_pct: 5 },
  broker: {
    default: 'Trading212',
    accounts: [
      {
        name: 'Trading212',
        kind: 'trading212',
        enabled: true,
        api_key: null,
        api_secret: null,
        base_url: 'https://live.trading212.com/api/v0',
        demo: false,
        readonly: true,
        timeout_seconds: 30,
      },
    ],
  },
  alerts: { default_take_profit: 500, default_stop_loss: -100 },
  risk: { trailing_stop_pct: 5, max_position_pct: 10, stop_loss_pct: 8, max_daily_trades: 10 },
  news: { lookahead_hours: 28, track_symbols: [] },
  pie_builder: { default_risk_profile: 'moderate', max_stocks: 10, preferred_sectors: [], excluded_symbols: [] },
  market_data: { cache_ttl_seconds: 300 },
  signals: { lookback_days: 252, min_signal_strength: 0.3, enable_technical: true },
  trading: { paper_trading: true, max_daily_loss_pct: 2, min_order_value: 10 },
};

export const cloneConfig = (patch) => {
  const cfg = structuredClone(DEFAULT_CONFIG);
  if (patch && typeof patch === 'object') {
    const merge = (target, source) => {
      for (const [key, value] of Object.entries(source)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          target[key] = target[key] && typeof target[key] === 'object' ? target[key] : {};
          merge(target[key], value);
        } else {
          target[key] = structuredClone(value);
        }
      }
    };
    merge(cfg, patch);
  }
  return cfg;
};

/**
 * @param {import('@playwright/test').Page} page
 * @param {{
 *   config?: object,
 *   readError?: string | null,
 *   writeError?: string | null,
 *   statusError?: string | null,
 *   healthError?: string | null,
 *   initialAlerts?: Array<{symbol: string, take_profit: number, stop_loss: number, trailing_stop?: number}>,
 *   brokerResult?: string,
 * }} [options]
 */
export async function installFakeBridge(page, options = {}) {
  const payload = {
    config: cloneConfig(options.config),
    readError: options.readError ?? null,
    writeError: options.writeError ?? null,
    statusError: options.statusError ?? null,
    healthError: options.healthError ?? null,
    initialAlerts: options.initialAlerts ? structuredClone(options.initialAlerts) : [],
    mask: MASK,
    brokerResult: options.brokerResult ?? 'Synced 0 positions from 1 broker(s), 0 failed',
  };

  await page.addInitScript((opts) => {
    window.__writes = [];
    window.__requests = [];
    window.__config = opts.config;
    window.__alerts = opts.initialAlerts || [];

    const copy = (value) => JSON.parse(JSON.stringify(value));
    const formatAlert = (a) => {
      const trailing =
        a.trailing_stop !== undefined && a.trailing_stop !== null
          ? 'trailing Some(' + a.trailing_stop + ')%'
          : 'trailing None%';
      return (
        a.symbol +
        ' | TP Some(' +
        a.take_profit +
        ') | SL Some(' +
        a.stop_loss +
        ') | ' +
        trailing +
        ' | enabled'
      );
    };

    class FakeBroadcastChannel {
      constructor(name) {
        this.name = name;
        this.onmessage = null;
        this._listeners = [];
      }

      postMessage(msg) {
        if (!msg || msg.type !== 'settings-request') return;
        const reqId = msg.reqId;
        const args = msg.args || {};
        window.__requests.push({ action: msg.action, args: copy(args) });

        const respond = (payload) => {
          const data = { ...payload, type: 'settings-response', reqId };
          const event = { data };
          if (typeof this.onmessage === 'function') this.onmessage(event);
          this._listeners.forEach((fn) => fn(event));
        };

        setTimeout(() => {
          if (msg.action === 'config_read') {
            if (opts.readError) respond({ ok: false, error: { message: opts.readError } });
            else respond({ ok: true, config: copy(window.__config) });
          } else if (msg.action === 'config_write') {
            if (opts.writeError) {
              respond({ ok: false, error: { message: opts.writeError } });
            } else {
              window.__writes.push(copy(args));
              // Like the engine: only what was sent changes, keys come back masked.
              for (const [section, values] of Object.entries(copy(args.config))) {
                if (section !== 'broker') {
                  Object.assign((window.__config[section] ??= {}), values);
                  continue;
                }
                const stored = window.__config.broker.accounts;
                values.accounts = values.accounts.map(({ was, ...sent }) => {
                  const account = { ...stored.find((a) => a.name === was), ...sent };
                  for (const key of ['api_key', 'api_secret']) if (account[key]) account[key] = opts.mask;
                  return account;
                });
                window.__config.broker = values;
              }
              respond({ ok: true, config: copy(window.__config) });
            }
          } else if (msg.action === 'status') {
            if (opts.statusError) respond({ ok: false, error: { message: opts.statusError } });
            else respond({ ok: true, status: 'Portfolio Value: $0.00\nConnectivity: OK' });
          } else if (msg.action === 'health') {
            if (opts.healthError) respond({ ok: false, error: { message: opts.healthError } });
            else respond({ ok: true, health: 'Portfolio Value: $0.00\nPositions: 0' });
          } else if (msg.action === 'broker') {
            respond({ ok: true, result: opts.brokerResult });
          } else if (msg.action === 'alerts') {
            if (args.action === 'list') {
              const result = window.__alerts.length
                ? window.__alerts.map(formatAlert).join('\n')
                : 'No alert rules set.';
              respond({ ok: true, result });
            } else if (args.action === 'set') {
              window.__alerts = window.__alerts.filter((a) => a.symbol !== args.symbol);
              window.__alerts.push({
                symbol: args.symbol,
                take_profit: args.take_profit,
                stop_loss: args.stop_loss,
                trailing_stop: args.trailing_stop ?? null,
              });
              respond({ ok: true, result: 'Alert set for ' + args.symbol });
            } else if (args.action === 'remove') {
              window.__alerts = window.__alerts.filter((a) => a.symbol !== args.symbol);
              respond({ ok: true, result: 'Alert removed for ' + args.symbol });
            } else {
              respond({ ok: true, result: 'No alerts triggered.' });
            }
          } else {
            respond({ ok: false, error: { message: 'unknown action: ' + msg.action } });
          }
        }, 5);
      }

      addEventListener(type, fn) {
        if (type === 'message') this._listeners.push(fn);
      }

      removeEventListener(type, fn) {
        this._listeners = this._listeners.filter((listener) => listener !== fn);
      }

      close() {}
    }

    window.BroadcastChannel = FakeBroadcastChannel;

    // The wake fetch is a Cindy-host route; keep the console clean.
    const realFetch = window.fetch ? window.fetch.bind(window) : null;
    window.fetch = function (url, fetchOptions) {
      if (typeof url === 'string' && url.indexOf('cindy-ghost://') === 0) {
        return Promise.resolve(new Response('{}', { status: 200 }));
      }
      return realFetch
        ? realFetch(url, fetchOptions)
        : Promise.reject(new Error('fetch unavailable'));
    };
  }, payload);
}
