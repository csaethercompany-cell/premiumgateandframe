/* Brand fit: Liquid takes on each company's logo.
 *
 * 1. A.checkLogo(dataUrl) looks hard at an uploaded logo and either refuses it, with reasons in plain words,
 *    or returns a cleaned copy (empty margins cut off, at most 1024 pixels) and what Liquid learned from it:
 *    its shape, whether it is light or dark, and its colours.
 * 2. A.themeFromLogo(info) turns those colours into the company look.
 * 3. A.liquidCo(size, opts) draws the company logo inside the Liquid glass box, dipped into water of the
 *    company's own colour. The water is the same living water as the Liquid logo (ui/logo.js moves it), so
 *    the logo is seen through moving water below the surface and stays crisp above it.
 *
 * The standard (shown to people in A.LOGO_RULES):
 *   PNG file, see-through background, at least 500 pixels on its longest side once the empty edges are cut off,
 *   no wider than 5 to 1 or taller than 1 to 3, crisp edges (no soft shadow or glow), and enough logo to see. */
(function () {
  const A = window.A;
  const MIN_SIDE = 500, MAX_WIDE = 5, MAX_TALL = 3, OUT_MAX = 1024, MAX_BYTES = 8 * 1024 * 1024;

  A.LOGO_RULES = [
    'A PNG file with a see-through (transparent) background',
    'At least 500 pixels on its longest side; 1000 or more is best',
    'No wider than 5 times its height, and no taller than 3 times its width',
    'Crisp edges: no soft shadow, glow or faded edge'
  ];
  A.LOGO_ASK = 'Ask your designer for: "our logo as a PNG with a transparent background, about 1000 pixels wide, with no shadow or glow."';

  const hex2 = v => ('0' + Math.max(0, Math.min(255, Math.round(v))).toString(16)).slice(-2);
  const toHex = (r, g, b) => '#' + hex2(r) + hex2(g) + hex2(b);
  function rgbOf(hex) { const n = parseInt(String(hex || '#000000').slice(1), 16); return [n >> 16, n >> 8 & 255, n & 255]; }
  function hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
    if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s, l };
  }
  A.mixHex = function (a, b, t) { const x = rgbOf(a), y = rgbOf(b); return toHex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t); };

  /* What the file really is, from its first bytes (a renamed file keeps its old insides). */
  function realKind(dataUrl) {
    const m = /^data:([^;,]+)?(;base64)?,/.exec(dataUrl || '');
    if (!m || !m[2]) return '';
    try {
      const b = atob(dataUrl.slice(m[0].length, m[0].length + 16));
      if (b.charCodeAt(0) === 0x89 && b.slice(1, 4) === 'PNG') return 'png';
      if (b.charCodeAt(0) === 0xFF && b.charCodeAt(1) === 0xD8) return 'jpg';
      if (b.slice(0, 4) === 'RIFF') return 'webp';
      if (/<svg|<\?xml/.test(b)) return 'svg';
    } catch (e) { /* not readable */ }
    return '';
  }
  const load = url => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });

  /* Returns { ok, problems: [{title, detail}], passed: [text], logo, info }. */
  A.checkLogo = async function (dataUrl) {
    const problems = [], passed = [];
    const bad = (title, detail) => problems.push({ title, detail });
    const bytes = Math.round((String(dataUrl).length - String(dataUrl).indexOf(',') - 1) * 3 / 4);
    const kindNow = realKind(dataUrl);
    if (kindNow !== 'png') {
      const named = { jpg: 'a JPG photo file', svg: 'an SVG drawing file', webp: 'a WebP file' }[kindNow] || 'not a PNG file';
      const renamed = /^data:image\/png/.test(dataUrl) && kindNow;
      bad('This is ' + named + (renamed ? ' renamed to .png' : ''), 'Liquid needs a real PNG file, because a PNG keeps the background see-through. Renaming a file to .png does not change what is inside it; export it from the design program as PNG.');
      return { ok: false, problems, passed };
    }
    passed.push('PNG file');
    if (bytes > MAX_BYTES) { bad('The file is too large', 'It is ' + (bytes / 1048576).toFixed(1) + ' MB. Export it again at about 1000 to 2000 pixels wide; it will be well under 8 MB.'); return { ok: false, problems, passed }; }
    let img;
    try { img = await load(dataUrl); } catch (e) { bad('The picture could not be opened', 'The file may be damaged. Export it again from the design program.'); return { ok: false, problems, passed }; }
    const W = img.naturalWidth, H = img.naturalHeight;
    if (W > 8000 || H > 8000) { bad('The picture is far too big', 'It is ' + W + ' × ' + H + ' pixels. Export it at about 1000 to 2000 pixels wide.'); return { ok: false, problems, passed }; }
    // Look at it at a working size (at most 1600 pixels across), keeping the real size for the rules.
    const k = Math.min(1, 1600 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const A_ = i => px[i * 4 + 3];

    // 1. A see-through background: the edge of the picture must be (almost all) empty.
    let edge = 0, edgeSolid = 0, anyClear = false;
    const edgeCols = {};
    const look = (x, y) => {
      const i = y * w + x, a = A_(i); edge++;
      if (a > 200) { edgeSolid++; const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2]; const key = (r >> 3) + ',' + (gg >> 3) + ',' + (b >> 3); edgeCols[key] = (edgeCols[key] || 0) + 1; }
    };
    for (let x = 0; x < w; x++) { look(x, 0); look(x, h - 1); }
    for (let y = 1; y < h - 1; y++) { look(0, y); look(w - 1, y); }
    for (let i = 0; i < w * h; i += 7) if (A_(i) < 250) { anyClear = true; break; }
    // Fake transparency: a grey and white checkerboard painted into the picture.
    const top2 = Object.keys(edgeCols).sort((a, b) => edgeCols[b] - edgeCols[a]).slice(0, 2);
    const checker = edgeSolid / edge > 0.2 && top2.length === 2 && top2.every(k2 => { const v = k2.split(',').map(n => n * 8); return Math.max.apply(null, v) - Math.min.apply(null, v) < 16 && v[0] > 150; }) &&
      (edgeCols[top2[0]] + edgeCols[top2[1]]) / edgeSolid > 0.8 && edgeCols[top2[1]] / edgeSolid > 0.2;
    if (checker) {
      bad('The see-through pattern is painted on', 'The grey and white squares are part of the picture itself, so they would show around your logo. This usually happens when a logo is saved from a web search. Get the real file from your designer.');
    } else if (!anyClear) {
      bad('The background is not see-through', 'This PNG is a solid rectangle, so a box of colour would show around your logo. Remove the background, or export with "transparent background" switched on.');
    } else if (edgeSolid / edge > 0.2) {
      bad('There is still a background around the edges', 'Part of the edge of the picture is solid colour, so a block of background would show behind your logo. Remove the background completely and export again.');
    } else passed.push('See-through background');

    // 2. Cut away the empty margin and measure what is left.
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (A_(y * w + x) > 16) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) { bad('The picture is empty', 'Nothing can be seen in it. Check you picked the right file.'); return { ok: false, problems, passed }; }
    const tw = x1 - x0 + 1, th = y1 - y0 + 1, realW = Math.round(tw / k), realH = Math.round(th / k), longest = Math.max(realW, realH);
    if (longest < MIN_SIDE) bad('The logo is too small', 'Without its empty edges it is only ' + realW + ' × ' + realH + ' pixels, so it would look blurry. Liquid needs at least ' + MIN_SIDE + ' pixels on the longest side; 1000 or more is best.');
    else passed.push('Big enough (' + realW + ' × ' + realH + ' pixels)');
    const aspect = tw / th;
    if (aspect > MAX_WIDE) bad('The logo is too wide and thin', 'It is ' + aspect.toFixed(1) + ' times wider than it is tall, so in the small Liquid box it would be a thin line. Use the version of your logo with just the symbol, or a stacked version (symbol above the name).');
    else if (1 / aspect > MAX_TALL) bad('The logo is too tall and narrow', 'It is ' + (1 / aspect).toFixed(1) + ' times taller than it is wide. Use a version that is closer to square, or side by side.');
    else passed.push('Shape fits the Liquid box');

    // 3. Crisp, solid and visible: not mostly glow, shadow or faint pixels.
    let vis = 0, soft = 0, solid = 0, sumL = 0, sumW = 0;
    const buckets = {};
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * w + x, a = A_(i); if (a <= 16) continue;
      vis++; if (a < 230) soft++; else solid++;
      const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2], wgt = a / 255;
      const q = hsl(r, gg, b); sumL += q.l * wgt; sumW += wgt;
      if (a > 200) {
        const key = q.s < 0.18 ? 'n' + Math.round(q.l * 6) : Math.round(q.h / 20) + ',' + Math.round(q.l * 4);
        const e = buckets[key] || (buckets[key] = { n: 0, r: 0, g: 0, b: 0, s: 0 }); e.n++; e.r += r; e.g += gg; e.b += b; e.s += q.s;
      }
    }
    if (soft / vis > 0.4) bad('The edges are soft or shadowed', 'Much of the logo is see-through haze (a shadow, glow or faded edge). In the water it would look smudged. Export the logo flat, without shadow or glow effects.');
    else if (solid / (tw * th) < 0.03) bad('The logo is too faint or thin', 'There is very little solid logo in the picture, so it would almost disappear at small sizes. Use a bolder version.');
    else passed.push('Crisp edges');

    if (problems.length) return { ok: false, problems, passed };

    // 4. What Liquid learns: light or dark, and its colours by how much of the logo each covers.
    const meanL = sumL / sumW;
    const all = Object.values(buckets).sort((a, b) => b.n - a.n).map(e => ({ hex: toHex(e.r / e.n, e.g / e.n, e.b / e.n), share: e.n / solid, s: e.s / e.n }));
    const colours = all.filter(e => e.s >= 0.18 && e.share > 0.015).map(e => e.hex);
    const tone = meanL > 0.72 ? 'light' : meanL < 0.3 ? 'dark' : 'mixed';

    // 5. The cleaned copy: empty edges cut off, at most 1024 pixels, a little breathing room kept.
    const pad = Math.round(Math.max(tw, th) * 0.02);
    const sx = Math.max(0, Math.floor((x0 - pad) / k)), sy = Math.max(0, Math.floor((y0 - pad) / k));
    const sw = Math.min(W - sx, Math.ceil((tw + 2 * pad) / k)), sh = Math.min(H - sy, Math.ceil((th + 2 * pad) / k));
    const ko = Math.min(1, OUT_MAX / Math.max(sw, sh));
    const o = document.createElement('canvas'); o.width = Math.max(1, Math.round(sw * ko)); o.height = Math.max(1, Math.round(sh * ko));
    const og = o.getContext('2d'); og.imageSmoothingQuality = 'high'; og.drawImage(img, sx, sy, sw, sh, 0, 0, o.width, o.height);
    const logo = o.toDataURL('image/png');
    return { ok: true, problems, passed, logo, info: { w: o.width, h: o.height, tone, colours: colours.slice(0, 6) } };
  };

  /* Company colours from the logo: its strongest colour leads, a clearly different second colour follows,
   * and a logo in black, grey or white gets the ink and silver look. */
  A.themeFromLogo = function (info) {
    const cs = (info && info.colours) || [];
    if (!cs.length) return { primary: '#1B1C1E', accent: '#A8A9AD' };
    let primary = cs[0];
    const p = hsl.apply(null, rgbOf(primary));
    if (p.l > 0.8) primary = A.mixHex(primary, '#000000', 0.25);   // a pale colour cannot carry white text; deepen it
    const second = cs.slice(1).find(c => { const q = hsl.apply(null, rgbOf(c)); const d = Math.abs(q.h - p.h); return Math.min(d, 360 - d) > 28 || Math.abs(q.l - p.l) > 0.3; });
    return { primary, accent: second || A.mixHex(primary, '#FFFFFF', 0.62) };
  };

  /* ---------- the company logo inside the Liquid box ---------- */
  // Water in a box lies flat. The surface is a straight line of points at the level; the water physics
  // (ui/logo.js) moves those points, so it only ripples or tilts when something happens, then settles flat.
  const surf = y => { let d = ''; for (let i = 1; i <= 14; i++) d += ' L ' + (150 + 730 * i / 14).toFixed(1) + ' ' + y; return d; };
  let seq = 0;
  A.hasBrandMark = s => !!(s && s.company && s.company.logo && s.company.logoInfo);
  A.liquidCo = function (size, opts) {
    const s = (opts && opts.settings) || A.state.settings || {}, co = s.company || {};
    // No logo (or an old one never checked): the company's initials are set in the glass instead, as a
    // monogram, so every company still gets its own living mark in its own colours.
    const mono = !(co.logo && co.logoInfo);
    if (mono && (co.logo || !(opts && opts.monogram))) return '';
    const ini = mono ? A.initials(co.name || '?').slice(0, 2) : '';
    const info = mono ? { w: ini.length > 1 ? 520 : 330, h: 330, tone: 'dark' } : co.logoInfo;
    const p = 'lc' + (++seq) + '_';
    const prim = (opts && opts.primary) || A.lookState.primary || (s.look && s.look.primary) || '#1B1C1E';
    const L = (opts && opts.glow && opts.glow[0]) || A.lookState.glowLeft || prim, R = (opts && opts.glow && opts.glow[1]) || A.lookState.glowRight || prim;
    // The logo sits in the middle of the box, as large as fits with room to breathe. The water adapts to it:
    // its level rises or falls so the lower fifth of every logo, wide or tall, is under the surface.
    const maxW = 500, maxH = 400, sc = Math.min(maxW / info.w, maxH / info.h), lw = info.w * sc, lh = info.h * sc;
    const ly = 500 - lh / 2, lx = 512 - lw / 2;
    const level = Math.round(Math.max(520, Math.min(720, ly + lh * 0.8))), SURF = surf(level), top = level;
    // The water takes the company colour; the glass inside is light behind a dark logo and dark behind a light one.
    const wTop = A.mixHex(prim, '#FFFFFF', 0.55), wMid = A.mixHex(prim, '#FFFFFF', 0.18), wBot = A.mixHex(prim, '#000000', 0.3);
    const glass = info.tone === 'light' ? ['#2A2C31', '#121316'] : ['#FFFFFF', '#E4E6EB'];
    const img = mono
      ? '<text x="512" y="' + (ly + lh * 0.86).toFixed(1) + '" text-anchor="middle" font-family="Inter, Segoe UI, Arial, sans-serif" font-weight="700" font-size="' + Math.round(lh * 1.05) + '" letter-spacing="-8" fill="' + A.mixHex(prim, '#000000', 0.45) + '">' + A.esc(ini) + '</text>'
      : '<image href="' + A.esc(co.logo) + '" x="' + lx.toFixed(1) + '" y="' + ly.toFixed(1) + '" width="' + lw.toFixed(1) + '" height="' + lh.toFixed(1) + '" preserveAspectRatio="xMidYMid meet"/>';
    const water = 'M 150 900 L 150 ' + top + ' ' + SURF + ' L 880 900 Z', air = 'M 150 -420 L 150 ' + top + ' ' + SURF + ' L 880 -420 Z';
    const label = A.esc((opts && opts.label) || co.name || 'Company logo');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="120 120 784 784" role="img" aria-label="' + label + '"><defs>' +
      '<clipPath id="' + p + 'ncav"><rect x="174" y="174" width="676" height="676" rx="22"/></clipPath>' +
      '<clipPath id="' + p + 'nliq"><path d="' + water + '"/></clipPath><clipPath id="' + p + 'nair"><path d="' + air + '"/></clipPath>' +
      '<linearGradient id="' + p + 'gl" x1="0" y1="174" x2="0" y2="850" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="' + glass[0] + '"/><stop offset="1" stop-color="' + glass[1] + '"/></linearGradient>' +
      '<linearGradient id="' + p + 'wb" x1="0" y1="' + (level - 30) + '" x2="0" y2="860" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="' + wTop + '" stop-opacity=".78"/><stop offset=".45" stop-color="' + wMid + '" stop-opacity=".82"/><stop offset="1" stop-color="' + wBot + '" stop-opacity=".95"/></linearGradient>' +
      '<linearGradient id="' + p + 'nL" x1="174" y1="0" x2="324" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="' + L + '" stop-opacity=".9"/><stop offset="1" stop-color="' + L + '" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="' + p + 'nR" x1="850" y1="0" x2="700" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="' + R + '" stop-opacity=".9"/><stop offset="1" stop-color="' + R + '" stop-opacity="0"/></linearGradient>' +
      '<linearGradient id="' + p + 'fr" x1="152" y1="0" x2="872" y2="0" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="' + L + '"/><stop offset=".2" stop-color="#A9B0BE"/><stop offset=".8" stop-color="#A9B0BE"/><stop offset="1" stop-color="' + R + '"/></linearGradient>' +
      '<linearGradient id="' + p + 'sh" x1="0" y1="174" x2="0" y2="420" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFFFFF" stop-opacity="' + (info.tone === 'light' ? '.10' : '.55') + '"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0"/></linearGradient>' +
      '<radialGradient id="' + p + 'dr" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#FFFFFF"/><stop offset=".45" stop-color="' + wTop + '"/><stop offset="1" stop-color="' + wBot + '"/></radialGradient>' +
      '</defs>' +
      '<rect x="158" y="158" width="708" height="708" rx="36" fill="none" stroke="url(#' + p + 'fr)" stroke-width="12"/>' +
      '<g clip-path="url(#' + p + 'ncav)">' +
        '<rect x="150" y="150" width="730" height="730" fill="url(#' + p + 'gl)"/>' +
        '<g clip-path="url(#' + p + 'nair)">' + img + '</g>' +
        '<g id="' + p + 'liquid"><path d="' + water + '" fill="url(#' + p + 'wb)"/>' +
          '<path d="M 150 ' + top + ' ' + SURF + '" fill="none" stroke="#FFFFFF" stroke-width="9" stroke-linecap="round" opacity=".9"/></g>' +
        '<g clip-path="url(#' + p + 'nliq)"><g opacity=".6" transform="translate(0 6)">' + img + '</g>' +
          '<rect x="174" y="300" width="150" height="600" fill="url(#' + p + 'nL)"/><rect x="700" y="300" width="150" height="600" fill="url(#' + p + 'nR)"/></g>' +
        '<rect x="174" y="174" width="676" height="246" fill="url(#' + p + 'sh)"/>' +
      '</g>' +
      '<g id="' + p + 'droplet" opacity="0"><circle cx="668" cy="' + (level - 212) + '" r="22" fill="url(#' + p + 'dr)"/><circle cx="661" cy="' + (level - 220) + '" r="5" fill="#FFFFFF"/></g>' +
      '</svg>';
    return '<span class="lq-logo lq-co" data-co="' + (mono ? 'mono' : '1') + '" data-p="' + p + '"' + (opts && opts.onDark ? ' data-dark="1"' : '') + ' style="width:' + (size || 24) + 'px;height:' + (size || 24) + 'px">' + svg + '</span>';
  };
  /* ---------- no logo: the company's first word, filled with liquid ----------
   * The word is set in the company's type; below a perfectly straight level it is solid company colour,
   * above it the letters are pale, like an empty glass. The level is moved by the same water as the box
   * (ui/logo.js): it fills when someone signs in, lifts with each sale and ripples when touched, then lies
   * flat and still. The water is drawn in the box's own units (x 150..880, level 632) and mapped onto the word. */
  A.firstWord = name => String(name || '').trim().split(/\s+/)[0] || '?';
  const WORD = { base: 100, top: 18, h: 128, level: 56, sy: 0.16 };
  let wseq = 0;
  A.wordmark = function (name, opts) {
    const o = opts || {}, word = A.firstWord(name), p = 'wm' + (++wseq) + '_';
    const est = Math.max(60, word.length * 56);
    const water = 'M 150 1300 L 150 632' + surf(632) + ' L 880 1300 Z';
    const txt = '<text x="0" y="' + WORD.base + '" font-size="100" class="wm-t">' + A.esc(word) + '</text>';
    return '<span class="lq-logo lq-word" data-word="1" data-p="' + p + '" data-name="' + A.esc(name || '') + '"' + (o.height ? ' style="height:' + o.height + 'px"' : '') + '>' +
      '<svg xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMinYMid meet" viewBox="0 ' + WORD.top + ' ' + est + ' ' + (WORD.h - WORD.top) + '" role="img" aria-label="' + A.esc(name || word) + '">' +
      '<defs><clipPath id="' + p + 'clip">' + txt + '</clipPath></defs>' +
      '<g class="wm-empty">' + txt + '</g>' +
      '<g clip-path="url(#' + p + 'clip)"><g id="' + p + 'liquid" data-map="1"><path class="wm-water" d="' + water + '"/>' +
      '<path class="wm-line" d="M 150 632' + surf(632) + '" vector-effect="non-scaling-stroke"/></g></g></svg></span>';
  };
  /* Fits each wordmark's drawing to its word once the font has drawn it, and maps the water onto it. */
  A.fitWords = function (scope) {
    (scope || document).querySelectorAll('.lq-word').forEach(el => {
      const svg = el.querySelector('svg'), t = svg && svg.querySelector('.wm-empty text');
      if (!t) return;
      let b; try { b = t.getBBox(); } catch (e) { return; }
      if (!b || !b.width) return;
      el.dataset.fit = '1';
      const x0 = b.x - 3, w = b.width + 6, sx = w / 730;
      svg.setAttribute('viewBox', x0.toFixed(1) + ' ' + WORD.top + ' ' + w.toFixed(1) + ' ' + (WORD.h - WORD.top));
      const g = svg.querySelector('[data-map]');
      g.setAttribute('transform', 'matrix(' + sx.toFixed(5) + ' 0 0 ' + WORD.sy + ' ' + (x0 - 150 * sx).toFixed(2) + ' ' + (WORD.level - 632 * WORD.sy).toFixed(2) + ')');
      el.style.setProperty('--wm-ratio', (w / (WORD.h - WORD.top)).toFixed(3));
    });
  };
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => A.fitWords());
  // A wordmark drawn while hidden (the side menu on a phone) is fitted once it can be seen.
  let fitT = 0;
  window.addEventListener('resize', () => { clearTimeout(fitT); fitT = setTimeout(() => { if (document.querySelector('.lq-word:not([data-fit])')) A.fitWords(); }, 200); });

  /* Picks a logo file, checks it, and shows the result. Resolves with { logo, info, theme } when the person
   * chooses to use it, or null. A refused logo is explained in plain words with what to ask the designer for. */
  A.uploadLogo = function () {
    return new Promise(resolve => {
      const pick = async () => {
        if (window.adaptable) {
          const f = await window.adaptable.openFile('logo');
          if (f && f.error) { A.toast(f.error, 'err'); return; }
          if (f && f.dataUrl) check(f.dataUrl);
          return;
        }
        const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/png,image/*';
        inp.onchange = () => { const f = inp.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => check(r.result); r.readAsDataURL(f); };
        inp.click();
      };
      const list = (items, ok) => '<ul class="lcheck">' + items.map(x => '<li class="' + (ok ? 'ok' : 'no') + '">' + A.icon(ok ? 'check' : 'close', 15) +
        (ok ? '<span>' + A.esc(x) + '</span>' : '<span><b>' + A.esc(x.title) + '</b><br><span class="muted">' + A.esc(x.detail) + '</span></span>') + '</li>').join('') + '</ul>';
      const check = async dataUrl => {
        A.modal('<div class="mh"><h2>Checking your logo</h2></div><p class="muted">Liquid is looking at its background, size, shape and edges.</p>', { sticky: true });
        let res;
        try { res = await A.checkLogo(dataUrl); } catch (e) { res = { ok: false, passed: [], problems: [{ title: 'The picture could not be checked', detail: 'Try exporting it again as a PNG.' }] }; }
        if (!res.ok) {
          const m = A.modal('<div class="mh"><h2>Liquid can\'t use this logo yet</h2></div>' +
            '<p class="muted" style="margin-top:-4px">Liquid places your logo inside its moving water, so it only takes logos that will look sharp there.</p>' +
            list(res.problems, false) + (res.passed.length ? list(res.passed, true) : '') +
            '<div class="lask small">' + A.esc(A.LOGO_ASK) + '</div>' +
            '<div class="row end"><button class="btn" data-close>Close</button><button class="btn primary" data-again>' + A.icon('upload', 16) + ' Choose another file</button></div>', { wide: true });
          m.querySelector('[data-again]').onclick = () => { A.closeModal(); pick(); };
          m.querySelector('[data-close]').addEventListener('click', () => resolve(null));
          return;
        }
        const theme = A.themeFromLogo(res.info);
        const glow = A.glowFor({ primary: theme.primary, accent: theme.accent, glow: 'match' }, true);
        const tmp = { company: { name: '', logo: res.logo, logoInfo: res.info } };
        const m = A.modal('<div class="mh"><h2>Your logo is ready</h2></div>' +
          '<div class="lfit"><div class="lfit-stage plate-dark">' + A.liquidCo(200, { settings: tmp, primary: theme.primary, glow, onDark: true }) + '</div>' +
          '<div class="stack" style="gap:10px"><p style="margin:0">Liquid has taken your logo into its glass box. The water takes your colours, and your logo shows through it.</p>' +
          list(res.passed, true) +
          '<div><div class="eyebrow" style="margin-bottom:6px">Colours from your logo</div><div class="row" style="gap:8px">' +
            '<span class="lfit-sw" style="background:' + theme.primary + '"></span><span class="small">Main</span><span class="lfit-sw" style="background:' + theme.accent + '"></span><span class="small">Second</span></div></div>' +
          '<p class="small muted" style="margin:0">You can still change any colour afterwards.</p></div></div>' +
          '<div class="row end"><button class="btn" data-other>Choose another file</button><button class="btn primary" data-use>' + A.icon('check', 16) + ' Use this logo and its colours</button></div>', { wide: true, sticky: true });
        if (A.motion) setTimeout(() => A.motion.pour(), 250);
        m.querySelector('[data-other]').onclick = () => { A.closeModal(); pick(); };
        m.querySelector('[data-use]').onclick = () => { A.closeModal(); resolve({ logo: res.logo, info: res.info, theme }); };
      };
      pick();
    });
  };

  /* The company's own mark: the logo in the Liquid box when it passed the check, else the plain logo or initials. */
  A.brandMark = function (size, opts) {
    const s = (opts && opts.settings) || A.state.settings || {}, co = s.company || {};
    if (A.hasBrandMark(s)) return A.liquidCo(size, opts);
    if (co.logo) return '<img class="brand-img" src="' + A.esc(co.logo) + '" alt="" style="width:' + size + 'px;height:' + size + 'px">';
    return '';
  };
})();
