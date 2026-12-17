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
 *   worker.cjs reads/writes %APPDATA%\invest-connector\config.yaml via js-yaml
 */

(function () {
  'use strict';

  /* ---------------------------------------------------------------- tabs --- */

  const tabs = document.querySelectorAll('.tab');
  tabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      tabs.forEach(function (t) { t.classList.remove('active'); });
      document.querySelectorAll('.tab-content').forEach(function (c) {
        c.classList.remove('active');
      });
      tab.classList.add('active');
      const panel = document.getElementById('tab-' + tab.dataset.tab);
      if (panel) panel.classList.add('active');
    });
  });

  /* -------------------------------------------------------------- feedback --- */

  function notify(message) {
    try { window.alert(message); } catch (_) { /* no dialogs in this host */ }
    const status = document.getElementById('engineStatus');
    if (status) status.textContent = message;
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

  // Get a nested value from an object using a dot-separated path.
  function getByPath(obj, path) {
    return path.split('.').reduce(function (o, k) {
      return (o && o[k] !== undefined) ? o[k] : undefined;
    }, obj);
  }

  // Set a nested value on an object using a dot-separated path.
  function setByPath(obj, path, value) {
    const keys = path.split('.');
    let o = obj;
    for (let i = 0; i < keys.length - 1; i++) {
      if (o[keys[i]] === undefined || typeof o[keys[i]] !== 'object') {
        o[keys[i]] = {};
      }
      o = o[keys[i]];
    }
    o[keys[keys.length - 1]] = value;
  }

  // Deep-merge source into target (target wins for conflicts).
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

  function val(id) {
    const el = document.getElementById(id);
    return el ? el.value : '';
  }

  function checked(id) {
    const el = document.getElementById(id);
    return el ? el.checked : false;
  }

  function setVal(id, value) {
    const el = document.getElementById(id);
    if (el && value !== undefined && value !== null) {
      el.value = value;
    }
  }

  function setChecked(id, value) {
    const el = document.getElementById(id);
    if (el) el.checked = !!value;
  }

  // Masked password field: if the user cleared it (empty), don't overwrite.
  function passwordVal(id, currentValue) {
    const el = document.getElementById(id);
    if (!el) return undefined;
    const v = el.value.trim();
    return v ? v : currentValue;
  }

  /* -------------------------------------------------------------- load ----- */

  async function loadSettings() {
    let config;
    try {
      config = await connector.config_read();
    } catch (e) {
      notify('Could not read config: ' + e.message);
      return;
    }

    // --- General ---
    setVal('dataDir', getByPath(config, 'general.data_dir'));
    setVal('logLevel', getByPath(config, 'general.log_level'));
    setVal('timezone', getByPath(config, 'general.timezone'));

    // --- Brokers ---
    ['trading212', 'alpaca', 'ibkr'].forEach(function (b) {
      setChecked(b + 'Enabled', getByPath(config, 'broker.' + b + '.enabled'));
      setVal(b + 'ApiKey', getByPath(config, 'broker.' + b + '.api_key') || '');
      setVal(b + 'ApiSecret', getByPath(config, 'broker.' + b + '.api_secret') || '');
      setVal(b + 'BaseUrl', getByPath(config, 'broker.' + b + '.base_url') || '');
      setChecked(b + 'Demo', getByPath(config, 'broker.' + b + '.demo'));
      setChecked(b + 'Paper', getByPath(config, 'broker.' + b + '.paper'));
    });
    setVal('ibkrHost', getByPath(config, 'broker.ibkr.host') || '127.0.0.1');
    setVal('ibkrPort', getByPath(config, 'broker.ibkr.port') || 4002);
    setVal('ibkrClientId', getByPath(config, 'broker.ibkr.client_id') || 1);
    setChecked('ibkrReadonly', getByPath(config, 'broker.ibkr.readonly'));

    // Show/hide broker fields based on toggles.
    ['trading212', 'alpaca', 'ibkr'].forEach(function (b) {
      const toggle = document.getElementById(b + 'Enabled');
      const fields = document.getElementById(b + 'Fields');
      if (toggle && fields) {
        fields.style.display = toggle.checked ? 'block' : 'none';
      }
    });

    // --- Alerts ---
    setVal('defaultTakeProfit', getByPath(config, 'alerts.default_take_profit'));
    setVal('defaultStopLoss', getByPath(config, 'alerts.default_stop_loss'));
    setVal('alertInterval', getByPath(config, 'alerts.check_interval_minutes'));
    setVal('trailingStop', getByPath(config, 'risk.trailing_stop_pct'));

    // --- News ---
    setVal('newsHours', getByPath(config, 'news.lookahead_hours'));
    setChecked('newsYahoo', getByPath(config, 'news.enabled_yahoo'));
    setChecked('newsAlphaVantage', getByPath(config, 'news.enabled_alpha_vantage'));
    setChecked('newsFinnhub', getByPath(config, 'news.enabled_finnhub'));
    setVal('newsSymbols', getByPath(config, 'news.track_symbols') || '');

    // --- Pie ---
    setVal('defaultRiskProfile', getByPath(config, 'pie_builder.default_risk_profile'));
    setVal('maxStocks', getByPath(config, 'pie_builder.max_stocks'));
    setVal('preferredSectors', getByPath(config, 'pie_builder.preferred_sectors') || '');
    setVal('excludedSymbols', getByPath(config, 'pie_builder.excluded_symbols') || '');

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
    setVal('runSchedule', getByPath(config, 'reporting.run_schedule') || '');
  }

  /* -------------------------------------------------------------- save ----- */

  function gatherConfig(existing) {
    const cfg = deepMerge(JSON.parse(JSON.stringify(existing || {})), {});

    // --- General ---
    setByPath(cfg, 'general.data_dir', val('dataDir'));
    setByPath(cfg, 'general.log_level', val('logLevel'));
    setByPath(cfg, 'general.timezone', val('timezone'));

    // --- Brokers ---
    ['trading212', 'alpaca', 'ibkr'].forEach(function (b) {
      const prefix = 'broker.' + b + '.';
      setByPath(cfg, prefix + 'enabled', checked(b + 'Enabled'));
      setByPath(cfg, prefix + 'api_key', passwordVal(b + 'ApiKey', getByPath(existing, prefix + 'api_key')));
      setByPath(cfg, prefix + 'api_secret', passwordVal(b + 'ApiSecret', getByPath(existing, prefix + 'api_secret')));
      setByPath(cfg, prefix + 'base_url', val(b + 'BaseUrl'));
      setByPath(cfg, prefix + 'demo', checked(b + 'Demo'));
      setByPath(cfg, prefix + 'paper', checked(b + 'Paper'));
    });
    setByPath(cfg, 'broker.ibkr.host', val('ibkrHost'));
    setByPath(cfg, 'broker.ibkr.port', parseInt(val('ibkrPort')) || 4002);
    setByPath(cfg, 'broker.ibkr.client_id', parseInt(val('ibkrClientId')) || 1);
    setByPath(cfg, 'broker.ibkr.readonly', checked('ibkrReadonly'));

    // --- Alerts ---
    setByPath(cfg, 'alerts.default_take_profit', parseFloat(val('defaultTakeProfit')) || 0);
    setByPath(cfg, 'alerts.default_stop_loss', parseFloat(val('defaultStopLoss')) || 0);
    setByPath(cfg, 'alerts.check_interval_minutes', parseInt(val('alertInterval')) || 15);
    setByPath(cfg, 'risk.trailing_stop_pct', parseFloat(val('trailingStop')) || 0);

    // --- News ---
    setByPath(cfg, 'news.lookahead_hours', parseInt(val('newsHours')) || 28);
    setByPath(cfg, 'news.enabled_yahoo', checked('newsYahoo'));
    setByPath(cfg, 'news.enabled_alpha_vantage', checked('newsAlphaVantage'));
    setByPath(cfg, 'news.enabled_finnhub', checked('newsFinnhub'));
    const syms = val('newsSymbols').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    setByPath(cfg, 'news.track_symbols', syms);

    // --- Pie ---
    setByPath(cfg, 'pie_builder.default_risk_profile', val('defaultRiskProfile'));
    setByPath(cfg, 'pie_builder.max_stocks', parseInt(val('maxStocks')) || 20);
    const sectors = val('preferredSectors').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    setByPath(cfg, 'pie_builder.preferred_sectors', sectors);
    const excluded = val('excludedSymbols').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
    setByPath(cfg, 'pie_builder.excluded_symbols', excluded);

    // --- Advanced ---
    setByPath(cfg, 'market_data.primary_provider', val('primaryProvider'));
    setByPath(cfg, 'market_data.cache_ttl_seconds', parseInt(val('cacheTtl')) || 300);
    setByPath(cfg, 'signals.lookback_days', parseInt(val('lookbackDays')) || 252);
    setByPath(cfg, 'signals.min_signal_strength', parseFloat(val('minSignalStrength')) || 0.3);
    setByPath(cfg, 'signals.enable_technical', checked('enableTechnical'));
    setByPath(cfg, 'signals.enable_fundamental', checked('enableFundamental'));
    setByPath(cfg, 'signals.enable_sentiment', checked('enableSentiment'));
    setByPath(cfg, 'signals.enable_ml', checked('enableML'));
    setByPath(cfg, 'risk.max_position_pct', parseFloat(val('maxPositionPct')) || 0);
    setByPath(cfg, 'risk.max_sector_pct', parseFloat(val('maxSectorPct')) || 0);
    setByPath(cfg, 'risk.stop_loss_pct', parseFloat(val('stopLossPct')) || 0);
    setByPath(cfg, 'risk.max_daily_trades', parseInt(val('maxDailyTrades')) || 10);
    setByPath(cfg, 'trading.paper_trading', checked('paperTrading'));
    setByPath(cfg, 'trading.min_order_value', parseFloat(val('minOrderValue')) || 0);
    setByPath(cfg, 'trading.slippage_tolerance_bps', parseInt(val('slippageBps')) || 0);
    setByPath(cfg, 'reporting.multi_run_per_day', checked('multiRun'));
    setByPath(cfg, 'reporting.run_schedule', val('runSchedule'));

    return cfg;
  }

  async function saveAll() {
    let existing;
    try {
      existing = await connector.config_read();
    } catch (e) {
      notify('Could not read current config: ' + e.message);
      return;
    }
    const next = gatherConfig(existing);
    try {
      await connector.config_write(next);
      notify('Settings saved to config.yaml.');
    } catch (e) {
      notify('Save failed: ' + e.message);
    }
  }

  /* ------------------------------------------------------------- handlers --- */

  async function checkStatus() {
    const status = document.getElementById('engineStatus');
    try {
      const result = await connector.invest_status();
      if (status) {
        status.className = 'status ok';
        status.textContent = '✅ Engine connected: ' + (result.status || 'ok');
      }
    } catch (e) {
      if (status) {
        status.className = 'status error';
        status.textContent = '❌ Engine not connected: ' + e.message;
      }
    }
  }

  function initConfig() {
    notify('Initialize / Re-configure is not available from this page yet. Edit %APPDATA%\\invest-connector\\config.yaml or run the invest CLI.');
  }

  function generateKeys() {
    notify('Generate API Keys is not available from this page yet. Edit %APPDATA%\\invest-connector\\config.yaml or run the invest CLI.');
  }

  async function testConnection() {
    try {
      notify('Engine health:\n\n' + (await connector.invest_health()));
    } catch (e) {
      notify('Health check failed: ' + e.message);
    }
  }

  async function saveBrokers() {
    let existing;
    try {
      existing = await connector.config_read();
    } catch (e) {
      notify('Could not read config: ' + e.message);
      return;
    }
    const next = gatherConfig(existing);
    try {
      await connector.config_write(next);
      notify('Broker settings saved to config.yaml.');
    } catch (e) {
      notify('Save failed: ' + e.message);
    }
  }

  async function testAllBrokers() {
    const lines = [];
    for (const broker of ['trading212', 'alpaca', 'ibkr']) {
      const toggle = document.getElementById(broker + 'Enabled');
      if (!toggle || !toggle.checked) continue;
      try {
        lines.push(broker + ': ' + (await connector.invest_broker_sync({ broker: broker })));
      } catch (e) {
        lines.push(broker + ': failed - ' + e.message);
      }
    }
    notify(lines.length ? lines.join('\n\n') : 'No broker is enabled.');
  }

  function addAccount() {
    notify('Multiple accounts per broker are not supported yet.');
  }

  function toggleBroker(broker, enabled) {
    const fields = document.getElementById(broker + 'Fields');
    if (fields) fields.style.display = enabled ? 'block' : 'none';
    const toggle = document.getElementById(broker + 'Enabled');
    if (toggle) toggle.checked = enabled;
  }

  ['trading212', 'alpaca', 'ibkr'].forEach(function (broker) {
    const toggle = document.getElementById(broker + 'Enabled');
    if (toggle) {
      toggle.addEventListener('change', function () {
        toggleBroker(broker, toggle.checked);
      });
    }
  });

  async function addPositionAlert() {
    let symbol = '';
    try {
      symbol = (window.prompt('Symbol for the alert (e.g. AAPL)') || '').trim().toUpperCase();
    } catch (_) {
      symbol = '';
    }
    if (!symbol) {
      notify('Enter a symbol to add an alert.');
      return;
    }
    const tp = (document.getElementById('defaultTakeProfit') || {}).value || '500';
    const sl = (document.getElementById('defaultStopLoss') || {}).value || '-100';
    const trailing = (document.getElementById('trailingStop') || {}).value;
    try {
      const result = await connector.invest_alerts({
        action: 'set',
        symbol: symbol,
        take_profit: tp,
        stop_loss: sl,
        trailing_stop: trailing || undefined,
      });
      notify(String(result));
    } catch (e) {
      notify('Alert failed: ' + e.message);
    }
  }

  function saveAdvanced() {
    saveAll();
  }

  function resetAdvanced() {
    let confirmed = false;
    try { confirmed = window.confirm('Reset all advanced settings to defaults?'); } catch (_) { confirmed = false; }
    if (confirmed) {
      // Reload page to restore defaults.
      window.location.reload();
    }
  }

  /* -------------------------------------------------------------- bindings --- */

  const bindings = {
    'btn-init-config': initConfig,
    'btn-generate-keys': generateKeys,
    'btn-test-connection': testConnection,
    'btn-refresh-status': checkStatus,
    'btn-save-brokers': saveBrokers,
    'btn-test-brokers': testAllBrokers,
    'btn-add-account': addAccount,
    'btn-add-alert': addPositionAlert,
    'btn-save-advanced': saveAdvanced,
    'btn-reset-advanced': resetAdvanced,
  };

  Object.keys(bindings).forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', bindings[id]);
  });

  /* ------------------------------------------------------------ first load --- */

  loadSettings();
})();
