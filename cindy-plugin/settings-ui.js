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
  // Unique per page load: reqId restarts at 1 on reload, and the brain caches
  // replies by session+reqId to absorb the cold-start re-posts below.
  const SESSION = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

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
      const payload = { type: 'settings-request', reqId: reqId, session: SESSION, action: action, args: args };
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
  }

  /* ---------------------------------------------------------- brokers --- */

  // Named broker accounts kept in memory while the page is open; saved to
  // config.yaml on Save. Multiple accounts per broker kind are supported
  // (e.g. "Trading212 Demo" and "Trading212 Live").
  let brokerAccounts = [];
  let selectedDefault = '';

  const KIND_LABELS = {
    trading212: 'Trading212',
    alpaca: 'Alpaca',
    ibkr: 'Interactive Brokers',
  };
  const T212_LIVE = 'https://live.trading212.com/api/v0';
  const T212_DEMO = 'https://demo.trading212.com/api/v0';

  function defaultBaseUrl(kind) {
    if (kind === 'trading212') return T212_LIVE;
    if (kind === 'alpaca') return 'https://paper-api.alpaca.markets';
    return '';
  }

  function maskValue(v) {
    if (!v) return '';
    const s = String(v);
    return '••••' + s.slice(-4);
  }

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function uniqueAccountName(base) {
    let n = brokerAccounts.length + 1;
    let name = base + ' ' + n;
    while (brokerAccounts.some(function (a) { return a.name === name; })) {
      n += 1;
      name = base + ' ' + n;
    }
    return name;
  }

  function newAccount(kind) {
    const k = kind || 'trading212';
    return {
      name: uniqueAccountName('Account'),
      kind: k,
      enabled: true,
      api_key: undefined,
      api_secret: undefined,
      base_url: defaultBaseUrl(k),
      demo: k !== 'ibkr',
      host: '127.0.0.1',
      port: 4002,
      client_id: 1,
      readonly: true,
      timeout_seconds: 30,
    };
  }

  function normalizeAccount(a) {
    const kind = KIND_LABELS[a.kind] ? a.kind : 'trading212';
    return {
      name: String(a.name || KIND_LABELS[kind]),
      kind: kind,
      enabled: a.enabled !== false,
      api_key: a.api_key || undefined,
      api_secret: a.api_secret || undefined,
      base_url: a.base_url || defaultBaseUrl(kind),
      demo: a.demo !== undefined ? !!a.demo : (a.paper !== undefined ? !!a.paper : kind !== 'ibkr'),
      host: a.host || '127.0.0.1',
      port: Number(a.port) || 4002,
      client_id: Number(a.client_id) || 1,
      readonly: a.readonly !== false,
      timeout_seconds: Number(a.timeout_seconds) || 30,
    };
  }

  // Historic config.yaml shape: broker.{default, trading212, alpaca, ibkr}.
  function legacyAccounts(broker) {
    const out = [];
    const t = broker.trading212;
    if (t) out.push(normalizeAccount({
      name: 'Trading212',
      kind: 'trading212',
      enabled: !!t.api_key || t.enabled === true,
      api_key: t.api_key,
      api_secret: t.api_secret,
      base_url: t.base_url,
      demo: !!t.demo,
      timeout_seconds: t.timeout_seconds || 30,
    }));
    const al = broker.alpaca;
    if (al) out.push(normalizeAccount({
      name: 'Alpaca',
      kind: 'alpaca',
      enabled: !!al.api_key || al.enabled === true,
      api_key: al.api_key,
      api_secret: al.api_secret,
      base_url: al.base_url,
      demo: al.paper !== undefined ? !!al.paper : !!al.demo,
    }));
    const ib = broker.ibkr;
    if (ib) out.push(normalizeAccount({
      name: 'IBKR',
      kind: 'ibkr',
      enabled: ib.enabled !== false,
      host: ib.host,
      port: ib.port,
      client_id: ib.client_id,
      readonly: ib.readonly !== false,
    }));
    return out;
  }

  function statusLabel(a) {
    if (!a.enabled) return 'Disabled';
    if (a.kind === 'ibkr') return 'Enabled';
    return a.demo ? (a.kind === 'alpaca' ? 'Paper' : 'Demo') : 'Live';
  }

  function accountCardHtml(idx, a) {
    const isIbkr = a.kind === 'ibkr';
    const disabledDelete = brokerAccounts.length <= 1;
    const selected = a.name === selectedDefault;
    const id = function (field) { return 'acc-' + idx + '-' + field; };
    const initial = (a.name || '?').trim().charAt(0).toUpperCase() || '?';
    const demoLabel = a.kind === 'alpaca' ? 'Paper trading' : 'Demo / paper trading mode';
    return (
      '<article class="broker-card' + (selected ? ' is-default' : '') + '" data-idx="' + idx + '">' +
        '<div class="broker-top">' +
          '<span class="broker-avatar" aria-hidden="true">' + escapeHtml(initial) + '</span>' +
          '<div class="broker-main">' +
            '<label class="sr-only" for="' + id('name') + '">Account name</label>' +
            '<input id="' + id('name') + '" class="acc-input broker-name-input" data-field="name" type="text" value="' + escapeHtml(a.name) + '" autocomplete="off" spellcheck="false">' +
            '<div class="broker-meta">' +
              '<label class="sr-only" for="' + id('kind') + '">Broker type</label>' +
              '<select id="' + id('kind') + '" class="acc-input kind-select" data-field="kind">' +
                '<option value="trading212"' + (a.kind === 'trading212' ? ' selected' : '') + '>Trading212</option>' +
                '<option value="alpaca"' + (a.kind === 'alpaca' ? ' selected' : '') + '>Alpaca</option>' +
                '<option value="ibkr"' + (a.kind === 'ibkr' ? ' selected' : '') + '>Interactive Brokers</option>' +
              '</select>' +
              '<span class="badge" data-badge>' + statusLabel(a) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="broker-actions">' +
            '<label class="toggle" title="Enable account">' +
              '<input id="' + id('enabled') + '" type="checkbox" class="acc-input" data-field="enabled" aria-label="Enable account ' + escapeHtml(a.name) + '"' + (a.enabled ? ' checked' : '') + '>' +
              '<span class="toggle-slider"></span>' +
            '</label>' +
            '<button class="btn btn-danger btn-sm" type="button" data-action="delete-account" data-idx="' + idx + '"' + (disabledDelete ? ' disabled' : '') + '>Remove</button>' +
          '</div>' +
        '</div>' +
        '<div class="broker-fields"' + (a.enabled ? '' : ' hidden') + '>' +
          '<div class="field">' +
            '<label for="' + id('api_key') + '">API key</label>' +
            '<input id="' + id('api_key') + '" class="acc-input" data-field="api_key" type="password" placeholder="' + (a.api_key ? escapeHtml(maskValue(a.api_key)) : 'Not set') + '" autocomplete="off">' +
          '</div>' +
          '<div class="field">' +
            '<label for="' + id('api_secret') + '">API secret</label>' +
            '<input id="' + id('api_secret') + '" class="acc-input" data-field="api_secret" type="password" placeholder="' + (a.api_secret ? escapeHtml(maskValue(a.api_secret)) : 'Not set') + '" autocomplete="off">' +
          '</div>' +
          '<div class="field field-wide">' +
            '<label for="' + id('base_url') + '">Base URL</label>' +
            '<input id="' + id('base_url') + '" class="acc-input" data-field="base_url" type="text" value="' + escapeHtml(a.base_url) + '" autocomplete="off">' +
          '</div>' +
          (isIbkr
            ? '<div class="field"><label for="' + id('host') + '">Host</label><input id="' + id('host') + '" class="acc-input" data-field="host" type="text" value="' + escapeHtml(a.host) + '" autocomplete="off"></div>' +
              '<div class="field"><label for="' + id('port') + '">Port</label><input id="' + id('port') + '" class="acc-input" data-field="port" type="number" value="' + a.port + '"></div>' +
              '<div class="field"><label for="' + id('client_id') + '">Client ID</label><input id="' + id('client_id') + '" class="acc-input" data-field="client_id" type="number" value="' + a.client_id + '"></div>' +
              '<label class="checkbox-group"><input id="' + id('readonly') + '" type="checkbox" class="acc-input" data-field="readonly"' + (a.readonly ? ' checked' : '') + '> Read-only mode</label>'
            : '<label class="checkbox-group"><input id="' + id('demo') + '" type="checkbox" class="acc-input" data-field="demo"' + (a.demo ? ' checked' : '') + '> ' + demoLabel + '</label>') +
        '</div>' +
        '<div class="broker-foot">' +
          '<label class="radio-pill"><input type="radio" name="acc-default" value="' + escapeHtml(a.name) + '"' + (selected ? ' checked' : '') + '><span>Default account</span></label>' +
          '<span class="help-text">Used for portfolio sync and orders unless another account is named.</span>' +
        '</div>' +
      '</article>'
    );
  }

  function updateBrokerSummary() {
    const host = el('brokerSummary');
    if (!host) return;
    const enabled = brokerAccounts.filter(function (a) { return a.enabled; }).length;
    host.textContent = brokerAccounts.length + (brokerAccounts.length === 1 ? ' account' : ' accounts') +
      ' · ' + enabled + ' enabled · default: ' + (selectedDefault || '—');
  }

  function renderBrokersFromState() {
    const host = el('brokerCards');
    if (!host) return;
    host.innerHTML = brokerAccounts.map(function (a, idx) {
      return accountCardHtml(idx, a);
    }).join('');
    updateBrokerSummary();
  }

  function updateSelectedDefault(name) {
    selectedDefault = name;
    const host = el('brokerCards');
    if (!host) return;
    host.querySelectorAll('.broker-card').forEach(function (card) {
      const idx = Number(card.dataset.idx);
      const a = brokerAccounts[idx];
      card.classList.toggle('is-default', !!a && a.name === name);
      const radio = card.querySelector('input[name="acc-default"]');
      if (radio) {
        radio.checked = !!a && a.name === name;
        radio.value = a ? a.name : radio.value;
      }
    });
    updateBrokerSummary();
  }

  function renderBrokers(config) {
    const broker = config && config.broker;
    let list = null;
    if (broker && Array.isArray(broker.accounts)) {
      list = broker.accounts.map(normalizeAccount);
    } else if (broker && (broker.trading212 || broker.alpaca || broker.ibkr)) {
      list = legacyAccounts(broker);
    }
    brokerAccounts = list && list.length ? list : [newAccount('trading212')];
    selectedDefault = (broker && broker.default) || '';
    if (!brokerAccounts.some(function (a) { return a.name === selectedDefault; })) {
      const legacyMap = { trading212: 'Trading212', alpaca: 'Alpaca', ibkr: 'IBKR' };
      const mapped = legacyMap[selectedDefault];
      selectedDefault = (mapped && brokerAccounts.some(function (a) { return a.name === mapped; }))
        ? mapped
        : brokerAccounts[0].name;
    }
    renderBrokersFromState();
  }

  const brokerCards = el('brokerCards');
  if (brokerCards) {
    brokerCards.addEventListener('input', function (event) {
      const target = event.target;
      if (!target.classList.contains('acc-input')) return;
      const card = target.closest('.broker-card');
      if (!card) return;
      const idx = Number(card.dataset.idx);
      const a = brokerAccounts[idx];
      if (!a) return;
      const field = target.dataset.field;
      if (field === 'name') {
        const trimmed = target.value.trim();
        if (!trimmed) return;
        a.name = trimmed;
        const avatar = card.querySelector('.broker-avatar');
        if (avatar) avatar.textContent = trimmed.charAt(0).toUpperCase();
        const radio = card.querySelector('input[name="acc-default"]');
        if (radio) {
          radio.value = trimmed;
          if (radio.checked) selectedDefault = trimmed;
        }
        const toggle = card.querySelector('[data-field="enabled"]');
        if (toggle) toggle.setAttribute('aria-label', 'Enable account ' + trimmed);
        updateBrokerSummary();
        return;
      }
      if (field === 'api_key' || field === 'api_secret') {
        if (target.value.trim()) a[field] = target.value.trim();
        return;
      }
      if (field === 'base_url' || field === 'host') {
        a[field] = target.value.trim();
        return;
      }
      if (field === 'port' || field === 'client_id') {
        a[field] = target.value ? parseInt(target.value, 10) : (field === 'port' ? 4002 : 1);
      }
    });

    brokerCards.addEventListener('change', function (event) {
      const target = event.target;
      if (target.name === 'acc-default') {
        updateSelectedDefault(target.value);
        return;
      }
      if (!target.classList.contains('acc-input')) return;
      const card = target.closest('.broker-card');
      if (!card) return;
      const idx = Number(card.dataset.idx);
      const a = brokerAccounts[idx];
      if (!a) return;
      const field = target.dataset.field;
      const badge = card.querySelector('[data-badge]');
      if (field === 'kind') {
        a.kind = target.value;
        a.base_url = defaultBaseUrl(a.kind);
        if (a.kind === 'ibkr') a.demo = false;
        renderBrokersFromState();
        return;
      }
      if (field === 'enabled') {
        a.enabled = target.checked;
        const fields = card.querySelector('.broker-fields');
        if (fields) fields.hidden = !a.enabled;
        if (badge) badge.textContent = statusLabel(a);
        updateBrokerSummary();
        return;
      }
      if (field === 'demo') {
        a.demo = target.checked;
        if (a.kind === 'trading212') {
          const urlInput = card.querySelector('[data-field="base_url"]');
          if (urlInput) {
            const current = urlInput.value.trim().replace(/\/+$/, '');
            if (a.demo && current === T212_LIVE) {
              a.base_url = T212_DEMO;
              urlInput.value = T212_DEMO;
            }
            if (!a.demo && current === T212_DEMO) {
              a.base_url = T212_LIVE;
              urlInput.value = T212_LIVE;
            }
          }
        }
        if (badge) badge.textContent = statusLabel(a);
        return;
      }
      if (field === 'readonly') {
        a.readonly = target.checked;
      }
    });

    brokerCards.addEventListener('click', function (event) {
      const btn = event.target.closest('[data-action="delete-account"]');
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      if (brokerAccounts.length <= 1) {
        notify('At least one account must remain.', 'error');
        return;
      }
      const removed = brokerAccounts[idx];
      brokerAccounts.splice(idx, 1);
      if (removed && removed.name === selectedDefault) {
        selectedDefault = brokerAccounts[0] ? brokerAccounts[0].name : '';
      }
      renderBrokersFromState();
      notify('Account removed. Save to keep the change.');
    });

    el('btn-add-account').addEventListener('click', function () {
      brokerAccounts.push(newAccount('trading212'));
      renderBrokersFromState();
      const host = el('brokerCards');
      const cards = host ? host.querySelectorAll('.broker-name-input') : [];
      const last = cards[cards.length - 1];
      if (last) {
        last.focus();
        last.select();
      }
    });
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
    renderBrokers(config);
  }

  /* ----------------------------------------------------------- alert summary --- */

  /* -------------------------------------------------------------- save ----- */

  function gatherConfig(existing) {
    const cfg = deepMerge(JSON.parse(JSON.stringify(existing || {})), {});

    // --- General ---
    setByPath(cfg, 'general.data_dir', val('dataDir'));
    setByPath(cfg, 'general.log_level', val('logLevel'));
    setByPath(cfg, 'general.timezone', val('timezone'));

    // --- Brokers (named accounts) ---
    const accounts = brokerAccounts.map(function (a) {
      return {
        name: String(a.name || '').trim(),
        kind: a.kind,
        enabled: a.enabled,
        api_key: a.api_key || undefined,
        api_secret: a.api_secret || undefined,
        base_url: a.base_url,
        demo: a.demo,
        host: a.host,
        port: a.port,
        client_id: a.client_id,
        readonly: a.readonly,
        timeout_seconds: a.timeout_seconds || 30,
      };
    });
    setByPath(cfg, 'broker.default', selectedDefault || (accounts[0] && accounts[0].name) || '');
    setByPath(cfg, 'broker.accounts', accounts);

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

  function validateBrokerAccounts() {
    const seen = new Set();
    for (const a of brokerAccounts) {
      const name = String(a.name || '').trim();
      if (!name) return 'Every broker account needs a name.';
      if (seen.has(name)) return 'Broker account names must be unique: ' + name;
      seen.add(name);
    }
    return null;
  }

  async function saveAll() {
    const problem = validateBrokerAccounts();
    if (problem) {
      notify(problem, 'error');
      return;
    }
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
    for (const a of brokerAccounts) {
      if (!a.enabled) continue;
      try {
        lines.push(a.name + ': ' + (await connector.invest_broker_sync({ account: a.name })));
      } catch (e) {
        failed += 1;
        lines.push(a.name + ': failed — ' + e.message);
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

  async function resetToDefaults() {
    await loadSettings();
    updateAlertSummary();
    notify('Reloaded from config.yaml. Save to keep changes.');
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
