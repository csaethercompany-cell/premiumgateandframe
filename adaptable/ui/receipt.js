/* Builds a receipt as a small standalone HTML page, used for the on-screen preview and for printing.
 * Thermal printers are 58 mm or 80 mm wide; text is sized to fit 32 or 48 characters a line.
 * The layout is a list of blocks the owner can reorder and hide in Settings > Receipt. */
(function (root) {
  const QR = typeof qrcode !== 'undefined' ? qrcode : (typeof require === 'function' ? require('./vendor/qrcode.js') : null);
  if (QR) QR.stringToBytes = QR.stringToBytesFuncs['UTF-8'];
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(c) { return (c / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function qty(q) { return (Math.round(q * 1000) / 1000).toLocaleString('en-KE', { maximumFractionDigits: 3 }); }
  const PAY = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'Credit' };

  /* Every block, in the default order. "fixed" blocks hold the sale itself and can move but never be hidden. */
  const BLOCKS = [
    { id: 'logo', name: 'Logo' },
    { id: 'business', name: 'Business name and details' },
    { id: 'header', name: 'Top message' },
    { id: 'info', name: 'Receipt number, date and who served', fixed: true },
    { id: 'items', name: 'Items sold', fixed: true },
    { id: 'totals', name: 'Total and payment', fixed: true },
    { id: 'vat', name: 'VAT summary' },
    { id: 'etr', name: 'ETR and tax details' },
    { id: 'socials', name: 'Social media' },
    { id: 'qrs', name: 'QR codes' },
    { id: 'footer', name: 'Bottom message' }
  ];
  const SOCIALS = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok'], ['x', 'X (Twitter)'], ['whatsapp', 'WhatsApp'], ['youtube', 'YouTube'], ['website', 'Website'], ['email', 'Email']];

  /* Small one-colour icons drawn from shapes, so they print cleanly on a thermal printer. */
  const SOC_ICON = {
    instagram: '<rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="#000" stroke-width="2.2"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="#000" stroke-width="2.2"/><circle cx="17.4" cy="6.6" r="1.4"/>',
    facebook: '<rect x="2" y="2" width="20" height="20" rx="4"/><path d="M15.5 22v-7.4h2.4l.4-2.9h-2.8V9.9c0-.8.3-1.4 1.4-1.4h1.5V5.9c-.3 0-1.2-.1-2.2-.1-2.2 0-3.6 1.3-3.6 3.7v2.2H10v2.9h2.6V22z" fill="#fff"/>',
    tiktok: '<path d="M14 3h3c.3 2.3 1.8 3.8 4 4v3c-1.5 0-2.8-.4-4-1.2V15a6 6 0 1 1-6-6v3.1a3 3 0 1 0 3 2.9z"/>',
    x: '<path d="M3 3h5.2l4.3 6 5.1-6h2.6l-6.5 7.6L21 21h-5.2l-4.7-6.5L5.6 21H3l7-8.1z"/>',
    whatsapp: '<path d="M12 2.5a9.5 9.5 0 0 0-8.2 14.3L2.5 21.5l4.8-1.3A9.5 9.5 0 1 0 12 2.5z" fill="none" stroke="#000" stroke-width="2"/><path d="M8.6 7.6c.3-.3.7-.3.9 0l1.1 1.8c.2.3.1.6-.1.9l-.6.6c.6 1.3 1.6 2.3 2.9 2.9l.6-.6c.3-.2.6-.3.9-.1l1.8 1.1c.3.2.3.6 0 .9l-.9.9c-.6.6-1.6.7-2.4.3a10 10 0 0 1-5-5c-.4-.8-.3-1.8.3-2.4z"/>',
    youtube: '<rect x="1.5" y="5" width="21" height="14" rx="4"/><path d="M10 9v6l5.2-3z" fill="#fff"/>',
    website: '<circle cx="12" cy="12" r="9.5" fill="none" stroke="#000" stroke-width="2"/><path d="M2.5 12h19M12 2.5c3 3 3 16 0 19M12 2.5c-3 3-3 16 0 19" fill="none" stroke="#000" stroke-width="1.6"/>',
    email: '<rect x="2" y="4.5" width="20" height="15" rx="2.5" fill="none" stroke="#000" stroke-width="2"/><path d="M3 6l9 7 9-7" fill="none" stroke="#000" stroke-width="2"/>'
  };

  /* A QR code as crisp SVG squares. Words in braces are filled in from the sale. */
  function fill(text, sale) {
    return String(text || '').replace(/\{receipt\}/g, sale.number || '').replace(/\{total\}/g, ((sale.total_cents || 0) / 100).toFixed(2)).replace(/\{date\}/g, String(sale.at || '').slice(0, 10));
  }
  function qrSvg(text, mm) {
    if (!QR || !text) return '';
    let q;
    try { q = QR(0, 'M'); q.addData(text); q.make(); } catch (e) { return '<div class="small">QR too long</div>'; }
    const n = q.getModuleCount(), m = 2; let d = '';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += 'M' + (c + m) + ' ' + (r + m) + 'h1v1h-1z';
    return '<svg viewBox="0 0 ' + (n + 2 * m) + ' ' + (n + 2 * m) + '" width="' + mm + 'mm" height="' + mm + 'mm" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
  }
  /* Puts the saved order right: unknown blocks dropped, missing ones added where they belong by default. */
  function orderOf(r) {
    const ids = BLOCKS.map(b => b.id);
    const out = (Array.isArray(r.order) ? r.order : []).filter((id, i, a) => ids.indexOf(id) >= 0 && a.indexOf(id) === i);
    ids.forEach((id, i) => { if (out.indexOf(id) < 0) { const before = ids.slice(i + 1).map(x => out.indexOf(x)).filter(x => x >= 0); out.splice(before.length ? Math.min.apply(null, before) : out.length, 0, id); } });
    return out;
  }

  function dayText(d) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : (d || ''); }
  function render(sale, settings, opts) {
    const s = settings || {}, co = s.company || {}, r = s.receipt || {}, tax = s.tax || {};
    const w = Number(r.width) === 58 ? 58 : 80;
    const fs = (w === 58 ? 11 : 12.5) * ({ small: 0.9, large: 1.12 }[r.fontSize] || 1);
    const det = Object.assign({ address: true, phone: true, email: false, kraPin: true }, r.details || {});
    const lg = Object.assign({ show: true, size: 'M', image: '', style: 'bw' }, r.logo || {});
    const hidden = Array.isArray(r.hidden) ? r.hidden : [];
    const when = new Date(sale.at);
    const qt = !!(opts && opts.quote);
    const ptsOff = !qt && sale.loyalty ? sale.loyalty.usedCents || 0 : 0;
    const vatLines = {};
    (sale.lines || []).forEach(l => { const k = l.vat_rate || 0; vatLines[k] = vatLines[k] || { base: 0, vat: 0 }; vatLines[k].base += l.total_cents - l.vat_cents; vatLines[k].vat += l.vat_cents; });
    const logoSrc = lg.image || co.logo;
    const LOGO = { S: [32, 14], M: [55, 22], L: [85, 32] }[lg.size] || [55, 22];
    const qrMm = { S: 18, M: 24, L: 32 };
    const socials = (Array.isArray(r.socials) ? r.socials : []).filter(x => x && x.handle);
    const qrs = (Array.isArray(r.qrs) ? r.qrs : []).filter(x => x && x.content);
    const etr = r.etr || {};
    const B = {
      logo: () => lg.show !== false && logoSrc ? `<img class="logo ${lg.style === 'gray' ? 'gray' : 'bw'}" src="${esc(logoSrc)}" alt="">` : '',
      business: () => `<div class="c co">${esc(co.name)}</div>
        ${co.tagline && det.tagline ? `<div class="c">${esc(co.tagline)}</div>` : ''}
        ${det.address && co.address ? `<div class="c">${esc(co.address)}</div>` : ''}
        ${det.phone && co.phone ? `<div class="c">Tel ${esc(co.phone)}</div>` : ''}
        ${det.email && co.email ? `<div class="c">${esc(co.email)}</div>` : ''}
        ${det.kraPin && co.kraPin ? `<div class="c">KRA PIN ${esc(co.kraPin)}</div>` : ''}`,
      header: () => r.header ? `<div class="c pre">${esc(r.header)}</div>` : '',
      info: () => qt ? `<hr><div class="void">${sale.layby ? 'LAY-BY' : 'QUOTATION'}</div><table>
        <tr><td>${sale.layby ? 'Lay-by' : 'Quotation'}</td><td class="r b">${esc(sale.number)}</td></tr>
        <tr><td>Date</td><td class="r">${when.toLocaleDateString('en-KE')}</td></tr>
        <tr><td>${sale.layby ? 'Collect by' : 'Valid until'}</td><td class="r b">${esc(dayText(sale.valid_until))}</td></tr>
        <tr><td>Branch</td><td class="r">${esc(sale.branch)}</td></tr>
        ${sale.cashier ? `<tr><td>Prepared by</td><td class="r">${esc(sale.cashier)}</td></tr>` : ''}
        ${sale.customer ? `<tr><td>For</td><td class="r">${esc(sale.customer)}</td></tr>` : ''}
        ${sale.phone ? `<tr><td>Phone</td><td class="r">${esc(sale.phone)}</td></tr>` : ''}
      </table>${sale.note ? `<div class="pre">${esc(sale.note)}</div>` : ''}` : `<hr>${sale.status === 'voided' ? '<div class="void">VOIDED</div>' : ''}<table>
        <tr><td>Receipt</td><td class="r b">${esc(sale.number)}</td></tr>
        <tr><td>Date</td><td class="r">${when.toLocaleDateString('en-KE')} ${when.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}</td></tr>
        <tr><td>Branch</td><td class="r">${esc(sale.branch)}</td></tr>
        ${r.showCashier !== false && sale.cashier ? `<tr><td>Served by</td><td class="r">${esc(sale.cashier)}</td></tr>` : ''}
        ${sale.customer ? `<tr><td>Customer</td><td class="r">${esc(sale.customer)}</td></tr>` : ''}
      </table>`,
      items: () => `<hr><table>
        ${(sale.lines || []).map(l => `
          <tr><td colspan="2">${esc(l.name)}</td></tr>
          <tr><td>&nbsp;${l.pack_name ? qty(l.pack_qty) + ' ' + esc(l.pack_name) : qty(l.qty)} x ${money(l.price_cents)}${tax.vatRegistered && l.vat_rate ? ' A' : ''}</td><td class="r">${money(Math.round((l.pack_name ? l.pack_qty : l.qty) * l.price_cents))}</td></tr>
          ${l.discount_cents - (l.points_cents || 0) ? `<tr><td>&nbsp;Discount</td><td class="r">-${money(l.discount_cents - (l.points_cents || 0))}</td></tr>` : ''}`).join('')}
      </table>`,
      totals: () => qt ? `<hr><table>
        ${sale.discount_cents ? `<tr><td>Discounts</td><td class="r">-${money(sale.discount_cents)}</td></tr>` : ''}
        <tr class="tot"><td>TOTAL KSh</td><td class="r">${money(sale.total_cents)}</td></tr>
        ${sale.layby && sale.status === 'open' ? `<tr><td>Paid so far</td><td class="r">${money(sale.paid_cents || 0)}</td></tr><tr><td class="b">Left to pay</td><td class="r b">${money(Math.max(0, sale.total_cents - (sale.paid_cents || 0)))}</td></tr>` : ''}
        </table><div class="c small" style="margin-top:1mm">${sale.layby && sale.status === 'cancelled' ? 'This lay-by was cancelled.' : sale.layby ? `Goods held until ${esc(dayText(sale.valid_until))}. Collect when fully paid.` : `Prices held until ${esc(dayText(sale.valid_until))}. This is not a receipt.`}</div>` : `<hr><table>
        ${sale.discount_cents - ptsOff ? `<tr><td>Discounts</td><td class="r">-${money(sale.discount_cents - ptsOff)}</td></tr>` : ''}
        ${ptsOff ? `<tr><td>Points used (${sale.loyalty.used.toLocaleString('en-KE')})</td><td class="r">-${money(ptsOff)}</td></tr>` : ''}
        <tr class="tot"><td>TOTAL KSh</td><td class="r">${money(sale.total_cents)}</td></tr>
        ${sale.payments && sale.payments.length > 1
          ? sale.payments.map(p => `<tr><td>${sale.layby && p.method === 'credit' ? 'Paid on lay-by' : `Paid ${PAY[p.method] || esc(p.method)}${p.ref ? ' ' + esc(p.ref) : ''}`}</td><td class="r">${money(p.amount_cents)}</td></tr>`).join('')
          : `<tr><td>Paid by</td><td class="r">${PAY[sale.payment] || esc(sale.payment)}${sale.payment_ref ? ' ' + esc(sale.payment_ref) : ''}</td></tr>`}
        ${sale.tendered_cents != null ? `<tr><td>Cash given</td><td class="r">${money(sale.tendered_cents)}</td></tr><tr><td>Change</td><td class="r">${money(sale.change_cents)}</td></tr>` : ''}
      </table>${sale.loyalty && (sale.loyalty.earned || sale.loyalty.used) ? `<div class="c small" style="margin-top:1mm">${sale.loyalty.earned ? 'Points earned ' + sale.loyalty.earned.toLocaleString('en-KE') + '. ' : ''}Points now ${sale.loyalty.balance.toLocaleString('en-KE')}</div>` : ''}`,
      vat: () => tax.vatRegistered && r.showVatSummary !== false ? `<hr><table><tr><td>VAT</td><td class="r">Net</td><td class="r">Tax</td></tr>
        ${Object.keys(vatLines).map(k => `<tr><td>${k > 0 ? 'A ' + k + '%' : 'Exempt/zero'}</td><td class="r">${money(vatLines[k].base)}</td><td class="r">${money(vatLines[k].vat)}</td></tr>`).join('')}
        </table>` : '',
      etr: () => !qt && (etr.cuSerial || etr.note) ? `<hr><div class="c b">TAX DETAILS</div><table>
        ${co.kraPin ? `<tr><td>KRA PIN</td><td class="r">${esc(co.kraPin)}</td></tr>` : ''}
        ${etr.cuSerial ? `<tr><td>CU serial no.</td><td class="r">${esc(etr.cuSerial)}</td></tr>` : ''}
        </table>${etr.note ? `<div class="c pre">${esc(etr.note)}</div>` : ''}` : '',
      socials: () => socials.length ? `<hr>${r.socialsTitle ? `<div class="c b">${esc(r.socialsTitle)}</div>` : ''}<div class="soc">${socials.map(x => `<span><svg viewBox="0 0 24 24" width="${fs + 3}" height="${fs + 3}">${SOC_ICON[x.platform] || SOC_ICON.website}</svg>${esc(x.handle)}</span>`).join('')}</div>` : '',
      qrs: () => qrs.length ? `<hr><div class="qrs">${qrs.map(x => `<figure>${qrSvg(fill(x.content, sale), qrMm[x.size] || qrMm.M)}${x.label ? `<figcaption>${esc(x.label)}</figcaption>` : ''}</figure>`).join('')}</div>` : '',
      footer: () => r.footer ? `<hr><div class="c pre">${esc(r.footer)}</div>` : ''
    };
    const body = orderOf(r).filter(id => BLOCKS.some(b => b.id === id && b.fixed) || hidden.indexOf(id) < 0).map(id => B[id]()).join('\n');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${qt ? 'Quotation' : 'Receipt'} ${esc(sale.number)}</title><style>
      @page { size: ${w}mm auto; margin: 0; }
      * { box-sizing: border-box; }
      body { margin: 0; width: ${w}mm; padding: 3mm ${w === 58 ? 2 : 4}mm 6mm; font: ${fs}px/1.35 "Consolas", "Courier New", monospace; color: #000; background: #fff; }
      .c { text-align: center; } .b { font-weight: 700; } .r { text-align: right; } .small { font-size: ${fs - 2}px; }
      .logo { max-width: ${LOGO[0]}%; max-height: ${LOGO[1]}mm; display: block; margin: 0 auto 2mm; }
      .logo.bw { filter: url(#bw); } .logo.gray { filter: grayscale(1); }
      .co { font-size: ${fs + 4}px; font-weight: 700; }
      hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
      table { width: 100%; border-collapse: collapse; } td { vertical-align: top; padding: 0; }
      .tot td { font-size: ${fs + 3}px; font-weight: 700; padding-top: 1mm; }
      .void { border: 2px solid #000; text-align: center; font-weight: 700; font-size: ${fs + 6}px; margin: 2mm 0; }
      .pre { white-space: pre-wrap; }
      .soc { display: flex; flex-wrap: wrap; justify-content: center; gap: 1mm 4mm; }
      .soc span { display: inline-flex; align-items: center; gap: 1.5mm; white-space: nowrap; }
      .qrs { display: flex; flex-wrap: wrap; justify-content: center; gap: 2mm 4mm; }
      .qrs figure { margin: 0; text-align: center; } .qrs svg { display: block; margin: 0 auto; }
      .qrs figcaption { font-size: ${fs - 1.5}px; max-width: 34mm; margin: 0 auto; }
    </style></head><body>
      <svg width="0" height="0" style="position:absolute"><filter id="bw" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="discrete" tableValues="0 0 0 0 1"/><feFuncG type="discrete" tableValues="0 0 0 0 1"/><feFuncB type="discrete" tableValues="0 0 0 0 1"/></feComponentTransfer></filter></svg>
      ${body}
      <div class="c" style="margin-top:3mm;font-size:${fs - 2}px"><svg viewBox="0 0 100 100" width="${fs}" height="${fs}" style="vertical-align:-2px;margin-right:1.2mm"><rect x="12" y="12" width="76" height="76" fill="none" stroke="#000" stroke-width="9"/><rect x="12" y="54" width="76" height="34" fill="#000"/><path d="M50 22 C50 22 56.4 30 56.4 34.6 A6.4 6.4 0 0 1 43.6 34.6 C43.6 30 50 22 50 22 Z" fill="#000"/></svg>Powered by Liquid</div>
      ${opts && opts.copy ? '<div class="c b">COPY</div>' : ''}
    </body></html>`;
  }

  const api = { render, money, BLOCKS, SOCIALS, orderOf, qrSvg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Receipt = api;
})(this);
