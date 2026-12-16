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
