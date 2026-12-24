/*
 * Invest Connector - settings page script.
 *
 * Loaded as an external file because the Cindy settings webview may refuse
 * inline scripts and inline event handlers. Every control is bound here with
 * addEventListener, and nothing at load time is allowed to throw: a missing
 * host capability must never leave the page without its click handlers.
 *
 * Config flow:
 *   page  --BroadcastChannel--> main.js --cindy.node.request--> worker.cjs
 *   worker.cjs reads/writes %APPDATA%\invest-connector\config.yaml
 */

(function () {
  'use strict';

  /* ---------------------------------------------------------------- tabs --- */

  const tabs = Array.prototype.slice.call(document.querySelectorAll('.tab'));

  function activateTab(name) {
    tabs.forEach(function (t) {
      const on = t.dataset.tab === name;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
    });
    document.querySelectorAll('.tab-content').forEach(function (c) {
      c.classList.toggle('active', c.id === 'tab-' + name);
    });
  }

  // WAI-ARIA tabs keyboard pattern: Left/Right move + activate, Home/End jump.
  function focusTabAt(index) {
    const next = tabs[(index + tabs.length) % tabs.length];
    if (!next) return;
    activateTab(next.dataset.tab);
    next.focus();
  }

  tabs.forEach(function (tab, index) {
    tab.addEventListener('click', function () {
      activateTab(tab.dataset.tab);
    });
    tab.addEventListener('keydown', function (event) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        focusTabAt(index + 1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        focusTabAt(index - 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        focusTabAt(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        focusTabAt(tabs.length - 1);
      }
    });
  });

  /* -------------------------------------------------------------- feedback --- */

  const toast = document.getElementById('toast');
  const toastIcon = toast ? toast.querySelector('.toast-icon') : null;
  const toastText = toast ? toast.querySelector('.toast-text') : null;
  let toastTimer = null;

  const ICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';
  const ICON_ERR = '<svg viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 6v7"/><path d="M12 17h.01"/></svg>';

  function notify(message, kind) {
    if (!toast) return;
    const variant = kind === 'error' ? 'error' : 'ok';
    toast.dataset.kind = variant;
    if (toastIcon) toastIcon.innerHTML = variant === 'error' ? ICON_ERR : ICON_OK;
    if (toastText) toastText.textContent = message;
    toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toast.classList.remove('show');
      toastTimer = null;
    }, 2800);
  }

  /* --------------------------------------------------------------- bridge --- */

  let channel = null;
  try {
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel('invest-connector');
    }
  } catch (_) {
    channel = null;
  }

  const pending = new Map();
  let requestSeq = 0;

  if (channel) {
    channel.onmessage = function (event) {
      const msg = event.data;
      if (!msg || msg.type !== 'settings-response') return;
      const waiter = pending.get(msg.reqId);
      if (!waiter) return;
      pending.delete(msg.reqId);
      if (msg.ok) waiter.resolve(msg);
      else waiter.reject(new Error((msg.error && msg.error.message) || 'Request failed'));
    };
  }

  // The plugin brain (main.js) runs on demand. A settings-request post only
  // reaches it once it is listening, so wake it through the host and retry
  // the post until an answer comes back.
  function wakePlugin() {
    try {
      const p = fetch('cindy-ghost://invest-connector/wake');
      if (p && typeof p.catch === 'function') p.catch(function () { /* no retries needed */ });
    } catch (_) {
      /* host may not expose the wake route */
    }
  }

  function request(action, args) {
    if (!channel) {
      return Promise.reject(new Error('This host does not let the settings page reach the plugin.'));
    }
    const reqId = String(++requestSeq);
    return new Promise(function (resolve, reject) {
      pending.set(reqId, { resolve: resolve, reject: reject });
      const payload = { type: 'settings-request', reqId: reqId, action: action, args: args };
      channel.postMessage(payload);
      wakePlugin();
      // Cold-start race: keep re-posting while the brain boots.
      const retry = setInterval(function () {
        if (!pending.has(reqId)) {
          clearInterval(retry);
          return;
        }
        channel.postMessage(payload);
      }, 1500);
      setTimeout(function () {
        clearInterval(retry);
        if (pending.delete(reqId)) reject(new Error('The engine did not answer in time.'));
      }, 60000);
    });
  }

  const connector = {
    invest_status: function () {
      return request('status').then(function (reply) { return { status: reply.status }; });
    },
    invest_health: function () {
      return request('health').then(function (reply) { return reply.health; });
    },
    invest_broker_sync: function (params) {
      return request('broker', params).then(function (reply) { return reply.result; });
    },
    invest_alerts: function (params) {
      return request('alerts', params).then(function (reply) { return reply.result; });
    },
    config_read: function () {
      return request('config_read', {}).then(function (reply) { return reply.config || {}; });
    },
    config_write: function (config) {
      return request('config_write', config);
    },
  };

  /* -------------------------------------------------------------- helpers --- */

  function getByPath(obj, path) {
    return path.split('.').reduce(function (o, k) {
      return (o && o[k] !== undefined) ? o[k] : undefined;
    }, obj);
  }

  // Path segments that would reach Object.prototype while walking a config path.
  const UNSAFE_PATH_SEGMENT = new Set(['__proto__', 'prototype', 'constructor']);

  function setByPath(obj, path, value) {
    const keys = path.split('.');
    if (keys.some((key) => UNSAFE_PATH_SEGMENT.has(key))) {
      throw new Error('unsafe config path: ' + path);
    }
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (o[keys[i]] === undefined || typeof o[keys[i]] !== 'object') {
        o[keys[i]] = {};
      }
      o = o[keys[i]];
    }
    o[keys[keys.length - 1]] = value;
  }

  function deepMerge(target, source) {
    for (const key of Object.keys(source)) {
      if (
        source[key] !== null &&
        typeof source[key] === 'object' &&
        !Array.isArray(source[key]) &&
        target[key] &&
        typeof target[key] === 'object' &&
        !Array.isArray(target[key])
      ) {
        deepMerge(target[key], source[key]);
      } else if (source[key] !== undefined) {
        target[key] = source[key];
      }
    }
    return target;
  }

  function el(id) { return document.getElementById(id); }

  function val(id) {
    const node = el(id);
    return node ? node.value : '';
  }

  function checked(id) {
    const node = el(id);
    return node ? node.checked : false;
  }

  function setVal(id, value) {
    const node = el(id);
    if (!node || value === undefined || value === null) return;
    // A corrupted structured value must not blank the field or render as
    // "[object Object]": leave the HTML default in place.
    if (typeof value === 'object') return;
    node.value = value;
  }

  function setChecked(id, value) {
    const node = el(id);
    if (!node || value === undefined || value === null) return;
    node.checked = !!value;
  }

  // List values are stored as arrays; tolerate a plain string or a corrupted
  // value by falling back to an empty field.
  function setList(id, value) {
    if (Array.isArray(value)) setVal(id, value.join(', '));
    else if (typeof value === 'string') setVal(id, value);
  }

  // Masked password field: if the user cleared it (empty), don't overwrite.
  function passwordVal(id, currentValue) {
    const node = el(id);
    if (!node) return undefined;
    const v = node.value.trim();
    return v ? v : currentValue;
  }

  function numberOr(id, fallback) {
    const raw = val(id);
    const n = parseFloat(raw);
    return isNaN(n) ? fallback : n;
  }

  function intOr(id, fallback) {
    const raw = val(id);
    const n = parseInt(raw, 10);
    return isNaN(n) ? fallback : n;
  }

  function commaList(id) {
    return val(id).split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
  }

  /* -------------------------------------------------------------- defaults --- */

  // Captured from the HTML before the saved config overwrites the fields.
  const DEFAULT_STATE = {};
  document.querySelectorAll('input[id], select[id], textarea[id]').forEach(function (node) {
    DEFAULT_STATE[node.id] = node.type === 'checkbox' ? node.checked : node.value;
  });

  /* ---------------------------------------------------------- broker fields --- */

  const BROKERS = ['trading212', 'alpaca', 'ibkr'];

  function toggleBroker(broker, enabled) {
    const fields = el(broker + 'Fields');
    if (fields) fields.style.display = enabled ? 'block' : 'none';
    const toggle = el(broker + 'Enabled');
    if (toggle) toggle.checked = enabled;
  }

  BROKERS.forEach(function (broker) {
    const toggle = el(broker + 'Enabled');
    if (toggle) {
      toggle.addEventListener('change', function () {
        toggleBroker(broker, toggle.checked);
      });
    }
  });

  // Trading212 demo keys only work against the demo host; keep the base URL in
  // step when the demo switch is flipped.
  const T212_LIVE = 'https://live.trading212.com/api/v0';
  const T212_DEMO = 'https://demo.trading212.com/api/v0';
  const t212Demo = el('trading212Demo');
  if (t212Demo) {
    t212Demo.addEventListener('change', function () {
      const url = el('trading212BaseUrl');
      if (!url) return;
      const current = url.value.trim().replace(/\/+$/, '');
      if (t212Demo.checked && current === T212_LIVE) url.value = T212_DEMO;
      if (!t212Demo.checked && current === T212_DEMO) url.value = T212_LIVE;
    });
  }

  /* ----------------------------------------------------------- alert summary --- */

  function updateAlertSummary() {
    const tp = numberOr('defaultTakeProfit', 500);
    const sl = numberOr('defaultStopLoss', -100);
    const trail = numberOr('trailingStop', 5);
    const interval = intOr('alertInterval', 15);
    setText('ruleTp', (tp >= 0 ? '+' : '') + tp);
    setText('ruleSl', String(sl));
    setText('ruleTrail', String(trail));
    setText('ruleInterval', String(interval));
  }

  function setText(id, text) {
    const node = el(id);
    if (node) node.textContent = text;
  }

  ['defaultTakeProfit', 'defaultStopLoss', 'trailingStop', 'alertInterval'].forEach(function (id) {
    const node = el(id);
    if (node) node.addEventListener('input', updateAlertSummary);
  });

  /* ----------------------------------------------------------- position alerts --- */

  let alertBusy = false;

  function cleanRuleDetail(part) {
    return part
      .replace(/Some\(([^)]*)\)/g, '$1')
      .replace(/None%/g, 'off')
      .replace(/None$/, 'off');
  }

  function renderAlerts(text) {
    const host = el('positionAlerts');
    if (!host) return;
    host.textContent = '';

    const body = String(text || '').trim();
    const lines = body && !/^no alert rules/i.test(body)
      ? body.split('\n').map(function (l) { return l.trim(); }).filter(Boolean)
      : [];

    if (!lines.length) {
      const empty = document.createElement('p');
      empty.className = 'alert-empty';
      empty.textContent = 'No position alerts yet. Add a symbol below to attach the defaults above.';
      host.appendChild(empty);
      return;
    }

    lines.forEach(function (line) {
      const parts = line.split('|').map(function (p) { return p.trim(); });
      const symbol = parts[0] || '?';
      const details = parts.slice(1, 4).map(cleanRuleDetail).join(' · ');

      const row = document.createElement('div');
      row.className = 'alert-row';

      const main = document.createElement('div');
      main.className = 'alert-main';
      const sym = document.createElement('span');
      sym.className = 'alert-symbol';
      sym.textContent = symbol;
      main.appendChild(sym);
      if (details) {
        const det = document.createElement('span');
        det.className = 'alert-details';
        det.textContent = details;
        main.appendChild(det);
      }

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-danger';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove alert for ' + symbol);
      remove.addEventListener('click', function () { removeAlert(symbol); });

      row.appendChild(main);
      row.appendChild(remove);
      host.appendChild(row);
    });
  }

  async function loadAlerts() {
    if (alertBusy) return;
    alertBusy = true;
    try {
      const text = await connector.invest_alerts({ action: 'list' });
      renderAlerts(text);
    } catch (e) {
      renderAlerts('');
      const host = el('positionAlerts');
      if (host && host.firstChild) host.firstChild.textContent =
        'Could not load position alerts: ' + e.message;
    } finally {
      alertBusy = false;
    }
  }

  async function removeAlert(symbol) {
    try {
      const text = await connector.invest_alerts({ action: 'remove', symbol: symbol });
      notify(String(text || ('Removed alert for ' + symbol)));
      await loadAlerts();
    } catch (e) {
      notify('Remove failed: ' + e.message, 'error');
    }
  }

  const alertForm = el('alertForm');
  if (alertForm) {
    alertForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      const symbol = val('alertSymbol').trim().toUpperCase();
      if (!symbol) {
        notify('Enter a symbol first, e.g. AAPL.', 'error');
        return;
      }
      try {
        const text = await connector.invest_alerts({
          action: 'set',
          symbol: symbol,
          take_profit: val('defaultTakeProfit') || '500',
          stop_loss: val('defaultStopLoss') || '-100',
          trailing_stop: val('trailingStop') || undefined,
        });
        setVal('alertSymbol', '');
        notify(String(text || ('Alert added for ' + symbol)));
        await loadAlerts();
      } catch (e) {
        notify('Add failed: ' + e.message, 'error');
      }
    });
  }

  /* -------------------------------------------------------------- load ----- */

  function renderSettings(config) {
    // --- General ---
    setVal('dataDir', getByPath(config, 'general.data_dir'));
    setVal('logLevel', getByPath(config, 'general.log_level'));
    setVal('timezone', getByPath(config, 'general.timezone'));

    // --- Brokers ---
    BROKERS.forEach(function (b) {
      setChecked(b + 'Enabled', getByPath(config, 'broker.' + b + '.enabled'));
      setVal(b + 'ApiKey', getByPath(config, 'broker.' + b + '.api_key'));
      setVal(b + 'ApiSecret', getByPath(config, 'broker.' + b + '.api_secret'));
      setVal(b + 'BaseUrl', getByPath(config, 'broker.' + b + '.base_url'));
      setChecked(b + 'Demo', getByPath(config, 'broker.' + b + '.demo'));
      setChecked(b + 'Paper', getByPath(config, 'broker.' + b + '.paper'));
      toggleBroker(b, checked(b + 'Enabled'));
    });
    setVal('ibkrHost', getByPath(config, 'broker.ibkr.host'));
    setVal('ibkrPort', getByPath(config, 'broker.ibkr.port'));
    setVal('ibkrClientId', getByPath(config, 'broker.ibkr.client_id'));
    setChecked('ibkrReadonly', getByPath(config, 'broker.ibkr.readonly'));

    // --- Alerts ---
    setVal('defaultTakeProfit', getByPath(config, 'alerts.default_take_profit'));
    setVal('defaultStopLoss', getByPath(config, 'alerts.default_stop_loss'));
    setVal('alertInterval', getByPath(config, 'alerts.check_interval_minutes'));
    setVal('trailingStop', getByPath(config, 'risk.trailing_stop_pct'));
    updateAlertSummary();

    // --- News ---
    setVal('newsHours', getByPath(config, 'news.lookahead_hours'));
    setChecked('newsYahoo', getByPath(config, 'news.enabled_yahoo'));
    setChecked('newsAlphaVantage', getByPath(config, 'news.enabled_alpha_vantage'));
    setChecked('newsFinnhub', getByPath(config, 'news.enabled_finnhub'));
    setList('newsSymbols', getByPath(config, 'news.track_symbols'));

    // --- Pie ---
    setVal('defaultRiskProfile', getByPath(config, 'pie_builder.default_risk_profile'));
    setVal('maxStocks', getByPath(config, 'pie_builder.max_stocks'));
    setList('preferredSectors', getByPath(config, 'pie_builder.preferred_sectors'));
    setList('excludedSymbols', getByPath(config, 'pie_builder.excluded_symbols'));

    // --- Advanced ---
    setVal('primaryProvider', getByPath(config, 'market_data.primary_provider'));
    setVal('cacheTtl', getByPath(config, 'market_data.cache_ttl_seconds'));
    setVal('lookbackDays', getByPath(config, 'signals.lookback_days'));
    setVal('minSignalStrength', getByPath(config, 'signals.min_signal_strength'));
    setChecked('enableTechnical', getByPath(config, 'signals.enable_technical'));
    setChecked('enableFundamental', getByPath(config, 'signals.enable_fundamental'));
    setChecked('enableSentiment', getByPath(config, 'signals.enable_sentiment'));
    setChecked('enableML', getByPath(config, 'signals.enable_ml'));
    setVal('maxPositionPct', getByPath(config, 'risk.max_position_pct'));
    setVal('maxSectorPct', getByPath(config, 'risk.max_sector_pct'));
    setVal('stopLossPct', getByPath(config, 'risk.stop_loss_pct'));
    setVal('maxDailyTrades', getByPath(config, 'risk.max_daily_trades'));
    setChecked('paperTrading', getByPath(config, 'trading.paper_trading'));
    setVal('minOrderValue', getByPath(config, 'trading.min_order_value'));
    setVal('slippageBps', getByPath(config, 'trading.slippage_tolerance_bps'));
    setChecked('multiRun', getByPath(config, 'reporting.multi_run_per_day'));
    setVal('runSchedule', getByPath(config, 'reporting.run_schedule'));

    // Keep the shown Trading212 base URL aligned with the demo switch.
    if (t212Demo) {
      const url = el('trading212BaseUrl');
      if (url) {
        const current = url.value.trim().replace(/\/+$/, '');
        if (t212Demo.checked && current === T212_LIVE) url.value = T212_DEMO;
        if (!t212Demo.checked && current === T212_DEMO) url.value = T212_LIVE;
      }
    }
  }

  async function loadSettings() {
    let config;
    try {
      config = await connector.config_read();
    } catch (e) {
      notify('Could not read config: ' + e.message, 'error');
      return;
    }
    renderSettings(config);
  }

  /* -------------------------------------------------------------- save ----- */

  function gatherConfig(existing) {
    const cfg = deepMerge(JSON.parse(JSON.stringify(existing || {})), {});

    // --- General ---
    setByPath(cfg, 'general.data_dir', val('dataDir'));
    setByPath(cfg, 'general.log_level', val('logLevel'));
    setByPath(cfg, 'general.timezone', val('timezone'));

    // --- Brokers ---
    // Only fields that belong to each broker's engine schema are written.
    const fieldMap = {
      trading212: { enabled: true, api_key: true, api_secret: true, base_url: true, demo: true, timeout_seconds: true },
      alpaca: { enabled: true, api_key: true, api_secret: true, base_url: true, paper: true },
      ibkr: { enabled: true, host: true, port: true, client_id: true, readonly: true },
    };
    BROKERS.forEach(function (b) {
      const prefix = 'broker.' + b + '.';
      const allowed = fieldMap[b];
      if (allowed.enabled) setByPath(cfg, prefix + 'enabled', checked(b + 'Enabled'));
      if (allowed.api_key) setByPath(cfg, prefix + 'api_key', passwordVal(b + 'ApiKey', getByPath(existing, prefix + 'api_key')));
      if (allowed.api_secret) setByPath(cfg, prefix + 'api_secret', passwordVal(b + 'ApiSecret', getByPath(existing, prefix + 'api_secret')));
      if (allowed.base_url) setByPath(cfg, prefix + 'base_url', val(b + 'BaseUrl'));
      if (allowed.demo) setByPath(cfg, prefix + 'demo', checked(b + 'Demo'));
      if (allowed.paper) setByPath(cfg, prefix + 'paper', checked(b + 'Paper'));
      // Drop fields from the schema that this broker does not have.
      if (cfg.broker && cfg.broker[b]) {
        Object.keys(cfg.broker[b]).forEach(function (k) {
          if (!allowed[k]) delete cfg.broker[b][k];
        });
      }
    });
    setByPath(cfg, 'broker.default', getByPath(existing, 'broker.default') || 'trading212');
    setByPath(cfg, 'broker.ibkr.host', val('ibkrHost'));
    setByPath(cfg, 'broker.ibkr.port', intOr('ibkrPort', 4002));
    setByPath(cfg, 'broker.ibkr.client_id', intOr('ibkrClientId', 1));
    setByPath(cfg, 'broker.ibkr.readonly', checked('ibkrReadonly'));

    // --- Alerts ---
    setByPath(cfg, 'alerts.default_take_profit', numberOr('defaultTakeProfit', 500));
    setByPath(cfg, 'alerts.default_stop_loss', numberOr('defaultStopLoss', -100));
    setByPath(cfg, 'alerts.check_interval_minutes', intOr('alertInterval', 15));
    setByPath(cfg, 'risk.trailing_stop_pct', numberOr('trailingStop', 5));

    // --- News ---
    setByPath(cfg, 'news.lookahead_hours', intOr('newsHours', 28));
    setByPath(cfg, 'news.enabled_yahoo', checked('newsYahoo'));
    setByPath(cfg, 'news.enabled_alpha_vantage', checked('newsAlphaVantage'));
    setByPath(cfg, 'news.enabled_finnhub', checked('newsFinnhub'));
    setByPath(cfg, 'news.track_symbols', commaList('newsSymbols'));

    // --- Pie ---
    setByPath(cfg, 'pie_builder.default_risk_profile', val('defaultRiskProfile'));
    setByPath(cfg, 'pie_builder.max_stocks', intOr('maxStocks', 20));
    setByPath(cfg, 'pie_builder.preferred_sectors', commaList('preferredSectors'));
    setByPath(cfg, 'pie_builder.excluded_symbols', commaList('excludedSymbols'));

    // --- Advanced ---
    setByPath(cfg, 'market_data.primary_provider', val('primaryProvider'));
    setByPath(cfg, 'market_data.cache_ttl_seconds', intOr('cacheTtl', 300));
    setByPath(cfg, 'signals.lookback_days', intOr('lookbackDays', 252));
    setByPath(cfg, 'signals.min_signal_strength', numberOr('minSignalStrength', 0.3));
    setByPath(cfg, 'signals.enable_technical', checked('enableTechnical'));
    setByPath(cfg, 'signals.enable_fundamental', checked('enableFundamental'));
    setByPath(cfg, 'signals.enable_sentiment', checked('enableSentiment'));
    setByPath(cfg, 'signals.enable_ml', checked('enableML'));
    setByPath(cfg, 'risk.max_position_pct', numberOr('maxPositionPct', 10));
    setByPath(cfg, 'risk.max_sector_pct', numberOr('maxSectorPct', 25));
    setByPath(cfg, 'risk.stop_loss_pct', numberOr('stopLossPct', 8));
    setByPath(cfg, 'risk.max_daily_trades', intOr('maxDailyTrades', 10));
    setByPath(cfg, 'trading.paper_trading', checked('paperTrading'));
    setByPath(cfg, 'trading.min_order_value', numberOr('minOrderValue', 10));
    setByPath(cfg, 'trading.slippage_tolerance_bps', intOr('slippageBps', 10));
    setByPath(cfg, 'reporting.multi_run_per_day', checked('multiRun'));
    setByPath(cfg, 'reporting.run_schedule', val('runSchedule'));

    return cfg;
  }

  async function saveAll() {
    let existing;
    try {
      existing = await connector.config_read();
    } catch (e) {
      notify('Could not read current config: ' + e.message, 'error');
      return;
    }
    const next = gatherConfig(existing);
    try {
      await connector.config_write(next);
      notify('Saved to config.yaml.');
    } catch (e) {
      notify('Save failed: ' + e.message, 'error');
    }
  }

  /* ------------------------------------------------------------- handlers --- */

  async function checkStatus() {
    const status = el('engineStatus');
    try {
      const result = await connector.invest_status();
      if (status) {
        status.className = 'status ok';
        status.textContent = 'Engine connected';
      }
      return result;
    } catch (e) {
      if (status) {
        status.className = 'status error';
        status.textContent = 'Engine not reachable: ' + e.message;
      }
      return null;
    }
  }

  async function testConnection() {
    const detail = el('engineDetail');
    try {
      const health = await connector.invest_health();
      if (detail) {
        detail.hidden = false;
        detail.textContent = String(health || '');
      }
      const status = el('engineStatus');
      if (status) {
        status.className = 'status ok';
        status.textContent = 'Engine connected';
      }
      notify('Engine is reachable.');
    } catch (e) {
      if (detail) {
        detail.hidden = false;
        detail.textContent = e.message;
      }
      notify('Health check failed: ' + e.message, 'error');
    }
  }

  async function testAllBrokers() {
    const lines = [];
    let failed = 0;
    for (const broker of BROKERS) {
      const toggle = el(broker + 'Enabled');
      if (!toggle || !toggle.checked) continue;
      try {
        lines.push(broker + ': ' + (await connector.invest_broker_sync({ broker: broker })));
      } catch (e) {
        failed += 1;
        lines.push(broker + ': failed — ' + e.message);
      }
    }
    const out = el('brokerTestOutput');
    if (out) {
      out.hidden = false;
      out.textContent = lines.length ? lines.join('\n') : 'No broker is enabled.';
    }
    if (!lines.length) notify('Enable at least one broker to test it.', 'error');
    else if (failed) notify('Broker check found ' + failed + ' problem' + (failed > 1 ? 's' : '') + '.', 'error');
    else notify('Broker check finished.');
  }

  function resetToDefaults() {
    Object.keys(DEFAULT_STATE).forEach(function (id) {
      const node = el(id);
      if (!node) return;
      if (node.type === 'checkbox') node.checked = DEFAULT_STATE[id];
      else node.value = DEFAULT_STATE[id];
    });
    BROKERS.forEach(function (b) { toggleBroker(b, checked(b + 'Enabled')); });
    updateAlertSummary();
    notify('Defaults restored. Save to keep them.');
  }

  /* -------------------------------------------------------------- bindings --- */

  const bindings = {
    'btn-test-connection': testConnection,
    'btn-refresh-status': checkStatus,
    'btn-test-brokers': testAllBrokers,
    'btn-reset-advanced': resetToDefaults,
  };

  ['btn-save-general', 'btn-save-brokers', 'btn-save-alerts', 'btn-save-news', 'btn-save-pie', 'btn-save-advanced']
    .forEach(function (id) { bindings[id] = saveAll; });

  Object.keys(bindings).forEach(function (id) {
    const node = el(id);
    if (node) node.addEventListener('click', bindings[id]);
  });

  /* ------------------------------------------------------------ first load --- */

  updateAlertSummary();
  loadSettings();
  checkStatus();
  loadAlerts();
})();
