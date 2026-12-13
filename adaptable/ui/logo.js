/* The Liquid look: the three modes, the Animations switch, and the living logo.
 *
 * Every screen asks this one motion layer to move things ("nudge", "navigate", "success", "error").
 * The layer decides what happens from the mode:
 *   professional  nothing moves, ever; one-colour static logo
 *   normal        small, quiet motion; the logo only nudges on main buttons, settles after a page change,
 *                 and drops its droplet when a sale is paid
 *   liquid        the logo is alive: it leans with the mouse, reacts to taps, sloshes with navigation,
 *                 and the droplet falls into the liquid on success
 * When nothing happens, nothing moves: the animation loop stops completely once the logo is still. */
(function () {
  const A = window.A;
  const MODES = ['professional', 'normal', 'liquid'];

  /* ---------- tunable feel (one place) ---------- */
  const FEEL = {
    lean: { k: 150, c: 12 },        // whole surface tilts (degrees)
    slosh: { k: 95, c: 7.5 },       // a looser wave (skew degrees)
    splash: { k: 170, c: 13 },      // small upward bump (svg units)
    drop: { k: 60, c: 9 },          // the droplet lags behind the liquid (svg units)
    maxLean: 6, pointerGain: 2.6, rushPerMinute: 25
  };

  /* ---------- which mode and whether things move ---------- */
  const reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  A.lookState = { mode: 'normal', motion: true, osReduced: !!reduceQuery.matches };
  A.effectiveLook = function (look, user) {
    const l = look || {}, p = (user && user.prefs) || {};
    let mode = MODES.indexOf(l.mode) >= 0 ? l.mode : 'normal';
    if (!l.lockMode && MODES.indexOf(p.mode) >= 0) mode = p.mode;
    return { mode, motion: p.motion !== false };
  };
  A.motionOn = () => A.lookState.mode !== 'professional' && A.lookState.motion && !A.lookState.osReduced;

  /* Applies the company look and this person's mode at once, with no reload. */
  A.applyLook = function (look, user) {
    const l = look || {};
    const root = document.documentElement;
    if (l.primary) root.style.setProperty('--primary', l.primary);
    if (l.accent) root.style.setProperty('--accent', l.accent);
    root.style.setProperty('--lq-left', l.glowLeft || '#FF3D9A');
    root.style.setProperty('--lq-right', l.glowRight || '#2F7BFF');
    const eff = A.effectiveLook(l, user === undefined ? A.state && A.state.user : user);
    A.lookState.mode = eff.mode; A.lookState.motion = eff.motion;
    A.lookState.glowLeft = l.glowLeft || '#FF3D9A'; A.lookState.glowRight = l.glowRight || '#2F7BFF';
    root.dataset.mode = eff.mode;
    root.dataset.motion = A.motionOn() ? 'on' : 'off';
    // Liquid is a dark experience; the other two follow the company's light or dark choice.
    root.dataset.theme = eff.mode === 'liquid' ? 'dark' : (l.theme === 'dark' ? 'dark' : 'light');
    root.dataset.anim = 'liquid';
    refreshLogos();
    wire();
  };

  /* ---------- the logo ---------- */
  let seq = 0;
  /* A Liquid mark for the current mode. size in pixels. opts.label for screen readers. */
  A.liquid = function (size, opts) {
    const M = window.LIQUID_MARKS || {};
    const mode = A.lookState.mode;
    const dark = opts && opts.onDark !== undefined ? !!opts.onDark : document.documentElement.dataset.theme === 'dark';
    const src = mode === 'liquid' ? M.liquid : mode === 'normal' ? M.normal : (dark ? M.proWhite : M.proBlack);
    if (!src) return '';
    const p = 'lq' + (++seq) + '_';
    const svg = src.split('{{P}}').join(p).split('{{L}}').join(A.lookState.glowLeft || '#FF3D9A').split('{{R}}').join(A.lookState.glowRight || '#2F7BFF')
      .split('{{A}}').join('role="img" aria-label="' + A.esc((opts && opts.label) || 'Liquid') + '"');
    return '<span class="lq-logo" data-p="' + p + '" style="width:' + (size || 24) + 'px;height:' + (size || 24) + 'px">' + svg + '</span>';
  };
  function refreshLogos() {
    // A mode change swaps every logo on screen for the right version.
    A.$$('.lq-logo').forEach(el => {
      const w = parseInt(el.style.width, 10) || 24;
      const tmp = document.createElement('div'); tmp.innerHTML = A.liquid(w, el.closest('.on-dark') ? { onDark: true } : {});
      if (tmp.firstChild) el.replaceWith(tmp.firstChild);
    });
  }

  /* ---------- the spring simulation ---------- */
  const S = {};
  ['lean', 'slosh', 'splash', 'drop'].forEach(k => S[k] = { x: 0, v: 0, target: 0, k: FEEL[k].k, c: FEEL[k].c });
  let fall = null;           // the droplet's fall-and-rise, when playing
  let errorUntil = 0;        // the glow warms to coral briefly after an error
  let raf = 0, last = 0;
  let pointer = { x: null, t: 0, vx: 0, moving: false };

  function settled() {
    return !fall && !pointer.moving && performance.now() > errorUntil &&
      Object.keys(S).every(k => Math.abs(S[k].x) < 0.004 && Math.abs(S[k].v) < 0.004 && Math.abs(S[k].target) < 0.004);
  }
  function kick() {
    if (!A.motionOn() || document.hidden || raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.033, Math.max(0.001, (now - last) / 1000)); last = now;
    // Pointer drive fades out quickly once the mouse stops, so the liquid settles back to flat.
    if (pointer.moving && now - pointer.t > 90) { pointer.moving = false; pointer.vx = 0; }
    S.lean.target = pointer.moving ? Math.max(-FEEL.maxLean, Math.min(FEEL.maxLean, pointer.vx * FEEL.pointerGain)) : 0;
    S.drop.target = -S.lean.x * 3.2;     // the droplet drifts the other way, then follows
    Object.keys(S).forEach(k => {
      const s = S[k];
      const a = s.k * (s.target - s.x) - s.c * s.v;
      s.v += a * dt; s.x += s.v * dt;
    });
    let dropY = 0, dropO = 1;
    if (fall) {
      const t = now - fall.start;
      if (t < 260) { dropY = 200 * Math.pow(t / 260, 2); dropO = 1; }     // falls about 200 units, speeding up
      else if (!fall.splashed) { fall.splashed = true; S.splash.v += 260; S.slosh.v -= 34; dropO = 0; dropY = 200; }
      else if (t < 380) { dropO = 0; dropY = 200; }
      else if (t < 980) { const q = (t - 380) / 600, e = 1 - Math.pow(1 - q, 3); dropY = 70 * (1 - e); dropO = e; }
      else fall = null;
    }
    paint(dropY, dropO, now);
    if (settled()) { Object.keys(S).forEach(k => { S[k].x = 0; S[k].v = 0; }); paint(0, 1, now); return; }
    raf = requestAnimationFrame(frame);
  }
  function paint(dropY, dropO, now) {
    const lean = S.lean.x, slosh = S.slosh.x, splash = S.splash.x;
    const grow = 1 + Math.min(0.09, Math.abs(lean) * 0.013 + Math.abs(slosh) * 0.02);
    const rest = Math.abs(lean) < 0.004 && Math.abs(slosh) < 0.004 && Math.abs(splash) < 0.004;
    const liquidT = rest ? '' : 'translate(512 640) rotate(' + lean.toFixed(3) + ') skewX(' + slosh.toFixed(3) + ') scale(' + grow.toFixed(4) + ') translate(-512 -640) translate(0 ' + (-splash).toFixed(2) + ')';
    const dropT = (Math.abs(S.drop.x) < 0.01 && !dropY) ? '' : 'translate(' + S.drop.x.toFixed(2) + ' ' + dropY.toFixed(2) + ')';
    const warm = now < errorUntil;
    A.$$('.lq-logo').forEach(el => {
      const p = el.dataset.p;
      const liq = el.querySelector('#' + p + 'liquid'), drop = el.querySelector('#' + p + 'droplet'), glow = el.querySelector('#' + p + 'side-glow');
      if (liq) liq.setAttribute('transform', liquidT);
      if (drop) { drop.setAttribute('transform', dropT); drop.setAttribute('opacity', dropO.toFixed(3)); }
      if (glow) {
        glow.setAttribute('opacity', (0.75 + Math.min(0.2, Math.abs(lean) * 0.04)).toFixed(3));
        glow.style.filter = warm ? 'hue-rotate(-40deg) saturate(1.3)' : '';
      }
    });
  }

  /* ---------- what makes the logo react ---------- */
  let rush = [];
  function rushed() { const t = Date.now(); rush = rush.filter(x => t - x < 60000); return rush.length > FEEL.rushPerMinute; }
  const isLiquid = () => A.lookState.mode === 'liquid';

  A.motion = {
    /* A tap on the table: strength 1 for main actions, smaller for others. */
    nudge(strength, fromX) {
      if (!A.motionOn()) return;
      rush.push(Date.now());
      if (rushed()) return;                      // a fast cashier gets no decoration
      const s = strength || 0.5;
      const dir = fromX == null ? (Math.random() < 0.5 ? -1 : 1) : (fromX > window.innerWidth / 2 ? -1 : 1);
      S.slosh.v += dir * 26 * s; S.splash.v += 60 * s;
      if (isLiquid()) S.lean.v += dir * 22 * s;
      kick();
    },
    /* Going deeper sloshes right, going back sloshes left. A branch change is stronger. */
    navigate(dir, strong) {
      if (!A.motionOn()) return;
      const d = dir < 0 ? -1 : 1;
      if (isLiquid()) { S.slosh.v += d * (strong ? 70 : 42); S.lean.v += d * (strong ? 40 : 22); }
      else S.slosh.v += d * 18;                  // Normal: a small settle only
      kick();
    },
    /* The signature moment: a sale paid, stock saved, a day closed. */
    success() { if (!A.motionOn()) return; fall = { start: performance.now(), splashed: false }; kick(); },
    /* A short recoil, and the glow warms for a moment. Liquid mode only. */
    error() {
      if (!A.motionOn() || !isLiquid()) return;
      S.lean.v += 70; S.slosh.v -= 20; errorUntil = performance.now() + 400; kick();
    },
    /* For tests and the developer panel. */
    isIdle: () => raf === 0,
    feel: FEEL
  };

  /* ---------- listeners: attached only when they are needed, removed when they are not ---------- */
  function onPointer(e) {
    const t = performance.now();
    if (pointer.x != null && t > pointer.t) {
      const vx = (e.clientX - pointer.x) / (t - pointer.t);      // px per ms
      pointer.vx = pointer.vx * 0.6 + Math.max(-3, Math.min(3, vx)) * 0.4;
      pointer.moving = Math.abs(vx) > 0.02;
    }
    pointer.x = e.clientX; pointer.t = t;
    if (pointer.moving) kick();
  }
  function onClick(e) {
    const b = e.target.closest && e.target.closest('button');
    if (!b || b.disabled) { if (isLiquid()) A.motion.nudge(0.12, e.clientX); return; }
    if (b.classList.contains('primary')) A.motion.nudge(1, e.clientX);
    else if (isLiquid() && b.classList.contains('btn')) A.motion.nudge(0.4, e.clientX);
  }
  function onVisible() { if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; } }
  let wired = '';
  function wire() {
    const want = !A.motionOn() ? '' : (isLiquid() ? 'liquid' : 'normal');
    if (want === wired) return;
    window.removeEventListener('pointermove', onPointer);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('visibilitychange', onVisible);
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    fall = null; Object.keys(S).forEach(k => { S[k].x = 0; S[k].v = 0; S[k].target = 0; }); pointer.moving = false;
    paint(0, 1, 0);
    if (want) {
      document.addEventListener('click', onClick, true);
      document.addEventListener('visibilitychange', onVisible);
      if (want === 'liquid') window.addEventListener('pointermove', onPointer, { passive: true });
    }
    wired = want;
  }
  if (reduceQuery.addEventListener) reduceQuery.addEventListener('change', e => { A.lookState.osReduced = e.matches; document.documentElement.dataset.motion = A.motionOn() ? 'on' : 'off'; wire(); });
})();
