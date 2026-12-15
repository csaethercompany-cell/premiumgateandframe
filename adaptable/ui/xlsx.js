/* A small Excel (.xlsx) writer with no dependencies, for Liquid's reports.
 * Xlsx.make({ sheets: [{ name, rows: [[{ v, s, f }, ...], ...], widths, freezeRow, filter, landscape, footer }], ink })
 *   -> Promise<Uint8Array>
 * A cell is { v: value, s: style name, f: formula }. Numbers stay real numbers, so Excel can add them up;
 * money is written in shillings and shown with two decimals. Dates are real Excel dates.
 * The parts are deflated when the browser (or Node) can, so a year of sales stays a small file. */
(function (root) {
  'use strict';
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  const utf8 = s => new TextEncoder().encode(s);

  async function deflate(data) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const cs = new CompressionStream('deflate-raw');
      const out = new Response(new Blob([data]).stream().pipeThrough(cs)).arrayBuffer();
      return new Uint8Array(await out);
    } catch (e) { return null; }
  }

  async function zip(files) { // files: [{ name, data: Uint8Array }]
    const parts = [], central = [];
    let offset = 0;
    const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    for (const f of files) {
      const name = utf8(f.name), crc = crc32(f.data), size = f.data.length;
      const packed = await deflate(f.data);
      const method = packed && packed.length < size ? 8 : 0, body = method ? packed : f.data;
      const common = [].concat(u16(20), u16(0x0800), u16(method), u16(0), u16(0x21), u32(crc), u32(body.length), u32(size), u16(name.length), u16(0));
      const local = new Uint8Array([].concat(u32(0x04034b50), common));
      parts.push(local, name, body);
      central.push(new Uint8Array([].concat(u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset))), name);
      offset += local.length + name.length + body.length;
    }
    const cdSize = central.reduce((s, p) => s + p.length, 0);
    const end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0)));
    const all = parts.concat(central, [end]);
    const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
    let o = 0;
    all.forEach(p => { out.set(p, o); o += p.length; });
    return out;
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
  function col(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function sheetName(n, used) {
    let s = String(n).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || 'Sheet';
    const base = s; let k = 2;
    while (used[s.toLowerCase()]) s = base.slice(0, 27) + ' (' + k++ + ')';
    used[s.toLowerCase()] = 1; return s;
  }

  /* The styles a report uses. The index of each name is its place in cellXfs below. */
  const STYLES = ['text', 'head', 'money', 'int', 'qty', 'title', 'sub', 'meta', 'section', 'totText', 'totMoney', 'totInt', 'totQty',
    'datetime', 'date', 'pct', 'foot', 'kpiLabel', 'kpiMoney', 'bold', 'kpiInt', 'totBlank', 'headR', 'blankBox', 'warn', 'kpiMoneyRow'];
  const S = {}; STYLES.forEach((n, i) => { S[n] = i; });
  function stylesXml(ink) {
    const rgb = 'FF' + String(ink || '#111111').replace('#', '').toUpperCase();
    const fonts = [
      '<font><sz val="10"/><name val="Calibri"/></font>',                                     // 0 normal
      '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',          // 1 header
      '<font><b/><sz val="16"/><color rgb="' + rgb + '"/><name val="Calibri"/></font>',      // 2 title
      '<font><sz val="12"/><color rgb="FF333333"/><name val="Calibri"/></font>',              // 3 report name
      '<font><i/><sz val="9"/><color rgb="FF707070"/><name val="Calibri"/></font>',           // 4 small grey
      '<font><b/><sz val="12"/><color rgb="' + rgb + '"/><name val="Calibri"/></font>',      // 5 section
      '<font><b/><sz val="10"/><name val="Calibri"/></font>',                                 // 6 bold
      '<font><b/><sz val="13"/><name val="Calibri"/></font>',                                 // 7 kpi
      '<font><sz val="9"/><color rgb="FF707070"/><name val="Calibri"/></font>',               // 8 kpi label
      '<font><b/><sz val="10"/><color rgb="FFB42318"/><name val="Calibri"/></font>'           // 9 warning
    ];
    const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>',
      '<fill><patternFill patternType="solid"><fgColor rgb="' + rgb + '"/><bgColor indexed="64"/></patternFill></fill>'];
    const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>',
      '<border><left/><right/><top style="thin"><color auto="1"/></top><bottom style="double"><color auto="1"/></bottom><diagonal/></border>',
      '<border><left style="thin"><color rgb="FFAAAAAA"/></left><right style="thin"><color rgb="FFAAAAAA"/></right><top style="thin"><color rgb="FFAAAAAA"/></top><bottom style="thin"><color rgb="FFAAAAAA"/></bottom><diagonal/></border>'];
    // [numFmtId, fontId, fillId, borderId, align]
    const X = {
      text: [0, 0, 0, 0], head: [0, 1, 2, 0, 'left'], money: [164, 0, 0, 0], int: [3, 0, 0, 0], qty: [167, 0, 0, 0], title: [0, 2, 0, 0], sub: [0, 3, 0, 0], meta: [0, 4, 0, 0],
      section: [0, 5, 0, 0], totText: [0, 6, 0, 1], totMoney: [164, 6, 0, 1], totInt: [3, 6, 0, 1], totQty: [167, 6, 0, 1], datetime: [165, 0, 0, 0, 'left'], date: [166, 0, 0, 0, 'left'],
      pct: [168, 0, 0, 0], foot: [0, 4, 0, 0], kpiLabel: [0, 8, 0, 0], kpiMoney: [164, 7, 0, 0, 'left'], bold: [0, 6, 0, 0], kpiInt: [3, 7, 0, 0, 'left'], totBlank: [0, 6, 0, 1],
      headR: [0, 1, 2, 0, 'right'], blankBox: [0, 0, 0, 2], warn: [0, 9, 0, 0], kpiMoneyRow: [164, 6, 0, 0]
    };
    const xfs = STYLES.map(n => { const x = X[n]; return '<xf numFmtId="' + x[0] + '" fontId="' + x[1] + '" fillId="' + x[2] + '" borderId="' + x[3] + '" xfId="0"' + (x[0] ? ' applyNumberFormat="1"' : '') + ' applyFont="1"' + (x[2] ? ' applyFill="1"' : '') + (x[3] ? ' applyBorder="1"' : '') + (x[4] ? ' applyAlignment="1"><alignment horizontal="' + x[4] + '" vertical="center"/></xf>' : '/>'); });
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="5"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="d mmm yyyy hh:mm"/><numFmt numFmtId="166" formatCode="d mmm yyyy"/><numFmt numFmtId="167" formatCode="#,##0.###"/><numFmt numFmtId="168" formatCode="0.0%"/></numFmts>' +
      '<fonts count="' + fonts.length + '">' + fonts.join('') + '</fonts><fills count="' + fills.length + '">' + fills.join('') + '</fills><borders count="' + borders.length + '">' + borders.join('') + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }

  function cellXml(c, ref) {
    if (c == null) return '';
    const cell = typeof c === 'object' && !(c instanceof Date) ? c : { v: c };
    const s = cell.s != null && S[cell.s] != null ? ' s="' + S[cell.s] + '"' : '';
    if (cell.f) return '<c r="' + ref + '"' + s + '><f>' + esc(cell.f) + '</f>' + (typeof cell.v === 'number' && isFinite(cell.v) ? '<v>' + cell.v + '</v>' : '') + '</c>';
    const v = cell.v;
    if (v == null || v === '') return s ? '<c r="' + ref + '"' + s + '/>' : '';
    if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + s + '><v>' + v + '</v></c>';
    if (typeof v === 'boolean') return '<c r="' + ref + '"' + s + ' t="b"><v>' + (v ? 1 : 0) + '</v></c>';
    return '<c r="' + ref + '"' + s + ' t="inlineStr"><is><t xml:space="preserve">' + esc(v) + '</t></is></c>';
  }

  function sheetXml(sh) {
    const rows = sh.rows.map((r, ri) => {
      const cells = (r || []).map((c, ci) => cellXml(c, col(ci) + (ri + 1))).join('');
      const ht = sh.heights && sh.heights[ri] ? ' ht="' + sh.heights[ri] + '" customHeight="1"' : '';
      return cells || ht ? '<row r="' + (ri + 1) + '"' + ht + '>' + cells + '</row>' : '';
    }).join('');
    const cols = sh.widths && sh.widths.length ? '<cols>' + sh.widths.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols>' : '';
    const view = '<sheetViews><sheetView workbookViewId="0" showGridLines="0"' + (sh.first ? ' tabSelected="1"' : '') + '>' +
      (sh.freezeRow ? '<pane ySplit="' + sh.freezeRow + '" topLeftCell="A' + (sh.freezeRow + 1) + '" activePane="bottomLeft" state="frozen"/>' : '') + '</sheetView></sheetViews>';
    const filter = sh.filter ? '<autoFilter ref="' + sh.filter + '"/>' : '';
    const page = '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.7" header="0.3" footer="0.3"/>' +
      '<pageSetup paperSize="9" orientation="' + (sh.landscape ? 'landscape' : 'portrait') + '" fitToWidth="1" fitToHeight="0"/>' +
      '<headerFooter><oddFooter>' + esc('&L&8' + String(sh.footer || '').replace(/&/g, '&&') + '&R&8Page &P of &N') + '</oddFooter></headerFooter>';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' + view + '<sheetFormatPr defaultRowHeight="15"/>' + cols + '<sheetData>' + rows + '</sheetData>' + filter + page + '</worksheet>';
  }

  async function make(book) {
    const used = {};
    const sheets = book.sheets.map((s, i) => Object.assign({}, s, { name: sheetName(s.name, used), first: i === 0 }));
    const files = [
      { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>' +
        sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>' },
      { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>' },
      { name: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>' + esc(book.title || 'Report') + '</dc:title><dc:creator>' + esc(book.author || 'Liquid') + '</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + new Date().toISOString().replace(/\.\d+Z$/, 'Z') + '</dcterms:created></cp:coreProperties>' },
      { name: 'docProps/app.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Liquid by C\'saether Vision</Application><Company>' + esc(book.company || '') + '</Company></Properties>' },
      { name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
        sheets.map((s, i) => '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets>' +
        (sheets.some(s => s.filter) ? '<definedNames>' + sheets.map((s, i) => s.filter ? '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + esc(s.name.replace(/'/g, "''")) + '\'!' + s.filter.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2') + '</definedName>' : '').join('') + '</definedNames>' : '') + '</workbook>' },
      { name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { name: 'xl/styles.xml', data: stylesXml(book.ink) }
    ].concat(sheets.map((s, i) => ({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: sheetXml(s) })));
    return zip(files.map(f => ({ name: f.name, data: utf8(f.data) })));
  }

  /* An Excel date number for a moment, in this computer's own time (as the screens show it). */
  function serial(at, dayOnly) {
    let d;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(at || '');
    if (m) d = new Date(+m[1], +m[2] - 1, +m[3]); else d = new Date(at);
    if (isNaN(d)) return null;
    const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), dayOnly ? 0 : d.getHours(), dayOnly ? 0 : d.getMinutes(), dayOnly ? 0 : d.getSeconds());
    return Math.round((utc / 86400000 + 25569) * 86400) / 86400;
  }

  const api = { make, col, serial, STYLES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Xlsx = api;
})(this);
