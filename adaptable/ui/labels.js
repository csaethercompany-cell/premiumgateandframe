/* Barcode labels for shelves and products: Code 128 barcodes drawn as SVG, laid out on A4 label sheets
 * or one label per page for a thermal label printer. The barcode holds the product's barcode, or its code
 * when it has none, so scanning it on the till adds that product. */
(function (root) {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(c) { return (c / 100).toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }

  /* Code 128 bar widths for values 0 to 106 (106 is the stop pattern). */
  const P = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
    '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
    '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
    '114131 311141 411131 211412 211214 211232 2331112').split(' ');

  /* The values to draw for a text: Code C (pairs of digits) for all-digit texts of even length, else Code B. */
  function encode(text) {
    const t = String(text || '');
    if (!t) throw new Error('Nothing to put in the barcode.');
    let vals;
    if (/^\d+$/.test(t) && t.length >= 4) {
      // Digits go in pairs (half the width); an odd last digit switches to Code B for that one digit.
      vals = [105];
      const even = t.length - (t.length % 2);
      for (let i = 0; i < even; i += 2) vals.push(+t.substr(i, 2));
      if (even < t.length) vals.push(100, t.charCodeAt(even) - 32);
    } else {
      vals = [104];
      for (const ch of t) {
        const c = ch.charCodeAt(0);
        if (c < 32 || c > 126) throw new Error('A barcode can only hold plain letters, digits and signs: ' + t);
        vals.push(c - 32);
      }
    }
    let sum = vals[0];
    for (let i = 1; i < vals.length; i++) sum += i * vals[i];
    vals.push(sum % 103, 106);
    return vals;
  }
  /* Bars as one SVG path, in modules, with a quiet zone of 10 modules each side. */
  function svg(text, wMm, hMm) {
    const vals = encode(text);
    let x = 10, d = '';
    vals.forEach(v => P[v].split('').forEach((w, i) => { w = +w; if (i % 2 === 0) d += 'M' + x + ' 0h' + w + 'v1h-' + w + 'z'; x += w; }));
    const total = x + 10;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + total + ' 1" preserveAspectRatio="none" width="' + wMm + 'mm"' + (hMm ? ' height="' + hMm + 'mm"' : '') + ' shape-rendering="crispEdges"><path d="' + d + '" fill="#000"/></svg>';
  }
  function modules(text) { return encode(text).reduce((t, v) => t + P[v].split('').reduce((a, b) => a + +b, 0), 0) + 20; }

  /* Sheets: label size, grid and margins in mm. Rolls print one label per page. */
  const LAYOUTS = {
    'a4-24': { name: 'A4 sheet, 24 labels (70 x 37 mm)', w: 70, h: 37.125, cols: 3, rows: 8, top: 0, left: 0, gapX: 0, gapY: 0 },
    'a4-65': { name: 'A4 sheet, 65 labels (38 x 21 mm)', w: 38.1, h: 21.2, cols: 5, rows: 13, top: 10.7, left: 4.65, gapX: 2.5, gapY: 0 },
    'roll-50x25': { name: 'Label printer roll, 50 x 25 mm', w: 50, h: 25, roll: true },
    'roll-40x30': { name: 'Label printer roll, 40 x 30 mm', w: 40, h: 30, roll: true }
  };

  function label(item, o, L) {
    const value = item.barcode || item.code;
    const small = L.h < 26;
    const barW = Math.min(L.w - 3, modules(value) * (small ? 0.25 : 0.33));
    return '<div class="lb">' +
      (o.company ? '<div class="co">' + esc(o.company) + '</div>' : '') +
      (o.showName !== false ? '<div class="nm">' + esc(item.name) + '</div>' : '') +
      (o.showPrice && item.priceCents ? '<div class="pr">KSh ' + money(item.priceCents) + '</div>' : '') +
      svg(value, barW, 0) + '<div class="cd">' + esc(value) + '</div></div>';
  }

  /* items: [{ code, name, barcode, priceCents, copies }]. o: { layout, showPrice, showName, company, skip } */
  function render(items, opts) {
    const o = opts || {};
    const L = LAYOUTS[o.layout] || LAYOUTS['a4-24'];
    const list = [];
    items.forEach(it => { const n = Math.max(0, Math.min(500, Math.floor(+it.copies || 0))); for (let i = 0; i < n; i++) list.push(it); });
    if (!list.length) throw new Error('Choose at least one label.');
    const small = L.h < 26;
    const css = '* { box-sizing: border-box; } body { margin: 0; font-family: "Segoe UI", Arial, sans-serif; color: #000; background: #fff; }' +
      '.lb { width: ' + L.w + 'mm; height: ' + L.h + 'mm; padding: 1.2mm 1.5mm; overflow: hidden; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }' +
      '.co { font-size: ' + (small ? 5.5 : 6.5) + 'pt; letter-spacing: .04em; text-transform: uppercase; color: #333; white-space: nowrap; overflow: hidden; max-width: 100%; }' +
      '.nm { font-size: ' + (small ? 6.5 : 8) + 'pt; font-weight: 600; line-height: 1.15; max-height: 2.3em; overflow: hidden; max-width: 100%; }' +
      '.pr { font-size: ' + (small ? 8 : 11) + 'pt; font-weight: 800; line-height: 1.2; }' +
      '.cd { font: ' + (small ? 6 : 7) + 'pt Consolas, "Courier New", monospace; letter-spacing: .06em; line-height: 1.1; }' +
      'svg { display: block; flex: 1 1 0; min-height: 4mm; max-height: 16mm; margin: .5mm auto .3mm; } .lb > div { flex: none; }';
    if (L.roll) {
      return '<!doctype html><html><head><meta charset="utf-8"><title>Labels</title><style>@page { size: ' + L.w + 'mm ' + L.h + 'mm; margin: 0; }' + css +
        '.lb { page-break-after: always; break-after: page; } .lb:last-child { page-break-after: auto; break-after: auto; }</style></head><body>' + list.map(it => label(it, o, L)).join('') + '</body></html>';
    }
    // On a sheet, labels already used can be skipped, so a half-used sheet is not wasted.
    const per = L.cols * L.rows, skip = Math.max(0, Math.min(per - 1, Math.floor(+o.skip || 0)));
    const cells = new Array(skip).fill(null).concat(list);
    const pages = [];
    for (let i = 0; i < cells.length; i += per) pages.push(cells.slice(i, i + per));
    return '<!doctype html><html><head><meta charset="utf-8"><title>Labels</title><style>@page { size: A4; margin: 0; }' + css +
      '.sheet { width: 210mm; height: 297mm; padding: ' + L.top + 'mm 0 0 ' + L.left + 'mm; display: grid; grid-template-columns: repeat(' + L.cols + ', ' + L.w + 'mm); grid-auto-rows: ' + L.h + 'mm; column-gap: ' + L.gapX + 'mm; row-gap: ' + L.gapY + 'mm; align-content: start; page-break-after: always; break-after: page; overflow: hidden; }' +
      '.sheet:last-child { page-break-after: auto; break-after: auto; }</style></head><body>' +
      pages.map(pg => '<div class="sheet">' + pg.map(it => it ? label(it, o, L) : '<div class="lb"></div>').join('') + '</div>').join('') + '</body></html>';
  }

  const api = { render, svg, encode, LAYOUTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Labels = api;
})(this);
