/* Liquid 0.31: the two startup moments (Design Law, section 3), and the motion between screens.
 *
 *   Horizon, about 7 s: the first time Liquid starts on this computer, and again after an update. You start
 *     inside the water; the camera pulls back; the walls of the box arrive tipped and right themselves while
 *     the water stays level; then the droplet jumps and stays in mid-air, and the name is set.
 *   Stamp, about 3 s: every later start. The frame drops in and thuds, the liquid sloshes, the droplet jumps
 *     and lands (a jet and a small crown), the jet lets go of the droplet, and the name is set.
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
  const DROP = new Path2D('M50 21 C50 21 56.4 29 56.4 33.6 A6.4 6.4 0 0 1 43.6 33.6 C43.6 29 50 21 50 21 Z');
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const ease = t => t < 0 ? 0 : t > 1 ? 1 : t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const easeOut = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
  const span = (t, a, b) => clamp((t - a) / (b - a), 0, 1);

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
      const film = kind === 'horizon' ? horizon() : stamp();
      let t0 = 0, n = 0, slow = [], prev = 0, lastNow = 0, sw = 0, sh = 0, sd = 0;
      // The canvas follows the window: Liquid's window is maximised just after it shows, and a canvas sized before
      // that drew the Horizon off to one side. Checked on every frame (it costs nothing when nothing changed).
      const size = () => {
        const d = Math.min(2, window.devicePixelRatio || 1);
        if (innerWidth === sw && innerHeight === sh && d === sd) return;
        sw = innerWidth; sh = innerHeight; sd = d;
        cv.width = Math.round(sw * d); cv.height = Math.round(sh * d); ctx.setTransform(d, 0, 0, d, 0, 0);
      };
      size();
      const frame = now => {
        raf = 0;
        if (gone) return;
        size();
        n++;
        // The first frames while Liquid opens are always slow (the window is shown, maximised and the sign-in drawn
        // underneath). They are not counted, and the film starts after them, so it plays from its first frame.
        if (n <= 3) { stage(ctx, innerWidth, innerHeight); prev = now; raf = requestAnimationFrame(frame); return; }
        if (!t0) t0 = now;
        // Only a computer that is truly too slow (frames slower than about 14 a second) gets the still logo.
        if (slow.length < 8) { slow.push(now - prev); prev = now; if (slow.length === 8 && slow.reduce((a, b) => a + b, 0) / 8 > 70) { cv.remove(); still(); return; } }
        const t = (now - t0) / 1000, dt = lastNow ? Math.min(0.05, (now - lastNow) / 1000) : 0.016;
        lastNow = now;
        film.draw(ctx, innerWidth, innerHeight, t, dt);
        if (t >= film.nameAt) el.classList.add('named');
        if (t >= film.length) { setTimeout(finish, 350); return; }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    });
  };

  /* ---------- the water: 84 columns of springs, inside the box ---------- */
  function water() {
    const h = new Float32Array(COLS), v = new Float32Array(COLS);
    return {
      h, v,
      step(dt) {
        const n = Math.max(1, Math.ceil(dt / (1 / 240))), d = dt / n;
        for (let k = 0; k < n; k++) {
          for (let i = 0; i < COLS; i++) {
            const l = h[i > 0 ? i - 1 : 1], r = h[i < COLS - 1 ? i + 1 : COLS - 2];
            v[i] += (900 * (l + r - 2 * h[i]) - 9 * h[i] - 3.2 * v[i]) * d;
          }
          for (let i = 0; i < COLS; i++) h[i] = clamp(h[i] + v[i] * d, -14, 14);
        }
      },
      push(at, amount, width) { const c = at * (COLS - 1), w = width || 3; for (let i = 0; i < COLS; i++) { const q = (i - c) / w; v[i] += amount * Math.exp(-q * q); } },
      slosh(amount) { for (let i = 0; i < COLS; i++) v[i] += amount * (i / (COLS - 1) * 2 - 1); }
    };
  }

  /* Draws the box at (cx, cy), unit = one logo unit in pixels, tipped by angle (radians). The water is level in
   * the world whatever the box does: it is drawn in world space and clipped to the inside of the box. */
  function drawBox(ctx, cx, cy, unit, angle, w, level, frameAlpha, edges) {
    ctx.save();
    ctx.translate(cx, cy); ctx.rotate(angle);
    // inside of the box
    ctx.save();
    ctx.beginPath(); ctx.rect(-50 * unit + 11.2 * unit, -50 * unit + 11.2 * unit, 77.6 * unit, 77.6 * unit); ctx.clip();
    ctx.rotate(-angle);
    const half = 80 * unit, y0 = (level - 50) * unit;
    ctx.beginPath(); ctx.moveTo(-half, half * 2);
    for (let i = 0; i < COLS; i++) { const x = -half + (2 * half) * i / (COLS - 1); ctx.lineTo(x, y0 + w.h[i] * unit * 0.55); }
    ctx.lineTo(half, half * 2); ctx.closePath();
    ctx.fillStyle = INK; ctx.fill();
    ctx.restore();
    if (frameAlpha > 0) {
      ctx.globalAlpha = frameAlpha;
      const s = 80 * unit, o = -50 * unit + 10 * unit;
      if (edges) {
        ctx.lineWidth = Math.max(1, 1.1 * unit);
        ctx.strokeStyle = RED; ctx.strokeRect(o - 0.6 * unit, o, s, s);
        ctx.strokeStyle = CYAN; ctx.strokeRect(o + 0.6 * unit, o, s, s);
      }
      ctx.lineWidth = 2.4 * unit; ctx.strokeStyle = INK; ctx.strokeRect(o, o, s, s);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
  function drawDrop(ctx, cx, cy, unit, dy, scaleY, alpha) {
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx - 50 * unit, cy - 50 * unit + dy * unit);
    ctx.scale(unit, unit);
    ctx.translate(50, 30); ctx.scale(1 / Math.sqrt(scaleY), scaleY); ctx.translate(-50, -30);
    ctx.fillStyle = INK; ctx.fill(DROP);
    ctx.restore();
  }
  function stage(ctx, W, H) { ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H); }
  const boxUnit = (W, H) => Math.round(Math.min(W, H) * 0.30) / 100;

  /* ---------- Horizon ---------- */
  function horizon() {
    const w = water();
    let tilt = 0, tiltV = 0, lastTilt = 0, jumped = false;
    return {
      length: 7.0, nameAt: 5.6,
      draw(ctx, W, H, t, dt) {
        stage(ctx, W, H);
        const unit = boxUnit(W, H), cx = W / 2, cy = H / 2 - unit * 8;
        // the water keeps moving softly while we are inside it
        if (t < 1.9) { w.push((Math.sin(t * 1.7) + 1) / 2, 40 * dt, 7); w.push((Math.cos(t * 1.3) + 1) / 2, -30 * dt, 9); }
        // camera: inside the water, then pulling back to the box
        const pull = ease(span(t, 1.0, 2.4));
        const zoom = 7 - 6 * pull;
        const focusY = 55 - 5 * pull;          // the surface itself fills the screen, then the middle of the box
        // the walls arrive tipped (1.9 s) and right themselves by 2.9 s with a little settle; the water stays level
        if (t >= 1.9) { tiltV += (-60 * tilt - 9 * tiltV) * dt; tilt += tiltV * dt; } else tilt = -0.26;
        w.slosh((tilt - lastTilt) * 90); lastTilt = tilt;
        // the droplet: jumps at 4.4 s and stays in mid-air
        if (!jumped && t >= 4.4) { jumped = true; w.push(0.5, -160, 2.2); }
        w.step(dt);
        ctx.save();
        ctx.translate(cx, cy); ctx.scale(zoom, zoom); ctx.translate(-cx, -cy - (focusY - 50) * unit * (1 - pull) * 0.9);
        const frameA = span(t, 1.9, 2.5);
        drawBox(ctx, cx, cy, unit, t < 1.9 ? -0.26 : tilt, w, 54, frameA, true);
        if (jumped) {
          const q = span(t, 4.4, 5.05);
          // from the surface (centre about 26 units below its still place) up to its still place, slowing at the top
          drawDrop(ctx, cx, cy, unit, 26 * (1 - easeOut(q)), 1 + 0.25 * (1 - q) * (q < 1 ? 1 : 0), Math.min(1, q * 4));
        }
        ctx.restore();
      }
    };
  }

  /* ---------- Stamp ---------- */
  function stamp() {
    const w = water();
    let hit = false, landed = false, jumped = false;
    const crown = [];
    return {
      length: 3.2, nameAt: 2.4,
      draw(ctx, W, H, t, dt) {
        stage(ctx, W, H);
        const unit = boxUnit(W, H), cx = W / 2, cy = H / 2 - unit * 8;
        // the frame falls (0.2 to 0.5 s), speeding up, and thuds
        const f = span(t, 0.2, 0.5);
        let dy = -(H / 2 + 60 * unit) * (1 - f * f), squash = 1, shake = 0;
        if (t >= 0.5 && !hit) { hit = true; w.slosh(70); w.push(0.15, 90, 5); w.push(0.85, -60, 5); }
        if (t >= 0.5 && t < 0.62) { const k = span(t, 0.5, 0.62); squash = 1 - 0.035 * Math.sin(k * Math.PI); shake = Math.sin(k * Math.PI * 3) * 2 * (1 - k); }
        // the droplet leaves the water at 1.1 s, reaches the top at 1.5 s, falls back at 1.9 s, lands at 2.2 s
        if (!jumped && t >= 1.1) { jumped = true; w.push(0.5, -120, 2.4); }
        if (!landed && t >= 2.2) {
          landed = true; w.push(0.5, 220, 2);
          for (let k = 0; k < 6; k++) crown.push({ a: Math.PI * (0.15 + 0.7 * k / 5), r: 0 });
        }
        w.step(dt);
        ctx.save();
        ctx.translate(shake, dy);
        ctx.translate(cx, cy + 40 * unit); ctx.scale(1 + (1 - squash) * 0.6, squash); ctx.translate(-cx, -cy - 40 * unit);
        drawBox(ctx, cx, cy, unit, 0, w, 54, t < 0.2 ? 0 : 1, true);
        ctx.restore();
        if (jumped && t < 2.2) {
          // up (1.1 to 1.5), a breath at the top, down (1.9 to 2.2)
          const up = easeOut(span(t, 1.1, 1.5)), down = span(t, 1.9, 2.2);
          const y = 26 * (1 - up) + 26 * down * down;
          drawDrop(ctx, cx, cy, unit, y, 1 + 0.2 * down, 1);
        }
        if (landed) {
          // the jet rises out of the splash and lets go of the droplet, which settles in its still place
          const j = span(t, 2.2, 2.55), rise = span(t, 2.4, 2.95);
          if (j < 1) {
            const top = 54 - 16 * Math.sin(j * Math.PI);
            ctx.fillStyle = INK; ctx.fillRect(cx - 1.6 * unit, cy + (top - 50) * unit, 3.2 * unit, (54 - top) * unit + 1);
          }
          crown.forEach(c => {
            c.r += dt * 26;
            const a = 1 - span(t, 2.2, 2.6);
            if (a <= 0) return;
            ctx.globalAlpha = a; ctx.fillStyle = INK;
            ctx.beginPath(); ctx.arc(cx + Math.cos(c.a) * c.r * unit * -1, cy + (54 - 50) * unit - Math.sin(c.a) * c.r * unit * 0.8, 1.1 * unit, 0, Math.PI * 2); ctx.fill();
            ctx.globalAlpha = 1;
          });
          if (t >= 2.4) drawDrop(ctx, cx, cy, unit, 14 * (1 - easeOut(rise)), 1, Math.min(1, rise * 5));
        }
      }
    };
  }

  /* Moving between screens: the title settles in quietly. Nothing else moves. */
  A.depthNavigate = function () {
    const t = A.$('#title');
    if (t) { t.classList.remove('rise'); void t.offsetWidth; t.classList.add('rise'); }
  };
})();
