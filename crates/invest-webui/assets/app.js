/*
 * Invest page - a single page over the local JSON API.
 * No external libraries. Untrusted values are always written with textContent.
 */
(() => {
  'use strict';

  const { t, has, pick, locale, translate } = window.UI;

  /* ------------------------------------------------------------ helpers --- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const put = (el, props, children) => {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'text') el.textContent = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      // Through CSSOM: the page's security policy blocks style attributes.
      else if (key === 'css') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
      else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
      else el.setAttribute(key, value === true ? '' : value);
    }
    el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
    return el;
  };
  const node = (tag, props = {}, ...children) => put(document.createElement(tag), props, children);
  const svg = (tag, props = {}, ...children) => put(document.createElementNS('http://www.w3.org/2000/svg', tag), props, children);
  const fill = (host, ...children) => {
    host.textContent = '';
    return put(host, {}, children);
  };

  /* --------------------------------------------------------- formatting --- */
  const DASH = '–';
  const missing = (v) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v));
  const baseCurrency = () => (portfolio && portfolio.base_currency) || 'USD';
  const num = (v, digits = 2, min = digits) =>
    missing(v) ? DASH : Number(v).toLocaleString(locale(), { minimumFractionDigits: min, maximumFractionDigits: digits });
  function money(v, currency = baseCurrency(), sign = false, short = false) {
    if (missing(v)) return DASH;
    const options = { style: 'currency', currency, signDisplay: sign ? 'exceptZero' : 'auto', ...(short && Number.isInteger(Number(v)) ? { minimumFractionDigits: 0 } : {}) };
    try {
      return Number(v).toLocaleString(locale(), options);
    } catch (_) {
      return num(v) + ' ' + currency; // not a currency code
    }
  }
  const pct = (v, digits = 2) =>
    missing(v) ? DASH : (Number(v) / 100).toLocaleString(locale(), { style: 'percent', minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: 'exceptZero' });
  const share = (v) => (missing(v) ? DASH : (Number(v) / 100).toLocaleString(locale(), { style: 'percent', maximumFractionDigits: 1 }));
  const when = (iso, withDate = true) => {
    const date = new Date(iso);
    if (!iso || isNaN(date)) return DASH;
    return date.toLocaleString(locale(), withDate ? { dateStyle: 'medium', timeStyle: 'short' } : { timeStyle: 'short' });
  };
  const shortWhen = (iso) => new Date(iso).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const day = (date) => date.toLocaleDateString(locale(), { dateStyle: 'medium' });
  const duration = (minutes) => (minutes % 60 ? t('min', { n: minutes }) : t('hour', { n: minutes / 60 }));
  const tone = (v) => (Number(v) > 0 ? 'pos' : Number(v) < 0 ? 'neg' : '');
  const list = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);

  /** Change with an arrow, so it does not depend on colour alone. */
  const delta = (v, text) => {
    const kind = Number(v) > 0 ? 'up' : Number(v) < 0 ? 'down' : 'flat';
    return node('span', { class: 'delta ' + kind, text: { up: '▲ ', down: '▼ ', flat: '' }[kind] + text });
  };
  const empty = (text, ...more) => node('div', { class: 'empty' }, node('p', { text }), ...more);
  const button = (text, onclick, cls = 'btn-secondary') => node('button', { type: 'button', class: 'btn ' + cls, text, onclick });

  /* -------------------------------------------------------------- toast --- */
  const toast = $('#toast');
  let toastTimer = null;
  function notify(message, kind = 'ok') {
    toast.dataset.kind = kind;
    $('.toast-text', toast).textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), kind === 'error' ? 8000 : 4000);
  }
  const fail = (error) => {
    if (!(error instanceof SignIn)) notify(t('msg.failed', { error: error.message }), 'error');
  };

  /* ---------------------------------------------------------------- api --- */
  class SignIn extends Error {}
  const TOKEN_KEY = 'invest.token';

  // The printed address carries the token in its fragment, which browsers never
  // send anywhere. Keep it for this tab only and take it out of the address.
  (() => {
    const match = /[#&]token=([\w-]+)/.exec(location.hash);
    if (match) {
      sessionStorage.setItem(TOKEN_KEY, match[1]);
      history.replaceState(null, '', location.pathname);
    }
    localStorage.removeItem(TOKEN_KEY); // older versions kept it for good
  })();

  const authHeaders = () => {
    const token = sessionStorage.getItem(TOKEN_KEY);
    return token ? { Authorization: 'Bearer ' + token } : {};
  };

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetch('/api' + path, {
        method: options.method || 'GET',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
      });
    } catch (_) {
      connection('error', 'conn.error');
      throw new Error(t('msg.server'));
    }
    if (response.status === 401) {
      connection('error', 'conn.signin');
      const dialog = $('#tokenDialog');
      if (!dialog.open) dialog.showModal();
      throw new SignIn();
    }
    return response;
  }
  async function api(path, options) {
    const response = await request(path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || response.statusText), { status: response.status });
    return data;
  }

  let connectionNow = ['idle', 'conn.connecting'];
  function connection(state, key) {
    connectionNow = [state, key];
    const pill = $('#connState');
    pill.dataset.state = state;
    pill.textContent = t(key);
  }

  /** Disable a button while its action runs, and report a failure. */
  async function busy(el, action) {
    if (el.getAttribute('aria-busy') === 'true') return;
    el.setAttribute('aria-busy', 'true');
    el.disabled = true;
    try {
      await action();
    } catch (error) {
      fail(error);
    } finally {
      el.disabled = false;
      el.removeAttribute('aria-busy');
    }
  }

  $('#tokenForm').addEventListener('submit', () => {
    const value = $('#tokenInput').value.trim();
    $('#tokenInput').value = '';
    if (value) sessionStorage.setItem(TOKEN_KEY, value);
    setTimeout(start, 0);
  });
  $('#btn-signout').addEventListener('click', () => {
    sessionStorage.removeItem(TOKEN_KEY);
    location.reload();
  });

  /* --------------------------------------------------------------- tabs --- */
  const tabs = $$('.tab');
  const wide = window.matchMedia('(min-width: 1024px)');
  const setOrientation = () => $('.tabs').setAttribute('aria-orientation', wide.matches ? 'vertical' : 'horizontal');
  wide.addEventListener('change', setOrientation);
  setOrientation();

  function activateTab(name, focus = false) {
    for (const tab of tabs) {
      const on = tab.dataset.tab === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
      if (on && !wide.matches) tab.scrollIntoView({ block: 'nearest', inline: 'center' });
    }
    for (const panel of $$('.tab-content')) panel.classList.toggle('active', panel.id === 'tab-' + name);
    try { sessionStorage.setItem('invest.tab', name); } catch (_) { /* private mode */ }
    onTabShown(name);
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateTab(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const last = tabs.length - 1;
      const target = {
        ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: last,
      }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      activateTab(tabs[target < 0 ? last : target > last ? 0 : target].dataset.tab, true);
    });
  });

  /* --------------------------------------------------------- appearance --- */
  function buildAppearance() {
    const { prefs, ACCENTS, set } = window.UI;
    for (const [id, key] of [['lookLang', 'lang'], ['lookTheme', 'theme']]) {
      const select = $('#' + id);
      select.value = prefs[key];
      select.addEventListener('change', () => {
        set(key, select.value);
        if (key === 'lang') relabel();
      });
    }
    for (const name of ACCENTS) {
      const input = node('input', { type: 'radio', name: 'accent', value: name, id: 'accent-' + name });
      input.checked = prefs.accent === name;
      input.addEventListener('change', () => set('accent', name));
      $('#lookAccent').append(node('label', { class: 'accent-option' }, input,
        node('span', { class: 'accent-dot', dataset: { accent: name }, 'aria-hidden': 'true' }),
        node('span', { dataset: { t: 'accent.' + name } })));
    }
    // Menus close with Escape or a click elsewhere.
    document.addEventListener('click', (event) => {
      for (const menu of $$('details.menu[open]')) if (!menu.contains(event.target)) menu.open = false;
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      for (const menu of $$('details.menu[open]')) {
        menu.open = false;
        $('summary', menu).focus();
      }
    });
  }

  /** Redraw everything in the chosen language; unsaved settings stay. */
  function relabel() {
    translate();
    connection(...connectionNow);
    fillIntervals();
    renderAll();
    const edited = collectSettings();
    if (settings) drawSettings(edited);
    if (openRun) renderReport(openRun);
    if (taxPlan) renderTax(taxPlan);
    if (news) renderNews();
    renderTraining();
    renderScheduleStatus();
    renderReportList();
  }

  /* --------------------------------------------------------------- data --- */
  let overview = null;
  let portfolio = null;
  let market = null;
  let runs = [];

  async function loadOverview() {
    connection('busy', 'conn.loading');
    try {
      const [data, stored] = await Promise.all([api('/overview'), api('/reports?limit=200')]);
      overview = data;
      portfolio = data.portfolio;
      runs = stored;
      connection(data.health.connectivity_ok ? 'ok' : 'warn', data.health.connectivity_ok ? 'conn.ok' : 'conn.offline');
      renderAll();
      renderReportList();
      fillSchedule({ schedule: data.schedule, ...data.schedule });
    } catch (error) {
      if (connectionNow[1] === 'conn.loading') connection('error', 'conn.error');
      fail(error);
      renderAll();
    }
  }
  async function loadMarket() {
    try {
      market = await api('/market');
    } catch (_) {
      market = { sector_performance: {}, indices: {} };
    }
    renderWidgets();
  }

  function renderAll() {
    renderMode();
    renderHits();
    renderStart();
    renderWidgets();
    renderPortfolio();
    renderAlertsPage();
    for (const unit of $$('[data-unit="currency"]')) unit.textContent = baseCurrency();
  }

  function renderMode() {
    const pill = $('#modePill');
    pill.hidden = !overview;
    if (!overview) return;
    const safe = overview.paper_trading !== false;
    pill.dataset.state = safe ? 'idle' : 'warn';
    pill.textContent = t(safe ? 'mode.paper' : 'mode.live');
    pill.title = safe ? t('mode.paper.help') : '';
  }

  const hitText = (hit) => t('kind.' + hit.kind, { symbol: hit.symbol, pnl: money(hit.pnl, undefined, true), limit: money(hit.threshold) });
  function renderHits() {
    fill($('#hits'), ((overview && overview.alert_hits) || []).map((hit) =>
      node('p', { class: 'banner', dataset: { kind: hit.kind === 'take_profit' ? 'ok' : 'warn' }, text: hitText(hit) })));
  }

  /** First steps, shown until there is something in the portfolio. */
  function renderStart() {
    const host = fill($('#getStarted'));
    if (!overview) return;
    const accounts = (overview.usable_brokers || []).length > 0;
    const filled = Object.keys(portfolio.positions || {}).length > 0 || Number(portfolio.total_value) > 0;
    if (accounts && filled && overview.runs.length) return;
    if (filled && overview.runs.length) return;
    const step = (n, done, action) => node('li', { class: done ? 'done' : '' },
      node('div', {}, node('strong', { text: t('start.' + n) }), node('p', { class: 'help-text', text: t(`start.${n}.text`) })),
      done ? node('span', { class: 'check', role: 'img', 'aria-label': 'OK', text: '✓' }) : action);
    host.append(node('section', { class: 'card start', 'aria-labelledby': 'startTitle' },
      node('h2', { id: 'startTitle', text: t('start.title') }),
      node('ol', {},
        step(1, accounts, button(t('start.1.go'), () => {
          activateTab('settings', true);
          whenSettings.then(() => $('#set-brokers').scrollIntoView({ block: 'start' }));
        })),
        step(2, filled, button(t('act.sync'), (e) => syncBroker(e.currentTarget))),
        step(3, overview.runs.length > 0, button(t('act.analyze'), (e) => runAnalysis(e.currentTarget))))));
  }

  /* ------------------------------------------------------------ widgets --- */
  const WIDGETS = [
    ['value', 's', renderValue], ['pnl', 's', renderPnl], ['risk', 's', renderRisk], ['schedule', 's', renderScheduleWidget], ['health', 's', renderHealth],
    ['trend', 'l', renderTrend], ['allocation', 'm', renderAllocation],
    ['market', 'm', renderMarket], ['alerts', 'm', renderAlerts], ['runs', 'm', renderRuns],
  ];
  const WIDGET_IDS = WIDGETS.map(([id]) => id);

  function widgetPrefs() {
    let saved = null;
    try { saved = JSON.parse(window.UI.read('widgets.v2')); } catch (_) { /* damaged */ }
    const order = ((saved && Array.isArray(saved.order) && saved.order) || []).filter((id) => WIDGET_IDS.includes(id));
    for (const id of WIDGET_IDS) if (!order.includes(id)) order.push(id);
    return { order, hidden: (saved && Array.isArray(saved.hidden) && saved.hidden) || [] };
  }
  const saveWidgetPrefs = (prefs) => window.UI.store('widgets.v2', JSON.stringify(prefs));

  function renderWidgets() {
    const prefs = widgetPrefs();
    fill($('#widgets'), prefs.order.filter((id) => !prefs.hidden.includes(id)).map((id) => {
      const [, size, render] = WIDGETS.find((w) => w[0] === id);
      const card = node('section', { class: 'widget', dataset: { widget: id, size }, 'aria-labelledby': 'wt-' + id },
        node('h2', { class: 'widget-title', id: 'wt-' + id, text: t('w.' + id) }));
      if (overview) render(card);
      else card.append(node('div', { class: 'skeleton', 'aria-hidden': 'true' }), node('div', { class: 'skeleton short', 'aria-hidden': 'true' }));
      return card;
    }));
    renderCustomizer(prefs);
  }

  function renderCustomizer(prefs) {
    const host = $('#widgetControls');
    const focused = document.activeElement && host.contains(document.activeElement) ? document.activeElement.id : null;
    fill(host, prefs.order.map((id, index) => {
      const name = t('w.' + id);
      const checkbox = node('input', { type: 'checkbox', id: 'w-' + id });
      checkbox.checked = !prefs.hidden.includes(id);
      checkbox.addEventListener('change', () => {
        prefs.hidden = checkbox.checked ? prefs.hidden.filter((x) => x !== id) : [...prefs.hidden, id];
        saveWidgetPrefs(prefs);
        renderWidgets();
      });
      const move = (step, key, sign) => {
        const el = node('button', {
          type: 'button', class: 'btn btn-secondary mini', id: `w-${key}-${id}`, text: sign, 'aria-label': t('act.' + key, { name }),
          onclick: () => {
            [prefs.order[index], prefs.order[index + step]] = [prefs.order[index + step], prefs.order[index]];
            saveWidgetPrefs(prefs);
            renderWidgets();
          },
        });
        el.disabled = !prefs.order[index + step];
        return el;
      };
      return node('div', { class: 'customizer-row' }, node('label', {}, checkbox, name), move(-1, 'up', '↑'), move(1, 'down', '↓'));
    }));
    const again = focused && document.getElementById(focused);
    if (again) again.focus();
  }

  const big = (text, cls = '') => node('p', { class: 'widget-main ' + cls, text });
  const sub = (...children) => node('p', { class: 'widget-sub' }, ...children);

  function renderValue(card) {
    card.append(big(money(portfolio.total_value)),
      sub(delta(portfolio.day_change, money(portfolio.day_change, undefined, true)), ' ' + t('today') + ' · ' + t('cashof', { cash: money(portfolio.cash) })));
  }
  function renderPnl(card) {
    const cost = Number(portfolio.invested) - Number(portfolio.unrealized_pnl);
    card.append(big(money(portfolio.unrealized_pnl, undefined, true), tone(portfolio.unrealized_pnl)),
      sub(cost > 0 ? delta(portfolio.unrealized_pnl, pct((Number(portfolio.unrealized_pnl) / cost) * 100)) : '', ' ' + t('pnl.sub')));
  }
  const riskLevel = (score) => (Number(score) < 30 ? 'low' : Number(score) < 60 ? 'mid' : 'high');
  function renderRisk(card) {
    const score = overview.runs.length ? overview.runs[0].risk_score : null;
    if (missing(score)) return card.append(big(DASH), sub(t('risk.none')));
    card.append(big(t('risk.' + riskLevel(score))), sub(t('risk.sub', { score: num(score, 0) })));
  }
  function renderHealth(card) {
    const h = overview.health;
    card.append(big(t(!h.connectivity_ok ? 'health.offline' : h.market_data_fresh ? 'health.fresh' : 'health.stale')),
      sub(t('health.sub', { time: when(h.last_update, false) })));
    if (h.warnings && h.warnings.length) card.append(sub(h.warnings.join('; ')));
  }

  /* --------------------------------------------------------- allocation --- */
  function allocation() {
    const parts = Object.values(portfolio.positions || {})
      .map((p) => ({ label: p.symbol, value: Number(p.market_value) }))
      .filter((p) => p.value > 0)
      .sort((a, b) => b.value - a.value);
    // Seven colours stay distinguishable; the rest is one grey slice.
    const top = parts.length > 7 ? parts.slice(0, 6) : parts;
    const colored = top.map((p, i) => ({ ...p, color: `var(--c${i + 1})` }));
    const rest = parts.slice(top.length);
    if (rest.length) colored.push({ label: `${t('other')} (${rest.length})`, value: rest.reduce((sum, p) => sum + p.value, 0), color: 'var(--c-other)' });
    if (Number(portfolio.cash) > 0) colored.push({ label: t('cash'), value: Number(portfolio.cash), color: 'var(--c-cash)' });
    return colored;
  }

  function renderAllocation(card) {
    const parts = allocation();
    const total = parts.reduce((sum, p) => sum + p.value, 0);
    if (!(total > 0)) return card.append(empty(t('pos.none')));
    const R = 84;
    const around = 2 * Math.PI * R;
    const gap = parts.length > 1 ? 2.5 : 0;
    let offset = 0;
    const slices = parts.map((p) => {
      const length = (p.value / total) * around;
      const slice = svg('circle', {
        class: 'slice', cx: 110, cy: 110, r: R, 'stroke-dasharray': `${Math.max(length - gap, 0.8)} ${around}`, 'stroke-dashoffset': -offset, css: { stroke: p.color },
      }, svg('title', { text: `${p.label}: ${money(p.value)}` }));
      offset += length;
      return slice;
    });
    card.append(node('div', { class: 'donut' },
      svg('svg', { viewBox: '0 0 220 220', class: 'chart', role: 'img', 'aria-label': t('alloc.aria') },
        svg('g', { transform: 'rotate(-90 110 110)' }, slices),
        svg('text', { x: 110, y: 106, class: 'donut-value', text: Number(portfolio.total_value).toLocaleString(locale(), { style: 'currency', currency: baseCurrency(), notation: 'compact', maximumFractionDigits: 1 }) }),
        svg('text', { x: 110, y: 126, class: 'donut-label', text: t('total') })),
      node('ul', { class: 'legend' }, parts.map((p) => node('li', {},
        node('span', { class: 'swatch', css: { background: p.color } }),
        node('span', { class: 'legend-name', text: p.label }),
        node('span', { class: 'num', text: share((p.value / total) * 100) }))))));
  }

  /* -------------------------------------------------------------- trend --- */
  const RANGES = ['1D', '1W', '1M', '6M', '1Y', 'YTD', 'MAX'];
  const RANGE_DAYS = { '1D': 1, '1W': 7, '1M': 30, '6M': 182, '1Y': 365 };
  let range = RANGES.includes(window.UI.read('range')) ? window.UI.read('range') : '1M';

  function renderTrend(card) {
    const now = new Date();
    const from = range === 'MAX' ? null : range === 'YTD' ? new Date(now.getFullYear(), 0, 1) : new Date(now - RANGE_DAYS[range] * 86400000);
    const points = runs
      // Values in another currency would draw a false jump.
      .filter((r) => !r.currency || r.currency === baseCurrency())
      .map((r) => ({ at: new Date(r.generated_at), value: Number(r.total_value) }))
      .filter((p) => !isNaN(p.at) && p.value > 0 && (!from || p.at >= from))
      .sort((a, b) => a.at - b.at);

    card.append(node('div', { class: 'range-picker', role: 'group', 'aria-label': t('trend.range') }, RANGES.map((id) => node('button', {
      type: 'button', class: 'range-btn', id: 'range-' + id, 'aria-pressed': String(id === range), 'aria-label': `${id} (${t('range.' + id)})`, title: t('range.' + id), text: id,
      onclick: () => {
        range = id;
        window.UI.store('range', id);
        renderWidgets();
        $('#range-' + id).focus();
      },
    }))));
    if (points.length < 2) return card.append(empty(t('trend.few')));

    const values = points.map((p) => p.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const first = points[0];
    const last = points[points.length - 1];
    card.append(node('div', { class: 'trend-summary' },
      delta(last.value - first.value, `${money(last.value - first.value, undefined, true)} (${pct((last.value / first.value - 1) * 100)})`),
      node('span', { class: 'widget-sub', text: t('trend.sub', { min: money(min), max: money(max), n: points.length }) })));

    const W = 720, H = 220, L = 64, R = 14, T = 12, B = 26;
    const span = Math.max(max - min, max * 0.002);
    const lo = min - span * 0.1, hi = max + span * 0.1;
    const t0 = +first.at, t1 = Math.max(+last.at, t0 + 1);
    const x = (at) => L + ((at - t0) / (t1 - t0)) * (W - L - R);
    const y = (v) => H - B - ((v - lo) / (hi - lo)) * (H - T - B);
    const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');

    const chart = svg('svg', {
      viewBox: `0 0 ${W} ${H}`, class: 'trend-chart', role: 'img', tabindex: 0,
      'aria-label': t('trend.aria', { from: day(first.at), to: day(last.at), min: money(min), max: money(max) }),
    });
    for (const step of [0, 1, 2, 3]) {
      const value = lo + ((hi - lo) * step) / 3;
      chart.append(svg('line', { class: 'grid-line', x1: L, x2: W - R, y1: y(value), y2: y(value) }),
        svg('text', { class: 'axis-label', x: L - 8, y: y(value) + 4, 'text-anchor': 'end', text: num(value, hi - lo < 10 ? 1 : 0) }));
    }
    chart.append(
      svg('text', { class: 'axis-label', x: L, y: H - 6, text: day(first.at) }),
      svg('text', { class: 'axis-label', x: W - R, y: H - 6, 'text-anchor': 'end', text: day(last.at) }),
      svg('path', { class: 'trend-area', d: `${path} L${x(t1)} ${H - B} L${L} ${H - B} Z` }),
      svg('path', { class: 'trend-line', d: path }));
    const cross = svg('line', { class: 'crosshair', y1: T, y2: H - B });
    const dot = svg('circle', { class: 'trend-dot', r: 5 });
    const tip = node('div', { class: 'trend-tooltip', role: 'status' });
    chart.append(cross, dot);
    const wrap = node('div', { class: 'trend-wrap' }, chart, tip);

    let index = -1;
    const show = (i) => {
      index = i;
      const p = points[i];
      const px = x(p.at);
      put(cross, { x1: px, x2: px }, []);
      put(dot, { cx: px, cy: y(p.value) }, []);
      const change = p.value - first.value;
      fill(tip, node('strong', { text: money(p.value) }), node('span', { text: when(p.at) }),
        delta(change, t('trend.since', { delta: money(change, undefined, true), date: day(first.at) })));
      tip.style.left = Math.min(Math.max((px / W) * 100, 18), 82) + '%';
      wrap.classList.add('active');
    };
    const hide = () => { index = -1; wrap.classList.remove('active'); };
    chart.addEventListener('pointermove', (event) => {
      const box = chart.getBoundingClientRect();
      const px = ((event.clientX - box.left) / box.width) * W;
      let best = 0;
      points.forEach((p, i) => { if (Math.abs(x(p.at) - px) < Math.abs(x(points[best].at) - px)) best = i; });
      if (best !== index || !wrap.classList.contains('active')) show(best);
    });
    chart.addEventListener('pointerleave', hide);
    chart.addEventListener('blur', hide);
    chart.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      show(Math.min(Math.max((index < 0 ? points.length : index) + step, 0), points.length - 1));
    });
    card.append(wrap);
  }

  /* ------------------------------------------------------- small widgets --- */
  function renderMarket(card) {
    if (!market) return card.append(node('div', { class: 'skeleton', 'aria-hidden': 'true' }));
    const sectors = Object.entries(market.sector_performance || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
    const index = (symbol, name) => {
      const quote = (market.indices || {})[symbol];
      return quote ? node('div', {}, node('dt', { text: name }), node('dd', {}, delta(quote.change_pct, pct(quote.change_pct)))) : null;
    };
    const chips = [index('SPY', 'S&P 500'), index('QQQ', 'Nasdaq 100'),
      missing(market.vix) ? null : node('div', {}, node('dt', { text: t('market.fear') }), node('dd', { text: num(market.vix, 1) }))].filter(Boolean);
    if (!chips.length && !sectors.length) return card.append(empty(t('market.none')));
    const max = Math.max(0.5, ...sectors.map(([, v]) => Math.abs(Number(v))));
    const shown = sectors.length > 6 ? [...sectors.slice(0, 3), ...sectors.slice(-3)] : sectors;
    card.append(node('dl', { class: 'chips' }, chips), node('div', { class: 'bars' }, shown.map(([name, v]) => node('div', { class: 'bar-row' },
      node('span', { text: t('sector.' + name).replace(/^sector\./, '') }),
      node('div', { class: 'bar-track' }, node('div', { class: 'bar-fill ' + tone(v), css: { width: ((Math.abs(Number(v)) / max) * 100).toFixed(1) + '%' } })),
      node('span', { class: 'num', text: pct(v) })))));
  }

  const isHit = (symbol) => (overview.alert_hits || []).some((h) => h.symbol.toLowerCase() === symbol.toLowerCase());
  function renderAlerts(card) {
    const rules = overview.alerts || [];
    const go = button(t('alerts.add'), () => activateTab('alerts', true));
    if (!rules.length) return card.append(empty(t('alerts.none'), go));
    card.append(node('ul', { class: 'rows' }, rules.slice(0, 5).map((r) => node('li', {},
      node('span', { class: 'symbol', text: r.symbol }),
      node('span', { class: 'num', text: [r.stop_loss, r.take_profit].filter((v) => !missing(v)).map((v) => money(v, undefined, true, true)).join(' / ') }),
      state(r)))), go);
  }
  function state(rule) {
    if (!rule.enabled) return node('span', { class: 'tag', text: t('alerts.paused') });
    if (isHit(rule.symbol)) return node('span', { class: 'tag warn', text: t('alerts.hit') });
    const held = Object.values(portfolio.positions || {}).some((p) => p.symbol.toLowerCase() === rule.symbol.toLowerCase());
    return node('span', { class: 'tag', text: t(held ? 'alerts.waiting' : 'alerts.notheld') });
  }

  function renderScheduleWidget(card) {
    const s = overview.schedule || {};
    card.append(big(t(s.enabled ? 'schedule.on' : 'schedule.off')),
      sub(!s.enabled ? t('schedule.offText') : [t('schedule.every', { time: duration(s.interval_minutes) }), s.running ? t('schedule.running') : t('schedule.next', { time: shortWhen(s.next_run_at) })].join(' · ')));
  }

  function renderRuns(card) {
    const latest = runs.slice(0, 5);
    if (!latest.length) return card.append(empty(t('runs.none')));
    card.append(node('ul', { class: 'rows' }, latest.map((run, i) => {
      const before = runs[i + 1];
      const change = before && before.currency === run.currency ? Number(run.total_value) - Number(before.total_value) : null;
      return node('li', {},
        node('button', { type: 'button', class: 'link', text: shortWhen(run.generated_at), onclick: () => { activateTab('reports', true); openReport(run.id); } }),
        node('span', { class: 'num', text: money(run.total_value, run.currency || undefined) }),
        change === null ? node('span') : delta(change, money(change, run.currency || undefined, true)));
    })));
  }

  /* ----------------------------------------------------------- portfolio --- */
  const stat = (label, value, cls = '', help = '') => node('div', { class: 'stat' },
    node('p', { class: 'stat-label', text: label }), node('p', { class: 'stat-value ' + cls, text: value }), help && node('p', { class: 'help-text', text: help }));

  function renderPortfolio() {
    const p = portfolio;
    if (!p) return;
    fill($('#portfolioSummary'),
      stat(t('w.value'), money(p.total_value)),
      stat(t('cash'), money(p.cash)),
      stat(t('invested'), money(p.invested)),
      stat(t('unrealized'), money(p.unrealized_pnl, undefined, true), tone(p.unrealized_pnl)),
      stat(t('daychange'), `${money(p.day_change, undefined, true)} (${pct(p.day_change_pct)})`, tone(p.day_change)));
    const rows = Object.values(p.positions || {}).sort((a, b) => Number(b.market_value) - Number(a.market_value));
    const body = $('#positionsTable tbody');
    if (!rows.length) return fill(body, node('tr', {}, node('td', { colspan: 7 }, empty(t('pos.none')))));
    fill(body, rows.map((pos) => node('tr', {},
      node('th', { scope: 'row', class: 'symbol', text: pos.symbol }),
      node('td', { class: 'num', text: num(pos.quantity, 4, 0) }),
      node('td', { class: 'num', text: money(pos.avg_cost, pos.currency) }),
      node('td', { class: 'num', text: money(pos.current_price, pos.currency) }),
      node('td', { class: 'num', text: money(pos.market_value) }),
      node('td', { class: 'num', text: Number(p.total_value) > 0 ? share((Number(pos.market_value) / Number(p.total_value)) * 100) : DASH }),
      node('td', { class: 'num ' + tone(pos.unrealized_pnl), text: `${money(pos.unrealized_pnl, undefined, true)} (${pct(pos.unrealized_pnl_pct, 1)})` }))));
  }

  let news = null;
  function renderNews() {
    fill($('#newsList'), news.length ? news.slice(0, 40).map((item) => {
      // Links come from a feed: only ordinary web addresses become links.
      const safe = /^https?:\/\//i.test(item.link || '');
      return node('li', {},
        safe ? node('a', { href: item.link, target: '_blank', rel: 'noopener noreferrer', text: item.title }) : node('span', { text: item.title }),
        node('p', { class: 'help-text', text: [item.symbol, item.publisher, when(item.published_at)].filter(Boolean).join(' · ') }));
    }) : node('li', {}, empty(t('news.none'))));
  }

  /* -------------------------------------------------------------- alerts --- */
  function renderAlertsPage() {
    if (!overview) return;
    fill($('#alertSymbols'), Object.keys(portfolio.positions || {}).map((s) => node('option', { value: s })));
    const defaults = overview.defaults || {};
    for (const [id, v] of [['alertTp', defaults.take_profit], ['alertSl', defaults.stop_loss], ['alertTrail', defaults.trailing_stop_pct]]) {
      const input = $('#' + id);
      if (!input.dataset.touched) input.value = v || '';
    }
    const rules = overview.alerts || [];
    if (!rules.length) return fill($('#alertList'), empty(t('alerts.none')));
    const cell = (v, format = money) => node('td', { class: 'num', text: missing(v) ? DASH : format(v) });
    fill($('#alertList'), node('div', { class: 'table-wrap', tabindex: 0, role: 'region', 'aria-label': t('alerts.active') }, node('table', {},
      node('thead', {}, node('tr', {}, node('th', { scope: 'col', text: t('col.symbol') }), node('th', { scope: 'col', class: 'num', text: t('alerts.profit') }),
        node('th', { scope: 'col', class: 'num', text: t('alerts.loss') }), node('th', { scope: 'col', class: 'num', text: t('alerts.drop') }),
        node('th', { scope: 'col', text: t('alerts.state') }), node('td'))),
      node('tbody', {}, rules.map((r) => node('tr', {}, node('th', { scope: 'row', class: 'symbol', text: r.symbol }),
        cell(r.take_profit), cell(r.stop_loss), cell(r.trailing_stop_pct, share), node('td', {}, state(r)),
        node('td', { class: 'num' }, node('button', {
          type: 'button', class: 'btn btn-secondary mini', text: t('act.remove'), 'aria-label': t('alerts.removeOne', { symbol: r.symbol }),
          onclick: (e) => busy(e.currentTarget, async () => {
            await api('/alerts/' + encodeURIComponent(r.symbol), { method: 'DELETE' });
            notify(t('alerts.removed', { symbol: r.symbol }));
            await loadOverview();
            $('#alertSymbol').focus();
          }),
        }))))))));
  }
  for (const id of ['alertTp', 'alertSl', 'alertTrail']) $('#' + id).addEventListener('input', (e) => { e.target.dataset.touched = '1'; });
  $('#alertForm').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = (id) => ($('#' + id).value === '' ? null : Number($('#' + id).value));
    busy(event.submitter || $('#alertForm button'), async () => {
      const result = await api('/alerts', { method: 'POST', body: { symbol: $('#alertSymbol').value, take_profit: value('alertTp'), stop_loss: value('alertSl'), trailing_stop_pct: value('alertTrail') } });
      $('#alertSymbol').value = '';
      for (const id of ['alertTp', 'alertSl', 'alertTrail']) delete $('#' + id).dataset.touched;
      notify(t('alerts.saved', { symbol: result.symbol }));
      await loadOverview();
    });
  });

  /* ------------------------------------------------------------- reports --- */
  let openRun = null;
  function renderReportList() {
    fill($('#reportList'), runs.length ? runs.slice(0, 50).map((run) => node('li', {}, node('button', {
      type: 'button', dataset: { run: run.id }, 'aria-current': String(Boolean(openRun && openRun.id === run.id)), onclick: () => openReport(run.id),
    }, node('span', { text: when(run.generated_at) }), node('span', { class: 'meta', text: money(run.total_value, run.currency || undefined) })))) : node('li', {}, empty(t('runs.none'))));
  }
  async function openReport(id) {
    try {
      openRun = await api('/reports/' + encodeURIComponent(id));
      renderReport(openRun);
      for (const b of $$('#reportList button')) b.setAttribute('aria-current', String(b.dataset.run === id));
      $('#reportTitle').focus();
    } catch (error) {
      fail(error);
    }
  }
  function violation(v, currency) {
    const key = 'v.' + v.rule;
    if (!has(key)) return v.message;
    const digits = v.rule === 'max_positions' ? 0 : 1;
    return t(key, { symbol: String(v.message).split(' ')[0], n: num(v.current_value, digits), limit: num(v.limit, digits), currency });
  }
  function table(columns, rows) {
    return node('div', { class: 'table-wrap', tabindex: 0, role: 'region', 'aria-label': columns[0] }, node('table', {},
      node('thead', {}, node('tr', {}, columns.map((c, i) => node('th', { scope: 'col', class: rows[0] && rows[0][i].num ? 'num' : '', text: c })))),
      node('tbody', {}, rows.map((row) => node('tr', {}, row.map((c) => node('td', { class: [c.num && 'num', c.cls].filter(Boolean).join(' '), text: c.text })))))));
  }
  function renderReport(run) {
    const report = run.report || {};
    const s = report.portfolio_summary || {};
    const risk = report.risk_assessment || {};
    const cur = s.base_currency || 'USD';
    const n = (text, cls) => ({ text, num: true, cls });
    $('#reportTitle').textContent = t('rep.of', { date: when(report.generated_at || run.completed_at) });
    const warnings = risk.violations || [];
    const decisions = report.decisions || [];
    const holdings = s.top_holdings || [];
    fill($('#reportView'),
      node('div', { class: 'stat-grid' },
        stat(t('w.value'), money(s.total_value, cur)),
        stat(t('unrealized'), money(s.unrealized_pnl, cur, true), tone(s.unrealized_pnl)),
        missing(risk.portfolio_risk_score) ? null : stat(t('w.risk'), t('risk.' + riskLevel(risk.portfolio_risk_score)), '', num(risk.portfolio_risk_score, 0) + ' / 100'),
        missing(risk.var_95_1d) ? null : stat(t('rep.var'), money(-risk.var_95_1d, cur), '', t('rep.var.help'))),
      node('h3', { text: t('rep.warnings') }),
      warnings.length ? node('ul', { class: 'notes' }, warnings.map((v) => node('li', { text: violation(v, cur) }))) : node('p', { class: 'section-lead', text: t('rep.nowarnings') }),
      node('h3', { text: t('rep.proposals') }),
      decisions.length ? table([t('col.symbol'), t('rep.action'), t('col.qty'), t('rep.why')], decisions.map((d) => {
        const action = 'act.' + String(d.action).toLowerCase();
        return [{ text: d.symbol, cls: 'symbol' }, { text: has(action) ? t(action) : d.action }, n(num(d.quantity, 4, 0)), { text: d.rationale }];
      })) : node('p', { class: 'section-lead', text: t('rep.noproposals') }),
      decisions.length ? node('p', { class: 'help-text', text: t('rep.note') }) : null,
      holdings.length ? node('h3', { text: t('rep.holdings') }) : null,
      holdings.length ? table([t('col.symbol'), t('col.value'), t('col.share'), t('col.pnl')], holdings.map((h) =>
        [{ text: h.symbol, cls: 'symbol' }, n(money(h.market_value, cur)), n(share(h.weight_pct)), n(money(h.unrealized_pnl, cur, true), tone(h.unrealized_pnl))])) : null);
    $('#reportBody').textContent = JSON.stringify(report, null, 2);
    $('#reportRaw').hidden = false;
  }

  /* ------------------------------------------------------------ settings --- */
  const SECTIONS = window.SETTINGS;
  const FIELDS = SECTIONS.flatMap((s) => s.fields);
  let settings = null; // { config, defaults, environment, path }
  let accounts = [];
  let settingsLoaded = null;
  const whenSettings = new Promise((resolve) => { settingsLoaded = resolve; });

  const at = (tree, path) => path.split('.').reduce((v, key) => (v === null || v === undefined ? undefined : v[key]), tree);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const idOf = (path) => 'cfg-' + path.replace(/[^a-z0-9]+/gi, '-');
  const optionLabel = (o) => pick([o[1], o[2]]);
  const unitText = (field) => (field.unit === 'currency' ? at(settings.config, 'portfolio.base_currency') : pick(field.unit));

  function readField(field) {
    const el = document.getElementById(idOf(field.path));
    if (field.type === 'switch') return el.checked;
    if (field.type === 'checks') return $$('input', el).filter((i) => i.checked).map((i) => i.value);
    if (field.type === 'list') return list(el.value);
    if (field.type === 'number') return el.value === '' ? null : Number(el.value);
    return el.value;
  }
  function writeField(field, value) {
    const el = document.getElementById(idOf(field.path));
    if (field.type === 'switch') el.checked = Boolean(value);
    else if (field.type === 'checks') for (const i of $$('input', el)) i.checked = (value || []).includes(i.value);
    else if (field.type === 'list') el.value = (value || []).join(', ');
    else el.value = value === null || value === undefined ? '' : value;
  }
  function describe(field, value) {
    if (field.type === 'switch') return t(value ? 'set.on' : 'set.off');
    if (Array.isArray(value)) return value.map((v) => { const o = (field.options || []).find((x) => x[0] === v); return o ? optionLabel(o) : v; }).join(', ') || t('set.empty');
    if (field.options) { const o = field.options.find((x) => x[0] === value); return o ? optionLabel(o) : String(value); }
    if (field.type === 'number') return num(value, 2, 0) + (field.unit ? ' ' + unitText(field) : '');
    return String(value);
  }

  function fieldRow(field, value) {
    const id = idOf(field.path);
    const label = pick(field.label);
    const locked = settings.environment.includes(field.path);
    const helpId = id + '-help';
    const common = { id, 'aria-describedby': helpId, disabled: locked };
    let control;
    if (field.type === 'switch') control = node('input', { type: 'checkbox', role: 'switch', ...common });
    else if (field.type === 'select') {
      const options = field.options.some((o) => o[0] === value) || value === undefined ? field.options : [[value, value, value], ...field.options];
      control = node('select', common, options.map((o) => node('option', { value: o[0], text: optionLabel(o) })));
    } else if (field.type === 'checks') {
      control = node('div', { class: 'checks', id, role: 'group', 'aria-labelledby': id + '-label', 'aria-describedby': helpId },
        field.options.map((o) => node('label', {}, node('input', { type: 'checkbox', value: o[0], disabled: locked }), optionLabel(o))));
    } else {
      control = node('input', { type: field.type === 'number' ? 'number' : 'text', min: field.min, max: field.max, step: field.type === 'number' ? 'any' : null, autocomplete: 'off', spellcheck: 'false', ...common });
    }
    const byDefault = at(settings.defaults, field.path);
    const reset = node('button', {
      type: 'button', class: 'link reset', text: t('set.reset', { value: describe(field, byDefault) }), title: t('set.resetOne', { name: label }),
      onclick: () => { writeField(field, byDefault); update(); control.focus(); },
    });
    const help = node('p', { class: 'help-text', id: helpId, text: [locked ? t('set.env') : '', pick(field.help)].filter(Boolean).join(' ') });
    const text = field.type === 'checks' ? node('span', { class: 'label', id: id + '-label', text: label }) : node('label', { for: id, text: label });
    const row = node('div', { class: 'setting', dataset: { path: field.path, type: field.type, search: `${label} ${pick(field.help)} ${field.path}`.toLowerCase() } },
      node('div', { class: 'setting-text' }, text, help, reset),
      node('div', { class: 'setting-control' }, field.unit ? node('div', { class: 'with-unit' }, control, node('span', { class: 'unit', text: unitText(field) })) : control));
    return row;
  }

  /* broker accounts */
  const MASK = '••••••••';
  const URLS = { live: 'https://live.trading212.com/api/v0', demo: 'https://demo.trading212.com/api/v0' };
  const serverOf = (a) => (a.base_url === URLS.demo || (a.demo && a.base_url === URLS.live) ? 'demo' : a.base_url === URLS.live ? 'live' : 'custom');
  // An untouched default without a key is not an account yet.
  const isPlaceholder = (a) => !a.enabled && !a.api_key && !a.api_secret;

  function accountCard(account, index) {
    const id = (name) => `acc-${index}-${name}`;
    const onEdit = (change) => (event) => { change(event.target); update(); };
    const secret = (key, label) => node('div', { class: 'field' }, node('label', { for: id(key), text: t(label) }),
      node('input', {
        type: 'password', id: id(key), autocomplete: 'new-password', spellcheck: 'false', placeholder: t(account.stored[key] ? 'br.stored' : 'br.empty'), value: account.typed[key] || '',
        oninput: onEdit((el) => { account.typed[key] = el.value.trim(); }),
      }));
    const toggle = (key, label, help) => {
      const input = node('input', { type: 'checkbox', role: 'switch', id: id(key), 'aria-describedby': help ? id(key + '-help') : null, onchange: onEdit((el) => { account[key] = el.checked; }) });
      input.checked = account[key];
      return node('div', {}, node('label', { class: 'switch' }, input, node('span', { text: t(label) })), help ? node('p', { class: 'help-text', id: id(key + '-help'), text: t(help) }) : null);
    };
    const supported = account.kind === 'trading212';
    const server = node('select', { id: id('server'), onchange: onEdit((el) => { account.demo = el.value === 'demo'; account.base_url = URLS[el.value] || account.base_url; }) },
      ['live', 'demo', ...(serverOf(account) === 'custom' ? ['custom'] : [])].map((v) => node('option', { value: v, text: t('br.' + v) })));
    server.value = serverOf(account);
    return node('fieldset', { class: 'account', dataset: { account: index } },
      node('legend', { text: account.name || t('br.name') }),
      supported ? null : node('p', { class: 'banner', dataset: { kind: 'warn' }, text: t('br.unsupported', { kind: account.kind }) }),
      node('div', { class: 'form-cols' },
        node('div', { class: 'field' }, node('label', { for: id('name'), text: t('br.name') }),
          node('input', { type: 'text', id: id('name'), value: account.name, maxlength: 60, required: true, autocomplete: 'off', oninput: onEdit((el) => { account.name = el.value.trim(); $('legend', el.closest('fieldset')).textContent = account.name; }) })),
        supported ? node('div', { class: 'field' }, node('label', { for: id('server'), text: t('br.server') }), server) : null,
        supported ? secret('api_key', 'br.key') : null,
        supported ? secret('api_secret', 'br.secret') : null),
      node('div', { class: 'account-foot' },
        supported ? toggle('enabled', 'br.enabled') : null,
        supported ? toggle('readonly', 'br.readonly', 'br.readonly.help') : null,
        node('button', {
          type: 'button', class: 'btn btn-secondary mini', text: t('act.remove'), 'aria-label': t('br.removeOne', { name: account.name }),
          onclick: () => { accounts.splice(index, 1); drawAccounts(); update(); $('#btn-add-account').focus(); },
        })));
  }
  function drawAccounts() {
    fill($('#accounts'), accounts.length ? accounts.map(accountCard) : node('p', { class: 'section-lead', text: t('br.none') }));
  }
  function addAccount() {
    let name = 'Trading 212';
    for (let n = 2; accounts.some((a) => a.name === name); n++) name = `Trading 212 (${n})`;
    accounts.push({ name, kind: 'trading212', enabled: true, demo: false, base_url: URLS.live, readonly: true, stored: {}, typed: {} });
    drawAccounts();
    update();
    $(`#acc-${accounts.length - 1}-api_key`).focus();
  }
  /** What to send for the accounts; untouched secrets are left out. */
  const accountsOut = () => accounts.map((a) => ({
    ...(a.was === undefined ? {} : { was: a.was }), name: a.name, kind: a.kind, enabled: a.enabled, demo: a.demo, base_url: a.base_url, readonly: a.readonly,
    ...Object.fromEntries(Object.entries(a.typed).filter(([, v]) => v)),
  }));

  let accountsBefore = '';
  /** Show the settings; `edited` puts back unsaved values after a redraw. */
  function drawSettings(edited = null) {
    if (!edited) {
      accounts = settings.config.broker.accounts.filter((a) => !isPlaceholder(a)).map((a) => ({
        was: a.name, name: a.name, kind: a.kind, enabled: a.enabled, demo: a.demo, base_url: a.base_url, readonly: a.readonly,
        stored: { api_key: a.api_key === MASK, api_secret: a.api_secret === MASK }, typed: {},
      }));
      accountsBefore = JSON.stringify(accountsOut());
    }
    const open = $$('#settingsForm details[open]').map((d) => d.closest('section').id);
    fill($('#settingsForm'), SECTIONS.map((section) => {
      const row = (f) => fieldRow(f, at(settings.config, f.path));
      const basic = section.fields.filter((f) => !f.advanced);
      const advanced = section.fields.filter((f) => f.advanced);
      return node('section', { class: 'card settings-section', id: 'set-' + section.id, 'aria-labelledby': `set-${section.id}-t` },
        node('h2', { id: `set-${section.id}-t`, text: pick(section.title) }),
        section.lead ? node('p', { class: 'section-lead', text: pick(section.lead) }) : null,
        section.custom === 'brokers' ? [
          node('div', { id: 'accounts' }),
          node('button', { type: 'button', class: 'btn btn-secondary', id: 'btn-add-account', text: t('br.add'), onclick: addAccount }),
          node('p', { class: 'help-text', text: t('br.storage') }),
        ] : null,
        basic.map(row),
        advanced.length ? node('details', { class: 'more', open: open.includes('set-' + section.id) }, node('summary', { text: t('set.advanced') }), advanced.map(row)) : null);
    }));
    for (const field of FIELDS) writeField(field, edited && field.path in edited ? edited[field.path] : at(settings.config, field.path));
    drawAccounts();
    $('#configPathHint').textContent = t('set.file', { path: settings.path });
    update();
    search();
  }

  /** Edited values by path, or null when the settings are not shown. */
  function collectSettings() {
    if (!settings) return null;
    const out = {};
    for (const field of FIELDS) {
      const value = readField(field);
      if (!same(value, at(settings.config, field.path))) out[field.path] = value;
    }
    return out;
  }
  const accountsChanged = () => settings && JSON.stringify(accountsOut()) !== accountsBefore;
  const changeCount = () => (settings ? Object.keys(collectSettings()).length + (accountsChanged() ? 1 : 0) : 0);

  function update() {
    for (const field of FIELDS) {
      const row = document.getElementById(idOf(field.path)).closest('.setting');
      const value = readField(field);
      row.classList.toggle('changed', !same(value, at(settings.config, field.path)));
      $('.reset', row).hidden = same(value, at(settings.defaults, field.path)) || settings.environment.includes(field.path);
    }
    const count = changeCount();
    $('#saveBar').hidden = !count;
    $('#saveCount').textContent = count ? t('set.dirty', { n: count }) : '';
  }
  function search() {
    const words = $('#settingsSearch').value.toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    for (const section of $$('.settings-section')) {
      const title = $('h2', section).textContent.toLowerCase();
      const all = words.every((w) => title.includes(w));
      let hits = 0;
      for (const row of $$('.setting', section)) {
        const hit = all || words.every((w) => row.dataset.search.includes(w));
        row.hidden = !hit;
        hits += hit ? 1 : 0;
      }
      const brokers = section.id === 'set-brokers' && (all || words.every((w) => 'trading 212 api broker účet account key kľúč'.includes(w)));
      section.hidden = !hits && !brokers;
      const more = $('details.more', section);
      if (more && words.length && $$('.setting', more).some((r) => !r.hidden)) more.open = true;
      shown += section.hidden ? 0 : 1;
    }
    $('#settingsNone').textContent = shown ? '' : t('set.none');
  }

  async function loadSettings() {
    try {
      settings = { environment: [], defaults: {}, ...(await api('/config')) };
      drawSettings();
      settingsLoaded();
    } catch (error) {
      fail(error);
    }
  }

  async function saveSettings(confirmLive = false) {
    const invalid = $$('#settingsForm input').find((i) => !i.checkValidity() || (i.type === 'number' && i.value === ''));
    if (invalid) {
      const more = invalid.closest('details');
      if (more) more.open = true;
      invalid.focus();
      const label = $(`label[for="${invalid.id}"]`);
      return notify(t('set.invalid', { name: label ? label.textContent : '' }), 'error');
    }
    if (new Set(accounts.map((a) => a.name)).size !== accounts.length) return notify(t('br.dup'), 'error');
    const changes = {};
    for (const [path, value] of Object.entries(collectSettings())) {
      const [section, key] = path.split('.');
      (changes[section] = changes[section] || {})[key] = value;
    }
    if (accountsChanged()) {
      changes.broker = { accounts: accountsOut() };
      const main = settings.config.broker.default;
      const kept = accounts.find((a) => a.was === main) || accounts[0];
      if (kept) changes.broker.default = kept.name;
    }
    try {
      const result = await api('/config', { method: 'PUT', body: { config: changes, confirm_live: confirmLive } });
      settings = { ...settings, config: result.config };
      drawSettings();
      notify(t('set.saved'));
      await loadOverview();
    } catch (error) {
      if (error.status !== 409 || confirmLive) throw error;
      const dialog = $('#liveDialog');
      dialog.returnValue = 'keep';
      dialog.showModal();
    }
  }
  $('#liveDialog').addEventListener('close', () => {
    if ($('#liveDialog').returnValue === 'confirm') return busy($('#btn-save-config'), () => saveSettings(true));
    writeField(FIELDS.find((f) => f.path === 'trading.paper_trading'), true);
    update();
  });
  $('#settingsForm').addEventListener('input', () => update());
  $('#settingsForm').addEventListener('change', () => update());
  $('#settingsForm').addEventListener('submit', (event) => {
    event.preventDefault();
    if (changeCount()) busy($('#btn-save-config'), () => saveSettings());
  });
  $('#btn-reload-config').addEventListener('click', () => { drawSettings(); $('#settingsSearch').focus(); });
  $('#settingsSearch').addEventListener('input', search);
  window.addEventListener('beforeunload', (event) => { if (changeCount()) event.preventDefault(); });

  /* ------------------------------------------------------------ schedule --- */
  const INTERVALS = [15, 30, 60, 120, 240, 360, 720, 1440];
  let schedule = null;
  let scheduleEdited = false; // a late reply must not overwrite an edit
  function fillIntervals() {
    const select = $('#scheduleInterval');
    const current = Number(select.value) || (schedule && schedule.interval_minutes) || 360;
    const all = [...new Set([...INTERVALS, current])].sort((a, b) => a - b);
    fill(select, all.map((m) => node('option', { value: m, text: t('schedule.every', { time: duration(m) }) })));
    select.value = String(current);
  }
  function fillSchedule(data) {
    schedule = { ...data, ...data.schedule };
    if (!scheduleEdited) {
      $('#scheduleEnabled').checked = Boolean(schedule.enabled);
      if (schedule.run_on_start !== undefined) $('#scheduleRunOnStart').checked = Boolean(schedule.run_on_start);
      fill($('#scheduleInterval'));
      fillIntervals();
    }
    renderScheduleStatus();
  }
  function renderScheduleStatus() {
    if (!schedule) return;
    const row = (label, text) => [node('dt', { text: label }), node('dd', { text })];
    fill($('#scheduleStatus'),
      row(t('schedule.nextrun'), schedule.running ? t('schedule.running') : schedule.enabled ? when(schedule.next_run_at) : t('schedule.off')),
      row(t('schedule.lastrun'), when(schedule.last_run_at) + (schedule.last_run_ok === false ? ` (${t('schedule.failed')})` : '')),
      schedule.last_run_error ? row(t('schedule.error'), schedule.last_run_error) : null);
  }
  for (const id of ['scheduleEnabled', 'scheduleRunOnStart', 'scheduleInterval']) $('#' + id).addEventListener('change', () => { scheduleEdited = true; });
  $('#scheduleForm').addEventListener('submit', (event) => {
    event.preventDefault();
    busy(event.submitter || $('#scheduleForm button'), async () => {
      const result = await api('/schedule', { method: 'PUT', body: { enabled: $('#scheduleEnabled').checked, interval_minutes: Number($('#scheduleInterval').value), run_on_start: $('#scheduleRunOnStart').checked } });
      scheduleEdited = false;
      fillSchedule(result);
      if (overview) overview.schedule = schedule;
      renderWidgets();
      notify(t('schedule.saved'));
    });
  });

  /* ------------------------------------------------------------- actions --- */
  const runAnalysis = (el) => busy(el, async () => {
    connection('busy', 'conn.analyzing');
    try {
      await api('/analyze', { method: 'POST' });
      notify(t('msg.analyzed'));
    } finally {
      await loadOverview();
    }
  });
  const syncBroker = (el) => busy(el, async () => {
    if (overview && !(overview.usable_brokers || []).length) return notify(t('msg.nobroker'), 'error');
    const { results } = await api('/sync', { method: 'POST', body: { broker: 'all' } });
    notify(results.map((r) => (r.error ? t('msg.syncfail', r) : t('msg.synced', { account: r.account, n: r.positions, cash: money(r.cash, r.currency) }))).join('\n'), results.some((r) => r.error) ? 'error' : 'ok');
    await loadOverview();
  });

  /* ------------------------------------------------------------- training --- */
  let training = null;
  function renderTraining() {
    if (!training) return;
    const row = (label, text) => [node('dt', { text: label }), node('dd', { class: 'path', text })];
    fill($('#trainingStats'), row(t('data.runs'), String(training.runs)), row(t('data.merged'), String(training.merged_records)), row(t('data.file'), training.path));
  }
  async function loadTraining() {
    try {
      training = await api('/training');
      renderTraining();
    } catch (error) {
      fail(error);
    }
  }
  async function exportTraining() {
    const response = await request('/training/export');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const url = URL.createObjectURL(await response.blob());
    const link = node('a', { href: url, download: 'invest-analyses.jsonl' });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(t('data.exported'));
  }
  async function mergeTraining() {
    const file = $('#trainingFile').files[0];
    const text = file ? await file.text() : $('#trainingText').value;
    const items = [];
    text.split('\n').forEach((line, i) => {
      if (!line.trim()) return;
      try {
        items.push(JSON.parse(line));
      } catch (_) {
        throw new Error(t('data.badline', { n: i + 1 }));
      }
    });
    if (!items.length) return notify(t('data.empty'), 'error');
    notify(t('data.result', await api('/training/merge', { method: 'POST', body: { items } })));
    $('#trainingText').value = '';
    $('#trainingFile').value = '';
    await loadTraining();
  }

  /* --------------------------------------------------------------- update --- */
  async function checkUpdate() {
    const r = await api('/update');
    $('#updateText').textContent = !r.checked ? t('help.update.fail', { error: r.error }) : t(r.no_release ? 'help.update.never' : r.update_available ? 'help.update.new' : 'help.update.ok', r);
    // Only our own release page may be opened from here.
    const url = r.download || r.url || '';
    if (url.startsWith('https://github.com/DracieVajko/invest-harness-plugins/')) $('#updateLink').href = url;
    $('#btn-update-install').hidden = !(r.update_available && r.can_install);
  }
  async function installUpdate() {
    $('#updateText').textContent = t('help.update.busy');
    const r = await api('/update', { method: 'POST' });
    $('#updateText').textContent = r.error ? t('help.update.failed', { error: r.error }) : t('help.update.done', { version: r.installed });
    $('#btn-update-install').hidden = !r.error;
  }

  /* ----------------------------------------------------------------- tax --- */
  const TAX = { taxGains: 'realized_gains', taxLosses: 'realized_losses', taxExemption: 'exemption', taxOtherIncome: 'other_taxable_income', taxRate: 'tax_rate', taxHealthRate: 'health_rate', taxYear: 'year' };
  let taxPlan = null;
  function restoreTax() {
    try {
      const saved = JSON.parse(window.UI.read('taxPrefs.v2')) || {};
      for (const id of Object.keys(TAX)) if (typeof saved[id] === 'string') $('#' + id).value = saved[id];
    } catch (_) { /* damaged */ }
  }
  async function calculateTax() {
    const params = new URLSearchParams();
    for (const [id, name] of Object.entries(TAX)) if ($('#' + id).value !== '') params.set(name, $('#' + id).value);
    taxPlan = await api('/tax?' + params);
    renderTax(taxPlan);
  }
  function taxStatus(c) {
    if (!c.short_term) return 'tax.s.long';
    if (!(c.useful_loss > 0)) return 'tax.s.no';
    return c.useful_loss + 0.005 < c.unrealized_loss ? 'tax.s.part' : 'tax.s.yes';
  }
  function renderTax({ plan, markdown }) {
    const eur = (v) => money(v, 'EUR');
    $('#taxResult').hidden = false;
    fill($('#taxSummary'),
      stat(t('tax.before'), eur(plan.tax_without_harvest.total_levies)),
      stat(t('tax.after'), eur(plan.tax_with_harvest.total_levies)),
      stat(t('tax.saving'), eur(plan.max_savings), tone(plan.max_savings)),
      stat(t('tax.base'), eur(plan.tax_without_harvest.tax_base)));
    const rows = plan.candidates || [];
    $('#taxStatus').textContent = rows.length ? t('tax.sellby', { date: day(new Date(plan.sell_by + 'T12:00:00')), year: plan.year }) : '';
    fill($('#taxCandidates tbody'), rows.length ? rows.map((c) => node('tr', {},
      node('th', { scope: 'row', class: 'symbol', text: c.symbol }),
      node('td', { class: 'num', text: num(c.quantity, 4, 0) }),
      node('td', { class: 'num neg', text: eur(-c.unrealized_loss) }),
      node('td', { class: 'num', text: num(c.held_days, 0) }),
      node('td', { class: 'num', text: eur(c.useful_loss) }),
      node('td', { text: t(taxStatus(c)) }))) : node('tr', {}, node('td', { colspan: 6 }, empty(t('tax.none')))));
    $('#taxMarkdown').textContent = markdown || '';
  }

  /* -------------------------------------------------------------- wiring --- */
  const loaded = new Set();
  function onTabShown(name) {
    if (loaded.has(name)) return;
    loaded.add(name);
    if (name === 'settings') loadSettings();
    if (name === 'schedule') api('/schedule').then(fillSchedule).catch(fail);
    if (name === 'training') loadTraining();
    if (name === 'tax') restoreTax();
  }
  const click = (id, action) => $('#' + id).addEventListener('click', (e) => busy(e.currentTarget, action));
  const refresh = () => Promise.all([loadOverview(), loadMarket()]);
  click('btn-refresh', refresh);
  click('btn-portfolio-refresh', refresh);
  click('btn-reports-refresh', loadOverview);
  click('btn-export-training', exportTraining);
  click('btn-merge-training', mergeTraining);
  click('btn-update', checkUpdate);
  click('btn-update-install', installUpdate);
  click('btn-news', async () => { news = await api('/news'); renderNews(); });
  for (const id of ['btn-analyze', 'btn-run-now']) $('#' + id).addEventListener('click', (e) => runAnalysis(e.currentTarget));
  $('#btn-sync').addEventListener('click', (e) => syncBroker(e.currentTarget));
  $('#taxForm').addEventListener('submit', (event) => {
    event.preventDefault();
    busy(event.submitter || $('#taxForm button'), calculateTax);
  });
  $('#btn-tax-save').addEventListener('click', () => {
    window.UI.store('taxPrefs.v2', JSON.stringify(Object.fromEntries(Object.keys(TAX).map((id) => [id, $('#' + id).value]))));
    notify(t('tax.remembered'));
  });

  async function start() {
    $('#btn-signout').hidden = !sessionStorage.getItem(TOKEN_KEY);
    api('/meta').then((meta) => {
      const line = $('#versionLine');
      delete line.dataset.t;
      line.textContent = 'v' + meta.version;
    }).catch(() => {});
    await loadOverview();
    if (overview) await loadMarket();
  }
  buildAppearance();
  translate();
  fillIntervals();
  renderWidgets();
  const lastTab = sessionStorage.getItem('invest.tab');
  if (tabs.some((tab) => tab.dataset.tab === lastTab)) activateTab(lastTab);
  start();
})();
