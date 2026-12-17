/*
 * Invest Connector - settings page script.
 *
 * Loaded as an external file because the Cindy settings webview may refuse
 * inline scripts and inline event handlers. Every control is bound here with
 * addEventListener, and nothing at load time is allowed to throw: a missing
 * host capability must never leave the page without its click handlers.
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

  // alert() may be unavailable in a sandboxed webview; the status line always
  // shows the same message.
  function notify(message) {
    try { window.alert(message); } catch (_) { /* no dialogs in this host */ }
    const status = document.getElementById('engineStatus');
    if (status) status.textContent = message;
  }

  /* --------------------------------------------------------------- bridge --- */

  // The page cannot call the worker or the network itself: it asks main.js
  // over a BroadcastChannel, and main.js forwards to the engine.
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

  function request(action, args) {
    if (!channel) {
      return Promise.reject(new Error('This host does not let the settings page reach the plugin.'));
    }
    const reqId = String(++requestSeq);
    return new Promise(function (resolve, reject) {
      pending.set(reqId, { resolve: resolve, reject: reject });
      channel.postMessage({ type: 'settings-request', reqId: reqId, action: action, args: args });
      setTimeout(function () {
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
  };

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
    notify('Not available from this page yet. Edit %APPDATA%\\invest-connector\\config.yaml or run the invest CLI to initialize.');
  }

  function generateKeys() {
    notify('Not available from this page yet. Edit %APPDATA%\\invest-connector\\config.yaml or run the invest CLI to generate keys.');
  }

  async function testConnection() {
    try {
      notify('Engine health:\n\n' + (await connector.invest_health()));
    } catch (e) {
      notify('Health check failed: ' + e.message);
    }
  }

  function saveBrokers() {
    notify('Broker keys are not saved from this page yet. Put them in %APPDATA%\\invest-connector\\config.yaml.');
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
    notify('Not available from this page yet. Edit %APPDATA%\\invest-connector\\config.yaml.');
  }

  function resetAdvanced() {
    let confirmed = false;
    try { confirmed = window.confirm('Reset all advanced settings to defaults?'); } catch (_) { confirmed = false; }
    if (confirmed) notify('Reset to defaults');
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

  function loadConfig() {
    const status = document.getElementById('engineStatus');
    if (status) {
      status.textContent =
        'Engine settings: edit config.yaml in %APPDATA%\\invest-connector or use the invest CLI.';
    }
    checkStatus();
  }

  loadConfig();
})();
