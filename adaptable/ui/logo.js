/* The Liquid look: the three modes, the Animations switch, and the living logo.
 *
 * The logo is a glass box holding liquid. The liquid is simulated as real water: its surface is a row
 * of springs (a small wave model), so a tap makes ripples that travel and bounce off the glass, a
 * page change sloshes it, signing in pours it in, and a paid sale drops the droplet in with a splash.
 * When the water is still, the animation loop stops completely and the logo is exactly the drawn mark.
 *
 *   professional  nothing moves, ever; one-colour static logo (executive and functional too)
 *   normal, liquid, aesthetic
 *                 the water moves only when something happens: signing in pours it, a paid sale drops the
 *                 droplet in, an error recoils, a page change gives a small settle, and a hand on the logo
 *                 itself stirs it. Ordinary presses and mouse movement never move it (0.27 "Calm").
 * Every screen asks this one motion layer to move things ("nudge", "navigate", "success", "error", "pour"). */
(function () {
  const A = window.A;
  // 'liquid' is Glass Effect (the look Liquid had up to 0.30, kept exactly); 'flow' is the new Liquid look (Design Law, 0.31).
  const MODES = ['professional', 'executive', 'functional', 'normal', 'liquid', 'aesthetic', 'flow'];
  /* The still looks: nothing moves, flat and sharp. Executive and Functional build on Professional. */
  const STILL = ['professional', 'executive', 'functional'];
  A.isStill = m => STILL.indexOf(m || A.lookState.mode) >= 0;

  /* ---------- tunable feel (one place) ---------- */
  const FEEL = {
    cols: 30,                 // springs across the surface
    wave: 1300,               // how fast a wave travels
    restore: 7,               // pull back to the drawn surface
    damping: 4,               // how quickly the water calms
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
  A.motionOn = () => !A.isStill() && A.lookState.motion;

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

  function lumOf(hex) { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return 0; const n = parseInt(m[1], 16); return (0.299 * (n >> 16) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; }
  function mixHex(a, b, t) {
    const x = parseInt(String(a || '#000000').slice(1), 16), y = parseInt(String(b || '#000000').slice(1), 16);
    const c = (s) => Math.round(((x >> s) & 255) + (((y >> s) & 255) - ((x >> s) & 255)) * t);
    return '#' + [16, 8, 0].map(s => ('0' + c(s).toString(16)).slice(-2)).join('');
  }
  /* Adaptable: the company colour becomes the room, not just the furniture. A deep brand colour gives a
   * deep tinted room with its second colour (or silver) on the main buttons; a light brand colour gives
   * a pale tinted room. Text stays near-white or near-black so it is always easy to read. */
  const ADAPT_VARS = ['--bg', '--bg-2', '--panel', '--panel-2', '--plate', '--line', '--line-2', '--text', '--muted', '--soft', '--soft-2', '--metal', '--side-bg', '--side-text'];
  function adaptable(l) {
    const p = /^#[0-9a-f]{6}$/i.test(l.primary || '') ? l.primary : '#1B1C1E';
    const ink = '#0E0F11';
    if (lumOf(p) < 0.5) {
      // One colour: the main buttons are the company colour itself, lifted so it reads on the deep room.
      // (Silver or a second colour on top of a tinted room was confusing.) A grey brand keeps brushed silver.
      const coloured = hexToHsl(p).s >= 0.22;
      const m0 = coloured ? mixHex(p, '#FFFFFF', 0.38) : '#8E9197', m1 = coloured ? mixHex(p, '#FFFFFF', 0.56) : '#ECEDEE';
      return { base: 'dark', onPrimary: '#0A0A0A', vars: {
        '--bg': mixHex(p, ink, 0.8), '--bg-2': mixHex(p, ink, 0.72), '--panel': mixHex(p, ink, 0.68), '--panel-2': mixHex(p, ink, 0.6), '--plate': mixHex(p, ink, 0.62),
        '--line': 'rgba(255,255,255,.09)', '--line-2': 'rgba(255,255,255,.17)', '--text': '#F3F3F4', '--muted': mixHex(p, '#FFFFFF', 0.62),
        '--soft': 'rgba(255,255,255,.07)', '--soft-2': 'rgba(255,255,255,.11)',
        '--metal': 'linear-gradient(135deg, ' + m0 + ' 0%, ' + m1 + ' 40%, ' + m0 + ' 75%, ' + m1 + ' 100%)',
        '--side-bg': mixHex(p, ink, 0.55), '--side-text': mixHex(p, '#FFFFFF', 0.7) } };
    }
    const deepText = mixHex(p, '#000000', 0.82);
    return { base: 'light', onPrimary: lumOf(p) > 0.62 ? '#0A0A0A' : '#F4F4F5', vars: {
      '--bg': mixHex(p, '#F5F5F6', 0.86), '--bg-2': mixHex(p, '#FFFFFF', 0.9), '--panel': mixHex(p, '#FFFFFF', 0.95), '--panel-2': mixHex(p, '#FFFFFF', 0.88), '--plate': mixHex(p, '#FFFFFF', 0.8),
      '--line': 'rgba(0,0,0,.08)', '--line-2': 'rgba(0,0,0,.15)', '--text': deepText, '--muted': mixHex(p, '#000000', 0.5),
      '--soft': mixHex(p, '#FFFFFF', 0.86), '--soft-2': mixHex(p, '#FFFFFF', 0.8),
      '--side-bg': mixHex(p, '#FFFFFF', 0.72), '--side-text': mixHex(p, '#000000', 0.55) } };
  }

  /* ---------- a theme for every look (0.35) ----------
   * Each look of the Design Law keeps its own theme in look.looks[mode] = { own, primary, accent, theme }:
   *   own      true: the look's own colours (Functional yellow, Normal coral, Aesthetic terracotta ...)
   *   primary  the main colour: it takes the place of the look's signature colour
   *   accent   the second colour: soft highlights, and the bright colour on black bars
   *   theme    'light', 'dark' or 'adaptable' (the room tinted from the main colour)
   * Glass Effect ('liquid') keeps the company-wide fields (primary, accent, theme, side) exactly as before.
   * Colours become --k-* custom properties that ui/looks.css uses in place of each look's fixed colours. */
  const HEX = /^#[0-9a-f]{6}$/i;
  A.NATIVE_SHADE = { flow: 'dark', executive: 'dark', professional: 'light', functional: 'light', normal: 'light', aesthetic: 'light' };
  A.NATIVE_COLOURS = { flow: ['#FF3D9A', '#2F7BFF'], executive: ['#F4F4F5', '#8B8C92'], professional: ['#111317', '#3B6FD8'], functional: ['#FFD400', '#000000'], normal: ['#EE6A43', '#1E1A16'], aesthetic: ['#B5573B', '#26301F'] };
  A.lookTheme = function (look, mode) {
    const l = look || {}, r = (l.looks && typeof l.looks === 'object' && l.looks[mode]) || {};
    const own = r.own !== false || !HEX.test(r.primary || '');
    const nat = A.NATIVE_COLOURS[mode] || ['#1B1C1E', '#A8A9AD'];
    return { own, primary: own ? nat[0] : r.primary.toUpperCase(), accent: own ? nat[1] : (HEX.test(r.accent || '') ? r.accent.toUpperCase() : r.primary.toUpperCase()),
      theme: ['light', 'dark', 'adaptable'].indexOf(r.theme) >= 0 ? r.theme : (A.NATIVE_SHADE[mode] || 'light') };
  };
  const onColour = c => lumOf(c) > 0.6 ? '#0A0A0A' : '#FFFFFF';
  // A colour made light enough to read on a dark room (or on a black bar).
  function lift(c, min) { let t = 0; while (lumOf(mixHex(c, '#FFFFFF', t)) < min && t < 0.9) t += 0.06; return mixHex(c, '#FFFFFF', t); }
  // A colour made deep enough to read on paper.
  function deepen(c, max) { let t = 0; while (lumOf(mixHex(c, '#000000', t)) > max && t < 0.9) t += 0.06; return mixHex(c, '#000000', t); }
  const K_VARS = ['--k-sig', '--k-sig-text', '--k-on-sig', '--k-sig-2', '--k-on-sig-2', '--k-ink', '--k-on-ink', '--k-tint', '--k-base', '--wave-1', '--wave-2'];
  /* The --k-* values for a look with a theme. dark: the room is dark. */
  function lookColours(mode, t, dark) {
    // A grey or black main colour with a real second colour (Charcoal and gold): the second colour leads.
    const p = hexToHsl(t.primary).s < 0.15 && hexToHsl(t.accent).s >= 0.25 ? t.accent : t.primary, a = p === t.primary ? t.accent : t.primary, v = {};
    const sig = dark ? lift(p, 0.42) : lumOf(p) > 0.9 ? deepen(p, 0.75) : p;
    // the main colour as text on the room: deep enough on paper, light enough on a dark room
    v['--k-sig-text'] = dark ? lift(p, 0.5) : deepen(p, 0.42);
    v['--k-sig'] = sig; v['--k-on-sig'] = onColour(sig);
    // the bright one for black bars and dark rooms: the second colour when it is light enough, else the main colour lifted
    const sig2 = lumOf(a) >= 0.5 ? a : lift(p, 0.55);
    v['--k-sig-2'] = sig2; v['--k-on-sig-2'] = onColour(sig2);
    const ink = dark ? mixHex(p, '#FFFFFF', 0.8) : deepen(mixHex(p, '#101010', 0.45), 0.2);
    v['--k-ink'] = ink; v['--k-on-ink'] = onColour(ink);
    v['--k-tint'] = hexToHsl(a).s >= 0.15 ? a : p;
    if (mode === 'flow') {
      v['--wave-1'] = dark ? lift(p, 0.3) : p;
      v['--wave-2'] = dark ? lift(hexToHsl(a).s >= 0.22 ? a : mixHex(p, '#2F7BFF', 0.5), 0.3) : (hexToHsl(a).s >= 0.22 ? a : mixHex(p, '#2F7BFF', 0.5));
      delete v['--k-sig']; delete v['--k-on-sig'];   // Liquid's main button stays pearl (dark) or ink (light)
    }
    return v;
  }

  /* Applies the company look and this person's mode at once, with no reload. */
  A.applyLook = function (look, user) {
    const l = look || {};
    const root = document.documentElement;
    const eff = A.effectiveLook(l, user === undefined ? A.state && A.state.user : user);
    // The company colours always travel as --co-primary and --co-accent. Glass Effect paints the whole app with
    // them (as before); the other looks set their own --primary and use the company colour only where the law says.
    root.style.setProperty('--co-primary', /^#[0-9a-f]{6}$/i.test(l.primary || '') ? l.primary : '#1B1C1E');
    root.style.setProperty('--co-accent', /^#[0-9a-f]{6}$/i.test(l.accent || '') ? l.accent : (/^#[0-9a-f]{6}$/i.test(l.primary || '') ? l.primary : '#A8A9AD'));
    if (eff.mode === 'liquid') { if (l.primary) root.style.setProperty('--primary', l.primary); if (l.accent) root.style.setProperty('--accent', l.accent); }
    else { root.style.removeProperty('--primary'); root.style.removeProperty('--accent'); }
    A.lookState.mode = eff.mode; A.lookState.motion = eff.motion;
    root.dataset.mode = eff.mode;
    // Flat and square: Professional and Functional. (Executive is still in the water sense, but has its own Draw motion.)
    if (eff.mode === 'professional' || eff.mode === 'functional') root.dataset.pro = ''; else root.removeAttribute('data-pro');
    // Each look of the Design Law carries its own room (Liquid and Executive dark; the others on their own paper).
    // Theme, Adaptable and the side-menu colour belong to Glass Effect, which is kept exactly as it was.
    const room = { flow: 'dark', executive: 'dark', professional: 'light', functional: 'light', normal: 'light', aesthetic: 'light' }[eff.mode];
    // The side menu: classic (light menu, dark plates), light, dark, or in the company colour.
    root.dataset.side = !room && ['light', 'dark', 'brand'].indexOf(l.side) >= 0 ? l.side : 'classic';
    // The person's Animations switch. Each look then moves only in its own way (ui/looks.css).
    root.dataset.motion = eff.motion && eff.mode !== 'functional' ? 'on' : 'off';
    // How figures appear: each look has its own style; Adaptable lets the company pick Still, Normal or Liquid.
    A.lookState.fx = !eff.motion ? 'still' : l.theme === 'adaptable' && eff.mode === 'liquid' ? (['still', 'normal', 'liquid'].indexOf(l.adaptMotion) >= 0 ? l.adaptMotion : 'normal')
      : eff.mode === 'functional' ? 'still' : eff.mode === 'executive' ? 'aesthetic' : A.isStill(eff.mode) ? 'pro' : eff.mode === 'liquid' || eff.mode === 'flow' ? 'liquid' : eff.mode === 'aesthetic' ? 'aesthetic' : 'normal';
    root.dataset.fx = A.lookState.fx;
    // Light (the default), Dark, or Adaptable: every surface tinted from the company colour.
    // Glass Effect reads the company-wide fields; every other look reads its own theme (look.looks[mode]).
    const lt = room ? A.lookTheme(l, eff.mode) : null;
    A.lookState.theme = lt;
    const adapt = room ? (lt.theme === 'adaptable' ? adaptable({ primary: lt.primary }) : null) : (l.theme === 'adaptable' ? adaptable(l) : null);
    ADAPT_VARS.concat(K_VARS).forEach(k => root.style.removeProperty(k));
    root.style.removeProperty('--on-primary');
    if (adapt) {
      // A look keeps its own soft highlights and finish; only the room and the ink take the tint.
      Object.keys(adapt.vars).forEach(k => { if (!room || ['--metal', '--soft', '--soft-2', '--side-bg', '--side-text'].indexOf(k) < 0) root.style.setProperty(k, adapt.vars[k]); });
      if (room) root.style.setProperty('--k-base', adapt.vars['--panel']);
      root.dataset.adapt = 'on';
    } else delete root.dataset.adapt;
    root.dataset.theme = room ? (adapt ? adapt.base : lt.theme) : (adapt ? adapt.base : (l.theme === 'dark' ? 'dark' : 'light'));
    if (room && !lt.own) { const kv = lookColours(eff.mode, lt, root.dataset.theme === 'dark'); Object.keys(kv).forEach(k => root.style.setProperty(k, kv[k])); }
    const dark = root.dataset.theme === 'dark';
    const g = A.glowFor(l, dark);
    // Text on the company colour: dark on a light colour, light on a dark one. In Liquid the main colour is the edge-light pair.
    if (room) { /* each look sets its own text-on-colour in looks.css */ }
    else if (eff.mode === 'liquid') root.style.setProperty('--on-primary', lumOf(mixHex(g[0], '#FFFFFF', 0.07)) > 0.6 ? '#0A0A0A' : '#FFFFFF');
    else if (adapt && adapt.onPrimary) root.style.setProperty('--on-primary', adapt.onPrimary);
    else if (!dark) root.style.setProperty('--on-primary', lumOf(l.primary) > 0.62 ? '#0A0A0A' : '#F4F4F5');
    A.lookState.glowLeft = g[0]; A.lookState.glowRight = g[1]; A.lookState.primary = l.primary || '#1B1C1E';
    root.style.setProperty('--lq-left', g[0]);
    root.style.setProperty('--lq-right', g[1]);
    // Liquid's wave takes the company colours; a grey or black brand gets the signature pink and blue.
    // (A Liquid theme has already set its own wave colours above.)
    const sig = hexToHsl(l.primary).s < 0.22;
    if (!(lt && !lt.own && eff.mode === 'flow')) {
      root.style.setProperty('--wave-1', sig ? '#FF3D9A' : (l.primary || '#FF3D9A'));
      root.style.setProperty('--wave-2', sig ? '#2F7BFF' : (l.accent && hexToHsl(l.accent).s >= 0.22 ? l.accent : mixHex(l.primary, '#2F7BFF', 0.5)));
    }
    root.dataset.anim = 'liquid';
    // Liquid's wave: one fixed element behind everything, made once (it is hidden in the other looks).
    if (eff.mode === 'flow' && document.body && !document.getElementById('flowWave')) {
      const wave = document.createElement('div'); wave.id = 'flowWave'; wave.className = 'flow-wave'; wave.setAttribute('aria-hidden', 'true'); document.body.appendChild(wave);
    }
    refreshLogos();
    wire();
  };

  /* ---------- the logo ---------- */
  let seq = 0;
  /* The Hairline mark (Design Law, the logo system): a thin square frame holding solid liquid in its lower part,
   * the droplet in mid-air just after it leaves the water. Square corners, no glow, bevel or gradient. At 24 px
   * and below the faint red and cyan edge is dropped. Ledger Block is its one-colour paper twin: a heavier frame,
   * used on papers and in the Professional and Functional looks. */
  const DROP = 'M50 21 C50 21 56.4 29 56.4 33.6 A6.4 6.4 0 0 1 43.6 33.6 C43.6 29 50 21 50 21 Z';
  A.hairline = function (size, opts) {
    const o = opts || {}, ink = o.ink || '#FFFFFF', edges = o.edges && (size || 24) > 24;
    const lb = !!o.ledger, sw = lb ? 7 : 2.4, inset = lb ? 12 : 10, lw = 100 - inset * 2;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="' + A.esc(o.label || 'Liquid') + '">' +
      (edges ? '<rect x="9.4" y="10" width="80" height="80" fill="none" stroke="#FF285A" stroke-opacity=".7" stroke-width="1.1"/><rect x="10.6" y="10" width="80" height="80" fill="none" stroke="#1EDCFF" stroke-opacity=".7" stroke-width="1.1"/>' : '') +
      '<rect x="' + inset + '" y="' + inset + '" width="' + lw + '" height="' + lw + '" fill="none" stroke="' + ink + '" stroke-width="' + sw + '"/>' +
      '<g class="hl-water"><rect x="' + (inset + (lb ? 0 : 1.2)) + '" y="54" width="' + (lw - (lb ? 0 : 2.4)) + '" height="' + (100 - inset - 54 - (lb ? 0 : 1.2)) + '" fill="' + ink + '"/></g>' +
      '<path class="hl-drop" d="' + DROP + '" fill="' + ink + '"/></svg>';
  };
  /* Which mark each look uses (Design Law, the seven looks). */
  function markFor(mode, dark) {
    const ink = dark ? '#FFFFFF' : '#121214';
    if (mode === 'professional' || mode === 'functional') return { ledger: true, ink: mode === 'functional' && !dark ? '#000000' : ink };
    if (mode === 'aesthetic') return { ink: dark ? '#EEE8DF' : '#26301F' };
    if (mode === 'flow') return { ink: dark ? '#FFFFFF' : '#121214', edges: true };
    return { ink, edges: mode === 'executive' || mode === 'normal' };
  }
  /* A Liquid mark for the current mode. size in pixels. opts.label for screen readers, opts.onDark. */
  A.liquid = function (size, opts) {
    const M = window.LIQUID_MARKS || {};
    const mode = A.lookState.mode;
    const dark = opts && opts.onDark !== undefined ? !!opts.onDark : document.documentElement.dataset.theme === 'dark';
    const box = 'style="width:' + (size || 24) + 'px;height:' + (size || 24) + 'px"';
    // Every look but Glass Effect carries the Hairline (or its Ledger Block twin). It is drawn, not simulated:
    // nothing about it runs while it is on screen.
    if (mode !== 'liquid') return '<span class="lq-logo lq-hl" data-hl="' + mode + '"' + (dark ? ' data-dark="1"' : '') + ' ' + box + '>' + A.hairline(size || 24, Object.assign({ label: opts && opts.label }, markFor(mode, dark))) + '</span>';
    // Glass Effect keeps its glass box exactly as it was. The full mark carries soft-focus layers that are costly
    // to redraw while the water moves; at small sizes (the sidebar) they cannot be seen anyway, so small logos
    // use the lighter drawing of the same mark.
    const src = (size || 24) < 64 ? M.normal : M.liquid;
    if (!src) return '';
    const p = 'lq' + (++seq) + '_';
    const svg = src.split('{{P}}').join(p).split('{{L}}').join(A.lookState.glowLeft || '#FF3D9A').split('{{R}}').join(A.lookState.glowRight || '#2F7BFF')
      .split('{{A}}').join('role="img" aria-label="' + A.esc((opts && opts.label) || 'Liquid') + '"');
    return '<span class="lq-logo" data-p="' + p + '"' + (dark ? ' data-dark="1"' : '') + ' ' + box + '>' + svg + '</span>';
  };
  function refreshLogos() {
    // A mode change swaps every logo on screen for the right version.
    // Look pictures (Design, My look) always show their own look's mark, whatever look is on.
    if (A.miniLogo) A.$$('[data-prev]').forEach(p => { p.innerHTML = A.miniLogo(p.dataset.prev); });
    A.$$('.lq-logo').forEach(el => {
      if (el.closest('[data-prev]')) return;
      const w = parseInt(el.style.width, 10) || 24, o = el.dataset.dark || el.closest('.on-dark') ? { onDark: true } : {};
      const tmp = document.createElement('div'); tmp.innerHTML = el.dataset.co && A.liquidCo ? A.liquidCo(w, Object.assign(o, { monogram: el.dataset.co === 'mono' })) : A.liquid(w, o);
      if (tmp.firstChild) el.replaceWith(tmp.firstChild);
    });
  }

  /* ---------- ink that can always be seen ----------
   * A mark's ink used to follow the page's light or dark setting, so a white mark could land on a white box
   * (Normal's company box) or a dark one on a dark plate. Charles, Dec 16: "Sometimes not visible especially
   * when you press black and white designs." Now every Hairline mark and every dark plate reads the colour
   * that is really behind it and takes the ink that shows on it. Only colours change, nothing moves. */
  function rgbOf(s) {
    const out = [], re = /rgba?\(([^)]+)\)|color\(srgb ([^)]+)\)/g; let m;
    while ((m = re.exec(s))) {
      const p = (m[1] || m[2]).split(/[ ,/]+/).filter(Boolean).map(Number);
      const c = m[1] ? p.slice(0, 3) : p.slice(0, 3).map(x => x * 255);
      out.push({ c, a: p.length > 3 ? p[3] : 1 });
    }
    return out;
  }
  /* The colour really behind el: its first solid background, or the average of a gradient's solid stops. */
  function bgBehind(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e), solid = rgbOf(cs.backgroundColor)[0];
      if (solid && solid.a >= 0.9) return solid.c;
      if (cs.backgroundImage && cs.backgroundImage.indexOf('gradient') >= 0) {
        const stops = rgbOf(cs.backgroundImage).filter(x => x.a >= 0.5);
        if (stops.length) return [0, 1, 2].map(i => stops.reduce((t, x) => t + x.c[i], 0) / stops.length);
      }
    }
    return document.documentElement.dataset.theme === 'dark' ? [18, 18, 20] : [250, 250, 250];
  }
  const lum = c => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const hexRgb = h => { const x = parseInt(String(h).slice(1), 16); return [x >> 16 & 255, x >> 8 & 255, x & 255]; };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  A.bgBehind = bgBehind;
  A.isLightBg = c => lum(c) > 0.32;
  function guardInk() {
    A.$$('.lq-hl').forEach(el => {
      const svg = el.querySelector('svg'), frame = svg && svg.querySelector('rect[stroke]:not([stroke-opacity])');
      if (!frame || el.closest('.lq-start')) return;
      const bg = bgBehind(el.parentElement), ink = hexRgb(frame.getAttribute('stroke'));
      if (contrast(bg, ink) >= 2.6) return;
      const dark = !A.isLightBg(bg), mode = el.dataset.hl || A.lookState.mode;
      const w = parseInt(el.style.width, 10) || 24, keep = svg.getAttribute('aria-label') || 'Liquid';
      svg.outerHTML = A.hairline(w, Object.assign({ label: keep }, markFor(mode, dark)));
      if (dark) el.dataset.dark = '1'; else delete el.dataset.dark;
    });
    A.$$('.plate-dark').forEach(p => p.classList.toggle('ink-dark', A.isLightBg(bgBehind(p))));
  }
  let guardRaf = 0, guardLate = 0;
  function guardSoon(late) {
    if (!guardRaf) guardRaf = requestAnimationFrame(() => { guardRaf = 0; guardInk(); });
    // colours that fade between themes are read again once they have settled
    if (late) { clearTimeout(guardLate); guardLate = setTimeout(guardInk, 450); }
  }
  A.guardInk = guardInk;
  const wants = n => n.nodeType === 1 && (n.matches('.lq-hl,.plate-dark') || n.querySelector('.lq-hl,.plate-dark'));
  new MutationObserver(rs => { for (const r of rs) { for (const n of r.addedNodes) if (wants(n)) return guardSoon(); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  new MutationObserver(() => guardSoon(true)).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-mode', 'data-side', 'data-pro', 'style'] });

  /* ---------- the water ---------- */
  const N = FEEL.cols, h = new Float64Array(N), v = new Float64Array(N);
  const spring = k => ({ x: 0, v: 0, target: 0, k: FEEL[k].k, c: FEEL[k].c });
  const S = { lean: spring('lean'), level: spring('level'), drop: spring('drop') };
  let fall = null;           // the droplet's fall-and-rise, when playing
  let errorUntil = 0;        // the glow warms briefly after an error
  let raf = 0, last = 0, moved = false, lastPaint = 0;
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
    // Still means no movement anyone could see (under half a unit of a 784-unit drawing), so the loop stops
    // as soon as the water looks calm instead of chasing invisible ripples for seconds.
    for (let i = 0; i < N; i++) if (Math.abs(h[i]) > 0.5 || Math.abs(v[i]) > 6) return false;
    return Object.keys(S).every(k => Math.abs(S[k].x) < 0.3 && Math.abs(S[k].v) < 3 && Math.abs(S[k].target) < 0.02);
  }
  function kick() {
    // Only Glass Effect has water to move; the other looks carry the drawn Hairline, so nothing runs for them.
    if (!A.motionOn() || A.lookState.mode !== 'liquid' || document.hidden || raf) return;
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
    // The water is drawn at most 30 times a second: smooth to the eye, half the drawing work.
    if (now - lastPaint >= 30) { lastPaint = now; paint(dropY, dropO, now, false, coO); }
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
  const fromSide = x => x == null ? (Math.random() < 0.5 ? -1 : 1) : (x > window.innerWidth / 2 ? 1 : -1);

  A.motion = {
    /* A tap on the table: strength 1 for main actions, smaller for others. */
    nudge(strength, fromX) {
      if (!A.motionOn()) return;
      rush.push(Date.now());
      if (rushed()) return;                      // a fast cashier gets no decoration
      const s = strength || 0.5, side = fromSide(fromX);
      ripple(side > 0 ? X1 - 90 : X0 + 90, 260 * s, 2);
      kick();
    },
    /* Going deeper sloshes right, going back sloshes left. A branch change is stronger. */
    navigate(dir, strong) {
      if (!A.motionOn()) return;
      slosh(dir < 0 ? -1 : 1, strong ? 90 : 30);
      kick();
    },
    /* The signature moment: a sale paid, stock saved, a day closed. The droplet falls in. */
    success() { A.moment('paid'); hairlinePlay('paid'); if (!A.motionOn()) return; fall = { start: performance.now(), splashed: false }; S.level.v -= 260; kick(); },
    /* Signing in: the box fills, the water settles, then the droplet lands. */
    pour(asked) {
      // The Hairline looks each pour in their own way (ui/looks.css, "the water in each look").
      if (A.lookState.mode !== 'liquid') {
        if (A.lookState.motion === false) { if (asked) A.toast('Animations are off for you. Turn them on in Design, My look.'); return; }
        // Charles's droplet, each look its own way (ui/droplet-places.js); the old pour only if it cannot run here.
        if (!(A.droplet && A.droplet.marks && A.droplet.marks(A.lookState.mode))) hairlinePlay('pour'); return;
      }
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
    debug: () => ({ h: Array.from(h).map(x => +x.toFixed(3)), v: Array.from(v).map(x => +x.toFixed(3)), S: JSON.parse(JSON.stringify(S)), fall, moving: pointer.moving }),
    feel: FEEL
  };

  /* The Hairline's water. Every look but Glass Effect draws its mark (no simulation), so its water moves with a
   * short CSS animation of its own: Liquid pours and ripples, Executive draws the level, Professional stamps,
   * Functional snaps up in three steps, Normal settles with a bounce, Aesthetic drifts in. 'pour' fills the box
   * (signing in, Play the water), 'paid' drops the droplet in (a paid sale). Each runs once and ends. */
  let hlTimer = 0;
  const HL_KINDS = ['hl-pour', 'hl-paid'];
  function hairlinePlay(kind) {
    if (A.lookState.mode === 'liquid' || A.lookState.motion === false) return;
    const marks = A.$$('.lq-hl'); if (!marks.length) return;
    clearTimeout(hlTimer);
    marks.forEach(m => HL_KINDS.forEach(c => m.classList.toggle(c, false)));
    void document.body.offsetWidth;
    marks.forEach(m => m.classList.add('hl-' + kind));
    hlTimer = setTimeout(() => A.$$('.lq-hl').forEach(m => HL_KINDS.forEach(c => m.classList.toggle(c, false))), 2600);
  }
  A.hairlinePlay = hairlinePlay;

  /* A moment that means something (a paid sale): <html data-moment> is set for as long as the look's signature
   * takes, and each look answers it in looks.css (Functional's header turns green with PAID, Professional's
   * button turns green, Liquid's logo swells). It never holds anything up: the sale is saved before it starts. */
  let momentTimer = 0;
  A.moment = function (name) {
    const root = document.documentElement;
    clearTimeout(momentTimer);
    root.removeAttribute('data-moment'); void root.offsetWidth;
    root.dataset.moment = name;
    const ms = { functional: 400, professional: 900, executive: 1400, flow: 1200, normal: 900, aesthetic: 1000 }[A.lookState.mode] || 900;
    momentTimer = setTimeout(() => root.removeAttribute('data-moment'), ms);
  };

  /* ---------- listeners: attached only when they are needed, removed when they are not ---------- */
  // Where a hand is over a logo, in the water's own units (the box spans 120..904).
  const logoX = (el, cx, r) => 120 + (cx - r.left) / r.width * 784;
  function onPointer(e) {
    const t = performance.now();
    const logo = e.target.closest && e.target.closest('.lq-logo');
    if (logo && pointer.x != null && t > pointer.t) {
      // A hand moving over the logo stirs the water under it.
      const r = logo.getBoundingClientRect(), x = logoX(logo, e.clientX, r);
      const speed = Math.hypot(e.clientX - pointer.x, e.clientY - (pointer.y || e.clientY)) / (t - pointer.t);
      ripple(x, Math.min(140, speed * 70), 1.2); kick();
    }
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.t = t;
  }
  function onClick(e) {
    const b = e.target.closest && e.target.closest('button');
    if (e.target.closest && e.target.closest('.lq-logo')) { const lg = e.target.closest('.lq-logo'); ripple(logoX(lg, e.clientX, lg.getBoundingClientRect()), 420, 1.4); kick(); return; }
    // Presses do not move the water: it answers what happened (a sale paid, an error), not every tap.
    if (!b || b.disabled) return;
  }
  function onVisible() { if (document.hidden && raf) { cancelAnimationFrame(raf); raf = 0; } }
  let wired = '';
  function wire() {
    const want = A.motionOn() && A.lookState.mode === 'liquid' ? A.lookState.mode : '';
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
