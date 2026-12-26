/* Лендинг: shader-градиент в hero, появление секций, живой прайс из API. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- шапка ---------- */
  const header = $('#site-header');
  let headerTick = false;
  function onScroll() {
    if (headerTick) return;
    headerTick = true;
    requestAnimationFrame(() => {
      header.classList.toggle('is-scrolled', window.scrollY > 12);
      headerTick = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* ---------- появление секций при скролле ---------- */
  const revealEls = $$('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        }
      }
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add('is-in'));
  }

  /* ---------- shader-градиент в hero (идея из shadergradient, WebGL без зависимостей) ---------- */
  function initShader() {
    const canvas = $('#hero-shader');
    if (!canvas) return;
    const fallback = () => canvas.classList.add('is-fallback');

    let gl = null;
    try {
      gl = canvas.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' })
        || canvas.getContext('experimental-webgl');
    } catch (e) {
      gl = null;
    }
    if (!gl) { fallback(); return; }

    const VERT = 'attribute vec2 a; varying vec2 vUv; void main(){ vUv = a * 0.5 + 0.5; gl_Position = vec4(a, 0.0, 1.0); }';
    const FRAG = `
      precision highp float;
      varying vec2 vUv;
      uniform float uTime;
      uniform vec2 uRes;
      uniform vec3 uC1, uC2, uC3;
      uniform float uSpeed, uStrength;

      vec3 mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
      vec2 mod289(vec2 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
      vec3 permute(vec3 x){ return mod289(((x * 34.0) + 1.0) * x); }
      float snoise(vec2 v){
        const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
        vec2 i = floor(v + dot(v, C.yy));
        vec2 x0 = v - i + dot(i, C.xx);
        vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
        vec4 x12 = x0.xyxy + C.xxzz;
        x12.xy -= i1;
        i = mod289(i);
        vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
        vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
        m = m * m; m = m * m;
        vec3 x = 2.0 * fract(p * C.www) - 1.0;
        vec3 h = abs(x) - 0.5;
        vec3 ox = floor(x + 0.5);
        vec3 a0 = x - ox;
        m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
        vec3 g;
        g.x = a0.x * x0.x + h.x * x0.y;
        g.yz = a0.yz * x12.xz + h.yz * x12.yw;
        return 130.0 * dot(m, g);
      }

      void main() {
        vec2 p = vec2(vUv.x * uRes.x / max(uRes.y, 1.0), vUv.y);
        float t = uTime * uSpeed;
        float n1 = snoise(p * 1.25 + vec2(t * 0.11, -t * 0.08));
        float n2 = snoise(p * 1.9 + vec2(-t * 0.09, t * 0.12) + n1 * 0.55);
        float n3 = snoise(p * 0.85 + vec2(t * 0.05, t * 0.07) + n2 * 0.45);
        float m1 = smoothstep(-0.55, 0.75, n1 + n2 * 0.45);
        float m2 = smoothstep(-0.45, 0.70, n2 - n3 * 0.35 + 0.15);
        vec3 col = mix(uC1, uC2, m1);
        col = mix(col, uC3, m2 * 0.8);
        float vign = smoothstep(1.25, 0.25, distance(vUv * vec2(1.0, 1.15), vec2(0.74, 0.42)));
        float bottom = smoothstep(0.0, 0.45, vUv.y);
        col *= vign * bottom * uStrength;
        col = mix(col, col * vec3(1.05, 0.92, 0.86), 0.35);
        gl_FragColor = vec4(col, 1.0);
      }`;

    function compile(type, src) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh) || 'shader compile error');
      }
      return sh;
    }

    let prog;
    try {
      prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error('program link error: ' + (gl.getProgramInfoLog(prog) || 'unknown'));
      }
    } catch (e) {
      console.warn('shader gradient:', e);
      fallback();
      return;
    }
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const U = (name) => gl.getUniformLocation(prog, name);
    gl.uniform3f(U('uC1'), 1.0, 0.56, 0.20);
    gl.uniform3f(U('uC2'), 1.0, 0.22, 0.40);
    gl.uniform3f(U('uC3'), 0.40, 0.24, 0.92);
    gl.uniform1f(U('uSpeed'), 0.55);
    gl.uniform1f(U('uStrength'), 0.92);

    const t0 = performance.now();
    let raf = 0;
    let running = false;
    let onScreen = true;
    let lastTime = 5.0;

    function paint(t) {
      lastTime = t;
      gl.uniform1f(U('uTime'), t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function loop(now) {
      if (!running) return;
      paint(5.0 + (now - t0) / 1000);
      raf = requestAnimationFrame(loop);
    }
    function resize() {
      const rect = canvas.getBoundingClientRect();
      // рисуем в половинном разрешении: градиент мягкий, GPU почти не нагружается
      const w = Math.max(2, Math.round(rect.width * 0.5));
      const h = Math.max(2, Math.round(rect.height * 0.5));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(U('uRes'), canvas.width, canvas.height);
      paint(lastTime);
    }
    function start() {
      if (running || !onScreen || document.hidden || reduceMotion.matches) return;
      running = true;
      raf = requestAnimationFrame(loop);
    }
    function stop() {
      running = false;
      cancelAnimationFrame(raf);
      paint(lastTime);
    }

    resize();
    start();

    if ('ResizeObserver' in window) {
      let rraf = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(rraf);
        rraf = requestAnimationFrame(resize);
      }).observe(canvas);
    } else {
      window.addEventListener('resize', resize, { passive: true });
    }
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        onScreen = entries[0].isIntersecting;
        if (onScreen) start(); else stop();
      }, { threshold: 0.02 }).observe(canvas);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop(); else start();
    });
    const onMotionChange = () => { if (reduceMotion.matches) stop(); else start(); };
    if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', onMotionChange);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); stop(); fallback(); });
  }
  initShader();

  /* ---------- форматирование ---------- */
  const fmtInt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
  const fmtTon = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
  const fmtPer = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 3, maximumFractionDigits: 5 });
  const fmtMonth = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtRate = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
  const PREM_MONTHS = { 3: 3, 6: 6, 12: 12 };
  const PREM_WORD = { 3: '3 месяца', 6: '6 месяцев', 12: '1 год' };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  const ARROW_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg>';

  /* ---------- табы «Звёзды / Premium» ---------- */
  const tabsWrap = $('#prices-tabs');
  const tabs = [$('#tab-stars'), $('#tab-prem')];
  function selectTab(index) {
    tabs.forEach((tab, i) => {
      const on = i === index;
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    });
    tabsWrap.style.setProperty('--seg-index', String(index));
  }
  tabs.forEach((tab, i) => {
    if (!tab) return;
    tab.addEventListener('click', () => selectTab(i));
    tab.addEventListener('keydown', (e) => {
      let next = null;
      if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = tabs.length - 1;
      if (next === null) return;
      e.preventDefault();
      selectTab(next);
      tabs[next].focus();
    });
  });

  /* ---------- прайс из API ---------- */
  const starsGrid = $('#stars-grid');
  const premGrid = $('#prem-grid');
  const tonNote = $('#ton-rate');
  const SKELETON = '<div class="price-skeleton" aria-hidden="true"><span class="skeleton" style="width:45%;height:34px"></span><span class="skeleton" style="width:70%;height:22px"></span><span class="skeleton" style="width:55%;height:14px"></span></div>';
  let botUrl = 'https://t.me/ahegaostars_bot';

  function priceError(text) {
    return `<div class="prices-error" role="alert"><span>${esc(text)}</span><button type="button" class="btn btn-secondary btn-sm" data-action="retry-site">Повторить</button></div>`;
  }

  function starsCard(it, best) {
    const packNum = Number(it.pack);
    const per = it.price / packNum;
    const label = `Купить ${fmtInt.format(packNum)} звёзд за ${fmtTon.format(it.price)} TON — откроется бот в Telegram`;
    return `<a class="price-card${best ? ' is-best' : ''}" href="${esc(botUrl)}" target="_blank" rel="noopener" aria-label="${esc(label)}">
      ${best ? '<span class="price-best">Выгоднее всего</span>' : ''}
      <span class="price-top"><span class="price-amount">${esc(fmtInt.format(packNum))}</span><span class="price-unit" aria-hidden="true">⭐</span></span>
      <span class="price-value">${esc(fmtTon.format(it.price))} <small>TON</small></span>
      <span class="price-sub">${esc(fmtPer.format(per))} TON за звезду</span>
      <span class="price-go" aria-hidden="true">${ARROW_UP}</span>
    </a>`;
  }

  function premCard(it) {
    const months = PREM_MONTHS[it.pack] || Number(it.pack);
    const word = PREM_WORD[it.pack] || `${it.pack} мес.`;
    const perMonth = months ? it.price / months : it.price;
    const label = `Купить Telegram Premium на ${word} за ${fmtTon.format(it.price)} TON — откроется бот в Telegram`;
    return `<a class="price-card price-card-prem" href="${esc(botUrl)}" target="_blank" rel="noopener" aria-label="${esc(label)}">
      <span class="price-top"><span class="price-amount">${esc(word)}</span></span>
      <span class="price-value">${esc(fmtTon.format(it.price))} <small>TON</small></span>
      <span class="price-sub">≈ ${esc(fmtMonth.format(perMonth))} TON в месяц</span>
      <span class="price-go" aria-hidden="true">${ARROW_UP}</span>
    </a>`;
  }

  function renderSite(data) {
    botUrl = data.bot_url || botUrl;

    const done = Number(data.stats && data.stats.done) || 0;
    const users = Number(data.stats && data.stats.users) || 0;
    $$('[data-stat="done"]').forEach((el) => { el.textContent = fmtInt.format(done); });
    $$('[data-stat="users"]').forEach((el) => { el.textContent = fmtInt.format(users); });
    $$('[data-support]').forEach((a) => { if (data.support_url) a.href = data.support_url; });

    const ton = data.ton || null;
    if (ton && Number.isFinite(Number(ton.RUB))) {
      const usd = Number(ton.USD);
      tonNote.innerHTML = `1&nbsp;TON ≈ <strong>${esc(fmtRate.format(Number(ton.RUB)))}&nbsp;₽</strong>` +
        (Number.isFinite(usd) && usd > 0 ? ` · $${esc(fmtRate.format(usd))}` : '');
      tonNote.hidden = false;
    } else {
      tonNote.hidden = true;
    }

    const stars = ((data.prices && data.prices.stars) || []).slice().sort((a, b) => Number(a.pack) - Number(b.pack));
    const prem = ((data.prices && data.prices.prem) || []).slice().sort((a, b) => Number(a.pack) - Number(b.pack));

    if (!stars.length) {
      starsGrid.innerHTML = priceError('Пакеты звёзд пока недоступны. Загляни в бота чуть позже.');
    } else {
      let bestPack = null;
      let bestPer = Infinity;
      for (const it of stars) {
        const per = it.price / Number(it.pack);
        if (per < bestPer) { bestPer = per; bestPack = it.pack; }
      }
      starsGrid.innerHTML = stars.map((it) => starsCard(it, it.pack === bestPack)).join('');
    }
    premGrid.innerHTML = prem.length
      ? prem.map(premCard).join('')
      : priceError('Пакеты Premium пока недоступны. Загляни в бота чуть позже.');
  }

  function showSkeletons() {
    starsGrid.innerHTML = SKELETON + SKELETON + SKELETON + SKELETON;
    premGrid.innerHTML = '';
  }

  let siteLoaded = false;
  async function loadSite({ silent = false } = {}) {
    if (!silent && !siteLoaded) showSkeletons();
    try {
      const res = await fetch('/api/public/site', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      renderSite(data);
      siteLoaded = true;
    } catch (err) {
      if (!siteLoaded) {
        starsGrid.innerHTML = priceError('Не удалось загрузить цены. Проверь соединение и попробуй ещё раз.');
        premGrid.innerHTML = '';
      }
    }
  }

  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action="retry-site"]');
    if (btn) {
      showSkeletons();
      loadSite();
    }
  });

  const yearEl = $('#year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  loadSite();
  // цены и статистика подтягиваются, пока вкладка открыта
  window.setInterval(() => {
    if (document.visibilityState === 'visible') loadSite({ silent: true });
  }, 120000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && siteLoaded) loadSite({ silent: true });
  });
})();
