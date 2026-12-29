/* Панель управления @ahegaostars_bot: обзор, заказы, пользователи, цены. */
(() => {
  'use strict';

  /* ======================================================================
     Хелперы
     ====================================================================== */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ---------- движение: единый хелпер, уважающий prefers-reduced-motion ---------- */
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const motionOK = () => !reduceMotion.matches;
  const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
  const anim = (el, frames, options) => (el && el.animate && motionOK() ? el.animate(frames, options) : null);

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const svg = (paths, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${paths}</svg>`;
  const I = {
    warning: svg('<path d="M12 3.5 2.8 19.5h18.4L12 3.5Z"/><path d="M12 10v4.5M12 17.2v.01"/>'),
    check: svg('<path d="M5 12.5l4.2 4.2L19 7"/>', ' stroke-width="3"'),
    info: svg('<path d="M12 11v6M12 7v.01"/>', ' stroke-width="2.4"'),
    wallet: svg('<rect x="2.5" y="5.5" width="19" height="14" rx="3"/><path d="M2.5 10h19"/><path d="M16.5 15h2"/>'),
    receipt: svg('<path d="M6 2.5h12a1.5 1.5 0 0 1 1.5 1.5v17l-2.7-1.8-2.7 1.8-2.1-1.8-2.1 1.8-2.7-1.8L4.5 21V4A1.5 1.5 0 0 1 6 2.5Z"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/>'),
    trend: svg('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'),
    users: svg('<path d="M16 20v-1.5a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4V20"/><circle cx="9" cy="7.5" r="3.5"/><path d="M22 20v-1.5a4 4 0 0 0-3-3.87"/><path d="M16.5 4.2a3.5 3.5 0 0 1 0 6.6"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>'),
    copy: svg('<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>'),
    trash: svg('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.8 12.5A1.5 1.5 0 0 0 8.8 21h6.4a1.5 1.5 0 0 0 1.5-1.5L17.5 7"/><path d="M10 11v6M14 11v6"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>', ' stroke-width="2.4"'),
    star: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.2c.7 5.6 3.9 8.8 9.5 9.5-5.6.7-8.8 3.9-9.5 9.5-.7-5.6-3.9-8.8-9.5-9.5 5.6-.7 8.8-3.9 9.5-9.5Z"/></svg>',
    crown: svg('<path d="M3 8l4.5 3.5L12 5l4.5 6.5L21 8l-1.8 10H4.8L3 8Z"/>'),
  };

  const fmtInt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  const fmtTon = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 4 });
  const fmtTick = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const fmt1 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
  const plural = new Intl.PluralRules('ru-RU');
  const dTime = new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  const dTimeSec = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dFull = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const dLong = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
  const dShort = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
  const PREM_WORD = { 3: '3 месяца', 6: '6 месяцев', 12: '1 год' };

  const tsDate = (ts) => new Date(ts * 1000);
  const parseDay = (s) => {
    const [y, m, d] = String(s).split('-').map(Number);
    return new Date(y, (m || 1) - 1, d || 1);
  };
  function pluralOrders(n) {
    const f = plural.select(n);
    const w = f === 'one' ? 'заказ' : f === 'few' ? 'заказа' : 'заказов';
    return `${fmtInt.format(n)} ${w}`;
  }
  const money = (v, cur) => (String(cur || 'TON').toUpperCase() === 'RUB'
    ? `${fmtTon.format(v)} ₽` : `${fmtTon.format(v)} TON`);
  const curUnit = (cur) => (cur === 'RUB' ? '₽' : 'TON');
  const payMethod = (cur) => (String(cur || 'TON').toUpperCase() === 'RUB'
    ? 'DonationAlerts (рубли)' : 'Crypto Bot (TON)');

  /* ======================================================================
     Состояние
     ====================================================================== */
  const TOKEN_KEY = 'ahegaostars_panel_token';
  const VIEW_META = {
    overview: { title: 'Обзор', sub: 'Продажи, заказы и покупатели' },
    orders: { title: 'Заказы', sub: 'Все счета, оплаты и выдачи' },
    users: { title: 'Пользователи', sub: 'Покупатели и их заказы' },
    prices: { title: 'Цены', sub: 'Пакеты звёзд и Premium — те же, что в боте' },
  };

  const state = {
    token: '',
    adminId: null,
    view: 'overview',
    overview: null,
    overviewLoading: false,
    chartDays: 14,
    overviewCurrency: 'TON',
    orders: { status: 'all', q: '', page: 1, data: null, seq: 0 },
    users: { q: '', page: 1, data: null, seq: 0 },
    ordersById: {},
    prices: {
      cur: 'TON',
      data: {
        TON: { original: null, draft: null, loaded: false },
        RUB: { original: null, draft: null, loaded: false },
      },
      loading: false, saving: false,
    },
    da: null,
    waitingCount: 0,
    lastUpdated: null,
    refreshTimer: 0,
    animView: null,
    sig: { status: '', top: '', recent: '' },
  };

  /* ---------- токен ---------- */
  function getStoredToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function storeToken(t) {
    try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* приватный режим */ }
  }
  function captureTokenFromHash() {
    const m = location.hash.match(/[#&]t=([^&]+)/);
    if (!m) return;
    storeToken(decodeURIComponent(m[1]));
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  /* ---------- API ---------- */
  async function api(path, { token = state.token, ...options } = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (token) headers.Authorization = 'Bearer ' + token;
    const opts = { ...options, headers };
    if (opts.body && typeof opts.body !== 'string') {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(opts.body);
    }
    let res;
    try {
      res = await fetch('/api/admin' + path, opts);
    } catch (e) {
      throw new Error('Нет связи с сервером. Проверь интернет и попробуй ещё раз.');
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (res.status === 401) {
      const err = new Error('Доступ истёк. Отправь /panel в боте, чтобы получить новую ссылку.');
      err.unauthorized = true;
      throw err;
    }
    if (!res.ok) {
      const err = new Error((data && data.error) || `Ошибка сервера (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  /* ======================================================================
     Тосты
     ====================================================================== */
  function toast(message, type = 'info') {
    const box = $('#toasts');
    if (!box) return;
    const icon = type === 'success' ? I.check : type === 'error' ? I.warning : I.info;
    const el = document.createElement('div');
    el.className = `toast toast-${type}`;
    el.innerHTML = `<span class="toast-icon" aria-hidden="true">${icon}</span><span class="toast-text"></span>`;
    el.querySelector('.toast-text').textContent = message;
    box.appendChild(el);
    while (box.children.length > 3) box.firstElementChild.remove();
    window.setTimeout(() => {
      el.classList.add('is-leaving');
      window.setTimeout(() => el.remove(), 240);
    }, type === 'error' ? 6000 : 4000);
  }

  /* ======================================================================
     Диалоги
     ====================================================================== */
  let confirmResolver = null;

  // плавное закрытие любого диалога (анимация 170мс, затем close())
  function closeDialog(dlg) {
    if (!dlg || !dlg.open || dlg.classList.contains('is-closing')) return;
    if (!motionOK() || !dlg.animate) { dlg.classList.remove('is-closing'); dlg.close(); return; }
    dlg.classList.add('is-closing');
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      dlg.classList.remove('is-closing');
      if (dlg.open) dlg.close();
    };
    dlg.addEventListener('animationend', finish, { once: true });
    window.setTimeout(finish, 280); // страховка, если animationend не придёт
  }

  function askConfirm({ title, text, confirmLabel = 'Подтвердить', danger = false }) {
    return new Promise((resolve) => {
      const dlg = $('#confirm-dialog');
      if (!dlg || typeof dlg.showModal !== 'function') { resolve(window.confirm(`${title}\n\n${text}`)); return; }
      if (dlg.open) { dlg.classList.remove('is-closing'); dlg.close(); }
      $('#confirm-title').textContent = title;
      $('#confirm-text').textContent = text;
      const ok = $('#confirm-ok');
      ok.textContent = confirmLabel;
      ok.className = 'btn btn-sm ' + (danger ? 'btn-danger' : 'btn-primary');
      confirmResolver = resolve;
      dlg.showModal();
      ok.focus();
    });
  }
  function settleConfirm(value) {
    if (!confirmResolver) return;
    const resolve = confirmResolver;
    confirmResolver = null;
    const dlg = $('#confirm-dialog');
    if (dlg && dlg.open) closeDialog(dlg);
    resolve(value);
  }

  function statusInfo(o) {
    if (o.status === 'done') return { label: 'Выдан', cls: 'badge-green' };
    if (o.status === 'paid') return { label: 'Оплачен · ждёт выдачи', cls: 'badge-blue' };
    if (o.expired) return { label: 'Не оплачен', cls: 'badge-muted' };
    return { label: 'Ждёт оплаты', cls: 'badge-amber' };
  }

  function orderById(iid) {
    return state.ordersById[iid]
      || (state.orders.data && state.orders.data.items.find((x) => x.invoice_id === iid))
      || (state.overview && state.overview.recent.find((x) => x.invoice_id === iid))
      || null;
  }

  function openOrderDialog(iid) {
    const dialog = $('#order-dialog');
    const o = orderById(iid);
    if (!o || !dialog) return;
    const st = statusInfo(o);
    $('#order-dialog-title').textContent = `Заказ #${o.invoice_id}`;
    $('#order-dialog-desc').innerHTML = `<span class="badge ${st.cls}"><span class="badge-dot" aria-hidden="true"></span>${esc(st.label)}</span>`;

    const item = (label, valueHtml, wide = false) => `<div class="dl-item${wide ? ' is-wide' : ''}"><span class="dl-label">${esc(label)}</span><span class="dl-value">${valueHtml}</span></div>`;
    const copyLine = (label, value) => `<div class="dl-item"><span class="dl-label">${esc(label)}</span><span class="dl-copy-line"><span class="dl-value mono">${esc(value)}</span><button type="button" class="dl-copy" data-action="copy" data-copy="${esc(value)}" aria-label="Скопировать ${esc(label)}">${I.copy}Скопировать</button></span></div>`;

    $('#order-dialog-body').innerHTML = `<div class="dl-grid">
      ${item('Товар', esc(o.item))}
      ${item('Сумма', esc(money(o.price, o.currency)))}
      ${item('Способ оплаты', esc(payMethod(o.currency)))}
      ${item('Оплата', esc(o.currency === 'RUB'
        ? (o.donation_id ? `Донат DonationAlerts #${o.donation_id}` : 'Ждём донат DonationAlerts')
        : 'Счёт Crypto Pay'))}
      ${copyLine('Получатель', o.target)}
      ${copyLine('Номер заказа', o.invoice_id)}
      ${item('Покупатель', esc(o.uname || '—'), true)}
      ${item('ID покупателя', esc(o.user_id))}
      ${item('Создан', esc(dFull.format(tsDate(o.created))))}
      ${item('Оплачен', o.paid_at ? esc(dFull.format(tsDate(o.paid_at))) : '—')}
      ${item('Выдан', o.done_at ? esc(dFull.format(tsDate(o.done_at))) : '—')}
    </div>`;

    $('#order-dialog-actions').innerHTML = o.status === 'paid'
      ? `<button type="button" class="btn btn-ghost btn-sm" data-close-dialog>Закрыть</button>
         <button type="button" class="btn btn-primary btn-sm" data-action="done" data-id="${esc(o.invoice_id)}">Отметить выданным <span class="spinner btn-spinner" aria-hidden="true"></span></button>`
      : `<button type="button" class="btn btn-secondary btn-sm" data-close-dialog>Закрыть</button>`;

    // поля внутри окна появляются каскадом
    $$('#order-dialog-body .dl-item').forEach((el, i) => {
      el.classList.add('dl-in');
      el.style.setProperty('--di', String(Math.min(i, 8)));
    });

    if (typeof dialog.showModal === 'function') dialog.showModal();
  }

  function copyText(text) {
    if (!text) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => toast('Скопировано в буфер обмена', 'success'))
        .catch(() => toast('Не удалось скопировать — выдели текст вручную', 'error'));
    } else {
      toast('Браузер не даёт доступ к буферу — выдели текст вручную', 'info');
    }
  }

  /* ======================================================================
     Навигация и URL
     ====================================================================== */
  function readUrl() {
    const p = new URLSearchParams(location.search);
    let view = p.get('view');
    if (!VIEW_META[view]) view = 'overview';
    state.view = view;
    if (view === 'orders') {
      const st = p.get('status');
      state.orders.status = ['all', 'new', 'paid', 'done'].includes(st) ? st : 'all';
      state.orders.q = (p.get('q') || '').slice(0, 80);
      state.orders.page = Math.max(1, parseInt(p.get('page') || '1', 10) || 1);
    } else if (view === 'users') {
      state.users.q = (p.get('q') || '').slice(0, 80);
      state.users.page = Math.max(1, parseInt(p.get('page') || '1', 10) || 1);
    }
  }

  function buildQuery() {
    const p = new URLSearchParams();
    if (state.view !== 'overview') p.set('view', state.view);
    if (state.view === 'orders') {
      if (state.orders.status !== 'all') p.set('status', state.orders.status);
      if (state.orders.q) p.set('q', state.orders.q);
      if (state.orders.page > 1) p.set('page', String(state.orders.page));
    } else if (state.view === 'users') {
      if (state.users.q) p.set('q', state.users.q);
      if (state.users.page > 1) p.set('page', String(state.users.page));
    }
    const s = p.toString();
    return s ? '?' + s : '';
  }

  function syncUrl(push) {
    const url = location.pathname + buildQuery();
    if (push) history.pushState({ view: state.view }, '', url);
    else history.replaceState({ view: state.view }, '', url);
  }

  function goTo(view) {
    if (!VIEW_META[view]) return;
    if (state.view === view) {
      window.scrollTo({ top: 0 });
      return;
    }
    state.view = view;
    syncUrl(true);
    renderCurrentView();
  }

  function moveSideThumb() {
    const nav = $('#side-nav');
    if (!nav) return;
    const links = $$('.side-link', nav);
    const idx = Math.max(0, links.findIndex((a) => a.dataset.nav === state.view));
    nav.style.setProperty('--side-index', String(idx));
  }

  function renderCurrentView() {
    const meta = VIEW_META[state.view] || VIEW_META.overview;
    document.title = `${meta.title} — ahegaostars`;
    $('#page-title').textContent = meta.title;
    $('#page-sub').textContent = meta.sub;
    $$('.side-link[data-nav], .tabbar-link[data-nav]').forEach((a) => {
      if (a.dataset.nav === state.view) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    moveSideThumb();
    ['overview', 'orders', 'users', 'prices'].forEach((v) => {
      const sec = document.getElementById('view-' + v);
      if (sec) sec.hidden = v !== state.view;
    });
    window.scrollTo({ top: 0 });

    // плавное появление раздела при переключении вкладок
    const activeSection = document.getElementById('view-' + state.view);
    if (activeSection && state.animView !== state.view) {
      state.animView = state.view;
      anim(activeSection, [
        { opacity: 0, transform: 'translateY(10px)' },
        { opacity: 1, transform: 'none' },
      ], { duration: 300, easing: EASE_OUT });
    }

    if (state.view === 'overview') {
      if (state.overview) { renderOverview(state.overview); loadOverview({ silent: true }); }
      else loadOverview();
    } else if (state.view === 'orders') {
      syncSearchInput('#orders-search', '#orders-search-clear', state.orders.q);
      if (state.orders.data) { renderOrders(); loadOrders({ silent: true }); }
      else loadOrders();
    } else if (state.view === 'users') {
      syncSearchInput('#users-search', '#users-search-clear', state.users.q);
      if (state.users.data) { renderUsers(); loadUsers({ silent: true }); }
      else loadUsers();
    } else if (state.view === 'prices') {
      selectPriceCurrency(state.prices.cur);
      loadPrices();
    }
  }

  function updateUpdatedAt() {
    const el = $('#updated-at');
    if (el) el.textContent = state.lastUpdated ? `Обновлено в ${dTimeSec.format(state.lastUpdated)}` : '';
  }

  /* ======================================================================
     Обзор + график
     ====================================================================== */
  function renderOverviewSkeleton() {
    $('#kpi-grid').innerHTML = Array.from({ length: 4 }, () => '<div class="kpi-card" aria-hidden="true"><span class="skeleton" style="width:42%;height:13px"></span><span class="skeleton" style="width:64%;height:30px;margin-top:6px"></span><span class="skeleton" style="width:82%;height:13px;margin-top:4px"></span></div>').join('');
    $('#status-panel').innerHTML = '<h2 class="panel-title">Статусы заказов</h2><div style="margin-top:16px" aria-hidden="true"><span class="skeleton" style="width:100%;height:12px;border-radius:999px"></span><div style="display:flex;flex-direction:column;gap:12px;margin-top:18px"><span class="skeleton" style="width:72%;height:14px"></span><span class="skeleton" style="width:56%;height:14px"></span><span class="skeleton" style="width:64%;height:14px"></span></div></div>';
    $('#top-panel').innerHTML = '<h2 class="panel-title">Топ товаров</h2><div style="display:flex;flex-direction:column;gap:16px;margin-top:16px" aria-hidden="true"><span class="skeleton" style="width:100%;height:28px"></span><span class="skeleton" style="width:86%;height:28px"></span><span class="skeleton" style="width:72%;height:28px"></span></div>';
    const row = '<div class="table-skeleton-row"><span class="skeleton" style="width:78px;height:16px"></span><span class="skeleton" style="flex:1;height:16px"></span><span class="skeleton" style="width:96px;height:16px"></span><span class="skeleton" style="width:76px;height:16px"></span></div>';
    $('#recent-orders').innerHTML = `<div class="table-skeleton" aria-hidden="true">${row.repeat(4)}</div>`;
    const wrap = $('#chart-wrap');
    if (wrap) wrap.innerHTML = `<div style="position:absolute;inset:18px 10px 30px 50px;display:flex;align-items:flex-end;gap:6px" aria-hidden="true">${[34, 48, 28, 60, 44, 68, 52, 76, 40, 62, 50, 70, 58, 84].map((h) => `<span class="skeleton" style="flex:1;height:${h}%"></span>`).join('')}</div>`;
  }

  function renderOverviewError(message) {
    state.sig.status = '';
    state.sig.top = '';
    state.sig.recent = '';
    chart.sig = null;
    $('#kpi-grid').innerHTML = `<div style="grid-column: 1 / -1">${errorState(message, 'retry-overview')}</div>`;
    $('#status-panel').innerHTML = '<h2 class="panel-title">Статусы заказов</h2>';
    $('#top-panel').innerHTML = '<h2 class="panel-title">Топ товаров</h2>';
    $('#recent-orders').innerHTML = '';
    const wrap = $('#chart-wrap');
    if (wrap) wrap.innerHTML = '';
  }

  function niceMax(v) {
    if (!(v > 0)) return 1;
    const base = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / base;
    const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return step * base;
  }

  function smoothPath(pts, minY, maxY) {
    if (!pts.length) return '';
    if (pts.length === 1) return `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    const cl = (v) => Math.min(Math.max(v, minY), maxY);
    let d = `M ${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6;
      const c1y = cl(p1[1] + (p2[1] - p0[1]) / 6);
      const c2x = p2[0] - (p3[0] - p1[0]) / 6;
      const c2y = cl(p2[1] - (p3[1] - p1[1]) / 6);
      d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  }

  const chart = { hover: -1, layout: null, sig: null };

  function renderChart() {
    const wrap = $('#chart-wrap');
    const data = state.overview && state.overview.series;
    if (!wrap || !data || !wrap.clientWidth) return;
    const series = data.slice(-state.chartDays);
    const n = series.length;
    if (!n) return;
    const cur = state.overviewCurrency || 'TON';
    const field = cur === 'RUB' ? 'revenue_rub' : 'revenue';
    const legend = $('#chart-legend-text');
    if (legend) legend.textContent = `Выручка по оплаченным и выданным заказам, ${curUnit(cur)}`;
    const width = Math.max(300, Math.floor(wrap.clientWidth));
    const height = Math.max(240, Math.floor(wrap.clientHeight || 268));
    // не перерисовываем график, если данные и размер не изменились (автообновление не дёргает анимацию)
    const dataSig = `${state.chartDays}|${cur}|${series.map((d) => `${d.revenue}:${d.revenue_rub}:${d.count}`).join(',')}`;
    const fullSig = `${dataSig}|${width}x${height}`;
    if (chart.sig === fullSig) return;
    const dataChanged = chart.sig === null || !chart.sig.startsWith(dataSig + '|');
    chart.sig = fullSig;
    const pad = { l: 48, r: 14, t: 16, b: 30 };
    const plotW = Math.max(20, width - pad.l - pad.r);
    const plotH = Math.max(20, height - pad.t - pad.b);
    const values = series.map((d) => Number(d[field]) || 0);
    const top = niceMax(Math.max(0, ...values));
    const X = (i) => pad.l + (n <= 1 ? plotW / 2 : (i / (n - 1)) * plotW);
    const Y = (v) => pad.t + plotH - (v / top) * plotH;
    const pts = values.map((v, i) => [X(i), Y(v)]);
    const line = smoothPath(pts, pad.t, pad.t + plotH);
    const baseY = (pad.t + plotH).toFixed(1);
    const area = `${line} L ${X(n - 1).toFixed(1)} ${baseY} L ${X(0).toFixed(1)} ${baseY} Z`;

    let grid = '';
    for (let k = 0; k <= 4; k++) {
      const val = top * (k / 4);
      const gy = Y(val);
      grid += `<line x1="${pad.l}" x2="${width - pad.r}" y1="${gy.toFixed(1)}" y2="${gy.toFixed(1)}" stroke="rgba(255,232,205,${k === 0 ? 0.16 : 0.07})" stroke-width="1"/>`;
      grid += `<text x="${pad.l - 10}" y="${(gy + 4).toFixed(1)}" text-anchor="end" fill="#a08b77" font-size="11.5" font-family="Onest, system-ui, sans-serif">${esc(fmtTick.format(val))}</text>`;
    }
    const labelCount = width < 480 ? 3 : 5;
    const seen = new Set();
    let xlabels = '';
    for (let k = 0; k < labelCount; k++) {
      const i = Math.round((k / (labelCount - 1)) * (n - 1));
      if (seen.has(i)) continue;
      seen.add(i);
      const dt = parseDay(series[i].date);
      const anchor = i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle';
      xlabels += `<text x="${X(i).toFixed(1)}" y="${height - 8}" text-anchor="${anchor}" fill="#a08b77" font-size="11.5" font-family="Onest, system-ui, sans-serif">${esc(dShort.format(dt).replace('.', ''))}</text>`;
    }

    const total = values.reduce((a, b) => a + b, 0);
    wrap.setAttribute('aria-label', `График выручки (${curUnit(cur)}) за ${state.chartDays} дней: всего ${fmtTon.format(total)} ${curUnit(cur)}, лучший день — ${fmtTon.format(Math.max(0, ...values))} ${curUnit(cur)}. Стрелки влево и вправо показывают значения по дням.`);
    wrap.innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="rev-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffa63e" stop-opacity="0.36"/><stop offset="1" stop-color="#ffa63e" stop-opacity="0"/></linearGradient>
        <linearGradient id="rev-stroke" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffd27a"/><stop offset="1" stop-color="#ff8a2a"/></linearGradient>
      </defs>
      ${grid}${xlabels}
      <path class="rev-area" d="${area}" fill="url(#rev-fill)"/>
      <path class="rev-line" d="${line}" fill="none" stroke="url(#rev-stroke)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <line id="chart-cross" x1="0" x2="0" y1="${pad.t}" y2="${pad.t + plotH}" stroke="rgba(255,232,205,0.3)" stroke-width="1" stroke-dasharray="3 4" opacity="0"/>
      <circle id="chart-glow" r="15" cx="0" cy="0" fill="rgba(255,157,60,0.2)" opacity="0"/>
      <circle id="chart-dot" r="5.5" cx="0" cy="0" fill="#ffb347" stroke="#1c0e02" stroke-width="3" opacity="0"/>
    </svg>
    <div class="chart-tooltip" id="chart-tooltip" aria-hidden="true"></div>`;

    // линия выручки «рисуется» слева направо, заливка проявляется чуть позже
    if (dataChanged) {
      const lineEl = wrap.querySelector('.rev-line');
      const areaEl = wrap.querySelector('.rev-area');
      if (lineEl && lineEl.getTotalLength) {
        const len = lineEl.getTotalLength();
        anim(lineEl, [
          { strokeDasharray: `${len} ${len}`, strokeDashoffset: len },
          { strokeDasharray: `${len} ${len}`, strokeDashoffset: 0 },
        ], { duration: 850, easing: EASE_OUT });
      }
      anim(areaEl, [{ opacity: 0 }, { opacity: 1 }], { duration: 480, delay: 230, easing: 'ease-out', fill: 'backwards' });
    }

    chart.layout = { wrap, series, X, Y, pad, plotW, plotH, width, height, cur, field, tip: $('#chart-tooltip', wrap) };
    if (chart.hover >= n) chart.hover = n - 1;
    if (chart.hover >= 0) {
      // после перерисовки DOM точка и тултип пересозданы — возвращаем их в актуальное состояние
      const keep = chart.hover;
      drawChartHover(null);
      drawChartHover(keep);
    }
  }

  function drawChartHover(index) {
    const L = chart.layout;
    if (!L) return;
    const svg = L.wrap.querySelector('svg');
    if (!svg) return;
    const cross = svg.querySelector('#chart-cross');
    const dot = svg.querySelector('#chart-dot');
    const glow = svg.querySelector('#chart-glow');
    const tip = L.tip;
    if (index == null || index < 0 || index >= L.series.length) {
      chart.hover = -1;
      [cross, dot, glow].forEach((el) => { if (el) el.setAttribute('opacity', '0'); });
      tip.classList.remove('is-visible');
      return;
    }
    chart.hover = index;
    const pt = L.series[index];
    const val = Number(pt[L.field || 'revenue']) || 0;
    const x = L.X(index);
    const y = L.Y(val);
    // позиционируем через transform — точка и перекрестие плавно скользят между днями (CSS transition)
    cross.style.transform = `translateX(${x.toFixed(1)}px)`;
    const dotTransform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    dot.style.transform = dotTransform;
    glow.style.transform = dotTransform;
    cross.setAttribute('opacity', '1');
    dot.setAttribute('opacity', '1');
    glow.setAttribute('opacity', '1');
    tip.innerHTML = `<div class="ct-date">${esc(dLong.format(parseDay(pt.date)))}</div>
      <div class="ct-value">${esc(money(val, L.cur || 'TON'))}</div>
      <div class="ct-count">${esc(pluralOrders(pt.count))}</div>`;
    tip.classList.add('is-visible');
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let left = x + 14;
    if (left + tw > L.width - 4) left = x - 14 - tw;
    left = Math.max(4, Math.min(left, L.width - tw - 4));
    const top = Math.max(0, Math.min(y - th / 2, L.height - th - 6));
    tip.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  function onChartPointer(e) {
    const L = chart.layout;
    if (!L) return;
    const svg = L.wrap.querySelector('svg');
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const x = (e.clientX - rect.left) * (L.width / rect.width);
    const ratio = Math.min(1, Math.max(0, (x - L.pad.l) / L.plotW));
    const idx = Math.round(ratio * (L.series.length - 1));
    if (idx !== chart.hover) drawChartHover(idx);
  }

  /* ---------- KPI: карточки создаются один раз, значения плавно «догоняют» новые ---------- */
  const kpiPrev = {};
  const kpiRaf = {};

  function animateKpiValue(key, el, to, digits) {
    const target = Number(to) || 0;
    const format = digits === "int"
      ? (v) => fmtInt.format(Math.round(v))
      : (v) => fmtTon.format(v);
    const hasPrev = Object.prototype.hasOwnProperty.call(kpiPrev, key);
    const from = hasPrev ? kpiPrev[key] : target;
    kpiPrev[key] = target;
    if (kpiRaf[key]) { cancelAnimationFrame(kpiRaf[key]); kpiRaf[key] = 0; }
    if (!motionOK() || !hasPrev || Math.abs(target - from) < 1e-9) {
      el.textContent = format(target);
      return;
    }
    const t0 = performance.now();
    const tick = (now) => {
      const p = Math.max(0, Math.min(1, (now - t0) / 650));
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = format(from + (target - from) * eased);
      if (p < 1) kpiRaf[key] = requestAnimationFrame(tick);
      else { kpiRaf[key] = 0; el.textContent = format(target); }
    };
    kpiRaf[key] = requestAnimationFrame(tick);
  }

  function renderKpis(d) {
    const cur = state.overviewCurrency || "TON";
    const unit = curUnit(cur);
    const T = (d.totals && d.totals[cur]) || {
      revenue_total: 0, revenue_24h: 0, revenue_7d: 0, avg_check: 0, paid_count: 0,
    };
    const tonPaid = (d.totals && d.totals.TON && d.totals.TON.paid_count) || 0;
    const rubPaid = (d.totals && d.totals.RUB && d.totals.RUB.paid_count) || 0;
    const defs = [
      {
        key: `revenue:${cur}`, label: `Выручка всего · ${unit}`, icon: I.wallet, accent: true,
        raw: T.revenue_total, digits: "money", unit,
        sub: `за 24 ч <strong class="${T.revenue_24h > 0 ? "up" : ""}">+${esc(fmtTon.format(T.revenue_24h))} ${esc(unit)}</strong> · за 7 дней +${esc(fmtTon.format(T.revenue_7d))} ${esc(unit)}`,
      },
      {
        key: "paid", label: "Оплачено заказов", icon: I.receipt, raw: d.paid_count, digits: "int",
        sub: `выдано <strong>${fmtInt.format(d.done_count)}</strong> · ждут выдачи <strong>${fmtInt.format(d.waiting_count)}</strong><br>в TON: <strong>${fmtInt.format(tonPaid)}</strong> · в ₽: <strong>${fmtInt.format(rubPaid)}</strong>`,
      },
      {
        key: `avg:${cur}`, label: `Средний чек · ${unit}`, icon: I.trend, raw: T.avg_check, digits: "money", unit,
        sub: `конверсия счетов в оплату <strong>${esc(fmt1.format(d.conversion))}%</strong>`,
      },
      {
        key: "users", label: "Пользователи", icon: I.users, raw: d.users, digits: "int",
        sub: `счетов всего <strong>${fmtInt.format(d.all_orders)}</strong> · не оплачено <strong>${fmtInt.format(d.new_count)}</strong>`,
      },
    ];
    const grid = $("#kpi-grid");
    if (!grid.querySelector(".kpi-card[data-kpi]")) {
      grid.innerHTML = defs.map((k, i) => `<article class="kpi-card${k.accent ? " is-accent" : ""} kpi-in" data-kpi="${esc(k.key)}" style="--i: ${i}">
        <span class="kpi-label">${k.icon}<span data-kpi-label>${esc(k.label)}</span></span>
        <span class="kpi-value"><span data-kpi-val>0</span>${k.unit ? `<small data-kpi-unit>${esc(k.unit)}</small>` : ""}</span>
        <span class="kpi-sub" data-kpi-sub></span>
      </article>`).join("");
    }
    // карточки создаются один раз; при смене валюты обновляем подписи, единицы и цифры
    const cards = $$(".kpi-card[data-kpi]", grid);
    defs.forEach((k, i) => {
      const card = cards[i];
      if (!card) return;
      card.dataset.kpi = k.key;
      const lab = card.querySelector("[data-kpi-label]");
      if (lab && lab.textContent !== k.label) lab.textContent = k.label;
      const unitEl = card.querySelector("[data-kpi-unit]");
      if (k.unit && unitEl && unitEl.textContent !== k.unit) unitEl.textContent = k.unit;
      const sub = card.querySelector("[data-kpi-sub]");
      if (sub.dataset.sig !== k.sub) {
        sub.dataset.sig = k.sub;
        sub.innerHTML = k.sub;
      }
      animateKpiValue(k.key, card.querySelector("[data-kpi-val]"), k.raw, k.digits);
    });
  }

  function renderOverview(d) {
    renderKpis(d);

    const total = d.all_orders || 0;
    const parts = [
      { name: 'Выдано', count: d.done_count, cls: 'seg-done', dot: 'linear-gradient(90deg, #ffc869, #ff9a3c)' },
      { name: 'Оплачено · ждём выдачи', count: d.waiting_count, cls: 'seg-paid', dot: '#86c8ff' },
      { name: 'Ждут оплаты', count: d.new_count, cls: 'seg-new', dot: 'rgba(255, 232, 205, 0.3)' },
    ];
    const statusSig = JSON.stringify([d.done_count, d.waiting_count, d.new_count, total]);
    if (state.sig.status !== statusSig) {
      state.sig.status = statusSig;
      const pct = (c) => (total ? `${fmt1.format((c / total) * 100)}%` : '0%');
      $('#status-panel').innerHTML = `<div class="panel-head" style="margin-bottom: 14px"><h2 class="panel-title">Статусы заказов</h2><span class="panel-meta">${esc(pluralOrders(total))}</span></div>` +
        (total
          ? `<div class="status-bar" role="img" aria-label="${esc(parts.map((p) => `${p.name}: ${p.count}`).join(', '))}">${parts.filter((p) => p.count > 0).map((p) => `<span class="status-seg ${p.cls}" style="flex: ${p.count} 1 0"></span>`).join('')}</div>
             <div class="legend">${parts.map((p) => `<div class="legend-row"><span class="legend-dot" style="background: ${p.dot}" aria-hidden="true"></span><span class="legend-name">${esc(p.name)}</span><span class="legend-val">${fmtInt.format(p.count)}<span class="legend-pct">${pct(p.count)}</span></span></div>`).join('')}</div>`
          : '<p class="empty-text" style="padding: 10px 0">Заказов пока нет — статистика появится после первых продаж.</p>');
      // сегменты полосы статусов «наполняются» слева направо
      $$('#status-panel .status-seg').forEach((seg, i) => {
        anim(seg, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
          { duration: 560, delay: 70 + i * 70, easing: EASE_OUT, fill: 'backwards' });
      });
    }

    const curTop = state.overviewCurrency || "TON";
    const unitTop = curUnit(curTop);
    const topItems = (d.top_items || []).filter((t) => (t.currency || "TON") === curTop).slice(0, 6);
    const topSig = curTop + JSON.stringify(topItems);
    if (state.sig.top !== topSig) {
      state.sig.top = topSig;
      const maxRev = Math.max(0, ...topItems.map((t) => t.revenue));
      $('#top-panel').innerHTML = `<div class="panel-head" style="margin-bottom: 14px"><h2 class="panel-title">Топ товаров</h2><span class="panel-meta">по выручке · ${esc(unitTop)}</span></div>` +
        (topItems.length
          ? `<div class="top-list">${topItems.map((t) => `<div class="top-row">
              <div class="top-line"><span class="top-name">${esc(t.item)}</span><span class="top-meta"><strong>${esc(fmtTon.format(t.revenue))} ${esc(unitTop)}</strong> · ${esc(pluralOrders(t.count))}</span></div>
              <div class="top-bar"><div class="top-fill" style="width: ${maxRev > 0 ? Math.max(4, Math.round((t.revenue / maxRev) * 100)) : 0}%"></div></div>
            </div>`).join('')}</div>`
          : `<p class="empty-text" style="padding: 10px 0">Оплаченных заказов в ${esc(unitTop)} пока нет — топ появится после первых продаж.</p>`);
      // полоски топ-товаров выезжают слева
      $$('#top-panel .top-fill').forEach((bar, i) => {
        anim(bar, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
          { duration: 620, delay: 90 + i * 60, easing: EASE_OUT, fill: 'backwards' });
      });
    }

    const recent = d.recent || [];
    const recentSig = JSON.stringify(recent);
    if (state.sig.recent !== recentSig) {
      state.sig.recent = recentSig;
      recent.forEach((it) => { state.ordersById[it.invoice_id] = it; });
      $('#recent-orders').innerHTML = recent.length
        ? ordersTableHtml(recent, true) + ordersCardsHtml(recent, true)
        : emptyState(I.receipt, 'Заказов пока нет', 'Как только кто-то создаст счёт в боте, он появится здесь.');
    }

    updateWaitingBadge(d.waiting_count);
    if (state.view === 'overview') renderChart();
  }

  async function loadOverview({ silent = false } = {}) {
    if (state.overviewLoading) return;
    state.overviewLoading = true;
    if (!silent && !state.overview) renderOverviewSkeleton();
    try {
      const data = await api('/overview');
      state.overview = data;
      state.lastUpdated = new Date();
      updateUpdatedAt();
      renderOverview(data);
    } catch (err) {
      if (err.unauthorized) return handleUnauthorized(err.message);
      if (state.view === 'overview' && !state.overview) renderOverviewError(err.message);
      else if (!silent) toast(err.message, 'error');
    } finally {
      state.overviewLoading = false;
    }
  }

  function updateWaitingBadge(n) {
    const value = Number(n) || 0;
    const changed = value !== state.waitingCount;
    state.waitingCount = value;
    $$('[data-count="waiting"]').forEach((el) => {
      el.textContent = fmtInt.format(value);
      el.hidden = !value;
      // счётчик «ждут выдачи» подпрыгивает, когда появляется новый оплаченный заказ
      if (changed && value > 0) {
        anim(el, [
          { transform: 'scale(1)' },
          { transform: 'scale(1.5)' },
          { transform: 'scale(1)' },
        ], { duration: 520, easing: EASE_OUT });
      }
    });
  }

  /* ======================================================================
     Заказы
     ====================================================================== */
  function emptyState(icon, title, text) {
    return `<div class="empty"><span class="empty-icon" aria-hidden="true">${icon}</span><p class="empty-title">${esc(title)}</p><p class="empty-text">${esc(text)}</p></div>`;
  }
  function errorState(message, retryAction) {
    return `<div class="error-box" role="alert">${I.warning}<span>${esc(message)}</span><button type="button" class="btn btn-secondary btn-sm" data-action="${esc(retryAction)}">Повторить</button></div>`;
  }

  function ordersTableHtml(items, animated = false) {
    return `<div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th scope="col">Заказ</th><th scope="col">Товар</th><th scope="col">Получатель</th><th scope="col">Покупатель</th>
        <th scope="col" class="cell-right">Сумма</th><th scope="col">Статус</th><th scope="col" class="cell-right"><span class="sr-only">Действия</span></th>
      </tr></thead>
      <tbody>${items.map((o, i) => {
        const st = statusInfo(o);
        return `<tr${animated ? ` class="row-in" style="--ri: ${Math.min(i, 12)}"` : ''}>
          <td><span class="cell-main mono">#${esc(o.invoice_id)}</span><span class="cell-sub">${esc(dTime.format(tsDate(o.created)))}</span></td>
          <td><span class="cell-main">${esc(o.item)}</span></td>
          <td><span class="cell-main cell-truncate" title="${esc(o.target)}">${esc(o.target)}</span></td>
          <td><span class="cell-main cell-truncate" title="${esc(o.uname || '')}">${esc(o.uname || '—')}</span><span class="cell-sub">ID ${esc(o.user_id)}</span></td>
          <td class="cell-right"><span class="cell-strong">${esc(money(o.price, o.currency))}</span></td>
          <td><span class="badge ${st.cls}"><span class="badge-dot" aria-hidden="true"></span>${esc(st.label)}</span></td>
          <td><div class="cell-actions">
            ${o.status === 'paid' ? `<button type="button" class="btn btn-primary btn-xs" data-action="done" data-id="${esc(o.invoice_id)}">Выдать <span class="spinner btn-spinner" aria-hidden="true"></span></button>` : ''}
            <button type="button" class="btn btn-ghost btn-xs" data-action="details" data-id="${esc(o.invoice_id)}" aria-label="Детали заказа ${esc(o.invoice_id)}">Детали</button>
          </div></td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>`;
  }

  function ordersCardsHtml(items, animated = false) {
    return `<div class="order-cards">${items.map((o, i) => {
      const st = statusInfo(o);
      return `<article class="order-card${animated ? ' row-in' : ''}"${animated ? ` style="--ri: ${Math.min(i, 10)}"` : ''}>
        <div class="order-card-top">
          <div>
            <div class="order-card-title">${esc(o.item)}</div>
            <div class="order-card-sub mono">#${esc(o.invoice_id)} · ${esc(dTime.format(tsDate(o.created)))}</div>
          </div>
          <span class="badge ${st.cls}"><span class="badge-dot" aria-hidden="true"></span>${esc(st.label)}</span>
        </div>
        <div class="order-card-grid">
          <div><span class="oc-label">Получатель</span><span class="oc-value">${esc(o.target)}</span></div>
          <div><span class="oc-label">Сумма</span><span class="oc-value">${esc(money(o.price, o.currency))}</span></div>
          <div style="grid-column: 1 / -1"><span class="oc-label">Покупатель</span><span class="oc-value">${esc(o.uname || '—')}</span></div>
        </div>
        <div class="order-card-actions">
          ${o.status === 'paid' ? `<button type="button" class="btn btn-primary btn-sm" data-action="done" data-id="${esc(o.invoice_id)}">Выдать <span class="spinner btn-spinner" aria-hidden="true"></span></button>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" data-action="details" data-id="${esc(o.invoice_id)}" aria-label="Детали заказа ${esc(o.invoice_id)}">Детали</button>
        </div>
      </article>`;
    }).join('')}</div>`;
  }

  function ordersSkeleton() {
    const row = '<div class="table-skeleton-row"><span class="skeleton" style="width:86px;height:18px"></span><span class="skeleton" style="flex:1;height:18px"></span><span class="skeleton" style="width:120px;height:18px"></span><span class="skeleton" style="width:96px;height:24px;border-radius:999px"></span><span class="skeleton" style="width:64px;height:24px"></span></div>';
    $('#orders-content').innerHTML = `<div class="table-skeleton" aria-hidden="true">${row.repeat(6)}</div>`;
    $('#orders-pagination').hidden = true;
  }

  function renderOrdersError(message) {
    $('#orders-content').innerHTML = `<div style="padding: 18px">${errorState(message, 'retry-orders')}</div>`;
    $('#orders-pagination').hidden = true;
  }

  function renderOrders() {
    const o = state.orders;
    const d = o.data;
    if (!d) return;
    $$('#order-tabs .tab').forEach((tab) => {
      tab.setAttribute('aria-pressed', tab.dataset.status === o.status ? 'true' : 'false');
      const c = tab.querySelector('.tab-count');
      if (c) c.textContent = fmtInt.format(d.counts[tab.dataset.status] ?? 0);
    });
    const content = $('#orders-content');
    if (!d.items.length) {
      const filtered = o.status !== 'all' || o.q;
      content.innerHTML = emptyState(
        o.q ? I.search : I.receipt,
        o.q ? 'Ничего не нашли' : filtered ? 'В этом статусе заказов нет' : 'Заказов пока нет',
        o.q ? 'Проверь запрос или очисти поиск — ищем по покупателю, получателю, товару и номеру счёта.' : 'Как только кто-то создаст счёт в боте, заказ появится здесь.'
      );
      $('#orders-pagination').hidden = true;
      return;
    }
    d.items.forEach((it) => { state.ordersById[it.invoice_id] = it; });
    content.innerHTML = ordersTableHtml(d.items, true) + ordersCardsHtml(d.items, true);
    content.querySelectorAll('.order-cards .order-card').forEach((el, i) => { el.style.setProperty('--ri', String(Math.min(i, 10))); });
    const from = (d.page - 1) * d.limit + 1;
    const to = Math.min(d.total, d.page * d.limit);
    $('#orders-page-info').textContent = `Показано ${fmtInt.format(from)}–${fmtInt.format(to)} из ${fmtInt.format(d.total)}`;
    $('#orders-page-label').textContent = `${d.page} / ${d.pages}`;
    $('#orders-prev').disabled = d.page <= 1;
    $('#orders-next').disabled = d.page >= d.pages;
    $('#orders-pagination').hidden = false;
  }

  async function loadOrders({ silent = false } = {}) {
    const o = state.orders;
    const seq = ++o.seq;
    if (!o.data) ordersSkeleton();
    const params = new URLSearchParams({ status: o.status, page: String(o.page) });
    if (o.q) params.set('q', o.q);
    try {
      const data = await api('/orders?' + params.toString());
      if (seq !== o.seq) return;
      o.data = data;
      o.page = data.page;
      state.lastUpdated = new Date();
      updateUpdatedAt();
      updateWaitingBadge(data.counts.paid);
      if (state.view === 'orders') {
        // перерисовываем таблицу только когда данные реально изменились
        const sig = JSON.stringify([data.items, data.counts, data.page, data.pages, data.total, data.limit]);
        if (sig !== o.sig) {
          o.sig = sig;
          renderOrders();
        }
        syncUrl(false);
      }
    } catch (err) {
      if (seq !== o.seq) return;
      if (err.unauthorized) return handleUnauthorized(err.message);
      if (!o.data) { o.data = null; renderOrdersError(err.message); }
      if (!silent) toast(err.message, 'error');
    } finally {
      if (seq === o.seq) o.loading = false;
    }
  }

  function setOrderBusy(iid, busy) {
    $$(`[data-action="done"][data-id="${iid}"]`).forEach((btn) => {
      btn.classList.toggle('is-busy', busy);
      btn.disabled = busy;
    });
  }

  async function deliverOrder(iid) {
    setOrderBusy(iid, true);
    try {
      const res = await api(`/orders/${iid}/done`, { method: 'POST' });
      state.ordersById[iid] = res.order;
      const od = $('#order-dialog');
      if (od && od.open) closeDialog(od);
      toast(`Заказ #${iid} выдан — покупатель получил уведомление`, 'success');
      // обновляем данные с сервера: таблица и обзор перерисуются, только если что-то изменилось
      if (state.orders.data) {
        state.orders.sig = null;
        await loadOrders({ silent: true });
      }
      await loadOverview({ silent: true });
      return true;
    } catch (err) {
      if (err.unauthorized) { handleUnauthorized(err.message); return false; }
      toast(err.message, 'error');
      return false;
    } finally {
      setOrderBusy(iid, false);
    }
  }

  async function confirmAndDeliver(iid) {
    const o = orderById(iid);
    const ok = await askConfirm({
      title: 'Отметить заказ выданным?',
      text: `Заказ #${iid}${o ? ` — ${o.item} для ${o.target}` : ''}. Покупатель сразу получит уведомление в Telegram.`,
      confirmLabel: 'Да, выдать',
    });
    if (!ok) return;
    await deliverOrder(iid);
  }

  /* ======================================================================
     Пользователи
     ====================================================================== */
  function userMoney(u) {
    const parts = [];
    if (u.spent || !u.spent_rub) parts.push(money(u.spent, "TON"));
    if (u.spent_rub) parts.push(money(u.spent_rub, "RUB"));
    return parts.join(" · ");
  }

  function initials(name) {
    const m = /@(\w+)/.exec(name || '');
    const s = m ? m[1] : String(name || '').replace(/ \(.*$/, '');
    return (s.trim()[0] || '?').toUpperCase();
  }

  function usersTableHtml(items) {
    return `<div class="table-scroll"><table class="data-table">
      <thead><tr>
        <th scope="col">Пользователь</th><th scope="col">Имя в Telegram</th>
        <th scope="col" class="cell-right">Заказов</th><th scope="col" class="cell-right">Сумма</th><th scope="col">Последний заказ</th>
      </tr></thead>
      <tbody>${items.map((u, i) => `<tr class="row-in" style="--ri: ${Math.min(i, 12)}">
        <td><div class="user-cell">
          <span class="user-avatar" aria-hidden="true">${esc(initials(u.uname))}</span>
          <div><span class="cell-main mono">ID ${esc(u.id)}</span><span class="cell-sub">с ${esc(u.since || '—')}</span></div>
        </div></td>
        <td><span class="cell-main cell-truncate" title="${esc(u.uname || '')}">${esc(u.uname || '—')}</span></td>
        <td class="cell-right"><span class="cell-strong">${fmtInt.format(u.paid_count)}</span></td>
        <td class="cell-right"><span class="cell-strong">${esc(userMoney(u))}</span></td>
        <td><span class="cell-main">${u.last_order ? esc(dTime.format(tsDate(u.last_order))) : '—'}</span></td>
      </tr>`).join('')}</tbody>
    </table></div>`;
  }

  function userCardsHtml(items) {
    return `<div class="order-cards">${items.map((u, i) => `<article class="order-card row-in" style="--ri: ${Math.min(i, 10)}">
      <div class="order-card-top">
        <div class="user-cell">
          <span class="user-avatar" aria-hidden="true">${esc(initials(u.uname))}</span>
          <div>
            <div class="order-card-title cell-truncate" title="${esc(u.uname || '')}">${esc(u.uname || 'Без имени')}</div>
            <div class="order-card-sub mono">ID ${esc(u.id)} · с ${esc(u.since || '—')}</div>
          </div>
        </div>
      </div>
      <div class="order-card-grid">
        <div><span class="oc-label">Заказов</span><span class="oc-value">${fmtInt.format(u.paid_count)}</span></div>
        <div><span class="oc-label">Сумма</span><span class="oc-value">${esc(userMoney(u))}</span></div>
        <div style="grid-column: 1 / -1"><span class="oc-label">Последний заказ</span><span class="oc-value">${u.last_order ? esc(dTime.format(tsDate(u.last_order))) : '—'}</span></div>
      </div>
    </article>`).join('')}</div>`;
  }

  function renderUsersError(message) {
    $('#users-content').innerHTML = `<div style="padding: 18px">${errorState(message, 'retry-users')}</div>`;
    $('#users-pagination').hidden = true;
  }

  function renderUsers() {
    const u = state.users;
    const d = u.data;
    if (!d) return;
    const content = $('#users-content');
    if (!d.items.length) {
      content.innerHTML = emptyState(u.q ? I.search : I.users, u.q ? 'Никого не нашли' : 'Покупателей пока нет', u.q ? 'Проверь ID или имя и попробуй ещё раз.' : 'Пользователи появятся здесь, как только откроют бота.');
      $('#users-pagination').hidden = true;
      return;
    }
    content.innerHTML = usersTableHtml(d.items) + userCardsHtml(d.items);
    const from = (d.page - 1) * d.limit + 1;
    const to = Math.min(d.total, d.page * d.limit);
    $('#users-page-info').textContent = `Показано ${fmtInt.format(from)}–${fmtInt.format(to)} из ${fmtInt.format(d.total)}`;
    $('#users-page-label').textContent = `${d.page} / ${d.pages}`;
    $('#users-prev').disabled = d.page <= 1;
    $('#users-next').disabled = d.page >= d.pages;
    $('#users-pagination').hidden = false;
  }

  async function loadUsers({ silent = false } = {}) {
    const u = state.users;
    const seq = ++u.seq;
    if (!u.data) {
      const row = '<div class="table-skeleton-row"><span class="skeleton" style="width:140px;height:18px"></span><span class="skeleton" style="flex:1;height:18px"></span><span class="skeleton" style="width:60px;height:18px"></span><span class="skeleton" style="width:80px;height:18px"></span></div>';
      $('#users-content').innerHTML = `<div class="table-skeleton" aria-hidden="true">${row.repeat(5)}</div>`;
      $('#users-pagination').hidden = true;
    }
    const params = new URLSearchParams({ page: String(u.page) });
    if (u.q) params.set('q', u.q);
    try {
      const data = await api('/users?' + params.toString());
      if (seq !== u.seq) return;
      u.data = data;
      u.page = data.page;
      state.lastUpdated = new Date();
      updateUpdatedAt();
      if (state.view === 'users') {
        const sig = JSON.stringify([data.items, data.page, data.pages, data.total, data.limit]);
        if (sig !== u.sig) {
          u.sig = sig;
          renderUsers();
        }
        syncUrl(false);
      }
    } catch (err) {
      if (seq !== u.seq) return;
      if (err.unauthorized) return handleUnauthorized(err.message);
      if (!u.data) { renderUsersError(err.message); }
      if (!silent) toast(err.message, 'error');
    }
  }

  /* ======================================================================
     Цены
     ====================================================================== */
  const PRICE_CUR = {
    TON: { unit: "TON", name: "TON · Crypto Bot" },
    RUB: { unit: "₽", name: "Рубли · DonationAlerts" },
  };
  function pState() { return state.prices.data[state.prices.cur]; }

  function clonePrices(p) {
    const one = (arr) => (arr || []).map((x) => ({ pack: String(x.pack), price: String(x.price) }));
    return { stars: one(p.stars), prem: one(p.prem) };
  }
  function parsePrice(v) {
    return Number(String(v).trim().replace(/\s+/g, "").replace(",", "."));
  }
  function priceError(v) {
    const s = String(v == null ? "" : v).trim();
    if (!s) return "Укажите цену";
    const n = parsePrice(s);
    if (!Number.isFinite(n)) return "Цена должна быть числом (например, 0,87 или 199)";
    if (n <= 0) return "Цена должна быть больше 0";
    if (n >= 100000) return "Слишком большая цена";
    return "";
  }
  function normPrices(p) {
    const norm = (arr) => arr.map((it) => ({ pack: String(it.pack).trim(), price: parsePrice(it.price) }));
    return { stars: norm(p.stars), prem: norm(p.prem) };
  }
  function isDirtyFor(cur) {
    const st = state.prices.data[cur];
    if (!st || !st.draft || !st.original) return false;
    const a = normPrices(st.draft), b = normPrices(st.original);
    if (a.stars.length !== b.stars.length || a.prem.length !== b.prem.length) return true;
    for (const kind of ["stars", "prem"]) {
      const mapB = new Map(b[kind].map((x) => [x.pack, x.price]));
      for (const it of a[kind]) {
        if (!mapB.has(it.pack)) return true;
        const pb = mapB.get(it.pack);
        if (!(Math.abs(it.price - pb) < 1e-9)) return true;
      }
    }
    return false;
  }
  function isDirty() { return isDirtyFor("TON") || isDirtyFor("RUB"); }

  function updateSaveBar() {
    const bar = $("#save-bar");
    if (!bar) return;
    const cur = state.prices.cur;
    const dirty = isDirtyFor(cur);
    bar.classList.toggle("is-visible", dirty);
    if ("inert" in bar) bar.inert = !dirty;
    const label = $("#save-bar-label");
    if (label) label.textContent = `Есть несохранённые изменения (${PRICE_CUR[cur].unit})`;
  }

  function priceRowHtml(kind, idx, pack, labelHtml, priceValue, ariaLabel, disableDelete) {
    const eid = `pe-err-${kind}-${idx}`;
    const plain = labelHtml.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    const unit = PRICE_CUR[state.prices.cur].unit;
    return `<div class="pe-row" data-row="${kind}-${idx}">
      <span class="pe-label">${labelHtml}</span>
      <div class="pe-input-wrap">
        <input class="pe-input" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" name="price-${kind}-${esc(pack)}" data-kind="${kind}" data-idx="${idx}" value="${esc(priceValue)}" aria-label="${esc(ariaLabel)}" aria-describedby="${eid}">
        <span class="pe-suffix" aria-hidden="true">${esc(unit)}</span>
      </div>
      <button type="button" class="pe-del" data-action="del-pack" data-kind="${kind}" data-idx="${idx}" aria-label="Удалить пакет ${esc(plain)}"${disableDelete ? " disabled" : ""}>${I.trash}</button>
      <p class="pe-error" id="${eid}">${I.warning}<span></span></p>
    </div>`;
  }

  function renderPricesEditor() {
    const st = pState();
    const d = st.draft;
    if (!d) return;
    const cur = state.prices.cur;
    const curWord = cur === "RUB" ? "₽" : "TON";
    const starsEl = $("#pe-stars"), premEl = $("#pe-prem");

    let bestPack = null, bestPer = Infinity;
    for (const it of d.stars) {
      const pack = Number(it.pack);
      const price = parsePrice(it.price);
      if (pack > 0 && Number.isFinite(price) && price > 0) {
        const per = price / pack;
        if (per < bestPer) { bestPer = per; bestPack = it.pack; }
      }
    }

    starsEl.innerHTML = `<div class="pe-head">
        <span class="pe-head-icon" aria-hidden="true">${I.star}</span>
        <div><h2>Звёзды · ${esc(curWord)}</h2><p>${cur === "RUB"
          ? "Пакеты для оплаты рублями через DonationAlerts."
          : "Пакеты Telegram Stars для оплаты в TON (Crypto Bot)."} Должен остаться хотя бы один.</p></div>
      </div>
      <div class="pe-rows">${d.stars.map((it, idx) => priceRowHtml(
        "stars", idx, String(it.pack),
        `${esc(fmtInt.format(Number(it.pack)))} ⭐${String(it.pack) === bestPack ? "<small>выгоднее всего</small>" : ""}`,
        it.price, `Цена пакета ${it.pack} звёзд в ${curWord}`, d.stars.length <= 1
      )).join("")}</div>
      <form class="pe-add" id="pe-add-star" novalidate>
        <div class="field">
          <label class="field-label" for="new-star-pack">Звёзд в пакете</label>
          <input class="field-input" id="new-star-pack" name="new-star-pack" type="text" inputmode="numeric" autocomplete="off" spellcheck="false" placeholder="Например, 600…">
        </div>
        <div class="field">
          <label class="field-label" for="new-star-price">Цена, ${esc(curWord)}</label>
          <input class="field-input" id="new-star-price" name="new-star-price" type="text" inputmode="decimal" autocomplete="off" spellcheck="false" placeholder="${cur === "RUB" ? "Например, 990…" : "9,5…"}">
        </div>
        <button class="btn btn-secondary btn-sm pe-add-btn" type="submit">${I.plus}Добавить</button>
        <p class="pe-error" id="pe-add-star-error" role="alert">${I.warning}<span></span></p>
      </form>`;

    const missing = ["3", "6", "12"].filter((p) => !d.prem.some((it) => String(it.pack) === p));
    premEl.innerHTML = `<div class="pe-head">
        <span class="pe-head-icon" aria-hidden="true">${I.crown}</span>
        <div><h2>Premium · ${esc(curWord)}</h2><p>Сроки Telegram Premium: 3, 6 или 12 месяцев${cur === "RUB" ? " (оплата рублями)" : ""}.</p></div>
      </div>
      <div class="pe-rows">${d.prem.length ? d.prem.map((it, idx) => priceRowHtml(
        "prem", idx, String(it.pack), esc(PREM_WORD[it.pack] || `${it.pack} мес.`),
        it.price, `Цена Telegram Premium на ${PREM_WORD[it.pack] || it.pack} в ${curWord}`, false
      )).join("") : '<p class="empty-text">Сейчас нет активных пакетов Premium. Добавь хотя бы один срок.</p>'}</div>
      ${missing.length ? `<div class="pe-add-prem">${missing.map((p) => `<button type="button" class="btn btn-secondary btn-sm" data-action="add-prem" data-pack="${p}">${I.plus}${esc(PREM_WORD[p])}</button>`).join("")}</div>` : ""}`;

    updateSaveBar();
  }

  function renderPricesSkeleton() {
    const row = '<div class="pe-row" aria-hidden="true"><span class="skeleton" style="width:64px;height:16px"></span><span class="skeleton" style="height:40px;border-radius:11px"></span><span class="skeleton" style="width:36px;height:36px;border-radius:11px"></span></div>';
    const card = (title) => `<div class="pe-head"><span class="skeleton" style="width:40px;height:40px;border-radius:13px"></span><div style="flex:1"><span class="skeleton" style="width:120px;height:18px"></span><span class="skeleton" style="width:200px;height:13px;margin-top:6px"></span></div></div><div class="pe-rows">${row.repeat(title === "stars" ? 4 : 3)}</div>`;
    $("#pe-stars").innerHTML = card("stars");
    $("#pe-prem").innerHTML = card("prem");
  }

  function validateRow(kind, idx) {
    const d = pState().draft;
    const it = d && d[kind] && d[kind][idx];
    if (!it) return true;
    const err = priceError(it.price);
    const row = document.querySelector(`.pe-row[data-row="${kind}-${idx}"]`);
    if (row) {
      row.classList.toggle("is-invalid", !!err);
      const input = row.querySelector(".pe-input");
      if (input) input.setAttribute("aria-invalid", err ? "true" : "false");
      const errEl = row.querySelector(".pe-error span");
      if (errEl) errEl.textContent = err;
    }
    return !err;
  }

  function setPricesBusy(busy) {
    state.prices.saving = busy;
    const btn = $("#prices-save");
    if (!btn) return;
    btn.classList.toggle("is-busy", busy);
    btn.disabled = busy;
    $("#prices-reset").disabled = busy;
  }

  async function savePrices() {
    const cur = state.prices.cur;
    const st = pState();
    const d = st.draft;
    if (!d || state.prices.saving) return;
    let ok = true;
    let firstBad = null;
    for (const kind of ["stars", "prem"]) {
      d[kind].forEach((it, idx) => {
        if (!validateRow(kind, idx)) {
          ok = false;
          if (!firstBad) firstBad = document.querySelector(`.pe-row[data-row="${kind}-${idx}"] .pe-input`);
        }
      });
    }
    if (!ok) {
      toast("Проверь выделенные поля — в них ошибки", "error");
      $$(".pe-row.is-invalid").forEach((row) => anim(row, [
        { transform: "translateX(0)" }, { transform: "translateX(-4px)" },
        { transform: "translateX(4px)" }, { transform: "translateX(0)" },
      ], { duration: 260, easing: "ease-out" }));
      if (firstBad) firstBad.focus();
      return;
    }
    const payload = {
      currency: cur,
      stars: d.stars.map((it) => ({ pack: String(it.pack), price: parsePrice(it.price) })),
      prem: d.prem.map((it) => ({ pack: String(it.pack), price: parsePrice(it.price) })),
    };
    setPricesBusy(true);
    try {
      const res = await api("/prices", { method: "PUT", body: payload });
      const src = cur === "TON"
        ? { stars: res.prices.stars || [], prem: res.prices.prem || [] }
        : ((res.prices && res.prices.rub) || { stars: [], prem: [] });
      st.original = clonePrices(src);
      st.draft = clonePrices(src);
      renderPricesEditor();
      toast(cur === "RUB"
        ? "Рублёвые цены сохранены — бот уже использует новые значения"
        : "Цены в TON сохранены — бот и сайт уже используют новые значения", "success");
    } catch (err) {
      if (err.unauthorized) return handleUnauthorized(err.message);
      toast(err.message, "error");
    } finally {
      setPricesBusy(false);
      updateSaveBar();
    }
  }

  async function loadPrices(force = false) {
    if (state.prices.loading) return;
    if (state.prices.data.TON.loaded && !force) {
      renderPricesEditor();
      return;
    }
    if (force && isDirty()) {
      toast("Сначала сохрани или отмени изменения", "info");
      return;
    }
    state.prices.loading = true;
    renderPricesSkeleton();
    try {
      const data = await api("/prices");
      const ton = { stars: data.stars || [], prem: data.prem || [] };
      const rub = (data.rub && (data.rub.stars || data.rub.prem)) ? data.rub : { stars: [], prem: [] };
      for (const [cur, src] of [["TON", ton], ["RUB", rub]]) {
        state.prices.data[cur].original = clonePrices(src);
        state.prices.data[cur].draft = clonePrices(src);
        state.prices.data[cur].loaded = true;
      }
      renderPricesEditor();
      if (state.prices.cur === "RUB") loadDaStatus();
    } catch (err) {
      if (err.unauthorized) return handleUnauthorized(err.message);
      $("#pe-stars").innerHTML = `<div style="padding: 4px 0">${errorState(err.message, "retry-prices")}</div>`;
      $("#pe-prem").innerHTML = "";
    } finally {
      state.prices.loading = false;
    }
  }

  /* ---------- DonationAlerts: статус API и ссылка на страницу доната ---------- */
  async function loadDaStatus() {
    try {
      const da = await api("/da");
      state.da = da;
    } catch (err) {
      if (err.unauthorized) return handleUnauthorized(err.message);
      state.da = { configured: false, ok: false, error: err.message };
    }
    renderDaBox();
  }

  function renderDaBox() {
    const box = $("#da-box");
    if (!box) return;
    box.hidden = state.prices.cur !== "RUB";
    const da = state.da;
    if (!da) return;
    box.classList.toggle("is-bad", !da.ok);
    box.classList.toggle("is-warn", !!da.ok && !da.page);
    $("#da-title").textContent = da.ok ? "DonationAlerts API подключён" : "DonationAlerts: API недоступен";
    if (!da.ok) {
      $("#da-text").textContent = (da.error || "Токен не работает") + ". Оплата рублями не будет подтверждаться автоматически, пока API не заработает.";
    } else if (!da.page) {
      $("#da-text").textContent = "API работает, но ссылка на страницу доната не указана — вставь её справа, чтобы покупатели могли платить рублями.";
    } else {
      $("#da-text").textContent = `Страница доната: ${da.page}. Донаты проверяются каждые 12 секунд; покупатель пишет номер заказа в комментарии.`;
    }
    const input = $("#da-url");
    if (input && document.activeElement !== input && da.page) input.value = da.page;
  }

  function selectPriceCurrency(cur) {
    if (!PRICE_CUR[cur]) cur = "TON";
    const changed = state.prices.cur !== cur;
    state.prices.cur = cur;
    const wrap = $("#price-currency");
    if (wrap) {
      $$("button[data-pcur]", wrap).forEach((b, i) => {
        const on = b.dataset.pcur === cur;
        b.setAttribute("aria-pressed", on ? "true" : "false");
        if (on) wrap.style.setProperty("--seg-index", String(i));
      });
    }
    const note = $("#price-currency-note");
    if (note) note.textContent = cur === "RUB"
      ? "Цены в рублях — для оплаты через DonationAlerts"
      : "Цены в TON — для оплаты через Crypto Bot";
    const box = $("#da-box");
    if (box) box.hidden = cur !== "RUB";
    if (cur === "RUB") { loadDaStatus(); renderDaBox(); }
    renderPricesEditor();
    if (changed && state.prices.data[cur].loaded) {
      const editor = $("#view-prices .price-editor");
      anim(editor, [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
        { duration: 280, easing: EASE_OUT });
    }
  }

  async function saveDaUrl(form) {
    const input = $("#da-url", form);
    const btn = $("#da-save", form);
    const url = input.value.trim();
    btn.disabled = true;
    try {
      const res = await api("/da", { method: "PUT", body: { page_url: url } });
      state.da = res.da;
      renderDaBox();
      toast(url ? "Ссылка на страницу доната сохранена" : "Ссылка очищена", "success");
    } catch (err) {
      if (err.unauthorized) return handleUnauthorized(err.message);
      toast(err.message, "error");
      input.focus();
    } finally {
      btn.disabled = false;
    }
  }

  function addStarPack(form) {
    const d = pState().draft;
    if (!d) return;
    const packInput = $("#new-star-pack", form);
    const priceInput = $("#new-star-price", form);
    const errEl = $("#pe-add-star-error", form);
    const fail = (msg, input) => {
      errEl.classList.add("is-visible");
      errEl.querySelector("span").textContent = msg;
      packInput.removeAttribute("aria-invalid");
      priceInput.removeAttribute("aria-invalid");
      input.setAttribute("aria-invalid", "true");
      input.focus();
    };
    const packRaw = packInput.value.trim();
    const packNum = Number(packRaw);
    if (!/^\d+$/.test(packRaw) || !(packNum > 0) || packNum > 1000000) {
      return fail("Количество звёзд — целое число от 1 до 1 000 000", packInput);
    }
    if (d.stars.some((it) => String(it.pack) === String(packNum))) {
      return fail(`Пакет ${fmtInt.format(packNum)} ⭐ уже есть — измени его цену в списке выше`, packInput);
    }
    const perr = priceError(priceInput.value);
    if (perr) return fail(perr, priceInput);

    errEl.classList.remove("is-visible");
    d.stars.push({ pack: String(packNum), price: priceInput.value.trim() });
    d.stars.sort((a, b) => Number(a.pack) - Number(b.pack));
    renderPricesEditor();
    if (window.matchMedia("(pointer: fine)").matches) {
      const fresh = $$("#pe-stars .pe-input").find((inp) => String(pState().draft.stars[Number(inp.dataset.idx)].pack) === String(packNum));
      if (fresh) fresh.focus();
    }
  }

  function addPremPack(pack) {
    const d = pState().draft;
    if (!d || d.prem.some((it) => String(it.pack) === String(pack))) return;
    d.prem.push({ pack: String(pack), price: "" });
    d.prem.sort((a, b) => Number(a.pack) - Number(b.pack));
    renderPricesEditor();
    const target = $$("#pe-prem .pe-row").find((row) => {
      const inp = row.querySelector(".pe-input");
      return inp && pState().draft.prem[Number(inp.dataset.idx)].pack === String(pack);
    });
    if (target) {
      const inp = target.querySelector(".pe-input");
      inp.focus();
      validateRow("prem", Number(inp.dataset.idx));
    }
  }

  async function deletePack(kind, idx) {
    const d = pState().draft;
    const it = d && d[kind] && d[kind][idx];
    if (!it) return;
    if (kind === "stars" && d.stars.length <= 1) return;
    const existing = document.querySelector(`.pe-row[data-row="${kind}-${idx}"]`);
    if (existing && existing.classList.contains("is-leaving")) return;
    const unit = PRICE_CUR[state.prices.cur].unit;
    const label = kind === "stars" ? `${it.pack} ⭐` : `Premium ${PREM_WORD[it.pack] || it.pack}`;
    const ok = await askConfirm({
      title: "Удалить пакет?",
      text: `«${label}» (${unit}) пропадёт из бота после сохранения. Уже созданные заказы не изменятся.`,
      confirmLabel: "Удалить пакет",
      danger: true,
    });
    if (!ok) return;
    const finish = () => { d[kind].splice(idx, 1); renderPricesEditor(); };
    if (existing && existing.animate && motionOK()) {
      existing.classList.add("is-leaving");
      const a = existing.animate(
        [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateX(14px)" }],
        { duration: 180, easing: "ease-out", fill: "forwards" }
      );
      a.onfinish = finish;
    } else {
      finish();
    }
  }

  /* ======================================================================
     Авторизация
     ====================================================================== */
  function showLoginError(text) {
    const box = $('#login-error');
    const input = $('#login-token');
    if (!box) return;
    box.hidden = !text;
    box.querySelector('span').textContent = text || '';
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
  function setLoginBusy(busy) {
    const btn = $('#login-submit');
    btn.classList.toggle('is-busy', busy);
    btn.disabled = busy;
  }
  function showLogin() {
    $('#app-view').hidden = true;
    $('#login-view').hidden = false;
    document.title = 'Вход — ahegaostars';
    clearInterval(state.refreshTimer);
  }
  function handleUnauthorized(message) {
    state.token = '';
    storeToken('');
    showLogin();
    showLoginError(message || 'Доступ истёк. Отправь /panel в боте, чтобы получить новую ссылку.');
  }

  function enterApp() {
    clearLoginError();
    $('#login-view').hidden = true;
    $('#app-view').hidden = false;
    $('#side-user-id').textContent = state.adminId != null ? String(state.adminId) : '—';
    readUrl();
    renderCurrentView();
    clearInterval(state.refreshTimer);
    state.refreshTimer = window.setInterval(autoRefreshTick, 20000);
  }
  function clearLoginError() { showLoginError(''); }

  async function submitLogin() {
    const input = $('#login-token');
    const token = input.value.trim();
    if (!token) {
      showLoginError('Вставь токен из ссылки — бот присылает его командой /panel.');
      input.focus();
      return;
    }
    setLoginBusy(true);
    try {
      const me = await api('/me', { token });
      state.token = token;
      state.adminId = me.admin_id;
      storeToken(token);
      input.value = '';
      enterApp();
    } catch (err) {
      showLoginError(err.unauthorized
        ? 'Токен не подошёл или истёк. Отправь /panel в боте и перейди по новой ссылке.'
        : err.message);
      input.focus();
    } finally {
      setLoginBusy(false);
    }
  }

  async function boot() {
    captureTokenFromHash();
    const stored = getStoredToken();
    if (!stored) { showLogin(); return; }
    state.token = stored;
    $('#login-view').hidden = true;
    try {
      const me = await api('/me');
      state.adminId = me.admin_id;
      enterApp();
    } catch (err) {
      state.token = '';
      if (err.unauthorized) storeToken('');
      showLogin();
      if (err.unauthorized) showLoginError('Ссылка устарела. Отправь /panel в боте, чтобы получить новую.');
      else showLoginError(err.message);
    }
  }

  /* ======================================================================
     Автообновление и ручное обновление
     ====================================================================== */
  function autoRefreshTick() {
    if (!state.token || document.hidden) return;
    const app = $('#app-view');
    if (!app || app.hidden) return;
    if (state.view === 'overview') {
      loadOverview({ silent: true });
    } else if (state.view === 'orders') {
      const ae = document.activeElement;
      if (ae && ae.id === 'orders-search') return;
      loadOrders({ silent: true });
    }
  }

  async function refreshCurrent() {
    const btn = $('#refresh-btn');
    if (!btn || btn.classList.contains('is-spinning')) return;
    btn.classList.add('is-spinning');
    btn.disabled = true;
    try {
      if (state.view === 'overview') await loadOverview({ silent: true });
      else if (state.view === 'orders') await loadOrders({ silent: true });
      else if (state.view === 'users') await loadUsers({ silent: true });
      else if (state.view === 'prices') {
        await loadPrices(true);
        if (state.prices.cur === 'RUB') await loadDaStatus();
      }
    } finally {
      btn.classList.remove('is-spinning');
      btn.disabled = false;
    }
  }

  /* ======================================================================
     Поиск
     ====================================================================== */
  function syncSearchInput(inputSel, clearSel, value) {
    const input = $(inputSel);
    const clear = $(clearSel);
    if (input && input.value !== value) input.value = value;
    if (clear) clear.hidden = !input || !input.value;
  }

  function bindSearch(inputId, clearId, onQuery) {
    const input = $(inputId);
    const clear = $(clearId);
    if (!input) return;
    let timer = 0;
    const fire = () => {
      if (clear) clear.hidden = !input.value;
      onQuery(input.value.trim());
    };
    input.addEventListener('input', () => {
      if (clear) clear.hidden = !input.value;
      clearTimeout(timer);
      timer = setTimeout(fire, 320);
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        clearTimeout(timer);
        fire();
      }
    });
    if (clear) {
      clear.addEventListener('click', () => {
        input.value = '';
        clear.hidden = true;
        clearTimeout(timer);
        fire();
        input.focus();
      });
    }
  }

  /* ======================================================================
     События
     ====================================================================== */
  function bindEvents() {
    // делегированные клики
    document.addEventListener('click', (e) => {
      const nav = e.target.closest('a[data-nav]');
      if (nav && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        goTo(nav.dataset.nav);
        return;
      }
      const closer = e.target.closest('[data-close-dialog]');
      if (closer) {
        const dlg = closer.closest('dialog');
        if (dlg) closeDialog(dlg);
        return;
      }
      const btn = e.target.closest('[data-action]');
      if (!btn || btn.disabled) return;
      const action = btn.dataset.action;
      if (action === 'details') openOrderDialog(Number(btn.dataset.id));
      else if (action === 'done') confirmAndDeliver(Number(btn.dataset.id));
      else if (action === 'copy') copyText(btn.dataset.copy || '');
      else if (action === 'retry-overview') loadOverview();
      else if (action === 'retry-orders') { state.orders.data = null; loadOrders(); }
      else if (action === 'retry-users') { state.users.data = null; loadUsers(); }
      else if (action === 'retry-prices') loadPrices(true);
      else if (action === 'add-prem') addPremPack(btn.dataset.pack);
      else if (action === 'del-pack') deletePack(btn.dataset.kind, Number(btn.dataset.idx));
    });

    // формы
    document.addEventListener('submit', (e) => {
      const form = e.target;
      if (!form || !form.id) return;
      if (form.id === 'login-form') { e.preventDefault(); submitLogin(); }
      else if (form.id === 'pe-add-star') { e.preventDefault(); addStarPack(form); }
      else if (form.id === 'da-form') { e.preventDefault(); saveDaUrl(form); }
    });

    // диалоги: клик по подложке и Esc закрывают плавно, с анимацией
    $$('dialog.dialog').forEach((dlg) => {
      dlg.addEventListener('click', (e) => { if (e.target === dlg) closeDialog(dlg); });
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(dlg); });
    });
    const confirmDlg = $('#confirm-dialog');
    if (confirmDlg) confirmDlg.addEventListener('close', () => settleConfirm(false));
    $('#confirm-ok').addEventListener('click', () => settleConfirm(true));
    $('#confirm-cancel').addEventListener('click', () => settleConfirm(false));

    // выход
    const logout = () => {
      state.token = '';
      state.adminId = null;
      storeToken('');
      showLogin();
    };
    $('#logout-btn').addEventListener('click', logout);
    $('#logout-btn-mobile').addEventListener('click', logout);

    // обновление
    $('#refresh-btn').addEventListener('click', refreshCurrent);

    // график: период
    const daysWrap = $('#chart-days');
    daysWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-days]');
      if (!btn) return;
      const days = Number(btn.dataset.days);
      if (![7, 14, 30].includes(days)) return;
      state.chartDays = days;
      const buttons = $$('button[data-days]', daysWrap);
      buttons.forEach((b, i) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        if (b === btn) daysWrap.style.setProperty('--seg-index', String(i));
      });
      chart.hover = -1;
      if (state.view === 'overview' && state.overview) renderChart();
    });
    // график: наведение и клавиатура
    const wrap = $('#chart-wrap');
    wrap.addEventListener('pointermove', onChartPointer);
    wrap.addEventListener('pointerdown', onChartPointer);
    wrap.addEventListener('pointerleave', () => drawChartHover(null));
    wrap.addEventListener('blur', () => drawChartHover(null));
    wrap.addEventListener('keydown', (e) => {
      const L = chart.layout;
      if (!L) return;
      const n = L.series.length;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const start = chart.hover < 0 ? (e.key === 'ArrowLeft' ? n : 0) : chart.hover;
        const idx = Math.min(n - 1, Math.max(0, start + (e.key === 'ArrowRight' ? 1 : -1)));
        drawChartHover(idx);
      } else if (e.key === 'Escape') {
        drawChartHover(null);
      }
    });
    if ('ResizeObserver' in window) {
      let lastW = 0, lastH = 0, rraf = 0;
      new ResizeObserver(() => {
        if (state.view !== 'overview' || !state.overview) return;
        const w = wrap.clientWidth, h = wrap.clientHeight;
        if (!w || (Math.abs(w - lastW) < 2 && Math.abs(h - lastH) < 2)) return;
        lastW = w;
        lastH = h;
        cancelAnimationFrame(rraf);
        rraf = requestAnimationFrame(() => { if (state.view === 'overview' && state.overview) renderChart(); });
      }).observe(wrap);
    }

    // заказы: табы, поиск, пагинация
    $('#order-tabs').addEventListener('click', (e) => {
      const tab = e.target.closest('button[data-status]');
      if (!tab || !tab.dataset.status) return;
      const st = tab.dataset.status;
      if (state.orders.status === st) return;
      state.orders.status = st;
      state.orders.page = 1;
      syncUrl(false);
      loadOrders();
    });
    bindSearch('#orders-search', '#orders-search-clear', (q) => {
      if (state.orders.q === q && state.orders.page === 1) return;
      state.orders.q = q;
      state.orders.page = 1;
      syncUrl(false);
      loadOrders();
    });
    $('#orders-prev').addEventListener('click', () => {
      if (state.orders.page <= 1) return;
      state.orders.page -= 1;
      syncUrl(false);
      loadOrders({ silent: true });
    });
    $('#orders-next').addEventListener('click', () => {
      const d = state.orders.data;
      if (!d || state.orders.page >= d.pages) return;
      state.orders.page += 1;
      syncUrl(false);
      loadOrders({ silent: true });
    });

    // пользователи: поиск, пагинация
    bindSearch('#users-search', '#users-search-clear', (q) => {
      if (state.users.q === q && state.users.page === 1) return;
      state.users.q = q;
      state.users.page = 1;
      syncUrl(false);
      loadUsers();
    });
    $('#users-prev').addEventListener('click', () => {
      if (state.users.page <= 1) return;
      state.users.page -= 1;
      syncUrl(false);
      loadUsers({ silent: true });
    });
    $('#users-next').addEventListener('click', () => {
      const d = state.users.data;
      if (!d || state.users.page >= d.pages) return;
      state.users.page += 1;
      syncUrl(false);
      loadUsers({ silent: true });
    });

    // цены: ввод, сохранение, отмена
    $('.price-editor').addEventListener('input', (e) => {
      const input = e.target.closest('.pe-input[data-kind]');
      if (!input) return;
      const d = pState().draft;
      if (!d) return;
      const kind = input.dataset.kind;
      const idx = Number(input.dataset.idx);
      if (!d[kind] || !d[kind][idx]) return;
      d[kind][idx].price = input.value;
      validateRow(kind, idx);
      updateSaveBar();
    });
    $('#prices-save').addEventListener('click', savePrices);
    $('#prices-reset').addEventListener('click', () => {
      const st = pState();
      if (!st.original || !isDirtyFor(state.prices.cur)) return;
      st.draft = clonePrices(st.original);
      renderPricesEditor();
      toast('Изменения отменены', 'info');
    });

    // переключатель валюты цен: TON (Crypto Bot) / ₽ (DonationAlerts)
    const priceCurWrap = $('#price-currency');
    if (priceCurWrap) priceCurWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-pcur]');
      if (btn && btn.dataset.pcur !== state.prices.cur) selectPriceCurrency(btn.dataset.pcur);
    });

    // переключатель валюты графика и KPI в обзоре
    const chartCurWrap = $('#chart-cur');
    if (chartCurWrap) chartCurWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-cur]');
      if (!btn) return;
      const cur = btn.dataset.cur;
      if (!['TON', 'RUB'].includes(cur) || state.overviewCurrency === cur) return;
      state.overviewCurrency = cur;
      $$('button[data-cur]', chartCurWrap).forEach((b) => {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        if (b === btn) chartCurWrap.style.setProperty('--seg-index', b.dataset.cur === 'RUB' ? '1' : '0');
      });
      if (state.overview) renderOverview(state.overview);
    });

    // предупреждение о несохранённых ценах
    window.addEventListener('beforeunload', (e) => {
      if (!isDirty()) return;
      e.preventDefault();
      e.returnValue = '';
    });

    window.addEventListener('popstate', () => {
      if (!state.token) return;
      readUrl();
      renderCurrentView();
    });
  }

  /* ======================================================================
     Старт
     ====================================================================== */
  bindEvents();
  boot();
})();
