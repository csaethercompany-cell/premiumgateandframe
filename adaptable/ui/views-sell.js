/* The till. */
(function () {
  const A = window.A;
  const sell = { cart: [], payment: 'cash', tendered: '', customer: '', ref: '', q: '', cat: '', products: [], quote: null, batches: {}, phone: '', mpesaReady: false, mpesaManual: false, paid: null };
  const PAYS = [['cash', 'Cash', 'cash'], ['mpesa', 'M-Pesa', 'phone'], ['card', 'Card', 'card'], ['bank', 'Bank', 'bank'], ['credit', 'Credit', 'credit']];

  /* Search from anywhere (Ctrl+K) lands here with the product already found. */
  A.sellSearch = function (q) { sell.q = q || ''; sell.cat = ''; return A.go('sell'); };
  A.views.sell = async function (el) {
    sell.products = await A.call('listProducts', {});
    sell.mpesaReady = await A.call('mpesaReady');
    sell.unused = sell.mpesaReady ? await A.call('mpesaUnused') : [];
    const cats = Array.from(new Set(sell.products.map(p => p.category).filter(Boolean))).sort();
    el.innerHTML = '<div class="sell"><div class="left">' +
      '<div class="search" data-tour="search">' + A.icon('search') + '<input id="sq" type="search" placeholder="Search by name or code, or scan a barcode" value="' + A.esc(sell.q) + '" autofocus></div>' +
      '<div class="cats"><button data-cat="" class="' + (sell.cat ? '' : 'on') + '">All</button>' + cats.map(c => '<button data-cat="' + A.esc(c) + '" class="' + (c === sell.cat ? 'on' : '') + '">' + A.esc(c) + '</button>').join('') + '</div>' +
      '<div class="tiles" id="tiles" data-tour="tiles"></div></div>' +
      '<div class="card cart" data-tour="cart"><div class="head"><h2 style="margin:0">Sale</h2><span class="grow"></span><button class="btn ghost small" id="recent">Recent sales</button></div>' +
      '<div class="lines" id="lines"></div><div class="totals" id="totals"></div></div></div>';
    const sq = A.$('#sq');
    sq.oninput = () => { sell.q = sq.value; tiles(); };
    sq.onkeydown = e => {
      if (e.key !== 'Enter') return;
      const v = sq.value.trim().toLowerCase();
      const hit = sell.products.find(p => p.code.toLowerCase() === v || (p.barcode && p.barcode.toLowerCase() === v));
      if (hit) { add(hit.code); sq.value = sell.q = ''; tiles(); }
      else { const list = filtered(); if (list.length === 1) { add(list[0].code); sq.value = sell.q = ''; tiles(); } }
    };
    A.$$('[data-cat]').forEach(b => b.onclick = () => { sell.cat = b.dataset.cat; A.$$('[data-cat]').forEach(x => x.classList.toggle('on', x === b)); tiles(); });
    A.$('#recent').onclick = recent;
    tiles(); cart();
  };

  function filtered() {
    const q = sell.q.trim().toLowerCase();
    return sell.products.filter(p => (!sell.cat || p.category === sell.cat) &&
      (!q || (p.name + ' ' + p.code + ' ' + (p.barcode || '') + ' ' + (p.category || '')).toLowerCase().indexOf(q) >= 0));
  }
  function stockHere(p) { return p.stock[A.branchId()] || 0; }

  function tiles() {
    const list = filtered().slice(0, 160);
    const el = A.$('#tiles'); if (!el) return;
    if (!sell.products.length) { el.innerHTML = '<div class="empty" style="grid-column:1/-1">' + A.icon('box', 40) + '<p>No products yet.' + (A.isManager(A.state.user) ? ' Add them on the Products screen.' : ' Ask an admin to add them.') + '</p></div>'; return; }
    el.innerHTML = list.map((p, i) => {
      const q = stockHere(p);
      return '<button class="tile' + (q <= 0 ? ' dim' : '') + '" data-add="' + A.esc(p.code) + '" style="animation:enter var(--enter) var(--ease) both;animation-delay:' + Math.min(i * 12, 300) + 'ms">' +
        '<span class="flash"></span><div class="ph">' + (p.img && !/^\.\.\//.test(p.img) ? '<img src="' + A.esc(p.img) + '" alt="" loading="lazy">' : A.esc(A.initials(p.name))) + '</div>' +
        '<span class="nm">' + A.esc(p.name) + '</span><span class="pr">' + (p.priceCents > 0 ? A.money(p.priceCents) : '<span class="warn small">No price</span>') + '</span>' +
        '<span class="st">' + A.esc(p.code) + ' · ' + A.qty(q) + ' ' + A.esc(p.unit) + '</span></button>';
    }).join('') || '<div class="empty" style="grid-column:1/-1">Nothing matches “' + A.esc(sell.q) + '”.</div>';
    A.$$('[data-add]', el).forEach(b => b.onclick = () => { add(b.dataset.add); b.classList.remove('added'); void b.offsetWidth; b.classList.add('added'); });
  }

  async function add(code) {
    const p = sell.products.find(x => x.code === code); if (!p) return;
    if (p.priceCents <= 0) { A.toast(p.name + ' has no selling price yet.', 'err'); return; }
    const line = sell.cart.find(l => l.code === code && !l.batchId);
    if (line) line.qty = Math.round((line.qty + 1) * 1000) / 1000; else sell.cart.push({ code, qty: 1, discount: '', batchId: '' });
    await loadBatches(code);
    cart();
  }
  async function loadBatches(code) { sell.batches[code] = await A.call('openBatches', { code, branchId: A.branchId() }); }

  /* Which deliveries a line will come from, oldest first, as the till will take it. */
  function batchNote(l) {
    const bs = (sell.batches[l.code] || []);
    if (!bs.length) return '<span class="bad">No stock at this branch</span>';
    if (l.batchId) { const b = bs.find(x => x.id === l.batchId); return b ? 'Chosen batch from ' + A.dateShort(b.received_at) : ''; }
    let left = l.qty; const used = [];
    for (const b of bs) { if (left <= 0) break; used.push(A.dateShort(b.received_at)); left -= b.remaining; }
    const total = bs.reduce((t, b) => t + b.remaining, 0);
    return (l.qty > total + 0.0005 ? '<span class="bad">Only ' + A.qty(total) + ' in stock. </span>' : '') +
      'From the ' + used.join(' and ') + ' deliver' + (used.length > 1 ? 'ies' : 'y');
  }

  async function cart() {
    const el = A.$('#lines'); if (!el) return;
    const admin = A.isApprover(A.state.user);
    el.innerHTML = sell.cart.length ? sell.cart.map((l, i) => {
      const p = sell.products.find(x => x.code === l.code) || { name: l.code, unit: '' };
      const bs = sell.batches[l.code] || [];
      return '<div class="cline"><div><div class="nm">' + A.esc(p.name) + '</div><div class="small muted">' + A.money(p.priceCents) + ' / ' + A.esc(p.unit) + '</div></div>' +
        '<div class="row" style="gap:6px"><span class="qty"><button data-dec="' + i + '">−</button><input data-q="' + i + '" value="' + l.qty + '" inputmode="decimal"><button data-inc="' + i + '">+</button></span>' +
        '<button class="icon-btn" data-rm="' + i + '" title="Remove">' + A.icon('trash', 18) + '</button></div>' +
        '<div class="meta"><span>' + batchNote(l) + '</span>' +
        '<label class="row small" style="gap:4px">Discount KSh <input data-disc="' + i + '" value="' + A.esc(l.discount) + '" style="width:80px;padding:4px 8px" inputmode="decimal"></label>' +
        (admin && bs.length > 1 ? '<select data-batch="' + i + '" style="width:auto;padding:4px 8px"><option value="">Oldest first</option>' + bs.map(b => '<option value="' + b.id + '"' + (b.id === l.batchId ? ' selected' : '') + '>' + A.dateShort(b.received_at) + ' · ' + A.qty(b.remaining) + ' left · cost ' + A.money(b.unit_cost_cents) + '</option>').join('') + '</select>' : '') +
        '</div></div>';
    }).join('') : '<div class="empty">' + A.icon('sell', 36) + '<p>Tap a product to start a sale.</p></div>';
    A.$$('[data-inc]', el).forEach(b => b.onclick = () => { const l = sell.cart[+b.dataset.inc]; l.qty = Math.round((l.qty + 1) * 1000) / 1000; cart(); });
    A.$$('[data-dec]', el).forEach(b => b.onclick = () => { const l = sell.cart[+b.dataset.dec]; l.qty = Math.round((l.qty - 1) * 1000) / 1000; if (l.qty <= 0) sell.cart.splice(+b.dataset.dec, 1); cart(); });
    A.$$('[data-rm]', el).forEach(b => b.onclick = () => { sell.cart.splice(+b.dataset.rm, 1); cart(); });
    A.$$('[data-q]', el).forEach(inp => inp.onchange = () => { const v = A.num(inp.value); const l = sell.cart[+inp.dataset.q]; if (v > 0) l.qty = Math.round(v * 1000) / 1000; else sell.cart.splice(+inp.dataset.q, 1); cart(); });
    A.$$('[data-disc]', el).forEach(inp => inp.onchange = () => { sell.cart[+inp.dataset.disc].discount = inp.value.trim(); cart(); });
    A.$$('[data-batch]', el).forEach(s => s.onchange = () => { sell.cart[+s.dataset.batch].batchId = s.value; cart(); });
    await totals();
  }

  async function totals() {
    const el = A.$('#totals'); if (!el) return;
    sell.quote = null; let err = '';
    if (sell.cart.length) {
      try { sell.quote = await A.call('quote', { lines: sell.cart.map(l => ({ code: l.code, qty: l.qty, discount: l.discount || 0 })) }); }
      catch (e) { err = e.message; }
    }
    const q = sell.quote || { subtotalCents: 0, discountCents: 0, vatCents: 0, totalCents: 0 };
    const vatOn = A.state.settings.tax.vatRegistered;
    const change = sell.payment === 'cash' && sell.tendered !== '' ? Math.round(A.num(sell.tendered) * 100) - q.totalCents : null;
    el.innerHTML = (err ? '<div class="bad small" style="margin-bottom:6px">' + A.esc(err) + '</div>' : '') +
      (q.discountCents ? '<div class="r"><span>Discounts</span><span>−' + A.money(q.discountCents) + '</span></div>' : '') +
      (vatOn ? '<div class="r"><span>VAT included</span><span>' + A.money(q.vatCents) + '</span></div>' : '') +
      '<div class="grand"><span style="font-size:16px;color:var(--muted)">Total</span><span>' + A.money(q.totalCents) + '</span></div>' +
      '<div class="pays" data-tour="pay">' + PAYS.map(p => '<button data-pay="' + p[0] + '" class="' + (p[0] === sell.payment ? 'on' : '') + '">' + A.icon(p[2], 18) + p[1] + '</button>').join('') + '</div>' +
      (sell.payment === 'cash' ? '<div class="row" style="margin-bottom:10px"><label class="grow small">Cash given<input id="tend" inputmode="decimal" value="' + A.esc(sell.tendered) + '" placeholder="Optional"></label>' +
        '<div class="right" style="min-width:120px"><div class="small muted">Change</div><b style="font-size:20px" class="' + (change !== null && change < 0 ? 'bad' : '') + '">' + (change === null ? '—' : A.money(change)) + '</b></div></div>' : '') +
      (sell.payment === 'mpesa' && sell.mpesaReady && !sell.mpesaManual ? '<label class="small" style="display:block;margin-bottom:6px">Customer\'s M-Pesa number<input id="phone" inputmode="tel" value="' + A.esc(sell.phone) + '" placeholder="07XX XXX XXX"></label>' +
        (sell.unused || []).filter(u => u.amountCents === q.totalCents).map(u => '<button class="btn small" style="width:100%;margin-bottom:6px" data-useq="' + A.esc(u.checkoutId) + '">Use payment already made from ' + A.esc(u.phone) + ' (' + A.time(u.at) + ')</button>').join('') +
        '<p class="small" style="margin:0 0 10px"><a href="#" id="manual">Customer already paid? Type the M-Pesa code instead</a></p>' : '') +
      ((sell.payment === 'mpesa' && (!sell.mpesaReady || sell.mpesaManual)) || sell.payment === 'card' || sell.payment === 'bank' ? '<label class="small" style="display:block;margin-bottom:10px">' + (sell.payment === 'mpesa' ? 'M-Pesa code' : 'Reference') + '<input id="ref" value="' + A.esc(sell.ref) + '" placeholder="e.g. SKL3XXXXXX"></label>' : '') +
      (sell.payment === 'credit' ? '<label class="small" style="display:block;margin-bottom:10px">Customer name<input id="cust" value="' + A.esc(sell.customer) + '"></label>' : '') +
      '<button class="btn primary big" style="width:100%" id="complete" data-tour="complete"' + (!sell.quote ? ' disabled' : '') + '>' + A.icon('check') +
        (sell.payment === 'mpesa' && sell.mpesaReady && !sell.mpesaManual ? (sell.paid && sell.quote && sell.paid.amountCents === sell.quote.totalCents ? ' Finish paid sale' : sell.waiting && sell.quote && sell.waiting.amountCents === sell.quote.totalCents ? ' Check payment' : ' Send M-Pesa prompt') : ' Complete sale') + '</button>';
    A.$$('[data-pay]', el).forEach(b => b.onclick = () => { sell.payment = b.dataset.pay; totals(); });
    const t = A.$('#tend'); if (t) { t.oninput = () => { sell.tendered = t.value; }; t.onchange = totals; t.onkeydown = e => { if (e.key === 'Enter') { sell.tendered = t.value; complete(); } }; }
    const r = A.$('#ref'); if (r) r.oninput = () => { sell.ref = r.value; };
    const c = A.$('#cust'); if (c) c.oninput = () => { sell.customer = c.value; };
    const ph = A.$('#phone'); if (ph) { ph.oninput = () => { sell.phone = ph.value; }; ph.onkeydown = e => { if (e.key === 'Enter') { sell.phone = ph.value; complete(); } }; }
    A.$$('[data-useq]', el).forEach(b => b.onclick = () => finish(b.dataset.useq));
    const mn = A.$('#manual'); if (mn) mn.onclick = e => { e.preventDefault(); sell.mpesaManual = true; totals(); };
    A.$('#complete').onclick = complete;
  }

  /* M-Pesa prompt: send it, then ask every 3 seconds for up to 2 minutes whether the customer paid. */
  async function mpesaPrompt() {
    const total = sell.quote && sell.quote.totalCents;
    if (!total) return;
    if (sell.paid && sell.paid.amountCents === total) return finish(sell.paid.checkoutId);
    // A prompt for this amount that got no answer yet is checked again, not sent twice.
    const sent = sell.waiting && sell.waiting.amountCents === total ? sell.waiting : await A.try('mpesaPush', { phone: sell.phone, amountCents: total });
    if (!sent) return;
    sent.amountCents = total;
    sell.waiting = sent;
    let stopped = false;
    const m = A.modal('<div class="mh"><h2>M-Pesa ' + A.money(total) + '</h2></div><div class="empty" style="padding:18px 0"><div class="spinner"></div><p id="mp-msg" style="margin-top:12px">Prompt sent to ' + A.esc(sell.phone) + '. Ask the customer to enter their M-Pesa PIN.</p></div>' +
      '<div class="row end"><button class="btn" id="mp-stop">Stop waiting</button></div>');
    m.querySelector('#mp-stop').onclick = () => { stopped = true; A.closeModal(); };
    const started = Date.now();
    while (!stopped && Date.now() - started < 120000) {
      await new Promise(r => setTimeout(r, 3000));
      if (stopped) return;
      const st = await A.try('mpesaCheck', { checkoutId: sent.checkoutId });
      if (!st) { stopped = true; A.closeModal(); return; }
      if (st.status === 'paid') { sell.waiting = null; sell.paid = { checkoutId: sent.checkoutId, amountCents: st.amountCents }; A.closeModal(); return finish(sent.checkoutId); }
      if (st.status === 'failed') { sell.waiting = null; A.closeModal(); A.toast('M-Pesa: ' + st.message, 'err'); totals(); return; }
      const msg = A.$('#mp-msg'); if (msg) msg.textContent = st.message;
    }
    A.closeModal();
    if (!stopped) A.toast('No answer from M-Pesa yet. Press "Check payment" to ask again.', 'err');
    totals();
  }

  async function complete() {
    if (!sell.cart.length) return;
    if (sell.payment === 'mpesa' && sell.mpesaReady && !sell.mpesaManual) return mpesaPrompt();
    return finish(null);
  }

  async function finish(checkoutId) {
    const btn = A.$('#complete'); if (btn) btn.disabled = true;
    const sale = await A.try('completeSale', {
      branchId: A.branchId(), payment: sell.payment, tendered: sell.payment === 'cash' ? sell.tendered : '', paymentRef: checkoutId ? '' : sell.ref, customer: sell.customer,
      mpesaCheckoutId: checkoutId || undefined,
      lines: sell.cart.map(l => ({ code: l.code, qty: l.qty, discount: l.discount || 0, batchId: l.batchId || undefined }))
    });
    if (!sale) { if (btn) btn.disabled = false; if (sell.mpesaReady) sell.unused = await A.call('mpesaUnused'); totals(); return; }
    Object.assign(sell, { cart: [], tendered: '', ref: '', customer: '', payment: 'cash', batches: {}, phone: '', mpesaManual: false, paid: null, waiting: null });
    if (A.motion) A.motion.success();
    showReceipt(sale, true);
    sell.products = await A.call('listProducts', {});
    tiles(); cart();
  }

  function showReceipt(sale, fresh) {
    const m = A.modal('<div class="mh"><h2>' + (fresh ? '<span class="good">' + A.icon('check', 22) + '</span> Sale ' : 'Receipt ') + A.esc(sale.number) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      (fresh && sale.change_cents ? '<div class="kpi pop" style="margin-bottom:12px"><div class="l">Change to give</div><div class="v">' + A.money(sale.change_cents) + '</div></div>' : '') +
      A.receiptFrame(sale) +
      '<div class="row end" style="margin-top:14px">' + (!fresh && sale.status !== 'voided' ? '<button class="btn danger" data-void>Ask to void</button><span class="grow"></span>' : '') +
      '<button class="btn" data-close>' + (fresh ? 'New sale' : 'Close') + '</button><button class="btn primary" data-print>' + A.icon('print') + ' Print</button></div>');
    m.querySelector('[data-print]').onclick = () => A.printReceipt(sale, null, fresh ? null : { copy: true });
    const v = m.querySelector('[data-void]'); if (v) v.onclick = () => askVoid(sale);
  }
  A.showReceipt = showReceipt;

  async function askVoid(sale) {
    const m = A.modal('<div class="mh"><h2>Void ' + A.esc(sale.number) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      '<p class="muted">The stock goes back to the batches it came from. ' + (A.isApprover(A.state.user) ? '' : 'An admin must approve this first.') + '</p>' +
      '<label class="field"><span>Why?</span><input id="why" type="text" autofocus></label><div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>' + (A.isApprover(A.state.user) ? 'Void sale' : 'Send for approval') + '</button></div>');
    m.querySelector('[data-go]').onclick = async () => {
      const r = await A.try('requestVoid', { saleId: sale.id, reason: A.$('#why').value });
      if (!r) return;
      A.closeModal(); A.toast(r.status === 'approved' ? 'Sale voided.' : 'Sent to an admin for approval.', 'ok'); A.refreshBadge();
    };
  }

  async function recent() {
    const sales = await A.call('listSales', { branchId: A.branchId(), limit: 60 });
    const d = A.drawer('<div class="row"><h2 class="grow" style="margin:0">Recent sales · ' + A.esc(A.branchName()) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      (sales.length ? '<table class="t" style="margin-top:12px"><tr><th>Receipt</th><th>Time</th><th>Paid</th><th class="num">Total</th></tr>' +
        sales.map(s => '<tr class="click" data-sale="' + s.id + '"><td>' + A.esc(s.number) + (s.status === 'voided' ? ' <span class="pill out">Voided</span>' : '') + '</td><td class="small">' + A.time(s.at) + '</td><td class="small">' + A.esc(s.payment) + '</td><td class="num">' + A.money(s.total_cents) + '</td></tr>').join('') + '</table>'
        : '<div class="empty">No sales yet at this branch.</div>'));
    A.$$('[data-sale]', d).forEach(r => r.onclick = async () => { const s = await A.try('getSale', { id: r.dataset.sale }); if (s) { A.closeDrawer(); showReceipt(s, false); } });
  }
})();
