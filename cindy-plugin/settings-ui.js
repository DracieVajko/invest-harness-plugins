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
 *   worker.cjs asks the engine to read or change config.yaml
 *
 * Keys arrive masked. The page sends only what changed.
 */

(function () {
  'use strict';

  /* ------------------------------------------------------------- language --- */

  // The page is written in English; Slovak replaces the texts when the system
  // language is Slovak. The English text is the key.
  const SK = {
    'Settings': 'Nastavenia',
    'Local portfolio engine': 'Portfólio na tomto počítači',
    'Sections': 'Časti',
    'Settings sections': 'Časti nastavení',
    'General': 'Všeobecné',
    'Brokers': 'Brokeri',
    'Alerts': 'Upozornenia',
    'News': 'Správy',
    'Pie Builder': 'Koláč',
    'Advanced': 'Rozšírené',
    'Runs on this computer': 'Beží na tomto počítači',
    'Only Yahoo Finance and Trading 212 are contacted.': 'Pripája sa iba k Yahoo Finance a Trading 212.',
    'Changes apply after saving.': 'Zmeny platia po uložení.',
    'Basics': 'Základ',
    'Data folder': 'Priečinok s dátami',
    'Reports, alerts and the portfolio are kept here.': 'Sú v ňom reporty, upozornenia a portfólio.',
    'Details in the log': 'Podrobnosti v zázname',
    'Debug': 'Všetko',
    'Info': 'Bežné',
    'Warning': 'Varovania',
    'Error': 'Iba chyby',
    'Portfolio currency': 'Mena portfólia',
    'Choose the currency of your broker account.': 'Vyberte menu svojho účtu u brokera.',
    'Engine status': 'Stav jadra',
    'The engine on this computer and the saved portfolio.': 'Jadro na tomto počítači a uložené portfólio.',
    'Checking engine…': 'Kontrolujem jadro…',
    'Test connection': 'Otestovať spojenie',
    'Refresh status': 'Obnoviť stav',
    'Save changes': 'Uložiť zmeny',
    'Broker accounts': 'Účty u brokera',
    'Invest reads positions and cash from Trading 212. Create an API key in the Trading 212 app under Settings → API and allow only reading.': 'Invest číta pozície a hotovosť z Trading 212. Kľúč vytvoríte v aplikácii Trading 212 v časti Nastavenia → API. Povoľte iba čítanie.',
    'Add account': 'Pridať účet',
    'Keys are stored unencrypted in': 'Kľúče sú uložené nešifrované v',
    'Test accounts': 'Otestovať účty',
    'Limits for new alerts': 'Limity pre nové upozornenia',
    'Take profit': 'Zisk',
    'Stop loss': 'Strata',
    'Trailing stop': 'Pokles zisku',
    'Amount (': 'Suma (',
    'Profit on one position.': 'Zisk na jednej pozícii.',
    'A negative number.': 'Záporné číslo.',
    'Drop from the highest profit. 0 leaves it out.': 'Pokles z najvyššieho zisku. 0 ho vynechá.',
    'What these settings mean': 'Kedy príde upozornenie',
    'Take profit at a profit of': 'Zisk dosiahne',
    'Stop loss at a loss of': 'Strata dosiahne',
    'Trailing stop at a drop of': 'Zisk klesne z maxima o',
    'Position alerts': 'Upozornenia na pozície',
    'Invest compares them with your positions when you or the assistant ask for a check. It sends no messages.': 'Invest ich porovná s pozíciami, keď o to požiadate vy alebo asistent. Správy neposiela.',
    'Add position alert': 'Pridať upozornenie',
    'Headlines come from Yahoo Finance.': 'Titulky sú z Yahoo Finance.',
    'How many past hours': 'Koľko hodín dozadu',
    '28 hours cover the last US trading day.': '28 hodín pokryje posledný obchodný deň v USA.',
    'Also follow': 'Sledovať aj',
    'Symbols you do not own, separated by commas.': 'Symboly, ktoré nevlastníte, oddelené čiarkou.',
    'Pie builder': 'Zostavenie koláča',
    'Defaults used when you ask the assistant to propose a pie.': 'Použijú sa, keď asistenta požiadate o návrh koláča.',
    'Risk': 'Riziko',
    'Conservative': 'Nízke',
    'Moderate': 'Stredné',
    'Aggressive': 'Vysoké',
    'Number of stocks': 'Počet akcií',
    'Sectors': 'Sektory',
    'Separated by commas. Empty means all.': 'Oddelené čiarkou. Prázdne znamená všetky.',
    'Never include': 'Nikdy nezaradiť',
    'Symbols separated by commas.': 'Symboly oddelené čiarkou.',
    'Invest scores a fixed list of well-known shares and ETFs and proposes percentages. It never changes your pies at the broker.': 'Invest ohodnotí pevný zoznam známych akcií a ETF a navrhne percentá. Vaše koláče u brokera nikdy nemení.',
    'Limits and signals': 'Limity a signály',
    'Used for proposals and warnings. Invest never places an order.': 'Podľa nich vznikajú návrhy a upozornenia. Invest nikdy nezadáva pokyny.',
    'Market data': 'Ceny',
    'Reuse prices for (seconds)': 'Ceny použiť znova počas (sekundy)',
    'Signals': 'Signály',
    'Days of prices used': 'Počet dní cien',
    'Weakest signal to use (0 to 1)': 'Najslabší použitý signál (0 až 1)',
    'Calculate signals (RSI and moving averages)': 'Počítať signály (RSI a kĺzavé priemery)',
    'Limits': 'Limity',
    'Largest single position (%)': 'Najväčšia jedna pozícia (%)',
    'Cash reserve (%)': 'Rezerva v hotovosti (%)',
    'Warn when a position loses (%)': 'Upozorniť pri strate pozície (%)',
    'Proposals per analysis': 'Návrhov na jednu analýzu',
    'Safety': 'Bezpečnosť',
    'Safe mode: the engine refuses every order': 'Bezpečný režim: jadro odmietne každý pokyn',
    'I understand that safe mode will be off': 'Rozumiem, že bezpečný režim bude vypnutý',
    'Smallest trade to propose (': 'Najmenší navrhnutý obchod (',
    'Stop buying after a daily loss of (%)': 'Nenakupovať po dennej strate (%)',
    'Discard changes': 'Zahodiť zmeny',
    'off': 'vypnuté',
    'Request failed': 'Požiadavka zlyhala',
    'This host does not let the settings page reach the plugin.': 'Aplikácia nedovolí stránke nastavení spojiť sa s pluginom.',
    'The engine did not answer in time.': 'Jadro neodpovedalo včas.',
    'No position alerts yet. Add a symbol below.': 'Zatiaľ žiadne upozornenia. Pridajte symbol nižšie.',
    'Remove': 'Odstrániť',
    'Remove alert for {symbol}': 'Odstrániť upozornenie pre {symbol}',
    'Could not load position alerts: {error}': 'Upozornenia sa nenačítali: {error}',
    'Alert removed for {symbol}': 'Upozornenie pre {symbol} je odstránené',
    'Remove failed: {error}': 'Odstránenie zlyhalo: {error}',
    'Enter a symbol first, e.g. AAPL.': 'Najprv zadajte symbol, napríklad AAPL.',
    'Alert added for {symbol}': 'Upozornenie pre {symbol} je pridané',
    'Add failed: {error}': 'Pridanie zlyhalo: {error}',
    'Not supported': 'Nepodporované',
    'Off': 'Vypnutý',
    'Practice': 'Cvičný',
    'Real money': 'Skutočné peniaze',
    'Account name': 'Názov účtu',
    'Use account {name}': 'Používať účet {name}',
    'Stored. Type to replace.': 'Uložený. Nový ho nahradí.',
    'Not set': 'Nezadaný',
    'API key': 'API kľúč',
    'API secret': 'Tajný kľúč (secret)',
    'Practice account': 'Cvičný účet',
    'Invest cannot read this broker yet. The account stays in the file.': 'Tohto brokera Invest zatiaľ nečíta. Účet ostane v súbore.',
    'Main account': 'Hlavný účet',
    'Accounts: {all}, in use: {on}, main: {main}': 'Účty: {all}, používané: {on}, hlavný: {main}',
    'Account removed. Save to keep the change.': 'Účet je odstránený. Zmenu potvrďte uložením.',
    'Could not read the settings: {error}': 'Nastavenia sa nenačítali: {error}',
    'Every broker account needs a name.': 'Každý účet potrebuje názov.',
    'Broker account names must be unique: {name}': 'Názvy účtov sa nesmú opakovať: {name}',
    'Check this value: {field}': 'Skontrolujte hodnotu: {field}',
    'Confirm that safe mode should be off.': 'Potvrďte vypnutie bezpečného režimu.',
    'Settings saved.': 'Nastavenia sú uložené.',
    'Save failed: {error}': 'Uloženie zlyhalo: {error}',
    'Engine connected': 'Jadro je pripojené',
    'Engine not reachable: {error}': 'Jadro nie je dostupné: {error}',
    'Engine is reachable.': 'Jadro odpovedá.',
    'Health check failed: {error}': 'Kontrola zlyhala: {error}',
    'Save the changes first.': 'Najprv uložte zmeny.',
    'No account is switched on.': 'Žiadny účet nie je zapnutý.',
    'Switch on at least one account.': 'Zapnite aspoň jeden účet.',
    'Accounts that failed: {count}': 'Účty s chybou: {count}',
    'Accounts checked.': 'Účty sú skontrolované.',
    'Unsaved changes discarded.': 'Neuložené zmeny sú zahodené.',
    ', readable by your user account. An empty field keeps the stored key.': ', prečíta ich váš používateľský účet. Prázdne pole ponechá uložený kľúč.',
  };
  const slovak = /^sk\b/i.test(navigator.language || '');

  function t(text, values) {
    let out = (slovak && SK[text]) || text;
    Object.keys(values || {}).forEach(function (name) {
      out = out.split('{' + name + '}').join(String(values[name]));
    });
    return out;
  }

  function translatePage() {
    if (!slovak) return;
    document.documentElement.lang = 'sk';
    document.title = t(document.title);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent.trim();
      if (text && SK[text]) node.textContent = node.textContent.replace(text, SK[text]);
    }
    document.querySelectorAll('[aria-label]').forEach(function (node) {
      node.setAttribute('aria-label', t(node.getAttribute('aria-label')));
    });
  }
  translatePage();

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
      else waiter.reject(new Error((msg.error && msg.error.message) || t('Request failed')));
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
      return Promise.reject(new Error(t('This host does not let the settings page reach the plugin.')));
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
        if (pending.delete(reqId)) reject(new Error(t('The engine did not answer in time.')));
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
    config_write: function (changes) {
      return request('config_write', changes).then(function (reply) { return reply.config || {}; });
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

  function el(id) { return document.getElementById(id); }

  function val(id) {
    const node = el(id);
    return node ? node.value : '';
  }

  /* ----------------------------------------------------------- alert summary --- */

  function updateAlertSummary() {
    const tp = val('defaultTakeProfit') || '0';
    setText('ruleTp', (Number(tp) > 0 ? '+' : '') + tp);
    setText('ruleSl', val('defaultStopLoss') || '0');
    setText('ruleTrail', val('trailingStop') || '0');
    document.querySelectorAll('[data-currency]').forEach(function (node) {
      node.textContent = val('baseCurrency');
    });
  }

  function setText(id, text) {
    const node = el(id);
    if (node) node.textContent = text;
  }

  ['defaultTakeProfit', 'defaultStopLoss', 'trailingStop', 'baseCurrency'].forEach(function (id) {
    const node = el(id);
    if (node) node.addEventListener('input', updateAlertSummary);
  });

  /* ----------------------------------------------------------- position alerts --- */

  let alertBusy = false;

  function cleanRuleDetail(part) {
    return part
      .replace(/Some\(([^)]*)\)/g, '$1')
      .replace(/None%?/g, t('off'))
      .replace(/^TP\b/, t('Take profit'))
      .replace(/^SL\b/, t('Stop loss'))
      .replace(/^trailing\b/, t('Trailing stop'));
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
      empty.textContent = t('No position alerts yet. Add a symbol below.');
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
      remove.textContent = t('Remove');
      remove.setAttribute('aria-label', t('Remove alert for {symbol}', { symbol: symbol }));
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
        t('Could not load position alerts: {error}', { error: e.message });
    } finally {
      alertBusy = false;
    }
  }

  async function removeAlert(symbol) {
    try {
      await connector.invest_alerts({ action: 'remove', symbol: symbol });
      notify(t('Alert removed for {symbol}', { symbol: symbol }));
      await loadAlerts();
    } catch (e) {
      notify(t('Remove failed: {error}', { error: e.message }), 'error');
    }
  }

  const alertForm = el('alertForm');
  if (alertForm) {
    alertForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      const symbol = val('alertSymbol').trim().toUpperCase();
      if (!symbol) {
        notify(t('Enter a symbol first, e.g. AAPL.'), 'error');
        return;
      }
      try {
        await connector.invest_alerts({
          action: 'set',
          symbol: symbol,
          take_profit: val('defaultTakeProfit') || undefined,
          stop_loss: val('defaultStopLoss') || undefined,
          trailing_stop: val('trailingStop') || undefined,
        });
        el('alertSymbol').value = '';
        notify(t('Alert added for {symbol}', { symbol: symbol }));
        await loadAlerts();
      } catch (e) {
        notify(t('Add failed: {error}', { error: e.message }), 'error');
      }
    });
  }

  /* -------------------------------------------------------------- fields --- */

  // Field on the page -> setting in config.yaml. Every one is read by the engine.
  const FIELDS = {
    dataDir: 'general.data_dir',
    logLevel: 'general.log_level',
    baseCurrency: 'portfolio.base_currency',
    cashReserve: 'portfolio.min_cash_reserve_pct',
    defaultTakeProfit: 'alerts.default_take_profit',
    defaultStopLoss: 'alerts.default_stop_loss',
    trailingStop: 'risk.trailing_stop_pct',
    newsHours: 'news.lookahead_hours',
    newsSymbols: 'news.track_symbols',
    defaultRiskProfile: 'pie_builder.default_risk_profile',
    maxStocks: 'pie_builder.max_stocks',
    preferredSectors: 'pie_builder.preferred_sectors',
    excludedSymbols: 'pie_builder.excluded_symbols',
    cacheTtl: 'market_data.cache_ttl_seconds',
    lookbackDays: 'signals.lookback_days',
    minSignalStrength: 'signals.min_signal_strength',
    enableTechnical: 'signals.enable_technical',
    maxPositionPct: 'risk.max_position_pct',
    stopLossPct: 'risk.stop_loss_pct',
    maxDailyTrades: 'risk.max_daily_trades',
    maxDailyLoss: 'trading.max_daily_loss_pct',
    minOrderValue: 'trading.min_order_value',
    paperTrading: 'trading.paper_trading',
  };
  const LISTS = ['newsSymbols', 'preferredSectors', 'excludedSymbols'];

  let loaded = {};

  function readField(id) {
    const node = el(id);
    if (node.type === 'checkbox') return node.checked;
    if (LISTS.indexOf(id) !== -1) {
      return node.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    }
    return node.type === 'number' ? node.valueAsNumber : node.value.trim();
  }

  function showField(id, value) {
    const node = el(id);
    if (value === undefined || value === null) return;
    if (node.type === 'checkbox') node.checked = value === true;
    else if (Array.isArray(value)) node.value = value.join(', ');
    else if (typeof value !== 'object') {
      // Keep a stored choice this page does not know.
      if (node.tagName === 'SELECT' && !Array.from(node.options).some(function (o) { return o.value === String(value); })) {
        node.add(new Option(String(value), String(value)));
      }
      node.value = value;
    }
  }

  function renderSettings(config) {
    loaded = config;
    Object.keys(FIELDS).forEach(function (id) { showField(id, getByPath(config, FIELDS[id])); });
    updateAlertSummary();
    updateLiveRow();
  }

  // Switching safe mode off needs a second tick; the engine asks for it too.
  function updateLiveRow() {
    const leaving = !el('paperTrading').checked && getByPath(loaded, 'trading.paper_trading') !== false;
    el('confirmLiveRow').hidden = !leaving;
    if (!leaving) el('confirmLive').checked = false;
  }
  el('paperTrading').addEventListener('change', updateLiveRow);

  function labelOf(node) {
    return node.labels && node.labels[0] ? node.labels[0].textContent.trim() : node.id;
  }

  /* ---------------------------------------------------------- brokers --- */

  // Named broker accounts kept in memory while the page is open. `was` is the
  // stored name, so the engine can match a renamed account and keep its keys.
  let brokerAccounts = [];
  let selectedDefault = '';

  const KIND_LABELS = {
    trading212: 'Trading 212',
    alpaca: 'Alpaca',
    ibkr: 'Interactive Brokers',
  };
  const T212_LIVE = 'https://live.trading212.com/api/v0';
  const T212_DEMO = 'https://demo.trading212.com/api/v0';

  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function uniqueAccountName(base) {
    let n = 1;
    let name = base;
    while (brokerAccounts.some(function (a) { return a.name === name; })) {
      n += 1;
      name = base + ' ' + n;
    }
    return name;
  }

  function newAccount() {
    return {
      name: uniqueAccountName('Trading 212'),
      kind: 'trading212',
      enabled: true,
      demo: true,
      base_url: T212_DEMO,
      readonly: true,
    };
  }

  function statusLabel(a) {
    if (a.kind !== 'trading212') return t('Not supported');
    if (!a.enabled) return t('Off');
    return a.demo ? t('Practice') : t('Real money');
  }

  function accountCardHtml(idx, a) {
    const supported = a.kind === 'trading212';
    const selected = a.name === selectedDefault;
    const id = function (field) { return 'acc-' + idx + '-' + field; };
    const initial = (a.name || '?').trim().charAt(0).toUpperCase() || '?';
    const keyField = function (field, label) {
      return '<div class="field">' +
        '<label for="' + id(field) + '">' + escapeHtml(t(label)) + '</label>' +
        '<input id="' + id(field) + '" class="acc-input" data-field="' + field + '" type="password" placeholder="' +
        escapeHtml(a[field] ? t('Stored. Type to replace.') : t('Not set')) + '" autocomplete="off">' +
        '</div>';
    };
    return (
      '<article class="broker-card' + (selected ? ' is-default' : '') + '" data-idx="' + idx + '">' +
        '<div class="broker-top">' +
          '<span class="broker-avatar" aria-hidden="true">' + escapeHtml(initial) + '</span>' +
          '<div class="broker-main">' +
            '<label class="sr-only" for="' + id('name') + '">' + escapeHtml(t('Account name')) + '</label>' +
            '<input id="' + id('name') + '" class="acc-input broker-name-input" data-field="name" type="text" value="' + escapeHtml(a.name) + '" autocomplete="off" spellcheck="false">' +
            '<div class="broker-meta">' +
              '<span>' + escapeHtml(KIND_LABELS[a.kind] || a.kind) + '</span>' +
              '<span class="badge" data-badge>' + escapeHtml(statusLabel(a)) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="broker-actions">' +
            '<label class="toggle">' +
              '<input id="' + id('enabled') + '" type="checkbox" class="acc-input" data-field="enabled" aria-label="' + escapeHtml(t('Use account {name}', { name: a.name })) + '"' + (a.enabled ? ' checked' : '') + '>' +
              '<span class="toggle-slider"></span>' +
            '</label>' +
            '<button class="btn btn-danger btn-sm" type="button" data-action="delete-account" data-idx="' + idx + '"' + (brokerAccounts.length <= 1 ? ' disabled' : '') + '>' + escapeHtml(t('Remove')) + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="broker-fields"' + (a.enabled ? '' : ' hidden') + '>' +
          (supported
            ? keyField('api_key', 'API key') + keyField('api_secret', 'API secret') +
              '<label class="checkbox-group"><input id="' + id('demo') + '" type="checkbox" class="acc-input" data-field="demo"' + (a.demo ? ' checked' : '') + '> ' + escapeHtml(t('Practice account')) + '</label>'
            : '<p class="help-text field-wide">' + escapeHtml(t('Invest cannot read this broker yet. The account stays in the file.')) + '</p>') +
        '</div>' +
        '<div class="broker-foot">' +
          '<label class="radio-pill"><input type="radio" name="acc-default" value="' + escapeHtml(a.name) + '"' + (selected ? ' checked' : '') + '><span>' + escapeHtml(t('Main account')) + '</span></label>' +
        '</div>' +
      '</article>'
    );
  }

  function updateBrokerSummary() {
    const host = el('brokerSummary');
    if (!host) return;
    host.textContent = t('Accounts: {all}, in use: {on}, main: {main}', {
      all: brokerAccounts.length,
      on: brokerAccounts.filter(function (a) { return a.enabled; }).length,
      main: selectedDefault || '–',
    });
  }

  function renderBrokersFromState() {
    el('brokerCards').innerHTML = brokerAccounts.map(function (a, idx) {
      return accountCardHtml(idx, a);
    }).join('');
    updateBrokerSummary();
  }

  function updateSelectedDefault(name) {
    selectedDefault = name;
    el('brokerCards').querySelectorAll('.broker-card').forEach(function (card) {
      const a = brokerAccounts[Number(card.dataset.idx)];
      card.classList.toggle('is-default', !!a && a.name === name);
    });
    updateBrokerSummary();
  }

  function renderBrokers(config) {
    const broker = config.broker || {};
    brokerAccounts = (Array.isArray(broker.accounts) ? broker.accounts : []).map(function (a) {
      return Object.assign({}, a, { name: String(a.name), was: a.name });
    });
    if (!brokerAccounts.length) brokerAccounts = [newAccount()];
    selectedDefault = brokerAccounts.some(function (a) { return a.name === broker.default; })
      ? broker.default
      : brokerAccounts[0].name;
    renderBrokersFromState();
    savedBrokers = JSON.stringify(gatherBrokers());
  }

  let savedBrokers = '';

  // Only what this page edits; the engine keeps every other key of an account.
  function gatherBrokers() {
    return {
      default: selectedDefault,
      accounts: brokerAccounts.map(function (a) {
        const out = { was: a.was, name: a.name.trim(), kind: a.kind, enabled: a.enabled };
        if (a.kind === 'trading212') {
          out.demo = a.demo;
          out.base_url = a.base_url;
        }
        if (a.was === undefined) out.readonly = true;
        if (a.new_key) out.api_key = a.new_key;
        if (a.new_secret) out.api_secret = a.new_secret;
        return out;
      }),
    };
  }

  function accountOf(target) {
    const card = target.closest('.broker-card');
    const account = card && brokerAccounts[Number(card.dataset.idx)];
    return account && target.classList.contains('acc-input') ? { card: card, a: account } : null;
  }

  el('brokerCards').addEventListener('input', function (event) {
    const target = event.target;
    const found = accountOf(target);
    if (!found) return;
    const a = found.a;
    const field = target.dataset.field;
    if (field === 'name') {
      const name = target.value.trim();
      if (selectedDefault === a.name) selectedDefault = name;
      a.name = name;
      found.card.querySelector('.broker-avatar').textContent = name.charAt(0).toUpperCase() || '?';
      found.card.querySelector('input[name="acc-default"]').value = name;
      found.card.querySelector('[data-field="enabled"]')
        .setAttribute('aria-label', t('Use account {name}', { name: name }));
      updateBrokerSummary();
    }
    if (field === 'api_key') a.new_key = target.value.trim();
    if (field === 'api_secret') a.new_secret = target.value.trim();
  });

  el('brokerCards').addEventListener('change', function (event) {
    const target = event.target;
    if (target.name === 'acc-default') {
      updateSelectedDefault(target.value);
      return;
    }
    const found = accountOf(target);
    if (!found) return;
    const a = found.a;
    if (target.dataset.field === 'enabled') {
      a.enabled = target.checked;
      found.card.querySelector('.broker-fields').hidden = !a.enabled;
    }
    if (target.dataset.field === 'demo') {
      a.demo = target.checked;
      a.base_url = a.demo ? T212_DEMO : T212_LIVE;
    }
    found.card.querySelector('[data-badge]').textContent = statusLabel(a);
    updateBrokerSummary();
  });

  el('brokerCards').addEventListener('click', function (event) {
    const btn = event.target.closest('[data-action="delete-account"]');
    if (!btn) return;
    const removed = brokerAccounts.splice(Number(btn.dataset.idx), 1)[0];
    if (removed.name === selectedDefault) selectedDefault = brokerAccounts[0].name;
    renderBrokersFromState();
    notify(t('Account removed. Save to keep the change.'));
  });

  el('btn-add-account').addEventListener('click', function () {
    brokerAccounts.push(newAccount());
    renderBrokersFromState();
    const names = el('brokerCards').querySelectorAll('.broker-name-input');
    names[names.length - 1].focus();
    names[names.length - 1].select();
  });

  /* ------------------------------------------------------- load and save --- */

  let ready = false;

  async function loadSettings() {
    let config;
    try {
      config = await connector.config_read();
    } catch (e) {
      notify(t('Could not read the settings: {error}', { error: e.message }), 'error');
      return false;
    }
    renderSettings(config);
    renderBrokers(config);
    ready = true;
    return true;
  }

  function gatherChanges() {
    const changes = {};
    Object.keys(FIELDS).forEach(function (id) {
      const value = readField(id);
      const before = getByPath(loaded, FIELDS[id]);
      if (JSON.stringify(value) !== JSON.stringify(before)) setByPath(changes, FIELDS[id], value);
    });
    const brokers = gatherBrokers();
    if (JSON.stringify(brokers) !== savedBrokers) changes.broker = brokers;
    return changes;
  }

  function validateBrokerAccounts() {
    const seen = new Set();
    for (const a of brokerAccounts) {
      if (!a.name) return t('Every broker account needs a name.');
      if (seen.has(a.name)) return t('Broker account names must be unique: {name}', { name: a.name });
      seen.add(a.name);
    }
    return null;
  }

  function showInvalidField() {
    const node = Object.keys(FIELDS).map(el).find(function (n) {
      return !n.checkValidity() || (n.type === 'number' && n.value === '');
    });
    if (!node) return false;
    activateTab(node.closest('.tab-content').id.slice(4));
    node.focus();
    notify(t('Check this value: {field}', { field: labelOf(node) }), 'error');
    return true;
  }

  async function saveAll() {
    // Never save over settings the page has not read.
    if (!ready && !(await loadSettings())) return;
    if (showInvalidField()) return;
    const problem = validateBrokerAccounts();
    if (problem) {
      notify(problem, 'error');
      return;
    }
    if (!el('confirmLiveRow').hidden && !el('confirmLive').checked) {
      activateTab('advanced');
      el('confirmLive').focus();
      notify(t('Confirm that safe mode should be off.'), 'error');
      return;
    }
    try {
      const config = await connector.config_write({
        config: gatherChanges(),
        confirm_live: el('confirmLive').checked,
      });
      renderSettings(config);
      renderBrokers(config);
      notify(t('Settings saved.'));
    } catch (e) {
      notify(t('Save failed: {error}', { error: e.message }), 'error');
    }
  }

  /* ------------------------------------------------------------- handlers --- */

  async function checkStatus() {
    const status = el('engineStatus');
    try {
      const result = await connector.invest_status();
      if (status) {
        status.className = 'status ok';
        status.textContent = t('Engine connected');
      }
      return result;
    } catch (e) {
      if (status) {
        status.className = 'status error';
        status.textContent = t('Engine not reachable: {error}', { error: e.message });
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
        status.textContent = t('Engine connected');
      }
      notify(t('Engine is reachable.'));
    } catch (e) {
      if (detail) {
        detail.hidden = false;
        detail.textContent = e.message;
      }
      notify(t('Health check failed: {error}', { error: e.message }), 'error');
    }
  }

  async function testAllBrokers() {
    if (JSON.stringify(gatherBrokers()) !== savedBrokers) {
      notify(t('Save the changes first.'), 'error');
      return;
    }
    const lines = [];
    let failed = 0;
    for (const a of brokerAccounts) {
      if (!a.enabled) continue;
      try {
        lines.push(a.name + ': ' + (await connector.invest_broker_sync({ account: a.name })));
      } catch (e) {
        failed += 1;
        lines.push(a.name + ': ' + e.message);
      }
    }
    const out = el('brokerTestOutput');
    if (out) {
      out.hidden = false;
      out.textContent = lines.length ? lines.join('\n') : t('No account is switched on.');
    }
    if (!lines.length) notify(t('Switch on at least one account.'), 'error');
    else if (failed) notify(t('Accounts that failed: {count}', { count: failed }), 'error');
    else notify(t('Accounts checked.'));
  }

  async function resetToDefaults() {
    if (await loadSettings()) notify(t('Unsaved changes discarded.'));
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
