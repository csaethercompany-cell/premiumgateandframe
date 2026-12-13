/* Builds a receipt as a small standalone HTML page, used for the on-screen preview and for printing.
 * Thermal printers are 58 mm or 80 mm wide; text is sized to fit 32 or 48 characters a line. */
(function (root) {
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function money(c) { return (c / 100).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function qty(q) { return (Math.round(q * 1000) / 1000).toLocaleString('en-KE', { maximumFractionDigits: 3 }); }
  const PAY = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'Credit' };

  function render(sale, settings, opts) {
    const s = settings || {}, co = s.company || {}, r = s.receipt || {}, tax = s.tax || {};
    const w = Number(r.width) === 58 ? 58 : 80;
    const fs = w === 58 ? 11 : 12.5;
    const when = new Date(sale.at);
    const vatLines = {};
    (sale.lines || []).forEach(l => { const k = l.vat_rate || 0; vatLines[k] = vatLines[k] || { base: 0, vat: 0 }; vatLines[k].base += l.total_cents - l.vat_cents; vatLines[k].vat += l.vat_cents; });
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>Receipt ${esc(sale.number)}</title><style>
      @page { size: ${w}mm auto; margin: 0; }
      * { box-sizing: border-box; }
      body { margin: 0; width: ${w}mm; padding: 3mm ${w === 58 ? 2 : 4}mm 6mm; font: ${fs}px/1.35 "Consolas", "Courier New", monospace; color: #000; }
      .c { text-align: center; } .b { font-weight: 700; } .r { text-align: right; }
      .logo { max-width: 60%; max-height: 22mm; display: block; margin: 0 auto 2mm; filter: grayscale(1) contrast(1.4); }
      .co { font-size: ${fs + 4}px; font-weight: 700; }
      hr { border: 0; border-top: 1px dashed #000; margin: 2mm 0; }
      table { width: 100%; border-collapse: collapse; } td { vertical-align: top; padding: 0; }
      .tot td { font-size: ${fs + 3}px; font-weight: 700; padding-top: 1mm; }
      .void { border: 2px solid #000; text-align: center; font-weight: 700; font-size: ${fs + 6}px; margin: 2mm 0; }
      .pre { white-space: pre-wrap; }
    </style></head><body>
      ${co.logo ? `<img class="logo" src="${esc(co.logo)}" alt="">` : ''}
      <div class="c co">${esc(co.name)}</div>
      ${r.header ? `<div class="c pre">${esc(r.header)}</div>` : ''}
      ${co.address ? `<div class="c">${esc(co.address)}</div>` : ''}
      ${co.phone ? `<div class="c">Tel ${esc(co.phone)}</div>` : ''}
      ${co.kraPin ? `<div class="c">KRA PIN ${esc(co.kraPin)}</div>` : ''}
      <hr>
      ${sale.status === 'voided' ? '<div class="void">VOIDED</div>' : ''}
      <table>
        <tr><td>Receipt</td><td class="r b">${esc(sale.number)}</td></tr>
        <tr><td>Date</td><td class="r">${when.toLocaleDateString('en-KE')} ${when.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}</td></tr>
        <tr><td>Branch</td><td class="r">${esc(sale.branch)}</td></tr>
        ${r.showCashier !== false && sale.cashier ? `<tr><td>Served by</td><td class="r">${esc(sale.cashier)}</td></tr>` : ''}
        ${sale.customer ? `<tr><td>Customer</td><td class="r">${esc(sale.customer)}</td></tr>` : ''}
      </table>
      <hr>
      <table>
        ${(sale.lines || []).map(l => `
          <tr><td colspan="2">${esc(l.name)}</td></tr>
          <tr><td>&nbsp;${qty(l.qty)} x ${money(l.price_cents)}${tax.vatRegistered && l.vat_rate ? ' A' : ''}</td><td class="r">${money(l.qty * l.price_cents)}</td></tr>
          ${l.discount_cents ? `<tr><td>&nbsp;Discount</td><td class="r">-${money(l.discount_cents)}</td></tr>` : ''}`).join('')}
      </table>
      <hr>
      <table>
        ${sale.discount_cents ? `<tr><td>Discounts</td><td class="r">-${money(sale.discount_cents)}</td></tr>` : ''}
        <tr class="tot"><td>TOTAL KSh</td><td class="r">${money(sale.total_cents)}</td></tr>
        ${sale.payments && sale.payments.length > 1
          ? sale.payments.map(p => `<tr><td>Paid ${PAY[p.method] || esc(p.method)}${p.ref ? ' ' + esc(p.ref) : ''}</td><td class="r">${money(p.amount_cents)}</td></tr>`).join('')
          : `<tr><td>Paid by</td><td class="r">${PAY[sale.payment] || esc(sale.payment)}${sale.payment_ref ? ' ' + esc(sale.payment_ref) : ''}</td></tr>`}
        ${sale.tendered_cents != null ? `<tr><td>Cash given</td><td class="r">${money(sale.tendered_cents)}</td></tr><tr><td>Change</td><td class="r">${money(sale.change_cents)}</td></tr>` : ''}
      </table>
      ${tax.vatRegistered && r.showVatSummary !== false ? `<hr><table><tr><td>VAT</td><td class="r">Net</td><td class="r">Tax</td></tr>
        ${Object.keys(vatLines).map(k => `<tr><td>${k > 0 ? 'A ' + k + '%' : 'Exempt/zero'}</td><td class="r">${money(vatLines[k].base)}</td><td class="r">${money(vatLines[k].vat)}</td></tr>`).join('')}
        </table>` : ''}
      <hr>
      ${r.footer ? `<div class="c pre">${esc(r.footer)}</div>` : ''}
      <div class="c" style="margin-top:2mm;font-size:${fs - 2}px">Powered by Liquid</div>
      ${opts && opts.copy ? '<div class="c b">COPY</div>' : ''}
    </body></html>`;
    return html;
  }

  const api = { render, money };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Receipt = api;
})(this);
