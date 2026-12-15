/* Liquid 0.24 "Depth": the way into Liquid, and the motion between screens.
 *
 * The entrance. Liquid opens on a dark stage. A hairline (the level) draws out from the middle while the
 * app gets ready; the company's Liquid box fills; the company name rises as one line out of the level;
 * then the stage lifts away and the sign-in is underneath. About 1.6 seconds, once each time Liquid
 * starts. Any key or click skips it. With animations off, or in a still look, it never plays.
 *
 * 0.27 "Calm": motion is kept for the way in and for moments that mean something (a sale paid, an error).
 * Speed rules: only transform and opacity move; every animation runs once and ends; nothing runs while idle. */
(function () {
  const A = window.A;
  let played = false;

  A.entrance = function (settings, branchName) {
    if (played || !A.motionOn || !A.motionOn() || A.isStill()) { played = true; return Promise.resolve(); }
    played = true;
    const s = settings || A.state.settings || {}, co = s.company || {};
    const name = String(co.name || 'Liquid');
    const mark = A.hasBrandMark && A.hasBrandMark(s) ? A.liquidCo(112, { onDark: true, settings: s })
      : !co.logo && A.liquidCo ? A.liquidCo(112, { onDark: true, monogram: true, settings: s }) : A.liquid(112, { onDark: true });
    const el = document.createElement('div');
    el.className = 'entry';
    el.setAttribute('role', 'presentation');
    el.innerHTML = '<div class="entry-lift"><div class="entry-stage">' +
      '<div class="entry-mark">' + mark + '</div>' +
      '<div class="entry-name" aria-label="' + A.esc(name) + '"><span class="row">' + A.esc(name.slice(0, 48)) + '</span></div>' +
      '<div class="entry-line"></div>' +
      '<div class="entry-sub">' + A.esc([branchName, 'Point of sale'].filter(Boolean).join('  ·  ')) + '</div>' +
      '</div><div class="entry-foot"><i class="lv"></i>runs on <b>Liquid</b></div></div>';
    document.body.appendChild(el);
    return new Promise(resolve => {
      const timers = [];
      const at = (ms, fn) => timers.push(setTimeout(fn, ms));
      let gone = false;
      const finish = () => {
        if (gone) return; gone = true;
        timers.forEach(clearTimeout);
        document.removeEventListener('keydown', skip, true); el.removeEventListener('pointerdown', skip);
        el.classList.add('out');
        setTimeout(() => { el.remove(); }, 760);
        resolve();
      };
      const skip = e => { if (e) { e.preventDefault(); e.stopPropagation(); } finish(); };
      document.addEventListener('keydown', skip, true);
      el.addEventListener('pointerdown', skip);
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('go')));
      at(380, () => { if (A.motion) A.motion.pour(); });
      at(1600, finish);
    });
  };

  /* Moving between screens: the title settles in quietly. Nothing else moves. */
  A.depthNavigate = function () {
    const t = A.$('#title');
    if (t) { t.classList.remove('rise'); void t.offsetWidth; t.classList.add('rise'); }
  };

})();
