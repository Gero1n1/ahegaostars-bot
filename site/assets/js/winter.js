/* Зимняя атмосфера: гирлянда с лопающимися лампочками, падающий снег и
   снежные шапки на карточках (их можно смахнуть пальцем или курсором).
   Всё на canvas/CSS, без внешних библиотек; уважает prefers-reduced-motion. */
(() => {
  'use strict';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const rand = (a, b) => a + Math.random() * (b - a);

  const CARD_SEL = '.chat-card, .price-card, .step-card, .feature-card, .cta-card';

  /* включено/выключено (кнопка #winter-toggle, выбор запоминается в localStorage) */
  const STORAGE_KEY = 'ahegaostars_winter_off';
  let enabled = true;
  try { enabled = localStorage.getItem(STORAGE_KEY) !== '1'; } catch (e) { enabled = true; }
  if (!enabled) document.documentElement.classList.add('winter-off');

  /* общий приёмник снежинок-«стряхов»: наполняется из wipeCap, рисуется в initSnow */
  const snow = { addBurst: () => {} };

  /* ======================================================================
     Снежные шапки на карточках
     ====================================================================== */
  function decorateCaps() {
    $$(CARD_SEL).forEach((card) => {
      if (card.querySelector(':scope > .snow-cap')) return;
      const cap = document.createElement('span');
      cap.className = 'snow-cap' + (Math.random() < 0.5 ? ' v2' : '');
      cap.setAttribute('aria-hidden', 'true');
      cap.style.setProperty('--sc-left', `${Math.round(rand(8, 22))}px`);
      cap.style.setProperty('--sc-right', `${Math.round(rand(8, 22))}px`);
      cap.style.setProperty('--sc-h', `${Math.round(rand(6, 10))}px`);
      cap.style.setProperty('--sc-delay', `${Math.round(rand(60, 420))}ms`);
      card.appendChild(cap);
      // включаем плавное «выпадение» шапки после вставки в DOM
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (cap.isConnected) cap.classList.add('is-on');
      }));
    });
  }

  function wipeCap(cap) {
    if (cap.classList.contains('is-wiped')) return;
    const card = cap.parentElement;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    cap.classList.add('is-wiped');
    cap.classList.remove('is-on');
    // несколько снежинок «стряхиваются» вниз
    const n = 8 + Math.floor(Math.random() * 4);
    for (let i = 0; i < n; i++) {
      snow.addBurst({
        x: rect.left + 14 + Math.random() * Math.max(10, rect.width - 28),
        y: rect.top + 3 + Math.random() * 5,
        vx: (Math.random() - 0.5) * 80,
        vy: -10 - Math.random() * 50,
        r: 1.1 + Math.random() * 1.8,
        life: 0.7 + Math.random() * 0.5,
      });
    }
    // через некоторое время снег снова выпадет на это место
    window.setTimeout(() => {
      if (!cap.isConnected) return;
      cap.classList.remove('is-wiped');
      requestAnimationFrame(() => { if (cap.isConnected) cap.classList.add('is-on'); });
    }, 55000 + Math.random() * 50000);
  }

  let lastWipeAt = 0;

  function wipeAt(x, y) {
    if (!document.elementsFromPoint) return;
    const els = document.elementsFromPoint(x, y);
    let wiped = false;
    for (const el of els) {
      if (!el.closest) continue;
      const card = el.closest(CARD_SEL);
      if (!card) continue;
      const cap = card.querySelector(':scope > .snow-cap');
      if (!cap || cap.classList.contains('is-wiped')) continue;
      const rect = card.getBoundingClientRect();
      if (y - rect.top <= 30) { wipeCap(cap); wiped = true; }
    }
    if (wiped) lastWipeAt = performance.now();
  }

  // если в этот момент смахивали снег с карточки-ссылки — не даём клику открыть ссылку
  document.addEventListener('click', (e) => {
    if (performance.now() - lastWipeAt > 420) return;
    const card = e.target && e.target.closest ? e.target.closest(CARD_SEL) : null;
    if (card) { e.preventDefault(); e.stopPropagation(); }
  }, { capture: true });

  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') wipeAt(e.clientX, e.clientY);
  }, { passive: true, capture: true });
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && (e.buttons & 1)) wipeAt(e.clientX, e.clientY);
  }, { passive: true, capture: true });
  document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t) wipeAt(t.clientX, t.clientY);
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (t) wipeAt(t.clientX, t.clientY);
  }, { passive: true, capture: true });

  /* ======================================================================
     Падающий снег + снежинки, стряхнутые с панелек
     ====================================================================== */
  function initSnow() {
    const canvas = $('#snow-layer');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let W = 0, H = 0, raf = 0, running = false, lastNow = 0, lastDraw = 0;
    let flakes = [];
    const bursts = [];

    snow.addBurst = (p) => { if (enabled && !reduceMotion.matches) bursts.push(p); };

    function makeFlake(anywhere) {
      const r = rand(1, 2.7);
      return {
        x: rand(0, W || 800),
        y: anywhere ? rand(0, H || 600) : rand(-30, -6),
        r,
        vy: 16 + r * 10 + rand(0, 16),
        vx: rand(-6, 6),
        sway: rand(8, 22),
        swaySpeed: rand(0.5, 1.1),
        phase: rand(0, 6.28),
        a: rand(0.45, 0.95),
      };
    }

    function resize() {
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = W;
      canvas.height = H;
      const target = Math.max(16, Math.min(58, Math.round((W * H) / 27000)));
      while (flakes.length < target) flakes.push(makeFlake(true));
      if (flakes.length > target) flakes.length = target;
      if (!running) draw(performance.now(), 0);
    }

    function draw(now, dt) {
      ctx.clearRect(0, 0, W, H);
      const t = now / 1000;
      ctx.fillStyle = '#ffffff';
      for (const f of flakes) {
        if (dt > 0) {
          f.x += (f.vx + Math.sin(t * f.swaySpeed + f.phase) * f.sway) * dt;
          f.y += f.vy * dt;
          if (f.y > H + 8) Object.assign(f, makeFlake(false));
          if (f.x < -10) f.x = W + 8;
          else if (f.x > W + 10) f.x = -8;
        }
        ctx.globalAlpha = f.a;
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, 6.2832);
        ctx.fill();
      }
      for (let i = bursts.length - 1; i >= 0; i--) {
        const p = bursts[i];
        if (dt > 0) {
          p.vy += 300 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.life -= dt;
          if (p.life <= 0) { bursts.splice(i, 1); continue; }
        }
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life * 1.7));
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, 6.2832);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function frame(now) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (now - lastDraw < 31) return; // ~30 кадров/с: плавно и дёшево для слабых устройств
      const dt = Math.min(0.06, (now - lastNow) / 1000 || 0.016);
      lastNow = now;
      lastDraw = now;
      draw(now, dt);
    }
    function start() {
      if (running || !enabled || document.hidden || reduceMotion.matches) return;
      running = true;
      lastNow = performance.now();
      lastDraw = 0;
      raf = requestAnimationFrame(frame);
    }
    function stop() {
      running = false;
      cancelAnimationFrame(raf);
    }

    resize();
    if (enabled) start();

    let rraf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(rraf);
      rraf = requestAnimationFrame(() => {
        resize();
        if (!running) draw(performance.now(), 0);
      });
    }, { passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop(); else start();
    });
    const onMotion = () => {
      if (reduceMotion.matches) {
        stop();
        bursts.length = 0;
        ctx.clearRect(0, 0, W, H);
      } else {
        start();
      }
    };
    if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', onMotion);

    // палец или зажатый курсор раздвигает снежинки
    function pushFlakes(x, y) {
      for (const f of flakes) {
        const dx = f.x - x;
        const dy = f.y - y;
        const d2 = dx * dx + dy * dy;
        if (d2 > 6400 || d2 < 0.01) continue; // радиус 80px
        const d = Math.sqrt(d2);
        const k = (1 - d / 80) * 8;
        f.x += (dx / d) * k;
        f.y += (dy / d) * k * 0.5;
      }
    }
    document.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      if (t && !reduceMotion.matches) pushFlakes(t.clientX, t.clientY);
    }, { passive: true });
    document.addEventListener('pointermove', (e) => {
      if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && (e.buttons & 1) && !reduceMotion.matches) {
        pushFlakes(e.clientX, e.clientY);
      }
    }, { passive: true });

    if (reduceMotion.matches) { stop(); ctx.clearRect(0, 0, W, H); }
    return { start, stop };
  }

  /* ======================================================================
     Гирлянда: лампочки мерцают, а по клику/тапу лопаются искрами
     ====================================================================== */
  function initGarland() {
    const wrap = $('#garland');
    const canvas = $('#garland-canvas');
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const COLORS = ['#ff5d8f', '#ffb347', '#ffe066', '#5be49b', '#5ad1ff', '#b388ff', '#ff6b5e'];
    const sprites = {};
    let W = 0, H = 0, bulbs = [], sparks = [], raf = 0, running = false, visible = true, lastNow = 0, lastDraw = 0;
    let audio = null;

    function rgba(hex, a) {
      const n = parseInt(hex.slice(1), 16);
      return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
    }
    function sprite(color) {
      if (sprites[color]) return sprites[color];
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, rgba(color, 0.95));
      grad.addColorStop(0.3, rgba(color, 0.5));
      grad.addColorStop(1, rgba(color, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      sprites[color] = c;
      return c;
    }
    function wireY(t) { return 6 + Math.sin(t * Math.PI) * 15 + Math.sin(t * Math.PI * 7) * 2; }
    function bulbPos(b) { return { x: b.x, y: wireY(b.t) + 10 }; }

    function layout() {
      const rect = wrap.getBoundingClientRect();
      W = Math.max(240, Math.round(rect.width));
      H = Math.max(40, Math.round(rect.height));
      canvas.width = W;
      canvas.height = H;
      const count = Math.max(9, Math.min(24, Math.round(W / 66)));
      bulbs = [];
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        bulbs.push({
          x: 26 + t * (W - 52), t,
          color: COLORS[i % COLORS.length],
          phase: Math.random() * 6.28,
          speed: 1.1 + Math.random() * 1.5,
          lit: 1, offUntil: 0,
        });
      }
      sparks = [];
      draw(performance.now());
    }

    function draw(now) {
      ctx.clearRect(0, 0, W, H);
      // провод
      ctx.beginPath();
      for (let x = 0; x <= W; x += 6) {
        const y = wireY(x / W);
        if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(24, 16, 10, 0.95)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 220, 170, 0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();

      const still = reduceMotion.matches;
      for (const b of bulbs) {
        const wy = wireY(b.t);
        const pos = bulbPos(b);
        const target = now >= b.offUntil ? 1 : 0;
        b.lit += (target - b.lit) * 0.22;
        if (still) b.lit = target;
        const twinkle = still ? 0.86 : 0.66 + 0.34 * Math.sin((now / 1000) * b.speed + b.phase);
        const glow = b.lit * twinkle;
        // патрон
        ctx.fillStyle = '#2a1f17';
        ctx.fillRect(b.x - 3.2, wy - 1, 6.4, 5);
        // свечение
        if (glow > 0.03) {
          const s = 44 * (0.82 + 0.3 * glow);
          ctx.globalAlpha = Math.min(1, glow * 1.05);
          ctx.drawImage(sprite(b.color), pos.x - s / 2, pos.y - s / 2, s, s);
          ctx.globalAlpha = 1;
        }
        // лампочка
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, 5.3, 0, 6.2832);
        ctx.fillStyle = b.lit > 0.08
          ? rgba(b.color, 0.45 + 0.55 * Math.min(1, glow + 0.15))
          : 'rgba(86, 68, 55, 0.9)';
        ctx.fill();
        if (glow > 0.25) {
          ctx.beginPath();
          ctx.arc(pos.x - 1.6, pos.y - 1.7, 1.5, 0, 6.2832);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.fill();
        }
      }
      // искры от лопнувших лампочек
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.vy += 260 * p.dt;
        p.x += p.vx * p.dt;
        p.y += p.vy * p.dt;
        p.life -= p.dt;
        if (p.life <= 0) { sparks.splice(i, 1); continue; }
        ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.maxLife));
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * (0.4 + (p.life / p.maxLife) * 0.6), 0, 6.2832);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    function frame(now) {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (now - lastDraw < 31) return;
      const dt = Math.min(0.06, (now - lastNow) / 1000 || 0.016);
      lastNow = now;
      lastDraw = now;
      for (const p of sparks) p.dt = dt;
      draw(now);
    }
    function start() {
      if (running || !enabled || !visible || document.hidden || reduceMotion.matches) return;
      running = true;
      lastNow = performance.now();
      lastDraw = 0;
      raf = requestAnimationFrame(frame);
    }
    function stop() {
      running = false;
      cancelAnimationFrame(raf);
    }

    function playPop() {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!audio) audio = new AC();
        if (audio.state === 'suspended') audio.resume();
        const t = audio.currentTime;
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(480 + Math.random() * 280, t);
        osc.frequency.exponentialRampToValueAtTime(120, t + 0.09);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(0.07, t + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
        osc.connect(gain).connect(audio.destination);
        osc.start(t);
        osc.stop(t + 0.16);
      } catch (e) { /* без звука — не страшно */ }
    }

    function popAt(clientX, clientY) {
      const rect = wrap.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      // радиус попадания зависит от плотности лампочек (на телефоне они ближе друг к другу)
      const gap = bulbs.length > 1 ? (W - 52) / bulbs.length : 60;
      const hitR = Math.min(30, Math.max(15, gap * 0.62));
      let best = null;
      let bestD = hitR * hitR;
      for (const b of bulbs) {
        const pos = bulbPos(b);
        const dx = pos.x - x;
        const dy = pos.y - y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD) { bestD = d2; best = b; }
      }
      if (!best) return;
      const now = performance.now();
      if (now < best.offUntil) return;
      best.offUntil = now + 1900 + Math.random() * 1900;
      playPop();
      if (reduceMotion.matches) {
        // без анимации: лампочка просто гаснет и через время загорается снова
        draw(now);
        window.setTimeout(() => { if (!reduceMotion.matches) return; draw(performance.now()); },
          best.offUntil - now + 40);
        return;
      }
      const pos = bulbPos(best);
      const n = 13;
      for (let i = 0; i < n; i++) {
        const ang = (Math.PI * 2 * i) / n + Math.random() * 0.5;
        const sp = 55 + Math.random() * 140;
        const maxLife = 0.45 + Math.random() * 0.35;
        sparks.push({
          x: pos.x, y: pos.y,
          vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 30,
          r: 1.3 + Math.random() * 1.6, color: best.color,
          life: maxLife, maxLife, dt: 0.016,
        });
      }
      draw(performance.now());
      start();
    }

    wrap.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      popAt(e.clientX, e.clientY);
    });

    layout();
    if (enabled) start();

    let rraf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(rraf);
      rraf = requestAnimationFrame(() => {
        const wasRunning = running;
        stop();
        layout();
        if (wasRunning && enabled) start();
      });
    }, { passive: true });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        visible = entries[0].isIntersecting;
        if (visible) start(); else stop();
      }, { threshold: 0.01 }).observe(wrap);
    }
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stop(); else start();
    });
    const onMotion = () => {
      if (reduceMotion.matches) { stop(); draw(performance.now()); } else start();
    };
    if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', onMotion);
    return { start, stop };
  }

  /* ======================================================================
     Запуск + кнопка «выключить одной кнопкой»
     ====================================================================== */
  decorateCaps();
  const snowCtl = initSnow();
  const garlandCtl = initGarland();
  const toggleBtn = $('#winter-toggle');

  function syncToggle() {
    if (!toggleBtn) return;
    const label = enabled ? 'Выключить новогодние эффекты' : 'Включить новогодние эффекты';
    toggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    toggleBtn.setAttribute('aria-label', label);
    toggleBtn.title = label;
  }

  function applyWinter(next, persist) {
    enabled = !!next;
    document.documentElement.classList.toggle('winter-off', !enabled);
    if (persist) {
      try { localStorage.setItem(STORAGE_KEY, enabled ? '0' : '1'); } catch (e) { /* приватный режим */ }
    }
    if (enabled) {
      decorateCaps();
      if (snowCtl) snowCtl.start();
      if (garlandCtl) garlandCtl.start();
    } else {
      if (snowCtl) snowCtl.stop();
      if (garlandCtl) garlandCtl.stop();
      const sc = document.getElementById('snow-layer');
      if (sc && sc.getContext) {
        const c = sc.getContext('2d');
        if (c) c.clearRect(0, 0, sc.width, sc.height);
      }
    }
    syncToggle();
  }

  if (toggleBtn) toggleBtn.addEventListener('click', () => applyWinter(!enabled, true));
  if (!enabled) applyWinter(false, false);
  syncToggle();

  // landing.js вызывает Winter.decorate() после перерисовки прайса
  window.Winter = { decorate: decorateCaps };
})();
