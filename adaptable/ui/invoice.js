/* A4 papers: invoice (or tax invoice), quotation and delivery note, as one standalone HTML page
 * for printing on an office printer or saving as a PDF. The numbers are the sale's own numbers,
 * exactly as stored; nothing is worked out again except sums of stored line amounts.
 * Settings > Invoices holds payment details, terms and the A4 printer. */
(function (root) {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(c) { return (c / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function qty(q) { return (Math.round(q * 1000) / 1000).toLocaleString('en-KE', { maximumFractionDigits: 3 }); }
  function day(at) { const d = new Date(at); return isNaN(d) ? '' : d.toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }); }
  function dayText(d) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }) : (d || ''); }
  const PAY = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'On account' };

  /* The company colour for headings, only when it is dark enough to read on white paper; otherwise black. */
  function inkOf(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#111111';
    const n = parseInt(m[1], 16), lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return (1.05) / (L + 0.05) >= 4.5 ? '#' + m[1] : '#111111';
  }

  /* kind: 'invoice' (a sale), 'delivery' (a sale, no prices), 'quote' (a quotation). */
  function render(doc, settings, kind) {
    const s = settings || {}, co = s.company || {}, inv = s.invoice || {}, tax = s.tax || {};
    const vatOn = !!tax.vatRegistered;
    const ink = inkOf((s.look || {}).primary);
    const k = kind === 'quote' || kind === 'delivery' ? kind : 'invoice';
    const lines = doc.lines || [];
    const cust = doc.customer_info || {};
    const voided = k !== 'quote' && doc.status === 'voided';
    const title = k === 'quote' ? (doc.layby ? 'Lay-by' : 'Quotation') : k === 'delivery' ? 'Delivery note' : vatOn ? 'Tax invoice' : 'Invoice';
    const gross = l => Math.round((l.pack_name ? l.pack_qty : l.qty) * l.price_cents);
    const shownQty = l => l.pack_name ? qty(l.pack_qty) + ' ' + esc(l.pack_name) : qty(l.qty);
    const prices = k !== 'delivery';

    // Header: who is selling, and what this paper is.
    const logo = inv.showLogo !== false && co.logo ? '<img class="logo" src="' + esc(co.logo) + '" alt="">' : '';
    const from = '<div class="from">' + logo + '<div class="co">' + esc(co.name) + '</div>' +
      (co.tagline ? '<div class="muted">' + esc(co.tagline) + '</div>' : '') +
      (co.address ? '<div class="pre">' + esc(co.address) + '</div>' : '') +
      [co.phone ? 'Tel ' + esc(co.phone) : '', co.email ? esc(co.email) : ''].filter(Boolean).map(x => '<div>' + x + '</div>').join('') +
      (co.kraPin ? '<div>KRA PIN <b>' + esc(co.kraPin) + '</b></div>' : '') + '</div>';
    const facts = [];
    if (k === 'quote') {
      facts.push([doc.layby ? 'Lay-by no.' : 'Quotation no.', doc.number], ['Date', day(doc.at)], [doc.layby ? 'Collect by' : 'Valid until', dayText(doc.valid_until)]);
      if (doc.cashier) facts.push(['Prepared by', doc.cashier]);
    } else {
      facts.push([k === 'delivery' ? 'Delivery for' : 'Invoice no.', doc.number], ['Date', day(doc.at)]);
      if (doc.branch) facts.push(['Branch', doc.branch]);
      if (doc.cashier) facts.push(['Served by', doc.cashier]);
    }
    const head = '<div class="head">' + from + '<div class="what"><div class="title">' + esc(title) + '</div><table class="facts">' +
      facts.map(f => '<tr><td>' + esc(f[0]) + '</td><td><b>' + esc(f[1]) + '</b></td></tr>').join('') + '</table></div></div>';

    // Who it is for.
    const toName = doc.customer || '';
    const to = '<div class="to"><div class="eyebrow">' + (k === 'delivery' ? 'Deliver to' : k === 'quote' ? 'Prepared for' : 'Bill to') + '</div>' +
      (toName ? '<div class="b">' + esc(toName) + '</div>' : '<div class="muted">Cash customer</div>') +
      (cust.address ? '<div class="pre">' + esc(cust.address) + '</div>' : '') +
      ((cust.phone || doc.phone) ? '<div>Tel ' + esc(cust.phone || doc.phone) + '</div>' : '') +
      (cust.email ? '<div>' + esc(cust.email) + '</div>' : '') +
      (cust.kraPin ? '<div>KRA PIN <b>' + esc(cust.kraPin) + '</b></div>' : '') + '</div>' +
      (doc.note ? '<div class="note"><div class="eyebrow">Note</div><div class="pre">' + esc(doc.note) + '</div></div>' : '');

    // The items.
    const own = l => (l.discount_cents || 0) - (l.points_cents || 0);   // money off typed on the line; points are shown under the totals
    const hasDisc = prices && lines.some(l => own(l));
    const showVat = prices && vatOn;
    const th = '<tr><th class="n">#</th><th>Item</th><th class="r">Qty</th>' + (prices ? '<th class="r">Unit price</th>' + (hasDisc ? '<th class="r">Discount</th>' : '') + (showVat ? '<th class="r">VAT</th>' : '') + '<th class="r">Amount</th>' : '<th class="r">Received</th>') + '</tr>';
    const rows = lines.map((l, i) => {
      const back = doc.returned && doc.returned[l.line_no];
      return '<tr><td class="n">' + (i + 1) + '</td><td>' + esc(l.name) + (l.product_code ? '<div class="code">' + esc(l.product_code) + '</div>' : '') +
        (back && k === 'invoice' ? '<div class="code">' + qty(back) + ' returned</div>' : '') + '</td><td class="r">' + shownQty(l) + '</td>' +
        (prices ? '<td class="r">' + money(l.price_cents) + '</td>' + (hasDisc ? '<td class="r">' + (own(l) ? '-' + money(own(l)) : '') + '</td>' : '') +
          (showVat ? '<td class="r">' + (l.vat_rate ? l.vat_rate + '%' : 'Exempt') + '</td>' : '') + '<td class="r">' + money(l.total_cents + (l.points_cents || 0)) + '</td>' : '<td class="r blank"></td>') + '</tr>';
    }).join('');
    const items = '<table class="items"><thead>' + th + '</thead><tbody>' + rows + '</tbody></table>';

    // Totals, VAT and payments.
    let sums = '';
    if (prices) {
      const g = lines.reduce((t, l) => t + gross(l), 0), d = lines.reduce((t, l) => t + (l.discount_cents || 0), 0);
      const total = doc.total_cents, vat = lines.reduce((t, l) => t + (l.vat_cents || 0), 0);
      const tr = (a, b, cls) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td>' + a + '</td><td class="r">' + b + '</td></tr>';
      let t = '';
      const pts = k === 'invoice' && doc.loyalty ? doc.loyalty.usedCents || 0 : 0;
      if (d) t += tr('Before discounts', money(g)) + (d - pts ? tr('Discounts', '-' + money(d - pts)) : '') + (pts ? tr('Points used (' + doc.loyalty.used.toLocaleString('en-KE') + ')', '-' + money(pts)) : '');
      if (vatOn) t += tr('Total before VAT', money(total - vat)) + tr('VAT', money(vat));
      t += tr('Total KSh', money(total), 'grand');
      if (k === 'invoice') {
        const pays = doc.payments && doc.payments.length ? doc.payments : [{ method: doc.payment, amount_cents: total, ref: doc.payment_ref }];
        const onAcc = pays.filter(p => p.method === 'credit').reduce((x, p) => x + p.amount_cents, 0);
        pays.filter(p => p.method !== 'credit').forEach(p => { t += tr('Paid ' + esc(PAY[p.method] || p.method) + (p.ref ? ' <span class="code">' + esc(p.ref) + '</span>' : ''), money(p.amount_cents)); });
        (doc.returns || []).forEach(r => { t += tr('Returned ' + esc(r.number) + ' (' + esc(day(r.at)) + ')', '-' + money(r.refund_cents)); });
        if (onAcc && doc.layby) t += tr('Paid on lay-by ' + esc(doc.layby), money(onAcc));
        else if (onAcc) t += tr('On account, to pay', money(onAcc), 'due');
      }
      if (k === 'quote' && doc.layby && doc.status === 'open') {
        (doc.payments || []).forEach(p => { t += tr((p.kind === 'refund' ? 'Refunded ' : 'Paid ') + esc(day(p.at)) + ' ' + esc(PAY[p.method] || p.method || ''), (p.kind === 'refund' ? '-' : '') + money(p.amount_cents)); });
        t += tr('Left to pay', money(Math.max(0, total - (doc.paid_cents || 0))), 'due');
      }
      let vatTable = '';
      if (vatOn) {
        const by = {};
        lines.forEach(l => { const r = l.vat_rate || 0; by[r] = by[r] || { net: 0, vat: 0 }; by[r].net += l.total_cents - l.vat_cents; by[r].vat += l.vat_cents; });
        vatTable = '<table class="vat"><tr><th>VAT rate</th><th class="r">Before VAT</th><th class="r">VAT</th></tr>' +
          Object.keys(by).map(r => '<tr><td>' + (+r ? r + '%' : 'Exempt / zero') + '</td><td class="r">' + money(by[r].net) + '</td><td class="r">' + money(by[r].vat) + '</td></tr>').join('') + '</table>';
      }
      sums = '<div class="sums"><div class="left">' + vatTable + '</div><table class="totals">' + t + '</table></div>';
    }

    // Bottom: how to pay, terms, signatures.
    let foot = '';
    if (k === 'quote') foot += '<p class="b">Prices held until ' + esc(dayText(doc.valid_until)) + '. This is a quotation, not an invoice or receipt.</p>';
    if (prices && inv.payDetails) foot += '<div class="block"><div class="eyebrow">How to pay</div><div class="pre">' + esc(inv.payDetails) + '</div></div>';
    if (prices && inv.terms) foot += '<div class="block"><div class="eyebrow">Terms</div><div class="pre">' + esc(inv.terms) + '</div></div>';
    if (k === 'delivery') foot += '<p>Received the goods above in good order and condition.</p><div class="sign">' +
      ['Delivered by', 'Received by'].map(x => '<div><div class="eyebrow">' + x + '</div><div class="line">Name</div><div class="line">Signature</div><div class="line">Date</div></div>').join('') + '</div>' +
      '<div class="line short">Vehicle registration</div>';
    if (inv.footer) foot += '<div class="block c pre">' + esc(inv.footer) + '</div>';

    return '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(title + ' ' + doc.number) + '</title><style>' +
      '@page { size: A4; }' +
      '* { box-sizing: border-box; }' +
      'body { margin: 0; color: #111; background: #fff; font: 10.5pt/1.45 "Segoe UI", Arial, sans-serif; }' +
      '.page { position: relative; max-width: 190mm; margin: 0 auto; }' +
      '.muted { color: #555; } .b { font-weight: 700; } .r { text-align: right; } .c { text-align: center; } .pre { white-space: pre-wrap; }' +
      '.eyebrow { font-size: 8pt; letter-spacing: .08em; text-transform: uppercase; color: #666; margin-bottom: 1mm; }' +
      '.head { display: flex; justify-content: space-between; gap: 10mm; padding-bottom: 5mm; border-bottom: 2.2pt solid ' + ink + '; }' +
      '.logo { max-height: 22mm; max-width: 60mm; display: block; margin-bottom: 2.5mm; }' +
      '.co { font-size: 15pt; font-weight: 700; color: ' + ink + '; }' +
      '.what { text-align: right; min-width: 62mm; }' +
      '.title { font-size: 20pt; font-weight: 700; letter-spacing: .02em; text-transform: uppercase; color: ' + ink + '; margin-bottom: 2mm; }' +
      '.facts { margin-left: auto; border-collapse: collapse; } .facts td { padding: .4mm 0 .4mm 5mm; text-align: right; } .facts td:first-child { color: #555; }' +
      '.to, .note { margin: 5mm 0 4mm; } .note { margin-top: -1mm; }' +
      'table.items { width: 100%; border-collapse: collapse; margin-top: 2mm; }' +
      '.items th { font-size: 8.5pt; text-transform: uppercase; letter-spacing: .05em; text-align: left; color: #fff; background: ' + ink + '; padding: 2mm 2.4mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }' +
      '.items th.r { text-align: right; }' +
      '.items td { padding: 2mm 2.4mm; border-bottom: .6pt solid #d7d7d7; vertical-align: top; }' +
      '.items tr { break-inside: avoid; } .items .n { width: 8mm; color: #666; }' +
      '.items .blank { width: 26mm; border-bottom: .6pt solid #999; }' +
      '.code { font-size: 8.5pt; color: #666; }' +
      '.sums { display: flex; justify-content: space-between; gap: 8mm; margin-top: 4mm; break-inside: avoid; }' +
      '.totals { border-collapse: collapse; min-width: 78mm; } .totals td { padding: 1.2mm 2.4mm; }' +
      '.totals .grand td { font-size: 13pt; font-weight: 700; border-top: 1.4pt solid ' + ink + '; border-bottom: 1.4pt solid ' + ink + '; padding: 2mm 2.4mm; }' +
      '.totals .due td { font-weight: 700; font-size: 12pt; }' +
      '.vat { border-collapse: collapse; font-size: 9pt; } .vat th { text-align: left; color: #555; font-weight: 600; padding: 1mm 3mm 1mm 0; border-bottom: .6pt solid #bbb; } .vat td { padding: 1mm 3mm 1mm 0; }' +
      '.block { margin-top: 5mm; break-inside: avoid; }' +
      '.sign { display: flex; gap: 12mm; margin-top: 6mm; } .sign > div { flex: 1; }' +
      '.line { border-bottom: .6pt solid #888; height: 9mm; padding-top: 4.5mm; font-size: 8pt; color: #666; } .line.short { width: 80mm; margin-top: 3mm; }' +
      '.foot { margin-top: 6mm; }' +
      '.by { margin-top: 8mm; font-size: 7.5pt; color: #888; text-align: center; }' +
      '.void { position: fixed; top: 38%; left: 0; right: 0; text-align: center; font-size: 90pt; font-weight: 800; color: rgba(200,0,0,.16); transform: rotate(-24deg); letter-spacing: .1em; }' +
      '</style></head><body><div class="page">' + (voided ? '<div class="void">VOID</div>' : '') +
      head + to + items + sums + '<div class="foot">' + foot + '</div>' +
      '<div class="by">Made with Liquid</div></div></body></html>';
  }

  const api = { render, inkOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Invoice = api;
})(this);
