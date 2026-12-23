/*
 * Invest WebUI - single-page app over the local JSON API.
 * No external libraries; untrusted values are always written with textContent.
 */
(() => {
  'use strict';

  /* ------------------------------------------------------------ helpers --- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const node = (tag, props = {}, ...children) => {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null) continue;
      if (key === 'class') el.className = value;
      else if (key === 'text') el.textContent = value;
      else if (key === 'dataset') Object.assign(el.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2), value);
      else if (typeof value === 'boolean') {
        // Boolean attributes: `open="false"` would still open the element.
        if (key in el) el[key] = value;
        else if (value) el.setAttribute(key, '');
      } else el.setAttribute(key, value);
    }
    for (const child of children) if (child !== null && child !== undefined) el.append(child);
    return el;
  };

  const num = (value, digits = 2) =>
    value === null || value === undefined || value === ''
      ? '–'
      : Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const money = (value) => (value === null || value === undefined ? '–' : '$' + num(value));
  const pct = (value) =>
    value === null || value === undefined ? '–' : (Number(value) >= 0 ? '+' : '') + num(value, 2) + '%';
  const clock = (iso) => {
    if (!iso) return '–';
    const date = new Date(iso);
    return isNaN(date) ? String(iso) : date.toLocaleString();
  };
  const signedClass = (value) => (Number(value) > 0 ? 'pos' : Number(value) < 0 ? 'neg' : '');

  /** Green/red change chip: direction arrow + formatted value. */
  const deltaChip = (value, formatter) => {
    const number = Number(value);
    const kind = number > 0 ? 'up' : number < 0 ? 'down' : 'flat';
    const arrow = kind === 'up' ? '\u25B2 ' : kind === 'down' ? '\u25BC ' : '\u2022 ';
    return node('span', { class: 'delta ' + kind, text: arrow + formatter(value) });
  };

  /** Shimmer placeholders while a widget waits for data. */
  const skeleton = (card, lines = 3) => {
    for (let i = 0; i < lines; i++) {
      card.append(node('div', {
        class: 'skeleton',
        style: `height:${i === 0 ? 24 : 12}px;width:${i === 0 ? 55 : 100 - i * 18}%;margin:${i === 0 ? 4 : 8}px 0`,
        'aria-hidden': 'true',
      }));
    }
  };

  /** Dashed empty state used instead of bare text. */
  const emptyState = (host, text) => {
    host.append(node('div', { class: 'empty' },
      node('span', { text }),
      node('span', { class: 'hint', text: 'Nothing to show yet.' })));
  };

  /* -------------------------------------------------------------- toast --- */
  const toast = $('#toast');
  const toastText = $('.toast-text', toast);
  const toastIcon = $('.toast-icon', toast);
  let toastTimer = null;
  const ICON_OK = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>';
  const ICON_ERR = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round"><path d="M12 6v7"/><path d="M12 17h.01"/></svg>';
  function notify(message, kind = 'ok') {
    toast.dataset.kind = kind === 'error' ? 'error' : 'ok';
    toastIcon.innerHTML = kind === 'error' ? ICON_ERR : ICON_OK;
    toastText.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
  }

  /* ---------------------------------------------------------------- api --- */
  const TOKEN_KEY = 'invest.token';
  let tokenPrompted = false;

  function openTokenDialog() {
    const dialog = $('#tokenDialog');
    $('#tokenInput').value = localStorage.getItem(TOKEN_KEY) || '';
    dialog.showModal();
  }

  async function api(path, options = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch('/api' + path, {
      method: options.method || 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    if (response.status === 401) {
      setConnection('error', 'Token required');
      if (!tokenPrompted) {
        tokenPrompted = true;
        openTokenDialog();
      }
      throw new Error('API token required');
    }
    const text = await response.text();
    const data = text ? JSON.parse(text) : {};
    if (!response.ok) throw new Error(data.error || response.statusText);
    return data;
  }

  function setConnection(state, label) {
    const pill = $('#connState');
    pill.dataset.state = state;
    pill.textContent = label;
  }

  /* --------------------------------------------------------------- tabs --- */
  const tabs = $$('.tab');
  function activateTab(name) {
    tabs.forEach((tab) => {
      const on = tab.dataset.tab === name;
      tab.classList.toggle('active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    });
    $$('.tab-content').forEach((panel) => panel.classList.toggle('active', panel.id === 'tab-' + name));
    onTabShown(name);
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => activateTab(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const keys = { ArrowRight: 1, ArrowLeft: -1 };
      if (keys[event.key]) {
        event.preventDefault();
        const next = tabs[(index + keys[event.key] + tabs.length) % tabs.length];
        activateTab(next.dataset.tab);
        next.focus();
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const next = event.key === 'Home' ? tabs[0] : tabs[tabs.length - 1];
        activateTab(next.dataset.tab);
        next.focus();
      }
    });
  });

  /* -------------------------------------------------------------- theme --- */
  const THEME_KEY = 'invest.theme';
  const savedTheme = localStorage.getItem(THEME_KEY);
  if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.dataset.theme = savedTheme;
  $('#btn-theme').addEventListener('click', () => {
    const current =
      document.documentElement.dataset.theme ||
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
  });

  /* ------------------------------------------------------------- token --- */
  $('#tokenDialog').addEventListener('close', () => {
    tokenPrompted = false;
  });
  $('#tokenDialog').addEventListener('submit', (event) => {
    const action = event.submitter ? event.submitter.value : 'save';
    if (action === 'clear') {
      localStorage.removeItem(TOKEN_KEY);
      notify('Token forgotten.');
      return;
    }
    const value = $('#tokenInput').value.trim();
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
    notify(value ? 'Token saved.' : 'Token cleared.');
    setTimeout(() => refreshAll(), 50);
  });
  $('#btn-token').addEventListener('click', openTokenDialog);

  /* ------------------------------------------------------------ widgets --- */
  const WIDGET_KEY = 'invest.widgets';
  const WIDGETS = [
    { id: 'health', title: 'Engine health', render: renderHealth },
    { id: 'value', title: 'Portfolio value', render: renderValue },
    { id: 'trend', title: 'Portfolio trend', span: 'full', render: renderTrend },
    { id: 'pnl', title: 'Profit & loss', render: renderPnl },
    { id: 'risk', title: 'Risk', render: renderRisk },
    { id: 'allocation', title: 'Allocation', span: 'full', render: renderAllocation },
    { id: 'market', title: 'Market', render: renderMarket },
    { id: 'alerts', title: 'Alerts', render: renderAlerts },
    { id: 'schedule', title: 'Schedule', render: renderScheduleWidget },
    { id: 'runs', title: 'Recent runs', span: 'full', render: renderRuns },
  ];

  function widgetPrefs() {
    const fallback = { order: WIDGETS.map((w) => w.id), hidden: [] };
    try {
      const parsed = JSON.parse(localStorage.getItem(WIDGET_KEY) || 'null');
      if (!parsed || !Array.isArray(parsed.order)) return fallback;
      const known = WIDGETS.map((w) => w.id);
      const order = parsed.order.filter((id) => known.includes(id));
      for (const id of known) if (!order.includes(id)) order.push(id);
      return { order, hidden: Array.isArray(parsed.hidden) ? parsed.hidden : [] };
    } catch (_) {
      return fallback;
    }
  }
  function saveWidgetPrefs(prefs) {
    localStorage.setItem(WIDGET_KEY, JSON.stringify(prefs));
  }

  let overviewData = null;
  let marketData = null;
  let portfolioData = null;
  let reportSeries = [];
  const RANGES = [
    ['1D', '1 day'],
    ['1W', '1 week'],
    ['1M', '1 month'],
    ['6M', '6 months'],
    ['1Y', '1 year'],
    ['YTD', 'year to date'],
    ['MAX', 'max'],
  ];
  let trendRange = localStorage.getItem('invest.range') || '1M';

  function renderWidgets() {
    const prefs = widgetPrefs();
    const host = $('#widgets');
    host.textContent = '';
    for (const id of prefs.order) {
      if (prefs.hidden.includes(id)) continue;
      const def = WIDGETS.find((w) => w.id === id);
      if (!def) continue;
      const card = node('section', { class: 'widget', dataset: { widget: id }, 'aria-label': def.title });
      if (def.span === 'full') card.dataset.span = 'full';
      card.append(node('div', { class: 'widget-head' }, node('span', { class: 'widget-title', text: def.title })));
      host.append(card);
      try {
        def.render(card);
      } catch (error) {
        card.append(node('p', { class: 'widget-sub', text: 'Could not render: ' + error.message }));
      }
    }
    renderCustomizer();
  }

  function renderCustomizer() {
    const prefs = widgetPrefs();
    const host = $('#widgetControls');
    host.textContent = '';
    prefs.order.forEach((id, index) => {
      const def = WIDGETS.find((w) => w.id === id);
      if (!def) return;
      const checkbox = node('input', { type: 'checkbox', id: 'w-' + id });
      checkbox.checked = !prefs.hidden.includes(id);
      checkbox.addEventListener('change', () => {
        const next = widgetPrefs();
        next.hidden = checkbox.checked ? next.hidden.filter((x) => x !== id) : [...next.hidden, id];
        saveWidgetPrefs(next);
        renderWidgets();
      });
      const up = node('button', { class: 'btn btn-secondary mini', type: 'button', text: '↑', 'aria-label': 'Move ' + def.title + ' up' });
      const down = node('button', { class: 'btn btn-secondary mini', type: 'button', text: '↓', 'aria-label': 'Move ' + def.title + ' down' });
      up.disabled = index === 0;
      down.disabled = index === prefs.order.length - 1;
      const swap = (delta) => {
        const next = widgetPrefs();
        const target = index + delta;
        [next.order[index], next.order[target]] = [next.order[target], next.order[index]];
        saveWidgetPrefs(next);
        renderWidgets();
      };
      up.addEventListener('click', () => swap(-1));
      down.addEventListener('click', () => swap(1));
      host.append(
        node('div', { class: 'customizer-row' },
          node('label', { for: 'w-' + id }, checkbox, def.title),
          up, down)
      );
    });
  }

  /* ---------------------------------------------------- widget renderers --- */
  function stat(label, value, cls) {
    return node('div', { class: 'stat' },
      node('div', { class: 'stat-label', text: label }),
      node('div', { class: 'stat-value ' + (cls || ''), text: value }));
  }

  function renderHealth(card) {
    if (!overviewData) return skeleton(card);
    const h = overviewData.health;
    card.append(
      node('div', { class: 'widget-main', text: h.connectivity_ok ? 'Connected' : 'Offline' }),
      node('p', { class: 'widget-sub', text: 'Market data ' + (h.market_data_fresh ? 'fresh' : 'stale') + ' · updated ' + clock(h.last_update) }),
      node('dl', { class: 'kv' },
        node('dt', { text: 'Positions' }), node('dd', { text: String(h.positions_count) }),
        node('dt', { text: 'Brokers' }), node('dd', { text: (overviewData.brokers || []).join(', ') || 'none' }),
        ...(h.warnings && h.warnings.length ? [node('dt', { text: 'Warnings' }), node('dd', { text: h.warnings.join('; ') })] : []))
    );
  }

  function renderValue(card) {
    const p = portfolioData || (overviewData && overviewData.portfolio);
    if (!p) return skeleton(card, 2);
    card.append(
      node('div', { class: 'widget-main', text: money(p.total_value) }),
      node('p', { class: 'widget-sub', text: 'Cash ' + money(p.cash) + ' · invested ' + money(p.invested) + ' · ' + Object.keys(p.positions || {}).length + ' symbol(s)' }),
      node('div', { class: 'widget-sub' }, deltaChip(p.day_change, money))
    );
  }

  function renderPnl(card) {
    const p = portfolioData || (overviewData && overviewData.portfolio);
    if (!p) return skeleton(card, 2);
    card.append(
      node('div', { class: 'widget-main ' + signedClass(p.unrealized_pnl), text: money(p.unrealized_pnl) }),
      node('p', { class: 'widget-sub' }, 'Unrealized P&L ', deltaChip(p.day_change_pct, pct))
    );
  }

  function renderRisk(card) {
    if (!overviewData) return skeleton(card);
    const runs = overviewData.runs || [];
    const score = runs.length ? runs[0].risk_score : null;
    card.append(
      node('div', { class: 'widget-main', text: score === null || score === undefined ? '–' : num(score, 1) + '/100' }),
      node('p', { class: 'widget-sub', text: 'Latest run risk score. Open Portfolio for VaR and concentration.' })
    );
  }

  function arcPath(cx, cy, r, start, end) {
    const large = end - start > Math.PI ? 1 : 0;
    const x1 = cx + r * Math.cos(start), y1 = cy + r * Math.sin(start);
    const x2 = cx + r * Math.cos(end), y2 = cy + r * Math.sin(end);
    return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
  }

  function renderAllocation(card) {
    const p = portfolioData || (overviewData && overviewData.portfolio);
    if (!p) return skeleton(card, 2);
    const parts = Object.values(p.positions || {}).map((pos) => ({ label: pos.symbol, value: Number(pos.market_value) }));
    parts.push({ label: 'Cash', value: Number(p.cash) });
    const total = parts.reduce((sum, part) => sum + part.value, 0);
    if (!(total > 0)) return card.append(node('p', { class: 'widget-sub', text: 'No holdings yet.' }));

    const wrap = node('div', { class: 'chart-wrap' });
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 240 240');
    svg.setAttribute('class', 'chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Allocation by position and cash');
    const legend = node('ul', { class: 'legend' });
    let angle = -Math.PI / 2;
    parts.sort((a, b) => b.value - a.value).forEach((part, index) => {
      const sweep = (part.value / total) * Math.PI * 2;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', arcPath(120, 120, 110, angle, angle + sweep));
      path.setAttribute('fill', `var(--c${(index % 8) + 1})`);
      path.setAttribute('class', 'slice');
      svg.append(path);
      legend.append(node('li', {},
        node('span', { class: 'swatch', style: `background: var(--c${(index % 8) + 1})` }),
        node('span', { text: `${part.label} · ${((part.value / total) * 100).toFixed(1)}%` })));
      angle += sweep;
    });
    const hole = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    hole.setAttribute('cx', 120); hole.setAttribute('cy', 120); hole.setAttribute('r', 62);
    hole.setAttribute('fill', 'var(--surface)');
    svg.append(hole);
    const centerValue = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    centerValue.setAttribute('x', '120');
    centerValue.setAttribute('y', '114');
    centerValue.setAttribute('text-anchor', 'middle');
    centerValue.setAttribute('font-size', '15');
    centerValue.setAttribute('font-weight', '700');
    centerValue.setAttribute('fill', 'var(--ink)');
    centerValue.textContent = money(p.total_value);
    const centerLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    centerLabel.setAttribute('x', '120');
    centerLabel.setAttribute('y', '132');
    centerLabel.setAttribute('text-anchor', 'middle');
    centerLabel.setAttribute('font-size', '9');
    centerLabel.setAttribute('fill', 'var(--muted)');
    centerLabel.textContent = 'TOTAL VALUE';
    svg.append(centerValue, centerLabel);
    wrap.append(svg, legend);
    card.append(wrap);
  }

  /** Start of the selected range, or null for everything. */
  function rangeStart(range, now) {
    const day = 24 * 60 * 60 * 1000;
    switch (range) {
      case '1D': return new Date(now.getTime() - day);
      case '1W': return new Date(now.getTime() - 7 * day);
      case '1M': return new Date(now.getTime() - 30 * day);
      case '6M': return new Date(now.getTime() - 182 * day);
      case '1Y': return new Date(now.getTime() - 365 * day);
      case 'YTD': return new Date(now.getFullYear(), 0, 1);
      default: return null;
    }
  }

  function renderTrend(card) {
    const now = new Date();
    const start = rangeStart(trendRange, now);
    const points = reportSeries.filter((point) => !start || point.at >= start);

    const picker = node('div', { class: 'range-picker', role: 'group', 'aria-label': 'Time range' });
    for (const [id, label] of RANGES) {
      const button = node('button', {
        type: 'button',
        class: 'range-btn' + (id === trendRange ? ' active' : ''),
        'aria-pressed': id === trendRange ? 'true' : 'false',
        'aria-label': `${id} (${label})`,
        title: label,
        text: id,
      });
      button.addEventListener('click', () => {
        trendRange = id;
        localStorage.setItem('invest.range', id);
        renderWidgets();
      });
      picker.append(button);
    }

    if (points.length < 2) {
      card.append(picker, node('div', { class: 'empty', text: 'Not enough runs in this range yet.' }));
      return;
    }

    const values = points.map((point) => point.value);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const first = points[0].value;
    const last = points[points.length - 1].value;
    const change = last - first;

    card.append(
      picker,
      node('div', { class: 'trend-summary' },
        node('span', { class: 'widget-main', text: money(last) }),
        deltaChip(change, money),
        node('span', { class: 'widget-sub', text: 'min ' + money(min) + ' · max ' + money(max) + ' · ' + points.length + ' runs' }))
    );

    const SVG_NS = 'http://www.w3.org/2000/svg';
    const W = 720, H = 170, pad = { left: 52, right: 12, top: 10, bottom: 20 };
    const wrapper = node('div', { class: 'trend-wrap' });
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'trend-chart');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', `Portfolio value from ${points[0].at.toLocaleDateString()} to ${points[points.length - 1].at.toLocaleDateString()}, minimum ${money(min)}, maximum ${money(max)}`);

    const t0 = points[0].at.getTime();
    const t1 = points[points.length - 1].at.getTime();
    const span = Math.max(1, max - min);
    const lo = min - span * 0.08;
    const hi = max + span * 0.08;
    const x = (time) => pad.left + ((time - t0) / Math.max(1, t1 - t0)) * (W - pad.left - pad.right);
    const y = (value) => H - pad.bottom - ((value - lo) / (hi - lo)) * (H - pad.top - pad.bottom);

    // horizontal grid + value labels
    for (let step = 0; step <= 2; step++) {
      const value = lo + ((hi - lo) * step) / 2;
      const gy = y(value);
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', pad.left); line.setAttribute('x2', W - pad.right);
      line.setAttribute('y1', gy); line.setAttribute('y2', gy);
      line.setAttribute('class', 'grid-line');
      svg.append(line);
      const label = document.createElementNS(SVG_NS, 'text');
      label.setAttribute('x', pad.left - 8); label.setAttribute('y', gy + 3);
      label.setAttribute('text-anchor', 'end');
      label.setAttribute('class', 'axis-label');
      label.textContent = num(value, 0);
      svg.append(label);
    }

    // area + line
    const linePath = points.map((point, index) => `${index ? 'L' : 'M'} ${x(point.at.getTime()).toFixed(1)} ${y(point.value).toFixed(1)}`).join(' ');
    const area = document.createElementNS(SVG_NS, 'path');
    area.setAttribute('d', `${linePath} L ${x(t1)} ${H - pad.bottom} L ${x(t0)} ${H - pad.bottom} Z`);
    area.setAttribute('class', 'trend-area');
    svg.append(area);
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', linePath);
    line.setAttribute('class', 'trend-line');
    svg.append(line);

    // hover crosshair + dot + tooltip
    const cross = document.createElementNS(SVG_NS, 'line');
    cross.setAttribute('class', 'crosshair');
    cross.setAttribute('y1', pad.top); cross.setAttribute('y2', H - pad.bottom);
    cross.style.display = 'none';
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('r', 4); dot.setAttribute('class', 'trend-dot');
    dot.style.display = 'none';
    svg.append(cross, dot);

    const tooltip = node('div', { class: 'trend-tooltip', role: 'status', 'aria-live': 'polite' });
    tooltip.hidden = true;

    const target = document.createElementNS(SVG_NS, 'rect');
    target.setAttribute('x', pad.left); target.setAttribute('y', pad.top);
    target.setAttribute('width', W - pad.left - pad.right);
    target.setAttribute('height', H - pad.top - pad.bottom);
    target.setAttribute('fill', 'transparent');
    svg.append(target);

    target.addEventListener('mousemove', (event) => {
      const box = svg.getBoundingClientRect();
      const px = ((event.clientX - box.left) / box.width) * W;
      let nearest = points[0];
      for (const point of points) {
        if (Math.abs(x(point.at.getTime()) - px) < Math.abs(x(nearest.at.getTime()) - px)) nearest = point;
      }
      const cx = x(nearest.at.getTime());
      const cy = y(nearest.value);
      cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.display = '';
      dot.setAttribute('cx', cx); dot.setAttribute('cy', cy); dot.style.display = '';
      const diff = nearest.value - first;
      tooltip.hidden = false;
      tooltip.textContent = '';
      tooltip.append(
        node('strong', { text: nearest.at.toLocaleString() }),
        node('span', { text: money(nearest.value) }),
        node('span', { class: 'delta ' + (diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat'), text: (diff > 0 ? '▲ ' : diff < 0 ? '▼ ' : '• ') + money(diff) + ' since ' + points[0].at.toLocaleDateString() })
      );
      const left = Math.min(Math.max((cx / W) * 100, 12), 88);
      tooltip.style.left = left + '%';
    });
    const hide = () => {
      cross.style.display = 'none'; dot.style.display = 'none'; tooltip.hidden = true;
    };
    target.addEventListener('mouseleave', hide);

    wrapper.append(svg, tooltip);
    card.append(wrapper);
  }

  function renderMarket(card) {
    const m = marketData;
    if (!m) return card.append(node('p', { class: 'widget-sub', text: 'Open the Portfolio tab or press Refresh to load market data.' }));
    const sectors = Object.entries(m.sector_performance || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
    const max = Math.max(1, ...sectors.map(([, value]) => Math.abs(Number(value))));
    const bars = node('div', { class: 'bars' });
    for (const [name, value] of sectors.slice(0, 6)) {
      const width = (Math.abs(Number(value)) / max) * 100;
      bars.append(node('div', { class: 'bar-row' },
        node('span', { text: name }),
        node('div', { class: 'bar-track' }, node('div', { class: 'bar-fill' + (Number(value) < 0 ? ' neg' : ''), style: `width:${width.toFixed(1)}%` })),
        node('span', { class: 'num', text: pct(value) })));
    }
    card.append(
      node('p', { class: 'widget-sub', text: `SPY ${pct(m.indices && m.indices.SPY ? m.indices.SPY.change_pct : null)} · QQQ ${pct(m.indices && m.indices.QQQ ? m.indices.QQQ.change_pct : null)} · VIX ${m.vix === null || m.vix === undefined ? '–' : num(m.vix, 2)}` }),
      bars);
  }

  function renderAlerts(card) {
    if (!overviewData) return skeleton(card);
    const alerts = overviewData.alerts || [];
    if (!alerts.length) {
      return emptyState(card, 'No alert rules yet.');
    }
    const list = node('ul', { class: 'legend' });
    for (const alert of alerts) {
      const bits = [alert.take_profit ? 'TP ' + num(alert.take_profit, 2) : null, alert.stop_loss ? 'SL ' + num(alert.stop_loss, 2) : null, alert.trailing_stop_pct ? 'trail ' + num(alert.trailing_stop_pct, 1) + '%' : null].filter(Boolean);
      list.append(node('li', {},
        node('span', { class: 'swatch', style: 'background: var(--c4)' }),
        node('span', { text: `${alert.symbol} · ${bits.join(' · ') || 'enabled'}${alert.enabled ? '' : ' (paused)'}` })));
    }
    card.append(list);
  }

  function scheduleText(s) {
    if (!s) return '–';
    if (!s.enabled) return 'Off';
    const parts = ['Every ' + s.interval_minutes + ' min'];
    if (s.running) parts.push('running now');
    else if (s.next_run_at) parts.push('next ' + clock(s.next_run_at));
    if (s.last_run_at) parts.push('last ' + clock(s.last_run_at) + (s.last_run_ok === false ? ' (failed)' : ''));
    return parts.join(' · ');
  }

  function renderScheduleWidget(card) {
    if (!overviewData) return skeleton(card);
    card.append(
      node('div', { class: 'widget-main', text: overviewData.schedule && overviewData.schedule.enabled ? 'On' : 'Off' }),
      node('p', { class: 'widget-sub', text: scheduleText(overviewData.schedule) }));
  }

  function renderRuns(card) {
    if (!overviewData) return skeleton(card);
    const runs = (overviewData.runs || []).slice(0, 8);
    if (!runs.length) return card.append(node('p', { class: 'widget-sub', text: 'No stored runs yet. Press “Run analysis”.' }));
    const table = node('table', {},
      node('thead', {}, node('tr', {},
        node('th', { text: 'Run' }), node('th', { text: 'When' }),
        node('th', { class: 'num', text: 'Value' }), node('th', { class: 'num', text: 'Risk' }))),
      node('tbody', {}, ...runs.map((run) =>
        node('tr', {},
          node('td', {}, node('a', { href: '#reports', text: String(run.id).slice(0, 8) + '…' })),
          node('td', { text: clock(run.at) }),
          node('td', { class: 'num', text: money(run.total_value) }),
          node('td', { class: 'num', text: run.risk_score === null || run.risk_score === undefined ? '–' : num(run.risk_score, 1) })))))
    card.append(node('div', { class: 'table-wrap' }, table));
  }

  /* ------------------------------------------------------------ overview --- */
  async function loadOverview() {
    setConnection('busy', 'Loading…');
    try {
      overviewData = await api('/overview');
      portfolioData = overviewData.portfolio;
      try {
        const reports = await api('/reports?limit=200');
        reportSeries = reports
          .map((run) => ({ at: new Date(run.generated_at), value: Number(run.total_value) }))
          .filter((point) => !Number.isNaN(point.at.getTime()) && Number.isFinite(point.value) && point.value > 0)
          .sort((a, b) => a.at - b.at);
      } catch (_) {
        reportSeries = [];
      }
      setConnection('ok', 'Connected');
      renderWidgets();
      renderPortfolio();
      fillSchedule(overviewData.schedule);
    } catch (error) {
      setConnection('error', 'Error');
      notify('Overview failed: ' + error.message, 'error');
      renderWidgets();
    }
  }

  async function loadMarket() {
    try {
      marketData = await api('/market');
      renderWidgets();
    } catch (error) {
      notify('Market data failed: ' + error.message, 'error');
    }
  }

  /* ----------------------------------------------------------- portfolio --- */
  function renderPortfolio() {
    const p = portfolioData;
    const summary = $('#portfolioSummary');
    if (summary) {
      summary.textContent = '';
      if (!p) return;
      summary.append(
        stat('Total value', money(p.total_value)),
        stat('Cash', money(p.cash)),
        stat('Invested', money(p.invested)),
        stat('Unrealized P&L', money(p.unrealized_pnl), signedClass(p.unrealized_pnl)),
        stat('Day change', money(p.day_change) + ' (' + pct(p.day_change_pct) + ')', signedClass(p.day_change)));
    }
    const body = $('#positionsTable tbody');
    if (!body) return;
    body.textContent = '';
    for (const pos of Object.values((p && p.positions) || {})) {
      body.append(node('tr', {},
        node('td', { class: 'symbol-chip', text: pos.symbol }),
        node('td', { class: 'num', text: num(pos.quantity, pos.quantity % 1 ? 4 : 0) }),
        node('td', { class: 'num', text: money(pos.avg_cost) }),
        node('td', { class: 'num', text: money(pos.current_price) }),
        node('td', { class: 'num', text: money(pos.market_value) }),
        node('td', { class: 'num ' + signedClass(pos.unrealized_pnl), text: money(pos.unrealized_pnl) + ' (' + pct(pos.unrealized_pnl_pct) + ')' })));
    }
    if (!body.children.length) {
      body.append(node('tr', {}, node('td', { colspan: '6', text: 'No positions. Sync a broker or add positions.' })));
    }
  }

  async function loadPortfolio() {
    try {
      portfolioData = await api('/portfolio');
      renderPortfolio();
      renderWidgets();
    } catch (error) {
      notify('Portfolio failed: ' + error.message, 'error');
    }
  }

  /* ------------------------------------------------------------- reports --- */
  let reportCache = [];
  async function loadReports() {
    try {
      reportCache = await api('/reports?limit=50');
      const list = $('#reportList');
      list.textContent = '';
      if (!reportCache.length) {
        list.append(node('li', {}, node('div', { class: 'empty', text: 'No stored runs yet.' })));
        return;
      }
      for (const run of reportCache) {
        const button = node('button', { type: 'button' },
          node('span', { text: String(run.id).slice(0, 8) + '…' }),
          node('span', { class: 'meta', text: clock(run.generated_at) + ' · ' + money(run.total_value) }));
        button.addEventListener('click', () => openReport(run.id, button));
        list.append(node('li', {}, button));
      }
    } catch (error) {
      notify('Reports failed: ' + error.message, 'error');
    }
  }

  async function openReport(id, button) {
    try {
      const run = await api('/reports/' + encodeURIComponent(id));
      $$('#reportList button').forEach((b) => b.setAttribute('aria-current', 'false'));
      if (button) button.setAttribute('aria-current', 'true');
      $('#reportTitle').textContent = 'Report ' + String(id).slice(0, 8) + '…';
      $('#reportBody').textContent = JSON.stringify(run.report, null, 2);
    } catch (error) {
      notify('Report failed: ' + error.message, 'error');
    }
  }

  /* ------------------------------------------------------------ settings --- */
  const FIELD_HINTS = {
    'general.data_dir': 'Where positions, runs and reports are stored.',
    'general.log_level': 'DEBUG, INFO, WARN or ERROR.',
    'general.timezone': 'IANA timezone used in reports, e.g. Europe/Bratislava.',
    'broker.trading212.api_key': 'Trading212 API key - secret.',
    'broker.trading212.api_secret': 'Trading212 API secret - secret.',
    'broker.trading212.base_url': 'Live: https://live.trading212.com/api/v0 · Demo: https://demo.trading212.com/api/v0',
    'broker.trading212.demo': 'Use the demo account host.',
    'market_data.cache_ttl_seconds': 'How long quotes are cached.',
    'market_data.rate_limit_per_minute': 'Maximum provider requests per minute.',
    'signals.min_signal_strength': '0-1; lower shows more signals.',
    'risk.max_position_pct': 'Largest share of the portfolio in one position.',
    'risk.max_daily_trades': 'Hard cap for trade decisions per day.',
    'trading.paper_trading': 'Keep on to avoid real orders.',
    'reporting.formats': 'Comma separated: markdown, json.',
    'reporting.output_dir': 'Where reports are written.',
    'storage.sqlite_path': 'Path of the local storage file.',
    'alerts.default_take_profit': 'Default profit target in account currency.',
    'alerts.default_stop_loss': 'Default loss limit (negative).',
    'alerts.check_interval_minutes': 'How often alerts are checked.',
    'news.lookahead_hours': 'News window.',
    'pie_builder.default_risk_profile': 'conservative, moderate or aggressive.',
  };
  const SECRET_KEYS = new Set(['api_key', 'api_secret', 'redis_url']);
  const SECTION_TITLES = {
    general: 'General', portfolio: 'Portfolio', market_data: 'Market data', signals: 'Signals',
    risk: 'Risk', trading: 'Trading', broker: 'Brokers', reporting: 'Reporting',
    storage: 'Storage', earnings: 'Earnings', advanced: 'Advanced', alerts: 'Alerts',
    news: 'News', pie_builder: 'Pie builder',
  };
  let loadedConfig = null;

  const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  // Path segments that would reach Object.prototype while walking a config path.
  const UNSAFE_PATH_SEGMENT = new Set(['__proto__', 'prototype', 'constructor']);
  function pathSegments(path) {
    const parts = String(path).split('.');
    if (parts.some((part) => UNSAFE_PATH_SEGMENT.has(part))) {
      throw new Error('unsafe config path: ' + path);
    }
    return parts;
  }

  function renderField(path, value) {
    const id = 'cfg-' + path.replace(/[^a-zA-Z0-9]+/g, '-');
    const label = path.split('.').slice(-1)[0].replace(/_/g, ' ');
    const hint = FIELD_HINTS[path];
    const secret = SECRET_KEYS.has(path.split('.').slice(-1)[0]);
    const field = node('div', { class: 'field' });
    const labelEl = node('label', { for: id }, label.charAt(0).toUpperCase() + label.slice(1));
    if (secret) labelEl.append(node('span', { class: 'secret-badge', text: 'secret' }));
    field.append(labelEl);

    let input;
    if (typeof value === 'boolean') {
      input = node('input', { type: 'checkbox', id, dataset: { path, type: 'bool' } });
      input.checked = value;
      field.append(node('label', { class: 'checkbox-group', for: id }, input));
    } else if (typeof value === 'number') {
      input = node('input', { type: 'number', id, step: 'any', dataset: { path, type: 'number' }, value: String(value) });
      field.append(input);
    } else if (Array.isArray(value)) {
      input = node('input', { type: 'text', id, dataset: { path, type: 'list' }, value: value.join(', ') });
      field.append(input);
    } else if (secret || value === null) {
      input = node('input', { type: 'password', id, autocomplete: 'off', dataset: { path, type: value === null ? 'option' : 'string' }, value: value === null ? '' : String(value) });
      field.append(input);
    } else {
      input = node('input', { type: 'text', id, dataset: { path, type: 'string' }, value: String(value) });
      field.append(input);
    }
    if (hint) field.append(node('span', { class: 'field-meta', text: hint }));
    return field;
  }

  function renderSection(key, value) {
    const details = node('details', { class: 'settings-section', open: key === 'general' || key === 'broker' });
    details.append(node('summary', { text: SECTION_TITLES[key] || key }));
    const fields = node('div', { class: 'settings-fields' });
    const walk = (prefix, val) => {
      if (isPlainObject(val)) {
        for (const [childKey, child] of Object.entries(val)) walk(prefix ? prefix + '.' + childKey : childKey, child);
      } else {
        fields.append(renderField(prefix, val));
      }
    };
    walk(key, value);
    details.append(fields);
    return details;
  }

  function renderSettings(config) {
    loadedConfig = config;
    const host = $('#settingsForm');
    host.textContent = '';
    for (const [key, value] of Object.entries(config)) host.append(renderSection(key, value));
  }

  async function loadSettings() {
    try {
      const data = await api('/config');
      renderSettings(data.config);
      $('#configPathHint').textContent = 'Saved to ' + data.path;
      fillSchedule(data.schedule);
    } catch (error) {
      notify('Could not load configuration: ' + error.message, 'error');
    }
  }

  function collectConfig() {
    const next = JSON.parse(JSON.stringify(loadedConfig || {}));
    for (const input of $$('#settingsForm input[data-path]')) {
      const path = pathSegments(input.dataset.path);
      const type = input.dataset.type;
      let cursor = next;
      for (let i = 0; i < path.length - 1; i++) {
        if (!isPlainObject(cursor[path[i]])) cursor[path[i]] = {};
        cursor = cursor[path[i]];
      }
      const key = path[path.length - 1];
      if (type === 'bool') cursor[key] = input.checked;
      else if (type === 'number') cursor[key] = input.value === '' ? 0 : Number(input.value);
      else if (type === 'list') cursor[key] = input.value.split(',').map((s) => s.trim()).filter(Boolean);
      else if (type === 'option') cursor[key] = input.value.trim() === '' ? null : input.value.trim();
      else cursor[key] = input.value;
    }
    return next;
  }

  async function saveConfig() {
    const button = $('#btn-save-config');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    try {
      const result = await api('/config', { method: 'PUT', body: { config: collectConfig() } });
      renderSettings(result.config);
      notify('Configuration saved. Restart to apply engine changes.');
    } catch (error) {
      notify('Save failed: ' + error.message, 'error');
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  /* ------------------------------------------------------------ schedule --- */
  // A late /api/schedule reply must not overwrite what the user is editing.
  let scheduleEdited = false;
  for (const id of ['scheduleEnabled', 'scheduleRunOnStart', 'scheduleInterval']) {
    const input = document.getElementById(id);
    if (!input) continue;
    for (const event of ['input', 'change']) {
      input.addEventListener(event, () => {
        scheduleEdited = true;
      });
    }
  }

  // The API wraps the editable fields in `{ schedule: {...}, running, next_run_at, ... }`;
  // the overview embeds the flat schedule object. Accept both shapes.
  function fillSchedule(payload) {
    if (!payload) return;
    const schedule = payload.schedule || payload;
    // Status fields (running, next_run_at, ...) sit beside `schedule` in the API
    // envelope but inside the flat overview object.
    const meta = payload.schedule ? payload : schedule;
    if (!scheduleEdited) {
      const enabled = $('#scheduleEnabled');
      if (enabled) enabled.checked = !!schedule.enabled;
      const runOnStart = $('#scheduleRunOnStart');
      if (runOnStart) runOnStart.checked = !!schedule.run_on_start;
      const interval = $('#scheduleInterval');
      if (interval && schedule.interval_minutes) interval.value = schedule.interval_minutes;
    }
    const status = $('#scheduleStatus');
    if (status) {
      status.textContent = '';
      status.append(
        node('dt', { text: 'State' }), node('dd', { text: schedule.enabled ? 'Enabled' : 'Disabled' }),
        node('dt', { text: 'Next run' }), node('dd', { text: clock(meta.next_run_at) }),
        node('dt', { text: 'Last run' }), node('dd', { text: clock(meta.last_run_at) + (meta.last_run_ok === false ? ' (failed)' : '') }),
        ...(meta.last_run_error ? [node('dt', { text: 'Last error' }), node('dd', { text: meta.last_run_error })] : []),
        node('dt', { text: 'Running' }), node('dd', { text: meta.running ? 'yes' : 'no' }));
    }
  }

  async function saveSchedule(event) {
    if (event) event.preventDefault();
    try {
      const result = await api('/schedule', {
        method: 'PUT',
        body: {
          enabled: $('#scheduleEnabled').checked,
          interval_minutes: Number($('#scheduleInterval').value) || 360,
          run_on_start: $('#scheduleRunOnStart').checked,
        },
      });
      scheduleEdited = false;
      fillSchedule(result);
      notify('Schedule saved.');
    } catch (error) {
      notify('Schedule failed: ' + error.message, 'error');
    }
  }

  /* ------------------------------------------------------------- actions --- */
  async function runAnalysis() {
    const button = $('#btn-analyze');
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
    setConnection('busy', 'Running analysis…');
    try {
      const result = await api('/analyze', { method: 'POST' });
      notify('Analysis finished: run ' + String(result.run_id).slice(0, 8) + '…');
      await loadOverview();
      await loadReports();
    } catch (error) {
      notify('Analysis failed: ' + error.message, 'error');
      setConnection('error', 'Error');
    } finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  }

  async function syncBroker() {
    try {
      const result = await api('/sync', { method: 'POST', body: { broker: 'all' } });
      const lines = result.results.map((r) =>
        r.error ? `${r.broker}: ${r.error}` : `${r.broker}: ${r.positions} positions, cash ${money(r.cash)}`);
      notify(lines.join('\n') || 'No broker configured.');
      await loadOverview();
    } catch (error) {
      notify('Sync failed: ' + error.message, 'error');
    }
  }

  /* ------------------------------------------------------------- training --- */
  async function loadTraining() {
    try {
      const stats = await api('/training');
      const host = $('#trainingStats');
      host.textContent = '';
      host.append(
        node('dt', { text: 'Analysis runs' }), node('dd', { text: String(stats.runs) }),
        node('dt', { text: 'Merged records' }), node('dd', { text: String(stats.merged_records) }),
        node('dt', { text: 'Local file' }), node('dd', { text: stats.path }),
        node('dt', { text: 'Packs' }), node('dd', {}, node('a', { href: stats.pack_repository, target: '_blank', rel: 'noopener', text: 'portfolio-training-pack' })));
    } catch (error) {
      notify('Training stats failed: ' + error.message, 'error');
    }
  }

  async function exportTraining() {
    try {
      const headers = {};
      const token = localStorage.getItem(TOKEN_KEY);
      if (token) headers.Authorization = 'Bearer ' + token;
      const response = await fetch('/api/training/export', { headers });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = node('a', { href: url, download: 'invest-training.jsonl' });
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      notify('Training pack exported.');
    } catch (error) {
      notify('Export failed: ' + error.message, 'error');
    }
  }

  async function mergeTraining() {
    try {
      let text = $('#trainingText').value.trim();
      const file = $('#trainingFile').files[0];
      if (file) text = (await file.text()).trim();
      if (!text) return notify('Paste JSONL or choose a file first.', 'error');
      const items = text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => JSON.parse(line));
      const result = await api('/training/merge', { method: 'POST', body: { items } });
      notify(`Merged: ${result.added} added, ${result.skipped} skipped, ${result.total} total.`);
      $('#trainingText').value = '';
      $('#trainingFile').value = '';
      await loadTraining();
    } catch (error) {
      notify('Merge failed: ' + error.message, 'error');
    }
  }

  /* --------------------------------------------------------------- update --- */
  async function checkUpdate() {
    const button = $('#btn-update');
    button.disabled = true;
    try {
      const result = await api('/update');
      const text = $('#updateText');
      if (!result.checked) {
        text.textContent = result.error || 'Update check unavailable.';
      } else if (result.note) {
        text.textContent = result.note;
      } else if (result.update_available) {
        text.textContent = `Update available: ${result.latest} (installed ${result.current}).`;
        $('#updateLink').href = result.url || $('#updateLink').href;
      } else {
        text.textContent = `You are up to date (${result.current}).`;
      }
      if (result.url) $('#updateLink').href = result.url;
    } catch (error) {
      notify('Update check failed: ' + error.message, 'error');
    } finally {
      button.disabled = false;
    }
  }

  /* ------------------------------------------------------------- tax (SK) --- */
  // localStorage key name only - no secret is stored here
  const TAX_PREFS_STORE = 'invest.taxPrefs.v2';
  const TAX_PREFS_LEGACY = 'invest.taxPrefs';
  const taxField = (id) => document.getElementById(id);
  function applyTaxPrefs() {
    try {
      // v1 had no other-income field and a hard-coded 19 % rate: migrate its values once.
      const legacy = localStorage.getItem(TAX_PREFS_LEGACY);
      if (legacy !== null && localStorage.getItem(TAX_PREFS_STORE) === null) {
        localStorage.setItem(TAX_PREFS_STORE, legacy);
      }
      if (legacy !== null) localStorage.removeItem(TAX_PREFS_LEGACY);
      const prefs = JSON.parse(localStorage.getItem(TAX_PREFS_STORE) || 'null');
      if (!prefs) return;
      for (const [id, value] of Object.entries(prefs)) {
        const input = taxField(id);
        if (input && value !== undefined && value !== null) input.value = value;
      }
    } catch (_) { /* ignore */ }
  }
  function saveTaxPrefs() {
    const prefs = {};
    for (const id of ['taxGains', 'taxLosses', 'taxExemption', 'taxYear', 'taxOtherIncome', 'taxRate', 'taxHealthRate']) {
      const input = taxField(id);
      if (input) prefs[id] = input.value;
    }
    localStorage.setItem(TAX_PREFS_STORE, JSON.stringify(prefs));
    notify('Daňové predvoľby uložené.');
  }
  async function loadTax(event) {
    if (event) event.preventDefault();
    const params = new URLSearchParams();
    const value = (id) => (taxField(id) ? taxField(id).value.trim() : '');
    if (value('taxGains') !== '') params.set('realized_gains', value('taxGains'));
    if (value('taxLosses') !== '') params.set('realized_losses', value('taxLosses'));
    if (value('taxExemption') !== '') params.set('exemption', value('taxExemption'));
    if (value('taxOtherIncome') !== '') params.set('other_taxable_income', value('taxOtherIncome'));
    if (value('taxRate') !== '') params.set('tax_rate', value('taxRate'));
    if (value('taxHealthRate') !== '') params.set('health_rate', value('taxHealthRate'));
    if (value('taxYear') !== '') params.set('year', value('taxYear'));
    try {
      const data = await api('/tax?' + params.toString());
      renderTax(data.plan, data.markdown);
    } catch (error) {
      notify('Daňová kalkulačka zlyhala: ' + error.message, 'error');
    }
  }
  function moneyEur(value) {
    const n = Number(value || 0);
    return (n < 0 ? '-' : '') + n.toLocaleString('sk-SK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' EUR';
  }
  function renderTax(plan, markdown) {
    const host = taxField('taxResult');
    if (!host) return;
    host.hidden = false;
    const before = plan.tax_without_harvest;
    const after = plan.tax_with_harvest;
    const summary = taxField('taxSummary');
    summary.textContent = '';
    const stat = (label, value, cls) => node('div', { class: 'stat' },
      node('div', { class: 'stat-label', text: label }),
      node('div', { class: 'stat-value ' + (cls || ''), text: value }));
    summary.append(
      stat('Bez harvestingu', moneyEur(before.total_levies), 'neg'),
      stat('S harvestingom', moneyEur(after.total_levies), 'pos'),
      stat('Úspora', moneyEur(plan.max_savings), 'pos'),
      stat('Základ dane po', moneyEur(after.tax_base))
    );
    const tbody = taxField('taxCandidates').querySelector('tbody');
    tbody.textContent = '';
    for (const c of plan.candidates || []) {
      tbody.append(node('tr', {},
        node('td', { class: 'symbol-chip', text: c.symbol }),
        node('td', { class: 'num', text: String(c.quantity) }),
        node('td', { class: 'num neg', text: moneyEur(-c.unrealized_loss) }),
        node('td', { class: 'num', text: String(c.held_days) }),
        node('td', { class: 'num pos', text: moneyEur(c.useful_loss) }),
        node('td', { text: c.status })));
    }
    if (!plan.candidates || plan.candidates.length === 0) {
      tbody.append(node('tr', {}, node('td', { colspan: '6', text: 'Žiadne otvorené stratové pozície.' })));
    }
    taxField('taxMarkdown').textContent = markdown || '';
    const notes = taxField('taxNotes');
    notes.textContent = '';
    for (const note of plan.notes || []) notes.append(node('li', { class: 'hint', text: note }));
    taxField('taxStatus').textContent = 'Predaj do: ' + plan.sell_by + ' · ' + plan.year;
  }

  /* ---------------------------------------------------------------- tabs --- */
  const loaded = new Set();
  function onTabShown(name) {
    if (loaded.has(name)) {
      if (name === 'overview') refreshAll();
      return;
    }
    loaded.add(name);
    if (name === 'portfolio') { loadPortfolio(); loadMarket(); }
    if (name === 'reports') loadReports();
    if (name === 'settings') loadSettings();
    if (name === 'schedule') api('/schedule').then((s) => fillSchedule(s)).catch(() => {});
    if (name === 'training') loadTraining();
    if (name === 'tax') { applyTaxPrefs(); loadTax(); }
  }

  async function refreshAll() {
    await loadOverview();
  }

  /* --------------------------------------------------------------- wiring --- */
  $('#btn-refresh').addEventListener('click', refreshAll);
  $('#btn-analyze').addEventListener('click', runAnalysis);
  $('#btn-sync').addEventListener('click', syncBroker);
  $('#btn-portfolio-refresh').addEventListener('click', () => { loadPortfolio(); loadMarket(); });
  $('#btn-reports-refresh').addEventListener('click', loadReports);
  $('#btn-save-config').addEventListener('click', saveConfig);
  $('#btn-reload-config').addEventListener('click', loadSettings);
  $('#scheduleForm').addEventListener('submit', saveSchedule);
  $('#btn-run-now').addEventListener('click', runAnalysis);
  $('#btn-export-training').addEventListener('click', exportTraining);
  $('#btn-merge-training').addEventListener('click', mergeTraining);
  $('#btn-update').addEventListener('click', checkUpdate);
  $('#taxForm').addEventListener('submit', loadTax);
  $('#btn-tax-save').addEventListener('click', saveTaxPrefs);

  /* ----------------------------------------------------------------- init --- */
  (async () => {
    renderWidgets();
    try {
      const meta = await api('/meta');
      $('#versionLine').textContent = `v${meta.version} · local portfolio console`;
    } catch (_) { /* the token dialog is already open */ }
    await loadOverview();
    loadMarket();
  })();
})();
