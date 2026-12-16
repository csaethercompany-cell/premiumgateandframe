/* Liquid 0.36: Charles's droplet (ui/liquid-droplet.js, his file, unchanged apart from the motion switch) in the
 * few places his read-me allows, and only those Liquid has as plain screens (never a dialog, the till, a
 * receipt or the paid-sale moment):
 *   reports-loading  a printed report preview that takes more than 1 second to build
 *   backup-complete  the Backups page, once a backup copy is saved
 *   empty-state      Reports, when the chosen period has no sales yet
 *   about-screen     About Liquid (from the Guide)
 * The droplet never waits for itself: data is shown the moment it is ready. Its loop stops when its screen goes. */
(function () {
  const A = window.A;
  window.LIQUID_DROPLET_OWN_MOTION = true; // Liquid's Animations switch decides, not the Windows setting

  // The colour behind the droplet: the first solid background up the page, so the square sits flush.
  function behind(el) {
    if (A.bgBehind) return 'rgb(' + A.bgBehind(el).map(Math.round).join(',') + ')';
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const c = getComputedStyle(e).backgroundColor;
      const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) continue;
      const p = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      if (p.length < 4 || p[3] >= 0.98) return c;
    }
    return getComputedStyle(document.body).backgroundColor || '#121214';
  }
  function isLight(c) {
    const p = (/rgba?\(([^)]+)\)/.exec(c) || [, '0,0,0'])[1].split(/[ ,/]+/).map(Number);
    return (0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2]) / 255 > 0.55;
  }
  const calm = () => !A.motionOn || !A.motionOn() || (A.lookState && A.lookState.motion === false);

  /* Starts the droplet inside host (a slot it fills). Returns the controller, or null. */
  function start(host, place, px, onDone) {
    if (!window.LiquidDroplet || !host || !host.isConnected) return null;
    const c = document.createElement('div'); c.className = 'lq-drop-c'; host.appendChild(c);
    const bg = behind(host), light = isLight(bg);
    const ctl = window.LiquidDroplet.play(c, { place, px, bg, mono: light ? '#111' : '', calm: calm(), onDone: why => { onDone && onDone(why); } });
    if (!ctl) return null;
    // A screen that is left takes its droplet with it: nothing keeps running in the background.
    const w = setInterval(() => { if (!c.isConnected) { clearInterval(w); ctl.stop(); } }, 1000);
    const stop = ctl.stop; ctl.stop = () => { clearInterval(w); stop(); };
    return ctl;
  }

  A.droplet = {
    /* Shows the droplet in host only if work takes over 1 second. Resolves with work's result the moment it is
     * ready; the caller then draws the result in host (which also takes the droplet away). */
    async wait(host, place, work, caption) {
      let ctl = null;
      const t = setTimeout(() => {
        if (!host.isConnected) return;
        host.innerHTML = '<div class="lq-drop" role="status"><p class="small muted">' + A.esc(caption || 'Working on it…') + '</p></div>';
        ctl = start(host.firstChild, place, 140);
        if (ctl) host.firstChild.insertBefore(host.firstChild.lastChild, host.firstChild.firstChild);
      }, 1000);
      try { return await work; }
      finally { clearTimeout(t); if (ctl) { ctl.finish(); setTimeout(() => ctl.stop(), 0); } }
    },
    /* One strike and calm (about 3.5 s) in host, then the slot folds away. */
    once(host, place, caption) {
      host.innerHTML = '<div class="lq-drop"><p class="small">' + A.esc(caption || '') + '</p></div>';
      const slot = host.firstChild;
      const ctl = start(slot, place, 110, () => { slot.classList.add('lq-drop-done'); });
      if (ctl) slot.insertBefore(slot.lastChild, slot.firstChild);
      return ctl;
    },
    /* Alive and drifting until stop() or the screen goes. */
    idle(host, place, px) { const ctl = start(host, place, px || 110); return ctl; }
  };

  /* ---------- the logo's water: Charles's droplet, in each look's own way (not Glass Effect) ----------
   * Plays on "Play the water" and when someone signs in. The paid-sale moment keeps each look's own animation.
   * Built on his "celebrate" droplet (one strike and calm); each look changes how it moves, never what it is. */
  const LOOK_DROP = {
    // Liquid: the full fluid feel, a little longer in the air
    flow: { ex: { O: 0.6, hold: 1.3, Ax: 10, Ay: 3.5, d2: 0.97 }, tail: 4.2 },
    // Executive: slow and weighty, one calm strike
    executive: { ex: { V0: 300, G: 2200, spring: 0.35, O: 0.1, hold: 0.9, sh: 1.4, d2: 0.975 }, mo: { damp: 0.99 }, tail: 3.8 },
    // Professional: quick and exact, no flourish
    professional: { ex: { D: 0.35, O: 0, hold: 0.3, spring: 0.3, sh: 1.2, d2: 0.94 }, mo: { damp: 0.975 }, tail: 2.3 },
    // Functional: a big, bold drop and a strong splash
    functional: { ex: { A: 13, V0: 380, sh: 2.6, hold: 0.5 }, mo: { r: 3.0, spl: 4.2, np: 8, jw: 1.5 }, tail: 2.8 },
    // Normal: friendly and bouncy
    normal: { ex: { spring: 1.4, rb: 82, K: 190, C: 6, hold: 0.9 }, tail: 3.5 },
    // Aesthetic: soft and graceful, drifts before it lands
    aesthetic: { ex: { G: 2300, V0: 320, Ax: 14, Ay: 5, O: 0.9, hold: 1.6, d0: 0.99, d2: 0.97 }, mo: { damp: 0.99 }, tail: 4.4 }
  };
  const playing = new WeakMap();
  function markDrop(span, mode) {
    const L = window.LiquidDroplet; if (!L || !L._mk || playing.has(span)) return false;
    const r = span.getBoundingClientRect(), S = Math.round(Math.min(r.width, r.height));
    if (S < 18 || r.bottom < 0 || r.top > innerHeight || getComputedStyle(span).visibility === 'hidden') return false;
    const svg = span.querySelector('svg'); if (!svg) return false;
    const ink = (svg.querySelector('rect[stroke]:not([stroke-opacity])') || svg.querySelector('rect')).getAttribute('stroke') || '#fff';
    const v = LOOK_DROP[mode] || LOOK_DROP.flow, base = L.VARIANTS.celebrate;
    const ex = Object.assign({}, base.ex, v.ex || {}), mo = Object.assign({}, L.MO, v.mo || {});
    // The droplet draws its box 80 units tall in a 140-unit canvas; the mark's box is 80% of the mark. So the canvas
    // is 1.4 times the mark, set so the two boxes sit exactly on each other, and clipped to the mark.
    const win = document.createElement('span'); win.className = 'lq-mark-drop';
    const C = Math.round(S * 1.4);
    win.style.cssText = 'position:absolute;left:0;top:0;width:' + S + 'px;height:' + S + 'px;overflow:hidden;pointer-events:none';
    const inner = document.createElement('span'); inner.style.cssText = 'position:absolute;left:' + Math.round(-0.2 * S) + 'px;top:' + Math.round(-0.1 * S) + 'px;width:' + C + 'px;height:' + C + 'px';
    win.appendChild(inner);
    if (getComputedStyle(span).position === 'static') span.style.position = 'relative';
    span.appendChild(win);
    const a = L._mk(inner, 'a2', C, { bg: behind(span), mono: ink, pad: 1, mo, ex, jumpT: ex.t0, tail: v.tail });
    // The mark sits on plates with gradients too, so the droplet clears to see-through instead of painting a square.
    const c2 = a.c, fill = c2.fillRect.bind(c2);
    c2.fillRect = (x, y, w, h) => { if (!x && !y && w === a.W && h === a.H) c2.clearRect(0, 0, w, h); else fill(x, y, w, h); };
    span.classList.add('dropping'); playing.set(span, a);
    const end = () => { a.stopped = true; win.remove(); span.classList.remove('dropping'); playing.delete(span); };
    a.still(0); a.play(end);
    setTimeout(() => { if (playing.get(span) === a) end(); }, (v.tail + 2) * 1000); // never longer than its story
    const w = setInterval(() => { if (!span.isConnected || !playing.has(span)) { clearInterval(w); if (playing.get(span) === a) end(); } }, 1000);
    return true;
  }
  /* Every Hairline on screen plays its look's droplet. Returns how many played. */
  A.droplet.marks = function (mode) {
    if (!mode || mode === 'liquid') return 0;
    let n = 0; document.querySelectorAll('.lq-hl').forEach(el => { if (!el.closest('.mode-prev') && el.getClientRects().length && markDrop(el, mode)) n++; });
    return n;
  };
  A.droplet.LOOK_DROP = LOOK_DROP;

  /* About Liquid: the full story, the version and who made it. */
  A.views.about = async function (el) {
    const v = (A.state.device && A.state.device.version) || '';
    el.innerHTML = '<div class="card about-liquid"><div class="about-drop" id="aboutDrop"></div>' +
      '<div><h2 style="margin:0 0 4px">Liquid' + (v ? ' <span class="muted small">' + A.esc(v) + '</span>' : '') + '</h2>' +
      '<p class="muted" style="margin:0 0 14px">Point of sale and stock for ' + A.esc((A.state.settings.company || {}).name || 'your business') + '.</p>' +
      '<p class="small muted" style="margin:0">Made by C\'saether Vision. Every sale is saved the moment it happens, and every number can be checked in Reports, Number check.</p>' +
      '<div class="row" style="margin-top:16px"><button class="btn small" id="aboutAgain">Play again</button></div></div></div>';
    const host = A.$('#aboutDrop');
    let ctl = start(host, 'about-screen', 220);
    A.$('#aboutAgain').onclick = () => { if (ctl) ctl.stop(); host.innerHTML = ''; ctl = start(host, 'about-screen', 220); };
  };
})();
