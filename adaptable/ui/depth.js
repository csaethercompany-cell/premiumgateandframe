/* Liquid 0.31: the two startup moments (Design Law, section 3), and the motion between screens.
 *
 *   Horizon, about 7 s: the first time Liquid starts on this computer, and again after an update.
 *   Stamp, about 3 s: every later start.
 *   Both are a port of the reference engine in Charles's intro hand-off (anim-engine-reference.js, Hairline):
 *   same water, timings, droplet, jet and crown. Only the canvas is the whole screen.
 *
 * Rules: any key or tap skips it at once; the sign-in is drawn underneath from the first frame, so the till is
 * usable from the first second. With Animations off, with the computer asking for reduced motion, or when the
 * first frames come too slowly, the still logo shows instead with a 150 ms fade. Drawn on one plain 2D canvas
 * with 84 water columns and no library; the loop stops for good when it ends. */
(function () {
  const A = window.A;
  let played = false;

  const COLS = 84;
  const INK = '#FFFFFF', BG = '#121214', RED = 'rgba(255,40,90,.7)', CYAN = 'rgba(30,220,255,.7)';
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  // The person's Animations switch decides, as everywhere else in Liquid. (Windows' "animation effects"
  // setting is off on many shop computers and silently hid the Stamp; it no longer does.)
  function stillWanted() { return !!(A.lookState && A.lookState.motion === false); }

  /* Which moment: Horizon once per version on this computer, Stamp after that. */
  function whichMoment() {
    const v = (A.state && A.state.device && A.state.device.version) || 'dev';
    let seen = null;
    try { seen = localStorage.getItem('liquid.horizon'); localStorage.setItem('liquid.horizon', v); } catch (e) { /* private window: Stamp */ }
    return seen === v ? 'stamp' : 'horizon';
  }

  A.entrance = function (settings) {
    if (played) return Promise.resolve();
    played = true;
    const s = settings || A.state.settings || {}, co = s.company || {};
    const name = String(co.name || 'Liquid').slice(0, 48);
    const el = document.createElement('div');
    el.className = 'lq-start';
    el.setAttribute('role', 'presentation');
    el.innerHTML = '<canvas aria-hidden="true"></canvas><div class="lq-start-still" aria-hidden="true">' + A.hairline(132, { edges: true }) + '</div>' +
      '<div class="lq-start-name"><b>' + A.esc(name) + '</b>' + (co.name ? '<span>Powered by Liquid</span>' : '') + '</div>';
    document.body.appendChild(el);
    return new Promise(resolve => {
      let gone = false, raf = 0;
      const finish = () => {
        if (gone) return; gone = true;
        if (raf) cancelAnimationFrame(raf);
        document.removeEventListener('keydown', skip, true); el.removeEventListener('pointerdown', skip);
        el.classList.add('out');
        setTimeout(() => el.remove(), 320);
        resolve();
      };
      const skip = e => { if (e) { e.preventDefault(); e.stopPropagation(); } finish(); };
      document.addEventListener('keydown', skip, true);
      el.addEventListener('pointerdown', skip);
      const still = () => { el.classList.add('still'); requestAnimationFrame(() => el.classList.add('in')); setTimeout(finish, 1100); };
      if (stillWanted()) { still(); return; }
      const kind = whichMoment();
      const cv = el.querySelector('canvas'), ctx = cv.getContext('2d');
      if (!ctx) { still(); return; }
      el.dataset.kind = kind;
      const fm = film(kind);
      let n = 0, slow = [], prev = 0, last = 0, acc = 0, sw = 0, sh = 0, sd = 0, d = 1, endAt = 0;
      const nameEl = el.querySelector('.lq-start-name');
      // The canvas follows the window: Liquid's window is maximised just after it shows, and a canvas sized before
      // that drew the Horizon off to one side. Checked on every frame (it costs nothing when nothing changed).
      const size = () => {
        const dd = Math.min(2, window.devicePixelRatio || 1);
        if (innerWidth === sw && innerHeight === sh && dd === sd) return;
        sw = innerWidth; sh = innerHeight; sd = d = dd;
        cv.width = Math.round(sw * d); cv.height = Math.round(sh * d);
        // the name sits where the reference sets its word, under the box
        nameEl.style.top = Math.round(sh / 2 + 36 * unitPx(sw, sh)) + 'px';
      };
      size();
      const frame = now => {
        raf = 0;
        if (gone) return;
        size();
        n++;
        // The first frames while Liquid opens are always slow (the window is shown, maximised and the sign-in drawn
        // underneath). They are not counted, and the film starts after them, so it plays from its first frame.
        if (n <= 3) { stage(ctx, cv.width, cv.height); prev = last = now; raf = requestAnimationFrame(frame); return; }
        // Only a computer that is truly too slow (frames slower than about 14 a second) gets the still logo.
        if (slow.length < 8) { slow.push(now - prev); prev = now; if (slow.length === 8 && slow.reduce((a, b) => a + b, 0) / 8 > 70) { cv.remove(); still(); return; } }
        // fixed step of 1/120 s, as the reference: it looks the same on every machine
        acc += Math.min(0.05, (now - last) / 1000); last = now;
        while (acc >= 1 / 120 && !fm.done) { fm.step(1 / 120); acc -= 1 / 120; }
        fm.draw(ctx, cv.width, cv.height, unitPx(sw, sh) * d);
        if (fm.state.t >= fm.nameAt) el.classList.add('named');
        if (fm.done) { if (!endAt) endAt = now; if (now - endAt > 350) { finish(); return; } }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    });
  };

  /* ---------- Horizon and Stamp, ported from Charles's reference engine (intro hand-off, Hairline style) ----------
   * Same physics, same timings, same drawing as anim-engine-reference.js; only the canvas size is the screen.
   * Units: the box is 80 units tall (y 30 to 110), its middle line is x = 0; the camera rests on y = 80. */
  const eo = x => { x = clamp(x, 0, 1); return 1 - Math.pow(1 - x, 3); };
  const eio = x => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
  const N = COLS, TW = 1, HW = 40;
  const MO = { r: 3.3, hh: 0.5, T: 1.55, damp: 0.9955, spl: 2.0, np: 6, vx: -3, dip: 0.24, jh: 17, jw: 0.9 };
  function film(mode) {
    const g = { tw: TW, ox0: -HW, ox1: HW, oy0: 30, oy1: 110, ix0: -HW + TW, ix1: HW - TW, iy0: 30 + TW, iy1: 110 - TW };
    const mo = mode === 'stamp' ? Object.assign({}, MO, { T: 0.9, hh: 0.42, damp: 0.972 }) : MO;
    const jumpT = mode === 'stamp' ? 1.1 : 3.7, tEnd = jumpT + (mode === 'stamp' ? 2.6 : 4.2), F = 0.52;
    const S = { t: 0, h: new Float32Array(N), v: new Float32Array(N), drop: null, jet: null, parts: [], fl: {}, fill: 1,
      th: mode === 'horizon' ? -34 * Math.PI / 180 : 0, thv: 0, yo: mode === 'stamp' ? -120 : 0, st_a: mode === 'stamp' ? 0 : 1, zp: 0, done: false };
    const xi = i => g.ix0 + (g.ix1 - g.ix0) * i / (N - 1);
    const hAt = x => { const f = clamp((x - g.ix0) / (g.ix1 - g.ix0), 0, 1) * (N - 1); const i = Math.floor(f), j = Math.min(N - 1, i + 1), k = f - i; return S.h[i] * (1 - k) + S.h[j] * k; };
    const sb = () => g.iy1 - F * (g.iy1 - g.iy0) * S.fill;
    const surfAt = x => sb() - hAt(x);
    function splash(x) {
      const k = N / 56; S.fl.l = S.t;
      const i0 = (x - g.ix0) / (g.ix1 - g.ix0) * (N - 1), s1 = 2 * Math.pow(1.5 * k, 2), s2 = 2 * Math.pow(4 * k, 2);
      for (let i = 0; i < N; i++) { const d = i - i0, e = Math.exp(-d * d / s1); S.h[i] -= mo.spl * 1.25 * e + mo.spl * 0.35 * Math.exp(-d * d / s2); S.v[i] -= mo.dip * e; }
      S.jet = { t0: S.t + 0.09, x, H: mo.jh, w: mo.jw };
      const sy = surfAt(x), NP = mo.np;
      for (let q = 0; q < NP; q++) {
        const f = (q - (NP - 1) / 2) / ((NP - 1) / 2 || 1), a = -Math.PI / 2 + f * 0.95, sp = 26 + ((q * 37) % 9) * 3.2 + (1 - Math.abs(f)) * 14;
        S.parts.push({ x: x + f * 1.6, y: sy - 1, vx: Math.cos(a) * sp * 0.75, vy: Math.sin(a) * sp, g: 150, a: 0.8, r: 0.8 + ((q * 13) % 4) * 0.28 });
      }
    }
    function step(dt) {
      S.t += dt; const t = S.t, h = S.h, v = S.v;
      if (mode === 'stamp') {
        const T0 = 0.42;
        if (t < T0) { S.yo = -120 * (1 - (t / T0) * (t / T0)); S.st_a = clamp(t / 0.18, 0, 1); }
        else {
          const a = t - T0; S.yo = 3.2 * Math.exp(-a / 0.13) * Math.sin(a * 30); S.st_a = 1;
          if (!S.fl.s) { S.fl.s = 1; for (let i = 0; i < N; i++) v[i] += 2.1 * Math.cos(Math.PI * i / (N - 1)) + 0.5 * Math.cos(3 * Math.PI * i / (N - 1)); }
        }
      } else {
        S.zp = eio((t - 0.1) / 2.1);
        const a = Math.max(0, t - 1.55), th0 = -34 * Math.PI / 180;
        const th = a <= 0 ? th0 : th0 * Math.exp(-a / 0.42) * Math.cos(a * 5.2);
        S.thv = (th - S.th) / dt; S.th = th;
        for (let i = 0; i < N; i++) v[i] += -S.thv * dt * 0.35 * ((i / (N - 1)) - 0.5) * 2;
      }
      // the droplet
      if (t >= jumpT && !S.fl.j) {
        S.fl.j = 1;
        const hh = mo.hh * (g.iy1 - g.iy0), T = mo.T, gg = 8 * hh / (T * T), xj = g.ix0 + 0.6 * (g.ix1 - g.ix0);
        S.drop = { x: xj, y: surfAt(xj) + 2, vx: mo.vx, vy: -gg * T / 2, g: gg, r: mo.r, age: 0 };
      }
      if (S.drop) {
        const d = S.drop; d.age += dt; d.vy += d.g * dt; d.x += d.vx * dt; d.y += d.vy * dt;
        if (!d.hit && d.vy > 0 && d.y + d.r * 0.55 > surfAt(d.x) && d.age > 0.3) { splash(d.x); d.hit = S.t; d.vx = 0; d.g = 0; }
        if (d.hit) { d.vy *= 0.93; if (S.t - d.hit > 0.1) S.drop = null; }
      }
      if (S.jet) {
        const j = S.jet, tau = S.t - j.t0;
        if (tau > 0.4) S.jet = null;
        else if (tau >= 0.126 && !j.fd) { j.fd = 1; S.parts.push({ x: j.x, y: surfAt(j.x) - j.H, vx: 0, vy: -30, g: 150, a: 1.4, r: j.w * 0.9 + 0.5 }); }
      }
      S.parts = S.parts.filter(p => { p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.a -= dt; return p.a > 0 && !(p.vy > 0 && p.y > surfAt(p.x)); });
      // the water: neighbours pull, a little damping, always back to flat
      const c = 0.495, dm = mo.damp;
      for (let i = 0; i < N; i++) { const l = h[i ? i - 1 : 0], r = h[i < N - 1 ? i + 1 : N - 1]; v[i] = (v[i] + c * (l + r - 2 * h[i]) - 0.0035 * h[i]) * dm; }
      for (let i = 0; i < N; i++) h[i] += v[i];
      if (t > tEnd || (S.fl.l && t > S.fl.l + 2.6 && mode !== 'horizon')) {
        let m = 0; for (let i = 0; i < N; i++) m = Math.max(m, Math.abs(h[i]));
        if (m < 0.3 || t > tEnd) { h.fill(0); v.fill(0); S.th = 0; S.fill = 1; S.yo = 0; S.done = true; }
      }
    }
    // the teardrop: round at the back, stretched to a point along its speed
    function blob(c, d) {
      const sp = Math.hypot(d.vx || 0, d.vy || 0), k = Math.min(1, sp / 150), r = d.r, tip = r * (1 + 1.7 * k), ph = Math.acos(r / tip);
      c.save(); c.translate(d.x, d.y); c.rotate(Math.atan2(d.vy || 0, d.vx || 0));
      c.beginPath(); c.moveTo(tip, 0); c.lineTo(r * Math.cos(ph), r * Math.sin(ph)); c.arc(0, 0, r, ph, 2 * Math.PI - ph); c.closePath(); c.fill(); c.restore();
    }
    function frame(c) {
      c.lineJoin = 'miter'; c.miterLimit = 10;
      [[RED, 0.7], [CYAN, -0.7], [INK, 0]].forEach(o => { c.save(); c.translate(o[1], 0); c.lineWidth = 1; c.strokeStyle = o[0]; c.strokeRect(g.ox0 + 0.5, g.oy0 + 0.5, g.ox1 - g.ox0 - 1, g.oy1 - g.oy0 - 1); c.restore(); });
    }
    // W, H in device pixels; s0 = device pixels per unit
    function draw(c, W, H, s0) {
      c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = BG; c.fillRect(0, 0, W, H);
      let fy = 80, Z = 1;
      if (mode === 'horizon') { const p = S.zp; Z = Math.pow(8, 1 - p); fy = sb() * (1 - p) + 80 * p; }
      const base = () => { c.setTransform(1, 0, 0, 1, 0, 0); c.translate(W / 2, H / 2); c.scale(s0 * Z, s0 * Z); c.translate(0, -fy + (S.yo || 0)); };
      const tilt = mode === 'horizon';
      base();
      c.save();
      if (tilt) { c.translate(0, 70); c.rotate(S.th); c.translate(0, -70); }
      // the liquid: level in the world, clipped to the inside of the box
      c.save(); c.beginPath(); c.rect(g.ix0, g.iy0, g.ix1 - g.ix0, g.iy1 - g.iy0); c.clip();
      if (tilt) base();
      if (mode === 'stamp' && S.st_a < 1) c.globalAlpha = S.st_a;
      c.beginPath(); const ex = tilt ? 40 : 0; c.moveTo(g.ix0 - ex, g.iy1 + ex);
      for (let i = 0; i < N; i++) c.lineTo(xi(i), sb() - S.h[i]);
      c.lineTo(g.ix1 + ex, g.iy1 + ex); c.closePath();
      c.fillStyle = 'rgba(255,255,255,.94)'; c.fill();
      c.save(); c.clip();
      c.beginPath(); for (let i = 0; i < N; i++) { const x = xi(i), y = sb() - S.h[i]; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.strokeStyle = INK; c.lineWidth = 0.6; c.stroke();
      c.restore();
      c.restore(); c.restore(); base();
      if (S.jet) {
        const j = S.jet, tau = S.t - j.t0;
        if (tau >= 0 && tau <= 0.4) {
          const u = tau / 0.4, hg = j.H * Math.sin(Math.PI * Math.pow(u, 0.6)), w = j.w * (1 - u * 0.4), sy = surfAt(j.x) + 1.5;
          c.fillStyle = 'rgba(255,255,255,.94)'; c.beginPath(); c.moveTo(j.x - w, sy); c.quadraticCurveTo(j.x - w * 0.4, sy - hg * 0.6, j.x, sy - hg); c.quadraticCurveTo(j.x + w * 0.4, sy - hg * 0.6, j.x + w, sy); c.closePath(); c.fill();
        }
      }
      if (S.drop) {
        c.save();
        if (S.drop.age < 0.42 || S.drop.hit) { c.beginPath(); c.rect(-1e3, -1e3, 2e3, surfAt(S.drop.x) + 1e3); c.clip(); }
        c.fillStyle = INK; blob(c, S.drop); c.restore();
      }
      S.parts.forEach(p => { c.save(); c.globalAlpha = clamp(p.a * 2, 0, 1); c.fillStyle = INK; blob(c, p); c.restore(); });
      c.save();
      if (tilt) { c.translate(0, 70); c.rotate(S.th); c.translate(0, -70); }
      if (mode === 'stamp' && S.st_a < 1) c.globalAlpha = S.st_a;
      frame(c);
      c.restore();
    }
    return { step, draw, state: S, nameAt: jumpT + 1.1 + (mode === 'stamp' ? 0 : 0.1), get done() { return S.done; } };
  }
  function stage(ctx, W, H) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H); }
  // one unit in CSS pixels: the box (80 units) is about 29% of the smaller side of the screen
  const unitPx = (W, H) => Math.min(W, H) / 140 * 0.5;
  A._introFilm = film; // for the frame-by-frame comparison with the reference engine

  /* Moving between screens: the title settles in quietly. Nothing else moves. */
  A.depthNavigate = function () {
    const t = A.$('#title');
    if (t) { t.classList.remove('rise'); void t.offsetWidth; t.classList.add('rise'); }
  };
})();
