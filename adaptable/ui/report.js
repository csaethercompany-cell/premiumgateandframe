/* Liquid's printed reports: one description of a report becomes an A4 page (to print or save as a PDF)
 * and an Excel workbook, so the paper, the file and the screen always show the same numbers.
 *
 * A report is a plain object:
 *   { title, subtitle, period, branch, meta: [text], landscape, kpis: [{ label, value, type, tone }],
 *     blocks: [ { type: 'table', title, note, columns: [{ key, label, type, total, sub, pdf, xls }], rows, totals, total, empty }
 *             | { type: 'statement', title, lines: [{ label, cents, sign: 1|-1, kind: 'line'|'total' }] }
 *             | { type: 'bars', title, items: [{ label, cents }], note }
 *             | { type: 'note', text } | { type: 'sign', labels: [..] } ] }
 * Money is always whole cents, exactly as stored. Column types: text, money, qty, int, date, datetime, pct, blank.
 *
 * Report.check(spec) adds up every total column and every statement again, and refuses to make a paper when
 * a total given by the shop's records differs by even one cent: a wrong paper is worse than none. */
(function (root) {
  'use strict';
  const Xlsx = typeof module !== 'undefined' && module.exports ? require('./xlsx.js') : root.Xlsx;

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = c => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const round3 = q => Math.round(q * 1000) / 1000;
  const qty = q => round3(q).toLocaleString('en-KE', { maximumFractionDigits: 3 });
  const int = n => Math.round(n).toLocaleString('en-KE');
  function day(at) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(at || ''); const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(at); return at && !isNaN(d) ? d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function stamp(at) { const d = new Date(at); return at && !isNaN(d) ? d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''; }
  const NUMERIC = { money: 1, qty: 1, int: 1, pct: 1 };

  /* The company colour for headings, only when it is dark enough to read on white paper; otherwise ink black. */
  function inkOf(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#111111';
    const n = parseInt(m[1], 16), lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return 1.05 / (L + 0.05) >= 4.5 ? '#' + m[1] : '#111111';
  }

  /* ---------- exact totals ---------- */
  function sumColumn(rows, c) {
    let t = 0;
    rows.forEach(r => {
      const v = r[c.key];
      if (v == null || v === '') return;
      if (typeof v !== 'number' || !isFinite(v)) throw new Error('Not a number in ' + c.label + ': ' + v);
      if (c.type === 'money' && !Number.isInteger(v)) throw new Error('Money must be whole cents in ' + c.label + ': ' + v);
      t += v;
    });
    return c.type === 'qty' ? round3(t) : t;
  }
  function check(spec) {
    (spec.blocks || []).forEach(b => {
      if (b.type === 'table') {
        b.sums = {};
        b.columns.forEach(c => {
          if (!c.total) return;
          const t = sumColumn(b.rows, c);
          b.sums[c.key] = t;
          if (b.totals && b.totals[c.key] != null && Math.abs(b.totals[c.key] - t) > (c.type === 'qty' ? 0.0005 : 0))
            throw new Error('The ' + (b.title || spec.title) + ' total for ' + c.label + ' does not add up: the records say ' + b.totals[c.key] + ', the lines add to ' + t + '.');
        });
      }
      if (b.type === 'statement') {
        let run = 0;
        b.lines.forEach(l => {
          if (!Number.isInteger(l.cents)) throw new Error('Money must be whole cents: ' + l.label);
          if (l.kind === 'total') { if (l.cents !== run) throw new Error('"' + l.label + '" does not add up: ' + l.cents + ' against ' + run + '.'); }
          else if (l.kind !== 'info') run += (l.sign || 1) * l.cents;
        });
      }
    });
    return spec;
  }

  /* ---------- the A4 paper ---------- */
  function cellHtml(c, v, row) {
    if (c.type === 'blank') return '';
    if (v == null || v === '') return c.sub && row[c.sub] ? '<span class="sub">' + esc(row[c.sub]) + '</span>' : '';
    let out;
    if (c.type === 'money') out = money(v);
    else if (c.type === 'qty') out = (c.signed && v > 0 ? '+' : '') + qty(v);
    else if (c.type === 'int') out = int(v);
    else if (c.type === 'pct') out = (Math.round(v * 1000) / 10).toLocaleString('en-KE') + '%';
    else if (c.type === 'date') out = esc(day(v));
    else if (c.type === 'datetime') out = esc(stamp(v));
    else out = esc(v);
    if (c.bold) out = '<b>' + out + '</b>';
    if (c.sub && row[c.sub]) out += '<span class="sub">' + esc(row[c.sub]) + '</span>';
    return out;
  }
  const lines = b => b.rows.filter(r => r._group == null).length;
  /* On paper, rows sorted by a column (a category) get a small heading each time it changes; Excel keeps the column instead. */
  function withGroups(b) {
    if (!b.groupBy) return b.rows;
    const out = []; let last = null;
    b.rows.forEach(r => { const g = r[b.groupBy] || 'Other'; if (g !== last) { out.push({ _group: g }); last = g; } out.push(r); });
    return out;
  }
  function tableHtml(b) {
    const cols = b.columns.filter(c => c.pdf !== false);
    const cls = c => (NUMERIC[c.type] ? 'r' : '') + (c.type === 'blank' ? ' blank' : '') + (c.nowrap ? ' nw' : '');
    let h = (b.title ? '<h2>' + esc(b.title) + (lines(b) > 8 ? ' <span class="count">' + int(lines(b)) + ' lines</span>' : '') + '</h2>' : '') + (b.note ? '<p class="note">' + esc(b.note) + '</p>' : '');
    if (!b.rows.length) return h + '<p class="empty">' + esc(b.empty || 'Nothing to show for this period.') + '</p>';
    h += '<table class="data' + (b.lined ? ' lined' : b.rows.length > 60 ? ' compact' : '') + '"><thead><tr>' + cols.map(c => '<th class="' + cls(c) + '"' + (c.width ? ' style="width:' + c.width + '"' : '') + '>' + esc(c.label) + '</th>').join('') + '</tr></thead><tbody>' +
      withGroups(b).map(r => r._group != null ? '<tr class="grp"><td colspan="' + cols.length + '">' + esc(r._group) + '</td></tr>' : '<tr' + (r._cls ? ' class="' + esc(r._cls) + '"' : '') + '>' + cols.map(c => '<td class="' + cls(c) + (c.type === 'money' && r[c.key] < 0 ? ' neg' : '') + '">' + cellHtml(c, r[c.key], r) + '</td>').join('') + '</tr>').join('') + '</tbody>';
    if (b.columns.some(c => c.total) && b.total !== false) {
      let first = true;
      h += '<tfoot><tr>' + cols.map(c => {
        if (c.total) { first = false; return '<td class="r">' + cellHtml(c, b.sums[c.key], {}) + '</td>'; }
        const label = first ? '<td>' + esc((b.total && b.total.label) || 'Total') + '</td>' : '<td></td>';
        first = false; return label;
      }).join('') + '</tr></tfoot>';
    }
    return h + '</table>';
  }
  function statementHtml(b) {
    return (b.title ? '<h2>' + esc(b.title) + '</h2>' : '') + '<table class="stmt">' + b.lines.map(l =>
      '<tr class="' + (l.kind || 'line') + (l.strong ? ' strong' : '') + '"><td>' + esc(l.label) + (l.hint ? '<span class="sub">' + esc(l.hint) + '</span>' : '') + '</td><td class="r">' +
      (l.kind === 'total' || l.kind === 'info' ? money(l.cents) : (l.sign === -1 ? '(' + money(l.cents) + ')' : money(l.cents))) + '</td></tr>').join('') + '</table>' +
      '<p class="note">Figures in brackets are taken away.</p>';
  }
  function barsHtml(b) {
    const items = b.items || [];
    if (items.length < 2) return '';
    const max = Math.max.apply(null, items.map(i => i.cents)) || 1, W = 100 / items.length;
    const total = items.reduce((t, i) => t + i.cents, 0);
    return '<h2>' + esc(b.title) + '</h2><div class="bars"><svg viewBox="0 0 100 40" preserveAspectRatio="none">' +
      [10, 20, 30].map(y => '<line x1="0" x2="100" y1="' + y + '" y2="' + y + '" class="grid"/>').join('') +
      items.map((i, k) => { const h = i.cents > 0 ? Math.max(0.4, i.cents / max * 38) : 0; return '<rect x="' + (k * W + W * 0.16).toFixed(3) + '" width="' + (W * 0.68).toFixed(3) + '" y="' + (40 - h).toFixed(3) + '" height="' + h.toFixed(3) + '" class="' + (i.cents === max ? 'top' : '') + '"/>'; }).join('') +
      '</svg><div class="axis">' + items.map((i, k) => '<span style="width:' + W + '%">' + (items.length <= 16 || k % 2 === 0 ? esc(i.label) : '') + '</span>').join('') + '</div></div>' +
      '<p class="note">Best day ' + money(max) + ' · Average a day ' + money(Math.round(total / items.length)) + (b.note ? ' · ' + esc(b.note) : '') + '</p>';
  }
  function kpisHtml(k, cur) {
    if (!k || !k.length) return '';
    return '<div class="kpis">' + k.map(x => '<div class="kpi' + (x.tone ? ' ' + x.tone : '') + '"><div class="l">' + esc(x.label) + '</div><div class="v">' +
      (x.type === 'money' ? '<small>' + esc(cur) + '</small> ' + money(x.value) : x.type === 'int' ? int(x.value) : x.type === 'qty' ? qty(x.value) : esc(x.value)) + '</div>' + (x.hint ? '<div class="h">' + esc(x.hint) + '</div>' : '') + '</div>').join('') + '</div>';
  }
  const hasMoney = spec => (spec.kpis || []).some(k => k.type === 'money') || (spec.blocks || []).some(b => b.type === 'statement' || b.type === 'bars' || (b.type === 'table' && b.columns.some(c => c.type === 'money' && c.pdf !== false)));
  const cssStr = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ') + '"';

  function html(spec, settings, opts) {
    check(spec);
    const s = settings || {}, co = s.company || {}, o = opts || {};
    const ink = inkOf((s.look || {}).primary);
    const wide = spec.landscape != null ? spec.landscape : (spec.blocks || []).some(b => b.type === 'table' && b.columns.filter(c => c.pdf !== false).length > 7);
    const made = o.now || new Date().toISOString();
    const contact = [co.address ? String(co.address).replace(/\s*\n\s*/g, ', ') : '', co.phone ? 'Tel ' + co.phone : '', co.email || '', co.kraPin ? 'KRA PIN ' + co.kraPin : ''].filter(Boolean);
    const facts = [spec.period ? ['Period', spec.period] : null, spec.branch ? ['Branch', spec.branch] : null].filter(Boolean)
      .concat((spec.facts || []).filter(f => f && ((f[1] != null && f[1] !== '') || f[2] === 'write')));
    const meta = ['Printed ' + stamp(made) + (o.by ? ' by ' + o.by : '')].concat(spec.meta || []).concat(hasMoney(spec) ? ['Amounts in ' + (s.currency || 'KSh')] : []);
    const body = (spec.blocks || []).map(b => '<section class="blk ' + b.type + '">' + (b.type === 'table' ? tableHtml(b) : b.type === 'statement' ? statementHtml(b) : b.type === 'bars' ? barsHtml(b) :
      b.type === 'sign' ? '<div class="sign">' + b.labels.map(l => '<div><div class="line"></div><div class="lab">' + esc(l) + '</div></div>').join('') + '</div>' :
      b.type === 'stamp' ? '<div class="okstamp ' + (b.ok ? 'ok' : 'bad') + '"><div class="big">' + esc(b.head) + '</div><p>' + esc(b.text) + '</p></div>' :
      '<p class="' + (b.strong ? 'lead' : 'note') + '">' + esc(b.text) + '</p>') + '</section>').join('');

    return '<!doctype html><html><head><meta charset="utf-8"><title>' + esc((co.name ? co.name + ' · ' : '') + spec.title) + '</title><style>' +
      '@page { size: A4 ' + (wide ? 'landscape' : 'portrait') + '; margin: 13mm 12mm 15mm;' +
      ' @bottom-left { content: ' + cssStr((co.name ? co.name + '  ·  ' : '') + spec.title + (spec.period ? '  ·  ' + spec.period : '')) + '; font: 7pt "Segoe UI", Arial, sans-serif; color: #777; }' +
      ' @bottom-right { content: "Powered by Liquid  ·  Page " counter(page) " of " counter(pages); font: 7pt "Segoe UI", Arial, sans-serif; color: #777; } }' +
      '* { box-sizing: border-box; } html, body { margin: 0; background: #fff; }' +
      'body { color: #16181d; font: 9pt/1.42 "Segoe UI", "Helvetica Neue", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-variant-numeric: tabular-nums; }' +
      '.page { max-width: ' + (wide ? '273mm' : '186mm') + '; margin: 0 auto; }' +
      '.top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10mm; }' +
      '.co { display: flex; gap: 4mm; align-items: center; min-width: 0; } .co img { max-height: 17mm; max-width: 42mm; object-fit: contain; display: block; }' +
      '.co .n { font-size: 15pt; font-weight: 700; color: ' + ink + '; letter-spacing: -.01em; line-height: 1.15; } .co .c { color: #5b606b; font-size: 7.8pt; margin-top: 1mm; max-width: 100mm; }' +
      '.what { text-align: right; } .what .kind { font-size: 7pt; letter-spacing: .16em; text-transform: uppercase; color: #8a8f99; }' +
      '.what h1 { margin: .5mm 0 0; font-size: 19pt; line-height: 1.1; font-weight: 650; color: #111; letter-spacing: -.015em; } .what .subt { color: #5b606b; margin-top: 1mm; }' +
      '.rule { height: 0; border-top: 2pt solid ' + ink + '; margin: 4.5mm 0 0; } .rule2 { border-top: .5pt solid ' + ink + '; margin: .7mm 0 3.5mm; opacity: .55; }' +
      '.facts { display: flex; flex-wrap: wrap; gap: 1.5mm 8mm; } .facts div { font-size: 8pt; color: #5b606b; } .facts b { color: #16181d; font-weight: 600; margin-left: 1.5mm; }' +
      '.meta { font-size: 7.3pt; color: #8a8f99; margin: 1.6mm 0 0; }' +
      '.kpis { display: grid; grid-template-columns: repeat(' + (wide ? 5 : 4) + ', 1fr); gap: 2.4mm; margin: 5mm 0 1mm; }' +
      '.kpi { border: .6pt solid #d9dce1; border-radius: 1.6mm; padding: 2.2mm 3mm 2.4mm; break-inside: avoid; box-shadow: inset 1.4pt 0 0 ' + ink + '; }' +
      '.kpi .l { font-size: 6.8pt; text-transform: uppercase; letter-spacing: .08em; color: #6b707a; } .kpi .v { font-size: 12.5pt; font-weight: 650; margin-top: .6mm; white-space: nowrap; } .kpi .v small { font-size: 7pt; color: #8a8f99; font-weight: 500; }' +
      '.kpi .h { font-size: 6.8pt; color: #8a8f99; margin-top: .4mm; } .kpi.bad .v { color: #b42318; } .kpi.good .v { color: #146c43; } .kpi.warn .v { color: #9a5b00; }' +
      '.blk { margin-top: 5.5mm; } h2 { font-size: 10.5pt; margin: 0 0 1.6mm; color: ' + ink + '; font-weight: 650; break-after: avoid; } h2 .count { font-weight: 400; color: #8a8f99; font-size: 8pt; margin-left: 2mm; }' +
      '.note { color: #6b707a; font-size: 7.6pt; margin: 0 0 1.8mm; } .lead { font-size: 9.5pt; margin: 0; } .empty { color: #8a8f99; font-style: italic; margin: 1mm 0; }' +
      'table.data { width: 100%; border-collapse: collapse; } table.data thead { display: table-header-group; } table.data tfoot { display: table-row-group; }' +
      '.data th { font-size: 6.9pt; font-weight: 650; text-transform: uppercase; letter-spacing: .07em; color: #4a4f59; text-align: left; padding: 1.7mm 2mm 1.5mm; border-bottom: 1pt solid ' + ink + '; vertical-align: bottom; }' +
      '.data td { padding: 1.1mm 2mm; border-bottom: .4pt solid #e6e8eb; vertical-align: top; } .data tbody tr:nth-child(even) td { background: #f7f8f9; }' +
      '.data tr { break-inside: avoid; } .data .r { text-align: right; white-space: nowrap; } .data .nw { white-space: nowrap; } .data td.neg { color: #b42318; }' +
      '.data td.blank { border-bottom: .6pt solid #9aa0a8; min-width: 20mm; background: #fff !important; } .data.lined td { padding-top: 2.6mm; padding-bottom: 2.6mm; }' +
      '.data tfoot td { font-weight: 700; border-top: 1pt solid #16181d; border-bottom: 2.4pt double #16181d; padding-top: 1.8mm; background: #fff; }' +
      '.data.compact td { padding-top: .75mm; padding-bottom: .75mm; } .data tr.indent td:first-child { padding-left: 6mm; color: #4a4f59; } .data tr.strong td { font-weight: 700; }' +
      '.data tr.grp td { background: #fff !important; font-size: 7.4pt; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: ' + ink + '; padding: 3mm 2mm 1mm; border-bottom: .8pt solid #cfd3d8; break-after: avoid; }' +
      '.facts b.fill { display: inline-block; min-width: 45mm; border-bottom: .6pt solid #777; height: 3.4mm; vertical-align: bottom; }' +
      '.data tr.muted td { color: #8a8f99; } .data tr.strike td { color: #8a8f99; text-decoration: line-through; } .data tr.alert td { color: #b42318; }' +
      '.sub { display: block; font-size: 7pt; color: #8a8f99; }' +
      '.stmt { border-collapse: collapse; width: ' + (wide ? '60%' : '100%') + '; max-width: 150mm; } .stmt td { padding: 1.3mm 2mm; border-bottom: .4pt solid #e6e8eb; } .stmt td.r { text-align: right; white-space: nowrap; width: 42mm; }' +
      '.stmt tr.total td { font-weight: 700; border-top: .8pt solid #16181d; border-bottom: .8pt solid #16181d; } .stmt tr.total.strong td { font-size: 11pt; border-bottom: 2.4pt double #16181d; } .stmt tr.info td { color: #6b707a; font-style: italic; }' +
      '.bars { margin: 1mm 0 1.5mm; } .bars svg { width: 100%; height: 34mm; display: block; } .bars rect { fill: ' + ink + '; opacity: .55; } .bars rect.top { opacity: 1; } .bars .grid { stroke: #e6e8eb; stroke-width: .15; }' +
      '.bars .axis { display: flex; font-size: 6pt; color: #8a8f99; } .bars .axis span { text-align: center; }' +
      '.sign { display: flex; gap: 14mm; margin-top: 10mm; } .sign > div { flex: 1; } .sign .line { border-bottom: .7pt solid #444; height: 10mm; } .sign .lab { font-size: 7.5pt; color: #6b707a; margin-top: 1mm; }' +
      '.okstamp { border: 1.2pt solid; border-radius: 3mm; padding: 5mm 6mm; } .okstamp.ok { border-color: #146c43; } .okstamp.bad { border-color: #b42318; } .okstamp .big { font-size: 15pt; font-weight: 700; } .okstamp.ok .big { color: #146c43; } .okstamp.bad .big { color: #b42318; } .okstamp p { margin: 1.5mm 0 0; }' +
      '.end { margin-top: 9mm; padding-top: 3.5mm; border-top: .5pt solid #d9dce1; display: flex; align-items: center; justify-content: space-between; gap: 6mm; break-inside: avoid; }' +
      '.end .by { display: flex; align-items: center; gap: 3mm; } .end .by svg { height: 9mm; width: auto; display: block; } .end .t { font-size: 7.6pt; color: #4a4f59; line-height: 1.35; } .end .t b { color: #111; font-weight: 650; }' +
      '.end .k { font-size: 6.8pt; color: #8a8f99; text-align: right; max-width: 95mm; }' +
      (spec.watermark ? '.wm { position: fixed; top: 40%; left: 0; right: 0; text-align: center; font-size: 80pt; font-weight: 800; color: rgba(180,35,24,.1); transform: rotate(-22deg); letter-spacing: .1em; }' : '') +
      '</style></head><body><div class="page">' + (spec.watermark ? '<div class="wm">' + esc(spec.watermark) + '</div>' : '') +
      '<header class="top"><div class="co">' + (co.logo ? '<img src="' + esc(co.logo) + '" alt="">' : '') + '<div><div class="n">' + esc(co.name || 'Your business') + '</div>' +
      (contact.length ? '<div class="c">' + esc(contact.join('  ·  ')) + '</div>' : '') + '</div></div>' +
      '<div class="what"><div class="kind">' + esc(spec.kind || 'Report') + '</div><h1>' + esc(spec.title) + '</h1>' + (spec.subtitle ? '<div class="subt">' + esc(spec.subtitle) + '</div>' : '') + '</div></header>' +
      '<div class="rule"></div><div class="rule2"></div>' +
      (facts.length ? '<div class="facts">' + facts.map(f => '<div>' + esc(f[0]) + (f[2] === 'write' && !f[1] ? '<b class="fill"></b>' : '<b>' + esc(f[1]) + '</b>') + '</div>').join('') + '</div>' : '') +
      '<p class="meta">' + esc(meta.join('  ·  ')) + '</p>' +
      kpisHtml(spec.kpis, s.currency || 'KSh') + body +
      '<footer class="end"><div class="by">' + LOGO + '<div class="t"><b>Powered by Liquid</b>, made by C&#39;saether Vision</div></div>' +
      '<div class="k">Every figure on this paper comes straight from ' + esc(co.name || 'the shop') + '&#39;s Liquid records, to the cent.</div></footer>' +
      '</div></body></html>';
  }

  /* ---------- the Excel sheet ---------- */
  function width(v, type) {
    if (v == null) return 0;
    if (type === 'money') return money(v).length + 1;
    if (type === 'datetime') return 17;
    if (type === 'date') return 12;
    return String(v).length;
  }
  function sheet(spec, settings, opts) {
    check(spec);
    const s = settings || {}, co = s.company || {}, o = opts || {};
    const rows = [], widths = [], heights = {};
    const fit = (i, w) => { widths[i] = Math.min(60, Math.max(widths[i] || 9, w + 2)); };
    const put = r => { rows.push(r); return rows.length; };
    put([{ v: co.name || 'Your business', s: 'title' }]); heights[0] = 24;
    put([{ v: spec.title + (spec.subtitle ? ': ' + spec.subtitle : ''), s: 'sub' }]); heights[1] = 18;
    const facts = [spec.period ? 'Period ' + spec.period : '', spec.branch ? 'Branch ' + spec.branch : ''].concat((spec.facts || []).filter(f => f && f[1] != null && f[1] !== '').map(f => f[0] + ' ' + f[1])).filter(Boolean);
    if (facts.length) put([{ v: facts.join('   ·   '), s: 'meta' }]);
    put([{ v: ['Printed ' + stamp(o.now || new Date().toISOString()) + (o.by ? ' by ' + o.by : '')].concat(spec.meta || []).concat(hasMoney(spec) ? ['Amounts in ' + (s.currency || 'KSh')] : []).join('   ·   '), s: 'meta' }]);
    put([]);
    let freeze = null, filter = null;
    const tables = (spec.blocks || []).filter(b => b.type === 'table' && b.rows.length);
    if (spec.kpis && spec.kpis.length) {
      const per = 4;
      for (let i = 0; i < spec.kpis.length; i += per) {
        const k = spec.kpis.slice(i, i + per);
        put(k.map(x => ({ v: x.label, s: 'kpiLabel' })));
        put(k.map(x => x.type === 'money' ? { v: x.value / 100, s: 'kpiMoney' } : x.type === 'int' || x.type === 'qty' ? { v: x.value, s: 'kpiInt' } : { v: x.value, s: 'bold' }));
        k.forEach((x, j) => fit(j, Math.max(String(x.label).length, width(x.value, x.type))));
      }
      put([]);
    }
    (spec.blocks || []).forEach(b => {
      if (b.type === 'statement') {
        if (b.title) put([{ v: b.title, s: 'section' }]);
        b.lines.forEach(l => {
          const v = (l.kind === 'total' || l.kind === 'info' ? 1 : (l.sign || 1)) * l.cents / 100;
          put([{ v: l.label, s: l.kind === 'total' ? 'totText' : 'text' }, { v, s: l.kind === 'total' ? 'totMoney' : 'money' }]);
          fit(0, l.label.length); fit(1, money(l.cents).length + 1);
        });
        put([]);
      } else if (b.type === 'bars') {
        if ((b.items || []).length < 2) return;
        put([{ v: b.title, s: 'section' }]);
        put([{ v: 'Day', s: 'head' }, { v: 'Money taken', s: 'headR' }]);
        b.items.forEach(i => put([{ v: i.day ? Xlsx.serial(i.day, true) : i.label, s: i.day ? 'date' : 'text' }, { v: i.cents / 100, s: 'money' }]));
        fit(0, 12); fit(1, 14);
        put([]);
      } else if (b.type === 'table') {
        const cols = b.columns.filter(c => c.xls !== false);
        if (b.title || (spec.blocks || []).length > 1) put([{ v: b.title || spec.title, s: 'section' }]);
        if (b.note) put([{ v: b.note, s: 'meta' }]);
        if (!b.rows.length) { put([{ v: b.empty || 'Nothing to show for this period.', s: 'meta' }]); put([]); return; }
        const head = put(cols.map(c => ({ v: c.label, s: NUMERIC[c.type] ? 'headR' : 'head' })));
        heights[head - 1] = 20;
        cols.forEach((c, i) => fit(i, Math.min(30, String(c.label).length)));
        b.rows.forEach(r => {
          if (r._group != null) { put([{ v: r._group, s: 'bold' }]); return; }
          const strong = /\bstrong\b/.test(r._cls || ''), indent = /\bindent\b/.test(r._cls || '');
          put(cols.map((c, i) => {
            const v = r[c.key];
            if (c.type === 'blank') return { v: null, s: 'blankBox' };
            if (v == null || v === '') return null;
            fit(i, width(v, c.type));
            if (c.type === 'money') return { v: v / 100, s: strong ? 'kpiMoneyRow' : 'money' };
            if (c.type === 'qty') return { v: round3(v), s: Number.isInteger(round3(v)) ? 'int' : 'qty' };
            if (c.type === 'int') return { v, s: 'int' };
            if (c.type === 'pct') return { v, s: 'pct' };
            if (c.type === 'date' || c.type === 'datetime') { const x = Xlsx.serial(v, c.type === 'date'); return x == null ? { v: String(v) } : { v: x, s: c.type }; }
            return { v: (indent && i === 0 ? '    ' : '') + String(v), s: strong ? 'bold' : undefined };
          }));
        });
        const last = rows.length;
        if (tables.length === 1 && tables[0] === b) { freeze = head; filter = Xlsx.col(0) + head + ':' + Xlsx.col(cols.length - 1) + last; }
        if (b.columns.some(c => c.total) && b.total !== false) {
          let first = true;
          put(cols.map((c, i) => {
            if (c.total) {
              first = false;
              const t = b.sums[c.key], ref = Xlsx.col(i) + (head + 1) + ':' + Xlsx.col(i) + last;
              return c.type === 'money' ? { f: 'SUBTOTAL(9,' + ref + ')', v: t / 100, s: 'totMoney' } : { f: 'SUBTOTAL(9,' + ref + ')', v: t, s: Number.isInteger(t) ? 'totInt' : 'totQty' };
            }
            const cell = { v: first ? ((b.total && b.total.label) || 'Total') : null, s: first ? 'totText' : 'totBlank' };
            first = false; return cell;
          }));
        }
        put([]);
      } else if (b.type === 'sign') {
        put([]); put(b.labels.map(l => ({ v: l + ': ______________________', s: 'text' }))); put([]);
      } else if (b.type === 'stamp') {
        put([{ v: b.head, s: b.ok ? 'section' : 'warn' }]); put([{ v: b.text, s: 'text' }]); put([]);
      } else if (b.type === 'note') {
        put([{ v: b.text, s: b.strong ? 'bold' : 'meta' }]);
      }
    });
    put([]);
    put([{ v: 'Powered by Liquid, made by C\'saether Vision', s: 'foot' }]);
    for (let i = 0; i < widths.length; i++) if (!widths[i]) widths[i] = 10;
    return { name: spec.sheet || spec.title, rows, widths, heights, freezeRow: freeze, filter, landscape: widths.length > 7, footer: (co.name ? co.name + ' · ' : '') + spec.title };
  }
  /* One report, or several (an accountant's pack), as one workbook. */
  function xlsx(specs, settings, opts) {
    const list = Array.isArray(specs) ? specs : [specs];
    const s = settings || {};
    return Xlsx.make({ sheets: list.map(x => sheet(x, s, opts)), ink: inkOf((s.look || {}).primary), title: list[0].title, company: (s.company || {}).name, author: 'Liquid' });
  }
  /* A safe file name: company, report, period. */
  function fileName(spec, settings, ext) {
    const co = ((settings || {}).company || {}).name || '';
    return [co, spec.title, spec.fileTag || spec.period || ''].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) + '.' + ext;
  }

  /* The Liquid mark and name in black and white (the Professional logo), drawn on every paper. */
  const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1162 480" aria-label="Liquid"><svg x="60" y="60" width="360.0" height="360" viewBox="120 120 784 784"><defs><clipPath id="lqrep"><rect x="174" y="174" width="676" height="676" rx="22"/></clipPath></defs><rect x="158" y="158" width="708" height="708" rx="36" fill="none" stroke="#0B0D12" stroke-width="12"/><g clip-path="url(#lqrep)"><path d="M 150 900 L 150 580 C 230 566 310 604 400 612 C 490 620 548 584 596 520 C 632 472 672 402 730 382 C 768 370 808 388 816 420 C 788 420 762 432 754 458 C 780 484 836 488 880 476 L 880 900 Z" fill="#0B0D12"/><path d="M 150 614 C 230 600 310 638 400 646 C 490 654 548 618 596 554 C 632 506 672 436 724 418" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round"/></g><circle cx="668" cy="292" r="26" fill="#0B0D12"/></svg><g transform="translate(490.0,322.8)"><path d="M13.92 0.0H121.17V-25.71H43.57V-167.33H13.92Z M134.43 0.0H162.73V-118.59H134.43ZM148.58 -136.22C158.24 -136.22 165.54 -143.18 165.54 -152.39C165.54 -161.49 158.24 -168.45 148.58 -168.45C138.92 -168.45 131.62 -161.49 131.62 -152.39C131.62 -143.18 138.92 -136.22 148.58 -136.22Z M293.12 46.94V-118.59H265.27V-102.08H264.82C257.52 -114.66 244.27 -120.95 228.88 -120.95C198.45 -120.95 177.78 -95.90 177.78 -59.40C177.78 -22.46 198.11 2.35 229.11 2.35C244.60 2.35 257.07 -4.37 264.48 -17.85H264.82V46.94ZM235.73 -21.33C218.21 -21.33 206.42 -34.81 206.42 -59.40C206.42 -83.89 218.21 -97.48 235.73 -97.48C254.26 -97.48 266.39 -82.43 266.39 -59.40C266.39 -36.27 254.26 -21.33 235.73 -21.33Z M355.90 2.35C372.30 2.35 384.32 -4.82 392.40 -18.19V0.0H420.25V-118.59H391.84V-51.54C391.84 -31.33 380.83 -22.46 365.90 -22.46C350.74 -22.46 341.98 -31.55 341.98 -48.96V-118.59H313.68V-44.47C313.68 -14.03 331.08 2.35 355.90 2.35Z M440.81 0.0H469.11V-118.59H440.81ZM454.96 -136.22C464.62 -136.22 471.92 -143.18 471.92 -152.39C471.92 -161.49 464.62 -168.45 454.96 -168.45C445.30 -168.45 438.00 -161.49 438.00 -152.39C438.00 -143.18 445.30 -136.22 454.96 -136.22Z M535.49 2.35C550.98 2.35 564.01 -4.37 571.42 -18.08H571.65V0.0H599.50V-167.33H571.20V-101.74H570.97C563.34 -114.77 550.65 -120.95 535.26 -120.95C504.83 -120.95 484.16 -95.90 484.16 -59.40C484.16 -22.46 504.49 2.35 535.49 2.35ZM542.11 -21.33C524.59 -21.33 512.80 -34.81 512.80 -59.40C512.80 -83.89 524.59 -97.48 542.11 -97.48C560.64 -97.48 572.77 -82.43 572.77 -59.40C572.77 -36.27 560.64 -21.33 542.11 -21.33Z" fill="#0B0D12"/></g></svg>';

  const api = { html, xlsx, sheet, check, fileName, inkOf, money, LOGO };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Report = api;
})(this);
