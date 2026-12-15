/* Liquid 0.24 "Depth": the way into Liquid, and the motion between screens.
 *
 * The entrance. Liquid opens on a dark stage. A hairline (the level) draws out from the middle while the
 * app gets ready; the company's Liquid box fills; the company name rises letter by letter out of the level;
 * then the whole stage lifts away like a sheet of water and the sign-in is underneath. About two seconds,
 * once each time Liquid starts. Any key or click skips it. With animations off it never plays.
 *
 * Speed rules: only transform and opacity move; every animation runs once and ends; nothing runs while idle.
 * The sign-in's light follows the pointer only while the pointer moves, then stops. */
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
    const letters = Array.from(name).slice(0, 48).map((c, i) => '<span class="ch" style="--i:' + i + '">' + (c === ' ' ? '&nbsp;' : A.esc(c)) + '</span>').join('');
    const el = document.createElement('div');
    el.className = 'entry';
    el.setAttribute('role', 'presentation');
    el.innerHTML = '<div class="entry-lift"><div class="entry-stage">' +
      '<div class="entry-mark">' + mark + '</div>' +
      '<div class="entry-name" aria-label="' + A.esc(name) + '"><span class="row">' + letters + '</span></div>' +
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
      at(Math.min(2300, 1550 + name.length * 18), finish);
    });
  };

  /* Moving between screens: the title rises out of the level line, which draws across under the top bar. */
  A.depthNavigate = function () {
    const t = A.$('#title'), bar = A.$('.levelbar');
    if (t) { t.classList.remove('rise'); void t.offsetWidth; t.classList.add('rise'); }
    if (bar) { bar.classList.remove('run'); void bar.offsetWidth; bar.classList.add('run'); }
  };

  /* Glass boxes floating at three depths behind the sign-in, each holding a still, level line of light.
   * They are drawn once; only the pointer moves them (a few pixels, nearer ones more). */
  A.stageBoxes = function () {
    const box = (id, lvl) => '<svg viewBox="0 0 200 200" aria-hidden="true"><defs><linearGradient id="sb' + id + '" x1="0" y1="0" x2="1" y2="1">' +
      '<stop offset="0" stop-color="#FFFFFF" stop-opacity=".5"/><stop offset=".45" stop-color="#FFFFFF" stop-opacity=".06"/><stop offset="1" stop-color="#FFFFFF" stop-opacity=".28"/></linearGradient>' +
      '<linearGradient id="sw' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sb-water)" stop-opacity=".55"/><stop offset="1" stop-color="var(--sb-water)" stop-opacity=".05"/></linearGradient></defs>' +
      '<rect x="8" y="8" width="184" height="184" rx="22" fill="rgba(255,255,255,.025)" stroke="url(#sb' + id + ')" stroke-width="1.6"/>' +
      '<path d="M 14 ' + lvl + ' H 186 V 172 Q 186 186 172 186 H 28 Q 14 186 14 172 Z" fill="url(#sw' + id + ')"/>' +
      '<path d="M 14 ' + lvl + ' H 186" stroke="#FFFFFF" stroke-opacity=".55" stroke-width="1.2"/></svg>';
    return '<div class="stage-boxes" aria-hidden="true">' +
      '<i class="sbx sb1" data-d="1.6">' + box(1, 120) + '</i><i class="sbx sb2" data-d=".8">' + box(2, 92) + '</i><i class="sbx sb3" data-d=".4">' + box(3, 140) + '</i></div>';
  };

  /* The sign-in stage: its light leans towards the pointer while the pointer moves, and stops when it stops. */
  A.stageLight = function (stage) {
    if (!stage || !A.motionOn() || A.isStill()) return;
    const glow = stage.querySelector('.stage-light'), boxes = Array.from(stage.querySelectorAll('.sbx'));
    if (!glow) return;
    let raf = 0, tx = 0, ty = 0;
    stage.addEventListener('pointermove', e => {
      const r = stage.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 60; ty = ((e.clientY - r.top) / r.height - 0.5) * 40;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; glow.style.transform = 'translate3d(' + tx.toFixed(1) + 'px,' + ty.toFixed(1) + 'px,0)';
        boxes.forEach(b => { const d = +b.dataset.d; b.style.setProperty('--px', (-tx * d * 0.35).toFixed(1) + 'px'); b.style.setProperty('--py', (-ty * d * 0.35).toFixed(1) + 'px'); }); });
    });
  };
})();
