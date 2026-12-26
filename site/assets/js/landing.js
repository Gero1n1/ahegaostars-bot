/* Лендинг: shader-градиент в hero, появление секций, живой прайс из API. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

  /* ---------- шапка, прогресс прокрутки, кнопка «наверх» ---------- */
  const header = $('#site-header');
  const progressEl = $('#scroll-progress');
  const toTopBtn = $('#to-top');
  let toTopVisible = false;
  let scrollTick = false;

  function onScroll() {
    if (scrollTick) return;
    scrollTick = true;
    requestAnimationFrame(() => {
      const y = window.scrollY || 0;
      header.classList.toggle('is-scrolled', y > 12);
      if (progressEl) {
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        progressEl.style.transform = `scaleX(${Math.min(1, Math.max(0, y / max)).toFixed(4)})`;
      }
      if (toTopBtn) {
        const show = y > 640;
        if (show !== toTopVisible) {
          toTopVisible = show;
          toTopBtn.classList.toggle('is-visible', show);
          toTopBtn.toggleAttribute('inert', !show);
          toTopBtn.setAttribute('aria-hidden', show ? 'false' : 'true');
          toTopBtn.tabIndex = show ? 0 : -1;
        }
      }
      scrollTick = false;
    });
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  onScroll();

  if (toTopBtn) {
    toTopBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      // после прокрутки кнопка скрывается — переводим фокус на логотип, чтобы он не потерялся
      const brand = $('.site-header .brand');
      if (brand) brand.focus({ preventScroll: true });
    });
  }

  /* ---------- появление секций при скролле ---------- */
  $$('.feature-card').forEach((el) => el.classList.add('spotlight'));
  // каскад для карточек в сетках: каждая следующая появляется чуть позже
  ['.steps', '.features-grid'].forEach((sel) => {
    const grid = $(sel);
    if (!grid) return;
    $$(':scope > .reveal', grid).forEach((el, i) => {
      el.style.setProperty('--reveal-delay', `${Math.min(i, 7) * 65}ms`);
    });
  });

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

  /* ---------- бегущая строка: пауза/запуск + остановка вне экрана ---------- */
  const ticker = $('#ticker');
  const tickerToggle = $('#ticker-toggle');
  if (ticker && tickerToggle) {
    tickerToggle.addEventListener('click', () => {
      const paused = ticker.classList.toggle('is-paused');
      tickerToggle.setAttribute('aria-pressed', paused ? 'true' : 'false');
      tickerToggle.setAttribute('aria-label', paused ? 'Запустить бегущую строку' : 'Остановить бегущую строку');
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        ticker.classList.toggle('is-offscreen', !entries[0].isIntersecting);
      }, { threshold: 0.01 }).observe(ticker);
    }
  }

  /* ---------- FAQ: плавное раскрытие и сворачивание ---------- */
  const faqList = $('#faq-list');
  if (faqList) {
    const triggers = $$('.faq-trigger', faqList);
    const toggleFaq = (btn, force) => {
      const item = btn.closest('.faq-item');
      const open = typeof force === 'boolean' ? force : !item.classList.contains('is-open');
      item.classList.toggle('is-open', open);
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    triggers.forEach((btn) => btn.addEventListener('click', () => toggleFaq(btn)));
    // стрелки ↑/↓, Home/End — переключение между вопросами
    faqList.addEventListener('keydown', (e) => {
      const i = triggers.indexOf(document.activeElement);
      if (i < 0) return;
      let next = -1;
      if (e.key === 'ArrowDown') next = (i + 1) % triggers.length;
      else if (e.key === 'ArrowUp') next = (i - 1 + triggers.length) % triggers.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = triggers.length - 1;
      if (next >= 0) { e.preventDefault(); triggers[next].focus(); }
    });
  }

  /* ---------- инерционная прокрутка колесом (плавное «самолистание») ---------- */
  function initSmoothScroll() {
    if (reduceMotion.matches || !finePointer.matches) return;
    const html = document.documentElement;
    let target = window.scrollY;
    let current = window.scrollY;
    let rafId = 0;
    let animating = false;
    let appliedY = -1;

    const maxY = () => Math.max(0, html.scrollHeight - window.innerHeight);
    const clamp = (v) => Math.min(maxY(), Math.max(0, v));

    function jump(y) {
      // временно отключаем CSS smooth, чтобы каждый шаг анимации не сглаживался браузером
      const prev = html.style.scrollBehavior;
      html.style.scrollBehavior = 'auto';
      window.scrollTo(0, y);
      html.style.scrollBehavior = prev;
    }
    function tick() {
      rafId = 0;
      const diff = target - current;
      if (Math.abs(diff) < 0.4) {
        current = target;
        appliedY = current;
        jump(current);
        animating = false;
        return;
      }
      current += diff * 0.11;
      appliedY = current;
      jump(current);
      rafId = requestAnimationFrame(tick);
    }

    window.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.defaultPrevented) return;
      if (e.target && e.target.closest && e.target.closest('dialog')) return;
      e.preventDefault();
      let dy = e.deltaY;
      if (e.deltaMode === 1) dy *= 34;            // строки (Firefox)
      else if (e.deltaMode === 2) dy *= window.innerHeight;
      if (!animating) {
        target = window.scrollY;
        current = window.scrollY;
        animating = true;
      }
      target = clamp(target + dy);
      if (!rafId) rafId = requestAnimationFrame(tick);
    }, { passive: false });

    // листают не колесом (клавиши, скроллбар, якорь, тач) — подхватываем позицию
    window.addEventListener('scroll', () => {
      if (animating && Math.abs(window.scrollY - appliedY) <= 2) return;
      target = window.scrollY;
      current = window.scrollY;
      animating = false;
      appliedY = -1;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
    }, { passive: true });
    window.addEventListener('resize', () => {
      if (!animating) { target = window.scrollY; current = window.scrollY; }
      target = clamp(target);
    }, { passive: true });
  }
  initSmoothScroll();

  /* ---------- подсветка карточек: следует ровно за курсором или пальцем ---------- */
  let litCard = null, litX = 0, litY = 0, litRaf = 0, litClearTimer = 0;

  function applyLight() {
    litRaf = 0;
    const el = document.elementFromPoint(litX, litY);
    const card = el && el.closest ? el.closest('.spotlight') : null;
    if (card) {
      window.clearTimeout(litClearTimer);
      litClearTimer = 0;
      if (litCard && litCard !== card) litCard.classList.remove('is-lit');
      litCard = card;
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${Math.round(litX - rect.left)}px`);
      card.style.setProperty('--my', `${Math.round(litY - rect.top)}px`);
      card.classList.add('is-lit');
    } else if (litCard && !litClearTimer) {
      litCard.classList.remove('is-lit');
      litCard = null;
    }
  }
  function queueLight(x, y) {
    litX = x;
    litY = y;
    if (!litRaf) litRaf = requestAnimationFrame(applyLight);
  }
  function releaseLightSoon(delay) {
    window.clearTimeout(litClearTimer);
    litClearTimer = window.setTimeout(() => {
      litClearTimer = 0;
      if (litCard) litCard.classList.remove('is-lit');
      litCard = null;
    }, delay);
  }

  // мышь / перо
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    queueLight(e.clientX, e.clientY);
  }, { passive: true });
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') queueLight(e.clientX, e.clientY);
  }, { passive: true });
  document.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'pen') releaseLightSoon(260);
  }, { passive: true });
  // палец: ведём по экрану — подсветка едет за пальцем, отпустили — плавно гаснет
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t) { window.clearTimeout(litClearTimer); litClearTimer = 0; queueLight(t.clientX, t.clientY); }
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (t) queueLight(t.clientX, t.clientY);
  }, { passive: true });
  document.addEventListener('touchend', () => releaseLightSoon(340), { passive: true });
  document.addEventListener('touchcancel', () => releaseLightSoon(120), { passive: true });
  document.documentElement.addEventListener('mouseleave', () => releaseLightSoon(80));

  const hero = $('.hero');
  const visual = $('.hero-visual');
  const chatCard = visual && visual.querySelector('.chat-card');
  if (hero && visual && chatCard) {
    const chip1 = visual.querySelector('.float-chip-1');
    const chip2 = visual.querySelector('.float-chip-2');
    let tx = 0, ty = 0, cx = 0, cy = 0, tiltRaf = 0, active = false;

    const applyTilt = () => {
      chatCard.style.transform = `perspective(900px) rotateX(${(-cy * 4).toFixed(2)}deg) rotateY(${(cx * 5.5).toFixed(2)}deg) rotate(1.2deg) translate3d(${(cx * 6).toFixed(1)}px, ${(cy * 4).toFixed(1)}px, 0)`;
      if (chip1) chip1.style.translate = `${(-cx * 8).toFixed(1)}px ${(-cy * 6).toFixed(1)}px`;
      if (chip2) chip2.style.translate = `${(cx * 6).toFixed(1)}px ${(-cy * 5).toFixed(1)}px`;
    };
    const resetTilt = () => {
      chatCard.style.transform = '';
      if (chip1) chip1.style.translate = '';
      if (chip2) chip2.style.translate = '';
    };
    const tiltStep = () => {
      const k = active ? 0.14 : 0.24; // возврат к нейтрали — чуть быстрее
      cx += (tx - cx) * k;
      cy += (ty - cy) * k;
      const near = Math.abs(tx - cx) < 0.003 && Math.abs(ty - cy) < 0.003;
      if (near) { cx = tx; cy = ty; }
      if (near && !active && tx === 0 && ty === 0) {
        tiltRaf = 0;
        resetTilt();
        return;
      }
      applyTilt();
      if (near) { tiltRaf = 0; return; }
      tiltRaf = requestAnimationFrame(tiltStep);
    };
    const kickTilt = () => {
      if (tiltRaf || reduceMotion.matches || !finePointer.matches) return;
      tiltRaf = requestAnimationFrame(tiltStep);
    };

    hero.addEventListener('pointermove', (e) => {
      if (!finePointer.matches || reduceMotion.matches) return;
      const rect = hero.getBoundingClientRect();
      tx = Math.max(-1, Math.min(1, ((e.clientX - rect.left) / rect.width - 0.56) * 2));
      ty = Math.max(-1, Math.min(1, ((e.clientY - rect.top) / rect.height - 0.5) * 2));
      active = true;
      kickTilt();
    }, { passive: true });
    hero.addEventListener('pointerleave', () => {
      if (!active && cx === 0 && cy === 0) return;
      active = false;
      tx = 0;
      ty = 0;
      if (reduceMotion.matches || !finePointer.matches) { cx = 0; cy = 0; tiltRaf = 0; resetTilt(); return; }
      kickTilt();
    });
    const onTiltMotionChange = () => {
      if (reduceMotion.matches) {
        cancelAnimationFrame(tiltRaf);
        tiltRaf = 0; cx = 0; cy = 0; tx = 0; ty = 0; active = false;
        resetTilt();
      }
    };
    if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', onTiltMotionChange);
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

    // Адаптивное качество: градиент мягкий, поэтому рисуем его в уменьшенном разрешении
    // и не чаще 30 к/с. Если устройство не успевает — снижаем разрешение и частоту
    // (анимация остаётся, просто становится легче).
    const QUALITY = [
      { scale: 0.42, fps: 30 },
      { scale: 0.32, fps: 24 },
      { scale: 0.24, fps: 18 },
    ];
    // на устройствах с небольшим числом ядер сразу стартуем с облегчённого качества
    let qLevel = (navigator.hardwareConcurrency || 8) <= 4 ? 1 : 0;
    let frameEma = 33;
    let samples = 0;
    let lastPaint = 0;

    function paint(t) {
      lastTime = t;
      gl.uniform1f(U('uTime'), t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function loop(now) {
      if (!running) return;
      raf = requestAnimationFrame(loop);
      const q = QUALITY[qLevel];
      const minGap = 1000 / q.fps;
      const gap = now - lastPaint;
      if (lastPaint && gap < minGap - 1.5) return;
      if (lastPaint) {
        frameEma = frameEma * 0.8 + gap * 0.2;
        samples += 1;
        if (samples >= 8) {
          samples = 0;
          const budget = Math.max(minGap * 1.5, 46);
          if (frameEma > budget && qLevel < QUALITY.length - 1) {
            qLevel += 1;
            frameEma = 1000 / QUALITY[qLevel].fps;
            resize();
          }
        }
      }
      lastPaint = now;
      paint(5.0 + (now - t0) / 1000);
    }
    function resize() {
      const q = QUALITY[qLevel];
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(2, Math.round(rect.width * q.scale));
      const h = Math.max(2, Math.round(rect.height * q.scale));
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
      lastPaint = 0;
      frameEma = 1000 / QUALITY[qLevel].fps;
      samples = 0;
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
  function animateCards(panel) {
    if (!panel || reduceMotion.matches) return;
    $$('.price-card', panel).forEach((card, i) => {
      if (!card.animate) return;
      card.animate(
        [{ opacity: 0, transform: 'translateY(14px) scale(0.97)' }, { opacity: 1, transform: 'none' }],
        { duration: 420, delay: Math.min(i, 9) * 42, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' }
      );
    });
  }

  function selectTab(index) {
    tabs.forEach((tab, i) => {
      const on = i === index;
      const wasSelected = tab.getAttribute('aria-selected') === 'true';
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
      if (on && !wasSelected) animateCards(panel);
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
    return `<a class="price-card spotlight${best ? ' is-best' : ''}" data-price-key="stars:${esc(it.pack)}" data-price-value="${esc(it.price)}" href="${esc(botUrl)}" target="_blank" rel="noopener" aria-label="${esc(label)}">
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
    return `<a class="price-card price-card-prem spotlight" data-price-key="prem:${esc(it.pack)}" data-price-value="${esc(it.price)}" href="${esc(botUrl)}" target="_blank" rel="noopener" aria-label="${esc(label)}">
      <span class="price-top"><span class="price-amount">${esc(word)}</span></span>
      <span class="price-value">${esc(fmtTon.format(it.price))} <small>TON</small></span>
      <span class="price-sub">≈ ${esc(fmtMonth.format(perMonth))} TON в месяц</span>
      <span class="price-go" aria-hidden="true">${ARROW_UP}</span>
    </a>`;
  }

  /* ---------- счётчики в hero: плавно добегают до нового значения ---------- */
  function animateCount(el, to) {
    const from = Number(el.dataset.value || 0);
    const target = Math.max(0, Number(to) || 0);
    el.dataset.value = String(target);
    if (reduceMotion.matches || from === target || !window.requestAnimationFrame) {
      el.textContent = fmtInt.format(target);
      return;
    }
    const t0 = performance.now();
    const tick = (now) => {
      // rAF-метка кадра может быть чуть раньше t0 — зажимаем прогресс в [0, 1]
      const p = Math.max(0, Math.min(1, (now - t0) / 1000));
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = fmtInt.format(Math.round(from + (target - from) * eased));
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = fmtInt.format(target);
    };
    requestAnimationFrame(tick);
  }

  /* ---------- если цена изменилась после автообновления — мягко подсвечиваем ---------- */
  const lastPrices = new Map();
  function flashPrice(card) {
    if (reduceMotion.matches) return;
    const value = card.querySelector('.price-value');
    if (value && value.animate) {
      value.animate(
        [{ transform: 'scale(1.12)', opacity: 0.55 }, { transform: 'none', opacity: 1 }],
        { duration: 540, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
      );
    }
  }

  function renderSite(data) {
    botUrl = data.bot_url || botUrl;

    const done = Number(data.stats && data.stats.done) || 0;
    const users = Number(data.stats && data.stats.users) || 0;
    $$('[data-stat="done"]').forEach((el) => animateCount(el, done));
    $$('[data-stat="users"]').forEach((el) => animateCount(el, users));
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

    // подсветка карточек, у которых цена изменилась с прошлого обновления
    for (const card of $$('.price-card[data-price-key]')) {
      const key = card.dataset.priceKey;
      const val = card.dataset.priceValue;
      const prev = lastPrices.get(key);
      lastPrices.set(key, val);
      if (prev !== undefined && prev !== val) flashPrice(card);
    }

    // на новые карточки — снежные шапки (winter.js)
    if (window.Winter && window.Winter.decorate) window.Winter.decorate();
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
