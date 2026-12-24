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
