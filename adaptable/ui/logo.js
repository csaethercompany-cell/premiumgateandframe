/* The Liquid look: the three modes, the Animations switch, and the living logo.
 *
 * The logo is a glass box holding liquid. The liquid is simulated as real water: its surface is a row
 * of springs (a small wave model), so a tap makes ripples that travel and bounce off the glass, a
 * page change sloshes it, signing in pours it in, and a paid sale drops the droplet in with a splash.
 * When the water is still, the animation loop stops completely and the logo is exactly the drawn mark.
 *
 *   professional  nothing moves, ever; one-colour static logo
 *   normal        the water answers taps on main buttons, page changes, sales, and a hand moving over it
 *   liquid        as normal, and the water also tilts with every movement of the mouse
 * Every screen asks this one motion layer to move things ("nudge", "navigate", "success", "error", "pour"). */
(function () {
  const A = window.A;
  const MODES = ['professional', 'normal', 'liquid'];

  /* ---------- tunable feel (one place) ---------- */
  const FEEL = {
    cols: 30,                 // springs across the surface
    wave: 1300,               // how fast a wave travels
    restore: 7,               // pull back to the drawn surface
    damping: 3,             // how quickly the water calms
    lean: { k: 120, c: 10 },  // the whole surface tilting (degrees)
    level: { k: 34, c: 5.2 }, // the level rising after a pour (svg units)
    drop: { k: 60, c: 9 },    // the droplet lagging behind (svg units)
    maxLean: 7, pointerGain: 2.8, rushPerMinute: 25
  };
  const X0 = 150, X1 = 880, DROP_X = 668;

  /* ---------- which mode and whether things move ---------- */
  A.lookState = { mode: 'normal', motion: true };
  A.effectiveLook = function (look, user) {
    const l = look || {}, p = (user && user.prefs) || {};
    let mode = MODES.indexOf(l.mode) >= 0 ? l.mode : 'normal';
    if (!l.lockMode && MODES.indexOf(p.mode) >= 0) mode = p.mode;
    // The in-app Animations switch decides. (Windows "animation effects" no longer silently stops it.)
    return { mode, motion: p.motion !== false };
  };
  A.motionOn = () => A.lookState.mode !== 'professional' && A.lookState.motion;

  /* Edge light colours. "match" takes them from the company colours so the mark belongs to the brand:
   * a grey or black brand gets brushed silver, a coloured brand gets its own colour and accent. */
  function hexToHsl(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return { s: 0, l: 0 };
    const n = parseInt(m[1], 16), r = (n >> 16) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    return { s: d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1)), l };
  }
  A.glowFor = function (look, dark) {
    const l = look || {};
    if (l.glow === 'custom') return [l.glowLeft || '#FF3D9A', l.glowRight || '#2F7BFF'];
    if (l.glow === 'signature') return ['#FF3D9A', '#2F7BFF'];
    if (hexToHsl(l.primary).s < 0.22) return dark ? ['#F4F4F5', '#8E9197'] : ['#1B1C1E', '#A3A6AC'];
    return [l.primary, l.accent || l.primary];
  };

  /* Applies the company look and this person's mode at once, with no reload. */
  A.applyLook = function (look, user) {
    const l = look || {};
    const root = document.documentElement;
    if (l.primary) root.style.setProperty('--primary', l.primary);
    if (l.accent) root.style.setProperty('--accent', l.accent);
    const eff = A.effectiveLook(l, user === undefined ? A.state && A.state.user : user);
    A.lookState.mode = eff.mode; A.lookState.motion = eff.motion;
    root.dataset.mode = eff.mode;
    root.dataset.motion = A.motionOn() ? 'on' : 'off';
    // Liquid is a dark experience; the other two follow the company's light or dark choice.
    root.dataset.theme = eff.mode === 'liquid' ? 'dark' : (l.theme === 'dark' ? 'dark' : 'light');
    // Text on the company colour: dark on a light colour, light on a dark one.
    const lum = (() => { const m = /^#?([0-9a-f]{6})$/i.exec(l.primary || ''); if (!m) return 0; const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; })();
    if (root.dataset.theme === 'dark') root.style.removeProperty('--on-primary'); else root.style.setProperty('--on-primary', lum > 0.62 ? '#0A0A0A' : '#F4F4F5');
    const g = A.glowFor(l, root.dataset.theme === 'dark');
    A.lookState.glowLeft = g[0]; A.lookState.glowRight = g[1]; A.lookState.primary = l.primary || '#1B1C1E';
    root.style.setProperty('--lq-left', g[0]);
    root.style.setProperty('--lq-right', g[1]);
    root.dataset.anim = 'liquid';
    refreshLogos();
    wire();
  };

  /* ---------- the logo ---------- */
  let seq = 0;
  /* A Liquid mark for the current mode. size in pixels. opts.label for screen readers, opts.onDark. */
  A.liquid = function (size, opts) {
    const M = window.LIQUID_MARKS || {};
    const mode = A.lookState.mode;
    const dark = opts && opts.onDark !== undefined ? !!opts.onDark : document.documentElement.dataset.theme === 'dark';
    const src = mode === 'liquid' ? M.liquid : mode === 'normal' ? M.normal : (dark ? M.proWhite : M.proBlack);
    if (!src) return '';
    const p = 'lq' + (++seq) + '_';
    const svg = src.split('{{P}}').join(p).split('{{L}}').join(A.lookState.glowLeft || '#FF3D9A').split('{{R}}').join(A.lookState.glowRight || '#2F7BFF')
      .split('{{A}}').join('role="img" aria-label="' + A.esc((opts && opts.label) || 'Liquid') + '"');
    return '<span class="lq-logo" data-p="' + p + '"' + (dark ? ' data-dark="1"' : '') + ' style="width:' + (size || 24) + 'px;height:' + (size || 24) + 'px">' + svg + '</span>';
  };
  function refreshLogos() {
    // A mode change swaps every logo on screen for the right version.
    A.$$('.lq-logo').forEach(el => {
      const w = parseInt(el.style.width, 10) || 24, o = el.dataset.dark || el.closest('.on-dark') ? { onDark: true } : {};
      const tmp = document.createElement('div'); tmp.innerHTML = el.dataset.co && A.liquidCo ? A.liquidCo(w, o) : A.liquid(w, o);
      if (tmp.firstChild) el.replaceWith(tmp.firstChild);
    });
  }

  /* ---------- the water ---------- */
  const N = FEEL.cols, h = new Float64Array(N), v = new Float64Array(N);
  const spring = k => ({ x: 0, v: 0, target: 0, k: FEEL[k].k, c: FEEL[k].c });
  const S = { lean: spring('lean'), level: spring('level'), drop: spring('drop') };
  let fall = null;           // the droplet's fall-and-rise, when playing
  let errorUntil = 0;        // the glow warms briefly after an error
  let raf = 0, last = 0, moved = false;
  let pointer = { x: null, t: 0, vx: 0, moving: false };

  const colX = i => X0 + (X1 - X0) * i / (N - 1);
  const colOf = x => Math.max(0, Math.min(N - 1, (x - X0) / (X1 - X0) * (N - 1)));
  function heightAt(x) {
    const f = colOf(x), i = Math.floor(f), j = Math.min(N - 1, i + 1), t = f - i;
    return h[i] * (1 - t) + h[j] * t;
  }
  /* Push the water at one spot. Positive pushes the surface down, like a drop landing. */
  function ripple(x, amount, width) {
    const c = colOf(x), w = width || 1.6;
    for (let i = 0; i < N; i++) { const d = (i - c) / w; v[i] += amount * Math.exp(-d * d); }
  }
  /* Push the water towards one side, like a box being moved. */
  function slosh(dir, amount) { for (let i = 0; i < N; i++) v[i] += dir * amount * ((i / (N - 1)) * 2 - 1); }

  function step(dt) {
    const K = FEEL.wave, R = FEEL.restore, D = FEEL.damping;
    for (let i = 0; i < N; i++) {
      const l = h[i > 0 ? i - 1 : i + 1], r = h[i < N - 1 ? i + 1 : i - 1];   // the glass walls reflect waves
      v[i] += (K * (l + r - 2 * h[i]) / 36 - R * h[i] - D * v[i]) * dt;
    }
    for (let i = 0; i < N; i++) h[i] = Math.max(-140, Math.min(140, h[i] + v[i] * dt));
    Object.keys(S).forEach(k => { const s = S[k]; s.v += (s.k * (s.target - s.x) - s.c * s.v) * dt; s.x += s.v * dt; });
  }
  function still() {
    if (fall || pointer.moving || performance.now() < errorUntil) return false;
    for (let i = 0; i < N; i++) if (Math.abs(h[i]) > 0.08 || Math.abs(v[i]) > 0.08) return false;
    return Object.keys(S).every(k => Math.abs(S[k].x) < 0.02 && Math.abs(S[k].v) < 0.02 && Math.abs(S[k].target) < 0.02);
  }
  function kick() {
    if (!A.motionOn() || document.hidden || raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.04, Math.max(0.001, (now - last) / 1000)); last = now;
    if (pointer.moving && now - pointer.t > 90) { pointer.moving = false; pointer.vx = 0; }
    S.lean.target = pointer.moving ? Math.max(-FEEL.maxLean, Math.min(FEEL.maxLean, pointer.vx * FEEL.pointerGain)) : 0;
    S.drop.target = -S.lean.x * 3.2;     // the droplet drifts the other way, then follows
    const sub = Math.ceil(dt / (1 / 240));
    for (let k = 0; k < sub; k++) step(dt / sub);
    let dropY = 0, dropO = 1;
    if (fall) {
      const t = now - fall.start - (fall.delay || 0);
      if (t < 0) { dropY = 0; }
      else if (t < 280) { dropY = 190 * Math.pow(t / 280, 2); }      // falls, speeding up
      else if (!fall.splashed) { fall.splashed = true; ripple(DROP_X, 520, 1.3); ripple(DROP_X - 120, -160, 2); ripple(DROP_X + 120, -160, 2); dropO = 0; dropY = 190; }
      else if (t < 420) { dropO = 0; dropY = 190; }
      else if (t < 1020) { const q = (t - 420) / 600, e = 1 - Math.pow(1 - q, 3); dropY = 70 * (1 - e); dropO = e; }
      else fall = null;
    }
    // In the company mark the droplet only shows while it falls; it is never part of the still logo.
    const coO = fall && !fall.splashed && now - fall.start - (fall.delay || 0) >= 0 ? 1 : 0;
    paint(dropY, dropO, now, false, coO);
    if (still()) { h.fill(0); v.fill(0); Object.keys(S).forEach(k => { S[k].x = 0; S[k].v = 0; }); paint(0, 1, now, true, 0); return; }
    raf = requestAnimationFrame(frame);
  }

  /* Each logo's liquid paths, parsed once: the water is redrawn by moving their points. */
  function shapes(el) {
    if (el._lq) return el._lq;
    const p = el.dataset.p, g = el.querySelector('#' + p + 'liquid');
    const list = g ? Array.from(g.querySelectorAll('path')) : [];
    ['nliq', 'lliq', 'nair'].forEach(id => { const c = el.querySelector('#' + p + id + ' path'); if (c) list.push(c); });
    el._lq = list.map(node => {
      const d = node.getAttribute('d'), toks = d.match(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
      const parts = []; let nums = [];
      toks.forEach(t => { if (/[A-Za-z]/.test(t)) { if (nums.length) parts.push(nums); nums = []; parts.push(t); } else nums.push(+t); });
      if (nums.length) parts.push(nums);
      return { node, d, parts };
    });
    return el._lq;
  }
  function moveY(x, y) {
    if (y >= 895) return y;                                    // the floor of the box stays put
    const w = y > 860 ? (895 - y) / 35 : 1;
    const lean = Math.tan(S.lean.x * Math.PI / 180) * (x - 512);
    return y + (heightAt(x) + lean + S.level.x) * w;
  }
  function paint(dropY, dropO, now, rest, coO) {
    const dropT = (Math.abs(S.drop.x) < 0.01 && !dropY) ? '' : 'translate(' + S.drop.x.toFixed(2) + ' ' + dropY.toFixed(2) + ')';
    const warm = now < errorUntil;
    if (!rest) moved = true;
    A.$$('.lq-logo').forEach(el => {
      const p = el.dataset.p;
      if (moved || !rest) {
        shapes(el).forEach(s => {
          if (rest) { s.node.setAttribute('d', s.d); return; }
          s.node.setAttribute('d', s.parts.map(q => typeof q === 'string' ? q : q.map((n, i) => i % 2 ? moveY(q[i - 1], n).toFixed(1) : n).join(' ')).join(' '));
        });
      }
      const drop = el.querySelector('#' + p + 'droplet'), glow = el.querySelector('#' + p + 'side-glow');
      if (drop) { drop.setAttribute('transform', dropT); drop.setAttribute('opacity', (el.dataset.co ? coO || 0 : dropO).toFixed(3)); }
      if (glow) {
        glow.setAttribute('opacity', (0.75 + Math.min(0.2, Math.abs(S.lean.x) * 0.04)).toFixed(3));
        glow.style.filter = warm ? 'hue-rotate(-40deg) saturate(1.3)' : '';
      }
    });
    if (rest) moved = false;
  }

  /* ---------- what makes the water move ---------- */
  let rush = [];
  function rushed() { const t = Date.now(); rush = rush.filter(x => t - x < 60000); return rush.length > FEEL.rushPerMinute; }
  const isLiquid = () => A.lookState.mode === 'liquid';
  const fromSide = x => x == null ? (Math.random() < 0.5 ? -1 : 1) : (x > window.innerWidth / 2 ? 1 : -1);

  A.motion = {
    /* A tap on the table: strength 1 for main actions, smaller for others. */
    nudge(strength, fromX) {
      if (!A.motionOn()) return;
      rush.push(Date.now());
      if (rushed()) return;                      // a fast cashier gets no decoration
      const s = strength || 0.5, side = fromSide(fromX);
      ripple(side > 0 ? X1 - 90 : X0 + 90, 260 * s, 2);
      if (isLiquid()) S.lean.v += -side * 16 * s;
      kick();
    },
    /* Going deeper sloshes right, going back sloshes left. A branch change is stronger. */
    navigate(dir, strong) {
      if (!A.motionOn()) return;
      slosh(dir < 0 ? -1 : 1, strong ? 150 : (isLiquid() ? 110 : 70));
      kick();
    },
    /* The signature moment: a sale paid, stock saved, a day closed. The droplet falls in. */
    success() { if (!A.motionOn()) return; fall = { start: performance.now(), splashed: false }; kick(); },
    /* Signing in: the box fills, the water settles, then the droplet lands. */
    pour() {
      if (!A.motionOn()) return;
      S.level.x = 300; S.level.v = 0; slosh(1, 90);
      fall = { start: performance.now(), delay: 900, splashed: false };
      kick();
    },
    /* A short recoil, and the glow warms for a moment. */
    error() {
      if (!A.motionOn()) return;
      S.lean.v += 60; slosh(-1, 60); errorUntil = performance.now() + 400; kick();
    },
    /* For tests and the developer panel. */
    isIdle: () => raf === 0,
    feel: FEEL
  };

  /* ---------- listeners: attached only when they are needed, removed when they are not ---------- */
  function onPointer(e) {
    const t = performance.now();
    const logo = e.target.closest && e.target.closest('.lq-logo');
    if (logo && pointer.x != null && t > pointer.t) {
      // A hand moving over the logo stirs the water under it.
      const r = logo.getBoundingClientRect(), x = 120 + (e.clientX - r.left) / r.width * 784;
      const speed = Math.hypot(e.clientX - pointer.x, e.clientY - (pointer.y || e.clientY)) / (t - pointer.t);
      ripple(x, Math.min(140, speed * 70), 1.2); kick();
    }
    if (isLiquid() && pointer.x != null && t > pointer.t) {
      const vx = (e.clientX - pointer.x) / (t - pointer.t);      // px per ms
      pointer.vx = pointer.vx * 0.6 + Math.max(-3, Math.min(3, vx)) * 0.4;
      pointer.moving = Math.abs(vx) > 0.02;
    }
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.t = t;
    if (pointer.moving) kick();
  }
  function onClick(e) {
    const b = e.target.closest && e.target.closest('button');
    if (e.target.closest && e.target.closest('.lq-logo')) { const r = e.target.closest('.lq-logo').getBoundingClientRect(); ripple(120 + (e.clientX - r.left) / r.width * 784, 420, 1.4); kick(); return; }
    if (!b || b.disabled) return;
    if (b.classList.contains('primary')) A.motion.nudge(1, e.clientX);
    else if (b.classList.contains('btn') || b.classList.contains('tile')) A.motion.nudge(isLiquid() ? 0.45 : 0.25, e.clientX);
  }
  function onVisible() { if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; } }
  let wired = '';
  function wire() {
    const want = A.motionOn() ? A.lookState.mode : '';
    if (want === wired) return;
    window.removeEventListener('pointermove', onPointer);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('visibilitychange', onVisible);
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    fall = null; h.fill(0); v.fill(0); Object.keys(S).forEach(k => { S[k].x = 0; S[k].v = 0; S[k].target = 0; }); pointer.moving = false;
    moved = true; paint(0, 1, 0, true, 0);
    if (want) {
      document.addEventListener('click', onClick, true);
      document.addEventListener('visibilitychange', onVisible);
      window.addEventListener('pointermove', onPointer, { passive: true });
    }
    wired = want;
  }
})();
