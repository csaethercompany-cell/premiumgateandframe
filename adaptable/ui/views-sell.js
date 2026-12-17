/* The till. */
(function () {
  const A = window.A;
  const sell = { quoteId: '', quoteNumber: '', quoteUntil: '', customerId: '', customerName: '', deposit: 0, split: null, held: 0, cart: [], payment: 'cash', tendered: '', customer: '', ref: '', q: '', cat: '', products: [], quote: null, batches: {}, phone: '', mpesaReady: false, mpesaManual: false, paid: null };
  const PAYS = [['cash', 'Cash', 'cash'], ['mpesa', 'M-Pesa', 'phone'], ['card', 'Card', 'card'], ['bank', 'Bank', 'bank'], ['credit', 'Credit', 'credit'], ['split', 'Split', 'split']];
  const PAY_NAME = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'Credit' };

  /* Search from anywhere (Ctrl+K) lands here with the product already found. */
  A.sellSearch = function (q) { sell.q = q || ''; sell.cat = ''; return A.go('sell'); };
  A.views.sell = async function (el) {
    // Asked together (one trip when Liquid runs on a phone through HQ).
    const [products, ready, unused] = await Promise.all([A.call('listProducts', {}), A.call('mpesaReady'), A.call('mpesaUnused').catch(() => [])]);
    sell.products = products; sell.mpesaReady = ready;
    sell.unused = ready ? unused : [];
    const cats = Array.from(new Set(sell.products.map(p => p.category).filter(Boolean))).sort();
    // The looks that print the company above the products (Executive) read it from data-co.
    el.innerHTML = '<div class="sell" data-co="' + A.esc([A.state.settings.company.name, A.branchName()].filter(Boolean).join('  ·  ')) + '"><div class="left">' +
      '<div class="search" data-tour="search">' + A.icon('search') + '<input id="sq" type="search" placeholder="Search by name or code, or scan a barcode" value="' + A.esc(sell.q) + '" autofocus></div>' +
      '<div class="cats"><button data-cat="" class="' + (sell.cat ? '' : 'on') + '">All</button>' + cats.map(c => '<button data-cat="' + A.esc(c) + '" class="' + (c === sell.cat ? 'on' : '') + '">' + A.esc(c) + '</button>').join('') + '</div>' +
      '<div class="tiles" id="tiles" data-tour="tiles"></div></div>' +
      '<div class="card cart" data-tour="cart"><button class="cart-handle" id="cartHandle" aria-label="Show the sale"><span id="chCount">Sale</span><b id="chTotal"></b>' + A.icon('chev', 18) + '</button><div class="head"><h2 style="margin:0">Sale</h2><span class="grow"></span>' +
        '<button class="btn ghost small" id="quoteBtn" data-tip="Write these prices down for the customer as a quotation. No stock moves until it is sold.">Quote</button>' +
        '<button class="btn ghost small" id="laybyBtn" data-tip="Set these goods aside for a saved customer at today\'s prices. They pay in parts and collect when it is paid; nobody else can sell the goods meanwhile.">Lay-by</button>' +
        '<button class="btn ghost small" id="holdBtn" data-tip="Park this sale and serve the next customer. Pick it up later from Held.">Hold</button>' +
        '<button class="btn ghost small" id="heldBtn" data-tip="Sales parked on this computer.">Held' + (sell.held ? ' (' + sell.held + ')' : '') + '</button>' +
        '<button class="btn ghost small" id="recent">Recent sales</button></div>' +
        '<div class="cust-row"><button class="chip cust" id="custBtn" data-tip="Who is buying. Needed for credit; wholesale customers get wholesale prices.">' + A.icon('user', 16) + '<span id="custName">' + (sell.customerName ? A.esc(sell.customerName) : 'Add customer') + '</span></button>' +
          '<button class="chip cust" id="comBtn" data-tip="Someone who earns commission on this sale: a fundi who brought the customer, or a sales agent. A manager pays it later from Commission.">' + A.icon('percent', 16) + '<span id="comName">' + comLabel() + '</span></button></div>' +
      '<div id="qtBanner"></div><div class="lines" id="lines"></div><div class="totals" id="totals"></div></div></div>';
    const sq = A.$('#sq');
    sq.oninput = () => { sell.q = sq.value; tiles(); };
    sq.onkeydown = e => {
      if (e.key !== 'Enter') return;
      const v = sq.value.trim().toLowerCase();
      const hit = sell.products.find(p => p.code.toLowerCase() === v || (p.barcode && p.barcode.toLowerCase() === v));
      // A pack's own barcode adds the pack (a box of 12), not one piece.
      const packHit = !hit && v && sell.products.map(p => ({ p, k: (p.packs || []).find(k => k.barcode && k.barcode.toLowerCase() === v) })).find(x => x.k);
      if (hit) { add(hit.code); sq.value = sell.q = ''; tiles(); }
      else if (packHit) { add(packHit.p.code, packHit.k.name); sq.value = sell.q = ''; tiles(); }
      else { const list = filtered(); if (list.length === 1) { add(list[0].code); sq.value = sell.q = ''; tiles(); } }
    };
    A.$$('[data-cat]').forEach(b => b.onclick = () => { sell.cat = b.dataset.cat; A.$$('[data-cat]').forEach(x => x.classList.toggle('on', x === b)); tiles(); });
    A.$('#recent').onclick = recent;
    // On a phone the sale sits in a sheet at the bottom: tap the bar to open or close it.
    A.$('#cartHandle').onclick = () => A.$('.sell').classList.toggle('cart-open');
    A.$('#holdBtn').onclick = hold;
    A.$('#quoteBtn').onclick = makeQuote;
    A.$('#laybyBtn').onclick = makeLayby;
    A.$('#heldBtn').onclick = heldList;
    A.$('#custBtn').onclick = pickCustomer;
    A.$('#comBtn').onclick = pickCommission;
    A.call('listHeld', { branchId: A.branchId() }).then(h => { sell.held = h.length; const b = A.$('#heldBtn'); if (b) b.textContent = 'Held' + (h.length ? ' (' + h.length + ')' : ''); }).catch(() => {});
    tiles(); cart();
  };

  /* ---------- customer on the sale ---------- */
  async function pickCustomer() {
    const list = await A.call('listCustomers', {});
    const m = A.modal('<div class="mh"><h2>Customer</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="search">' + A.icon('search') + '<input id="cq" type="search" placeholder="Search by name or phone" autofocus></div><div id="clist" class="pal-list" style="max-height:46vh;margin-top:8px"></div>' +
      '<div class="row end" style="margin-top:12px">' + (sell.customerId ? '<button class="btn ghost" id="cnone">No customer</button><span class="grow"></span>' : '') + '<button class="btn" id="cnew">' + A.icon('plus', 16) + ' New customer</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const draw = () => {
      const t = A.$('#cq').value.trim().toLowerCase();
      const hits = list.filter(c => !t || (c.name + ' ' + (c.phone || '')).toLowerCase().indexOf(t) >= 0).slice(0, 40);
      A.$('#clist').innerHTML = hits.map(c => '<button class="pal-item" data-cid="' + c.id + '">' + A.icon('user', 18) + '<span class="grow"><b>' + A.esc(c.name) + '</b> <span class="small muted">' + A.esc(c.phone || '') + '</span></span>' +
        (c.priceList === 'wholesale' ? '<span class="pill info">Wholesale</span>' : '') + (c.balanceCents > 0 ? '<span class="pill low">Owes ' + A.money(c.balanceCents) + '</span>' : c.balanceCents < 0 ? '<span class="pill ok">Deposit ' + A.money(-c.balanceCents) + '</span>' : '') + '</button>').join('') || '<div class="empty small">No customer found. Add a new one.</div>';
      A.$$('[data-cid]', m).forEach(b => b.onclick = () => { const c = list.find(x => x.id === b.dataset.cid); setCustomer(c); A.closeModal(); });
    };
    A.$('#cq').oninput = draw; draw();
    const none = A.$('#cnone'); if (none) none.onclick = () => { setCustomer(null); A.closeModal(); };
    A.$('#cnew').onclick = () => A.customerForm(null, c => setCustomer(c));
  }
  function setCustomer(c) {
    sell.customerId = c ? c.id : ''; sell.customerName = c ? c.name + (c.priceList === 'wholesale' ? ' · wholesale' : '') : '';
    sell.deposit = c && c.balanceCents < 0 ? -c.balanceCents : 0;
    sell.custPoints = c ? c.points || 0 : 0; sell.points = 0;
    const n = A.$('#custName'); if (n) n.textContent = sell.customerName || 'Add customer';
    cart();
  }

  /* ---------- commission on the sale (a fundi or agent who brought the customer) ---------- */
  function comLabel() { const c = sell.commission; return c ? 'Commission: ' + A.esc(c.agentName) + (c.amount ? ' ' + A.money(Math.round(A.num(c.amount) * 100)) : c.rate ? ' ' + c.rate + '%' : '') : 'Commission'; }
  function setCommission(c) { sell.commission = c; const n = A.$('#comName'); if (n) n.innerHTML = comLabel(); }
  async function pickCommission() {
    const list = await A.call('listAgents', {});
    const cur = sell.commission || {};
    const m = A.modal('<div class="mh"><h2>Commission on this sale</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small" style="margin-top:-4px">Who brought this customer? It is written down as owed. A manager pays it later from the Commission screen, with the M-Pesa code.</p>' +
      '<div class="search">' + A.icon('search') + '<input id="agq" type="search" placeholder="Search agents, or type a new name" value="' + A.esc(cur.agentId ? '' : cur.agentName || '') + '" autofocus></div><div id="aglist" class="pal-list" style="max-height:30vh;margin-top:8px"></div>' +
      '<div class="cols-2" style="margin-top:10px"><label class="field"><span>Phone (for a new agent)</span><input id="agph" type="text" inputmode="tel" value="' + A.esc(cur.phone || '') + '" placeholder="07XX XXX XXX"></label>' +
      '<label class="field"><span>Commission KSh</span><input id="agamt" type="text" inputmode="decimal" value="' + A.esc(cur.amount || '') + '" placeholder="Amount"></label></div>' +
      '<p class="small muted" id="aghint"></p>' +
      '<div class="row end">' + (sell.commission ? '<button class="btn ghost" id="agnone">No commission</button><span class="grow"></span>' : '') + '<button class="btn" data-close>Cancel</button><button class="btn primary" id="agok">' + A.icon('check', 18) + ' Use</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    let chosen = cur.agentId ? list.find(a => a.id === cur.agentId) || null : null;
    const hint = () => {
      const h = A.$('#aghint');
      h.textContent = chosen ? (chosen.rate > 0 ? 'Leave the amount empty to use ' + chosen.name + '\'s rate: ' + chosen.rate + '% of the sale before VAT.' : 'Type the amount agreed with ' + chosen.name + '.') + (chosen.owedCents ? ' Already owed: ' + A.money(chosen.owedCents) + '.' : '')
        : (A.$('#agq').value.trim() ? 'New agent: ' + A.$('#agq').value.trim() + '. Add their phone so they can be paid by M-Pesa.' : 'Pick an agent or type a new name.');
    };
    const draw = () => {
      const t = A.$('#agq').value.trim().toLowerCase();
      const hits = list.filter(a => !t || (a.name + ' ' + a.phone).toLowerCase().indexOf(t) >= 0).slice(0, 30);
      A.$('#aglist').innerHTML = hits.map(a => '<button class="pal-item' + (chosen && chosen.id === a.id ? ' on' : '') + '" data-ag="' + a.id + '">' + A.icon('percent', 18) + '<span class="grow"><b>' + A.esc(a.name) + '</b> <span class="small muted">' + A.esc(a.phone) + '</span></span>' +
        (a.rate > 0 ? '<span class="pill info">' + a.rate + '%</span>' : '') + (a.owedCents ? '<span class="pill low">Owed ' + A.money(a.owedCents) + '</span>' : '') + '</button>').join('') || (list.length ? '' : '<div class="empty small">No agents yet. Type a name to add one.</div>');
      A.$$('[data-ag]', m).forEach(b => b.onclick = () => { chosen = list.find(a => a.id === b.dataset.ag); A.$('#agph').value = chosen.phone; draw(); A.$('#agamt').focus(); });
      hint();
    };
    A.$('#agq').oninput = () => { chosen = null; draw(); };
    draw();
    const none = A.$('#agnone'); if (none) none.onclick = () => { setCommission(null); A.closeModal(); };
    A.$('#agok').onclick = () => {
      // A typed name that matches an agent exactly is that agent, never a second one with the same name.
      const typed = A.$('#agq').value.trim();
      if (!chosen && typed) chosen = list.find(a => a.name.toLowerCase() === typed.toLowerCase()) || null;
      const name = chosen ? chosen.name : typed;
      const amount = A.$('#agamt').value.trim();
      if (!name) { A.toast('Pick an agent or type a name.', 'err'); return; }
      if (!amount && !(chosen && chosen.rate > 0)) { A.toast('Type the commission amount.', 'err'); A.$('#agamt').focus(); return; }
      if (amount && !(A.num(amount) > 0)) { A.toast('The commission must be more than zero.', 'err'); return; }
      if (amount && sell.quote && Math.round(A.num(amount) * 100) > sell.quote.totalCents) { A.toast('That commission is more than the whole sale. Check the amount.', 'err'); return; }
      setCommission({ agentId: chosen ? chosen.id : '', agentName: name, phone: A.$('#agph').value.trim(), amount, rate: chosen && !amount ? chosen.rate : 0 });
      A.closeModal();
    };
  }

  /* ---------- held sales ---------- */
  async function hold() {
    if (!sell.cart.length) { A.toast('There is nothing to hold yet.', 'err'); return; }
    const label = sell.customerName || '';
    const r = await A.try('holdSale', { branchId: A.branchId(), label, customerId: sell.customerId || null, commission: sell.commission || null, cart: sell.cart.map(l => ({ code: l.code, qty: l.qty, pack: l.pack || '', discount: l.discount || '', batchId: l.batchId || '' })) });
    if (!r) return;
    Object.assign(sell, { cart: [], tendered: '', ref: '', payment: 'cash', split: null, customerId: '', customerName: '', deposit: 0, quoteId: '', quoteNumber: '', quoteUntil: '', customer: '', commission: null });
    A.toast('Sale held. Serve the next customer.', 'ok');
    A.go('sell');
  }
  async function heldList() {
    const list = await A.call('listHeld', { branchId: A.branchId() });
    const m = A.modal('<div class="mh"><h2>Held sales</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      (list.length ? list.map(h => '<button class="pal-item" data-hid="' + h.id + '">' + A.icon('sell', 18) + '<span class="grow"><b>' + A.esc(h.label || 'Sale held at ' + A.time(h.at)) + '</b> <span class="small muted">' + h.items + ' item' + (h.items === 1 ? '' : 's') + ' · by ' + A.esc(h.user || '') + ' · ' + A.time(h.at) + '</span></span><span class="pal-kind small">Pick up</span></button>').join('')
        : '<div class="empty">' + A.icon('sell', 36) + '<p>No held sales. Press Hold to park a sale.</p></div>'));
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$$('[data-hid]', m).forEach(b => b.onclick = async () => {
      if (sell.cart.length && !await A.confirm('Replace the current sale?', 'The sale on screen now will be cleared. Hold it first if you need it.', 'Replace')) return;
      const d = await A.try('takeHeld', { id: b.dataset.hid });
      if (!d) return;
      A.closeModal();
      sell.cart = d.cart; sell.split = null; sell.payment = 'cash';
      sell.customerId = ''; sell.customerName = ''; sell.deposit = 0; sell.commission = d.commission || null;
      if (d.customerId) { const c = (await A.call('listCustomers', {})).find(x => x.id === d.customerId); if (c) { sell.customerId = c.id; sell.customerName = c.name + (c.priceList === 'wholesale' ? ' · wholesale' : ''); sell.deposit = c.balanceCents < 0 ? -c.balanceCents : 0; } }
      await Promise.all(sell.cart.map(l => loadBatches(l.code)));
      A.go('sell');
    });
  }

  /* ---------- quotations ---------- */
  function banner() {
    const el = A.$('#qtBanner'); if (!el) return;
    el.innerHTML = sell.quoteId ? '<div class="qt-banner small">' + A.icon('quote', 16) + '<span class="grow">From quotation <b>' + A.esc(sell.quoteNumber) + '</b>' +
      (sell.quoteUntil >= today() ? ', prices kept until ' + A.esc(A.dayText(sell.quoteUntil)) : ', expired: today\'s prices') + '</span><a href="#" id="qtDrop">Not from a quotation</a></div>' : '';
    const d = A.$('#qtDrop'); if (d) d.onclick = e => { e.preventDefault(); sell.quoteId = sell.quoteNumber = sell.quoteUntil = ''; sell.customer = ''; cart(); };
  }
  function today() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  /* Lay-by from the till: the goods on screen are set aside for the chosen customer; a first payment is optional. */
  function makeLayby() {
    if (!sell.cart.length) { A.toast('Add the products to set aside first.', 'err'); return; }
    if (!sell.customerId) { A.toast('A lay-by needs a saved customer. Choose or add them first.'); pickCustomer(); return; }
    const name = sell.customerName.replace(/ · wholesale$/, '');
    const total = sell.quote ? sell.quote.totalCents : 0;
    let method = 'cash';
    const PM = [['cash', 'Cash'], ['mpesa', 'M-Pesa'], ['card', 'Card'], ['bank', 'Bank']];
    const m = A.modal('<div class="mh"><h2>Lay-by for ' + A.esc(name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small">The goods on the till (' + A.money(total) + ') are set aside at these prices. ' + A.esc(name) + ' pays in parts and collects when it is paid. Nobody else can sell them meanwhile.</p>' +
      '<div class="cols-2"><label class="field"><span>Hold for (days)</span><input id="lbdays" type="text" inputmode="numeric" value="30"></label>' +
      '<label class="field"><span>First payment KSh (optional)</span><input id="lbdep" type="text" inputmode="decimal" placeholder="0"></label></div>' +
      '<div class="field"><span>Paid by</span><div class="seg" id="lbpm">' + PM.map(p => '<button data-v="' + p[0] + '" class="' + (p[0] === method ? 'on' : '') + '">' + p[1] + '</button>').join('') + '</div></div>' +
      '<div class="cols-2"><label class="field"><span>M-Pesa code or reference (optional)</span><input id="lbref" type="text"></label>' +
      '<label class="field"><span>Note (optional)</span><input id="lbnote" type="text" placeholder="e.g. Collects after payday"></label></div>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lbsave">' + A.icon('check', 18) + ' Set aside</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$$('#lbpm [data-v]', m).forEach(b => b.onclick = () => { method = b.dataset.v; A.$$('#lbpm [data-v]', m).forEach(x => x.classList.toggle('on', x === b)); });
    A.$('#lbsave').onclick = async () => {
      const q = await A.try('saveQuote', { layby: true, branchId: A.branchId(), customerId: sell.customerId, validDays: Number(A.$('#lbdays').value.trim()), note: A.$('#lbnote').value,
        deposit: A.$('#lbdep').value.trim() || 0, method, ref: A.$('#lbref').value,
        lines: sell.cart.map(l => ({ code: l.code, qty: l.qty, pack: l.pack || undefined, discount: l.discount || 0 })) });
      if (!q) return;
      A.closeModal();
      Object.assign(sell, { cart: [], tendered: '', ref: '', payment: 'cash', split: null, customerId: '', customerName: '', deposit: 0, customer: '', quoteId: '', quoteNumber: '', quoteUntil: '' });
      const cn = A.$('#custName'); if (cn) cn.textContent = 'Add customer';
      setCommission(null);
      sell.products = await A.call('listProducts', {});
      tiles(); cart();
      if (A.motion) A.motion.success();
      A.showQuote(q, true);
    };
  }
  function makeQuote() {
    if (!sell.cart.length) { A.toast('Add the products to quote first.', 'err'); return; }
    const plain = sell.customerName.replace(/ · wholesale$/, '');
    const m = A.modal('<div class="mh"><h2>New quotation</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small">The ' + sell.cart.length + ' item' + (sell.cart.length === 1 ? '' : 's') + ' on the till, at the prices shown. No stock moves until it is sold.</p>' +
      '<div class="cols-2"><label class="field"><span>For</span><input id="qfor" type="text" value="' + A.esc(plain || sell.customer) + '"' + (sell.customerId ? ' disabled' : ' autofocus') + ' placeholder="Customer or business name"></label>' +
      '<label class="field"><span>Phone (optional)</span><input id="qph" type="text" inputmode="tel"></label></div>' +
      '<div class="cols-2"><label class="field"><span>Prices held for (days)</span><input id="qdays" type="text" inputmode="numeric" value="14"></label>' +
      '<label class="field"><span>Note (optional)</span><input id="qnote" type="text" placeholder="e.g. Delivery to Ruiru extra"></label></div>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="qsave">' + A.icon('check', 18) + ' Save quotation</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$('#qsave').onclick = async () => {
      const q = await A.try('saveQuote', { branchId: A.branchId(), customerId: sell.customerId || undefined, customer: A.$('#qfor').value, phone: A.$('#qph').value, validDays: Number(A.$('#qdays').value.trim()), note: A.$('#qnote').value,
        lines: sell.cart.map(l => ({ code: l.code, qty: l.qty, pack: l.pack || undefined, discount: l.discount || 0 })) });
      if (!q) return;
      A.closeModal();
      Object.assign(sell, { cart: [], tendered: '', ref: '', payment: 'cash', split: null, customerId: '', customerName: '', deposit: 0, customer: '', quoteId: '', quoteNumber: '', quoteUntil: '' });
      const cn = A.$('#custName'); if (cn) cn.textContent = 'Add customer';
      setCommission(null);
      cart();
      if (A.motion) A.motion.success();
      A.showQuote(q, true);
    };
  }
  /* The till filled in from a quotation: same items, same packs, the quoted prices while it is valid. */
  A.sellFromQuote = async function (q) {
    if (sell.cart.length && !await A.confirm('Replace the current sale?', 'The sale on screen now will be cleared. Hold it first if you need it.', 'Replace')) return;
    sell.cart = q.lines.map(l => ({ code: l.product_code, qty: l.pack_name ? l.pack_qty : l.qty, pack: l.pack_name || '', discount: l.discount_cents ? String(l.discount_cents / 100) : '', batchId: '' }));
    Object.assign(sell, { split: null, payment: 'cash', tendered: '', ref: '', quoteId: q.id, quoteNumber: q.number, quoteUntil: q.valid_until, customerId: '', customerName: '', deposit: 0, customer: q.customer_id ? '' : (q.customer || '') });
    if (q.customer_id) { const c = (await A.call('listCustomers', {})).find(x => x.id === q.customer_id); if (c) { sell.customerId = c.id; sell.customerName = c.name + (c.priceList === 'wholesale' ? ' · wholesale' : ''); sell.deposit = c.balanceCents < 0 ? -c.balanceCents : 0; } }
    if (!sell.customerId && sell.customer) sell.customerName = sell.customer;
    A.closeModal();
    await A.go('sell');
    await Promise.all(sell.cart.map(l => loadBatches(l.code)));
    cart();
  };

  /* ---------- split payment ---------- */
  function splitPay() {
    const total = sell.quote && sell.quote.totalCents;
    if (!total) return;
    const prev = sell.split || [];
    const val = k => { const p = prev.find(x => x.method === k); return p ? p.amount : ''; };
    const refv = k => { const p = prev.find(x => x.method === k); return p ? p.ref || '' : ''; };
    const rows = [['cash', 'Cash', false], ['mpesa', 'M-Pesa', true], ['card', 'Card', true], ['bank', 'Bank', true]].concat(sell.customerId ? [['credit', 'Credit (on account)', false]] : []);
    const m = A.modal('<div class="mh"><h2>Split ' + A.money(total) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small">Type how much is paid each way. The parts must add up to the total.' + (sell.customerId ? '' : ' To put part on credit, add the customer first.') + '</p>' +
      rows.map(r => '<div class="row" style="margin-bottom:8px"><span style="width:140px;font-weight:600">' + r[1] + '</span><input data-amt="' + r[0] + '" inputmode="decimal" style="width:130px" value="' + A.esc(val(r[0])) + '" placeholder="0">' +
        (r[2] ? '<input data-sref="' + r[0] + '" class="grow" placeholder="Reference (optional)" value="' + A.esc(refv(r[0])) + '">' : '<span class="grow"></span>') + '</div>').join('') +
      '<div class="row" style="margin:10px 0"><b>Still to cover</b><span class="grow"></span><b id="left"></b></div>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="splitOk">Use these amounts</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const left = () => { const sum = A.$$('[data-amt]', m).reduce((t, i) => t + Math.round(A.num(i.value) * 100), 0); const l = total - sum; A.$('#left').textContent = l === 0 ? 'Nothing. Ready.' : (l > 0 ? A.money(l) : 'Too much by ' + A.money(-l)); A.$('#left').className = l === 0 ? 'good' : 'bad'; A.$('#splitOk').disabled = l !== 0; return l; };
    A.$$('[data-amt]', m).forEach(i => i.oninput = left); left();
    A.$('#splitOk').onclick = () => {
      if (left() !== 0) return;
      sell.split = A.$$('[data-amt]', m).filter(i => A.num(i.value) > 0).map(i => ({ method: i.dataset.amt, amount: i.value.trim(), ref: (A.$('[data-sref="' + i.dataset.amt + '"]', m) || { value: '' }).value.trim() }));
      sell.payment = 'split'; A.closeModal(); totals();
    };
  }

  function filtered() {
    const q = sell.q.trim().toLowerCase();
    return sell.products.filter(p => (!sell.cat || p.category === sell.cat) &&
      (!q || (p.name + ' ' + p.code + ' ' + (p.barcode || '') + ' ' + (p.category || '')).toLowerCase().indexOf(q) >= 0));
  }
  function stockHere(p) { return p.stock[A.branchId()] || 0; }

  /* Sizes of one item (same name before the size, same category) share one tile while nothing is typed in the
     search; typing shows every size on its own, so a size can still be found straight away. Each size stays its own
     product with its own stock, price and batches: the family only changes how the till shows them. */
  function groupSizes(list) {
    const key = p => { const s = A.sizeSplit(p); return s.joined ? s.base.toLowerCase() + '|' + (p.category || '') : ''; };
    const n = {}; list.forEach(p => { const k = key(p); if (k) n[k] = (n[k] || 0) + 1; });
    const fams = {}, out = [];
    list.forEach(p => {
      const k = key(p);
      if (!k || n[k] < 2) { out.push(p); return; }
      if (!fams[k]) { fams[k] = { fam: true, base: A.sizeSplit(p).base, unit: p.unit, members: [] }; out.push(fams[k]); }
      fams[k].members.push(p);
    });
    // Sizes in size order (1/2, 5/8, 3/4, 1, 1 1/4 inch; 30, 40, 100mm) when every size starts with a number;
    // otherwise (colours, brands) in name order as listed.
    out.forEach(g => { if (!g.fam) return; const v = g.members.map(p => sizeValue(A.sizeSplit(p).size)); if (v.every(x => x != null)) g.members = g.members.map((p, i) => [p, v[i]]).sort((a, b) => a[1] - b[1] || a[0].name.localeCompare(b[0].name)).map(x => x[0]); });
    return out;
  }
  function sizeValue(s) {
    const m = /^\s*(\d+(?:\.\d+)?)(?:\s+(\d+)\/(\d+)|\/(\d+))?/.exec(s || ''); if (!m) return null;
    const a = parseFloat(m[1]);
    return m[2] ? a + (+m[2]) / (+m[3] || 1) : m[4] ? a / (+m[4] || 1) : a;
  }
  const groupsOn = () => !(A.state.settings.sales && A.state.settings.sales.groupSizes === false);

  function tiles() {
    const flat = filtered();
    const list = (!sell.q.trim() && groupsOn() ? groupSizes(flat) : flat).slice(0, 160);
    sell.fams = [];
    const el = A.$('#tiles'); if (!el) return;
    if (!sell.products.length) { el.innerHTML = '<div class="empty" style="grid-column:1/-1">' + A.icon('box', 40) + '<p>No products yet.' + (A.isManager(A.state.user) ? ' Add them on the Products screen.' : ' Ask an admin to add them.') + '</p></div>'; return; }
    el.innerHTML = (list.length ? '<div class="tiles-head" aria-hidden="true"><span>SKU</span><span>Item</span><span>In stock</span><span>Price</span></div>' : '') + list.map((p, i) => {
      if (p.fam) return famTile(p, i);
      const q = stockHere(p);
      // A picture when the product has one; otherwise no placeholder, just name, price and the stock here.
      const img = p.img && !/^\.\.\//.test(p.img);
      const state = q <= 0 ? 'out' : p.reorderLevel > 0 && q <= p.reorderLevel ? 'low' : 'ok';
      return '<button class="tile' + (q <= 0 ? ' dim' : '') + (img ? '' : ' noimg') + '" data-add="' + A.esc(p.code) + '" ' + (i < 16 ? 'style="animation:enter var(--enter) var(--ease) both;animation-delay:' + i * 8 + 'ms"' : '') + '>' +
        '<span class="flash"></span>' + (img ? '<div class="ph"><img src="' + A.esc(p.img) + '" alt="" loading="lazy"></div>' : '') +
        '<span class="nm">' + A.esc(p.name) + '</span><span class="pr">' + (p.priceCents > 0 ? A.money(p.priceCents) : '<span class="warn small">No price</span>') + '</span>' +
        '<span class="st"><i class="sd ' + state + '"></i>' + A.esc(p.code) + ' · ' + A.qty(q) + ' ' + A.esc(p.unit) + ((p.reserved || {})[A.branchId()] ? ' · ' + A.qty(p.reserved[A.branchId()]) + ' set aside' : '') + '</span>' +
        // The same facts as separate columns, for the looks that show products as a table or a ledger.
        '<span class="sku">' + A.esc(p.code) + '</span><span class="sq ' + state + '">' + A.qty(q) + '</span></button>';
    }).join('') || '<div class="empty" style="grid-column:1/-1">Nothing matches “' + A.esc(sell.q) + '”.</div>';
    A.$$('[data-add]', el).forEach(b => b.onclick = () => { add(b.dataset.add); b.classList.remove('added'); void b.offsetWidth; b.classList.add('added'); });
    A.$$('[data-fam]', el).forEach(b => b.onclick = () => pickSize(sell.fams[+b.dataset.fam], b));
    markTiles();
  }
  function famTile(g, i) {
    const q = g.members.reduce((t, p) => t + stockHere(p), 0);
    const prices = g.members.map(p => p.priceCents).filter(c => c > 0);
    const lo = prices.length ? Math.min.apply(null, prices) : 0, hi = prices.length ? Math.max.apply(null, prices) : 0;
    const state = q <= 0 ? 'out' : g.members.some(p => p.reorderLevel > 0 && stockHere(p) <= p.reorderLevel) ? 'low' : 'ok';
    const n = sell.fams.push(g) - 1;
    const kinds = g.members.length + ' options';
    return '<button class="tile fam noimg' + (q <= 0 ? ' dim' : '') + '" data-fam="' + n + '" aria-haspopup="dialog" ' + (i < 16 ? 'style="animation:enter var(--enter) var(--ease) both;animation-delay:' + i * 8 + 'ms"' : '') + '>' +
      '<span class="flash"></span><span class="nm">' + A.esc(g.base) + '</span>' +
      '<span class="pr">' + (!prices.length ? '<span class="warn small">No price</span>' : lo === hi ? A.money(lo) : '<span class="from">from</span> ' + A.money(lo)) + '</span>' +
      '<span class="st"><i class="sd ' + state + '"></i>' + kinds + ' · ' + A.qty(q) + ' ' + A.esc(g.unit) + '</span>' +
      '<span class="sku">' + kinds + '</span><span class="sq ' + state + '">' + A.qty(q) + '</span></button>';
  }
  /* The sizes of one tile, each with its price and stock here. A tap (or its number key) adds that size. */
  function pickSize(g, tile) {
    if (!g) return;
    const m = A.modal('<div class="mh"><h2>' + A.esc(g.base) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="fam-grid">' + g.members.map((p, i) => {
        const q = stockHere(p), s = A.sizeSplit(p);
        return '<button class="fam-pick' + (q <= 0 ? ' dim' : '') + '" data-pick="' + A.esc(p.code) + '">' + (i < 9 ? '<kbd>' + (i + 1) + '</kbd>' : '') +
          '<b>' + A.esc(s.size) + '</b><span class="pr">' + (p.priceCents > 0 ? A.money(p.priceCents) : '<span class="warn small">No price</span>') + '</span>' +
          '<span class="small muted">' + A.esc(p.code) + ' · ' + A.qty(q) + ' ' + A.esc(p.unit) + '</span></button>';
      }).join('') + '</div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const take = code => { A.closeModal(); if (tile && tile.isConnected) { tile.classList.remove('added'); void tile.offsetWidth; tile.classList.add('added'); } add(code); };
    A.$$('[data-pick]', m).forEach(b => b.onclick = () => take(b.dataset.pick));
    m.addEventListener('keydown', e => { const k = +e.key; if (k >= 1 && k <= 9 && g.members[k - 1] && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); take(g.members[k - 1].code); } });
    const first = A.$('[data-pick]', m); if (first) first.focus();
  }

  async function add(code, pack) {
    const p = sell.products.find(x => x.code === code); if (!p) return;
    if (p.priceCents <= 0) { A.toast(p.name + ' has no selling price yet.', 'err'); return; }
    pack = pack || '';
    const line = sell.cart.find(l => l.code === code && !l.batchId && (l.pack || '') === pack);
    if (line) line.qty = Math.round((line.qty + 1) * 1000) / 1000; else sell.cart.push({ code, qty: 1, pack, discount: '', batchId: '' });
    // The line shows at once; its deliveries and the new total are asked for together (one trip on a phone
    // through HQ), and the line's delivery note is filled in when they arrive.
    const loading = loadBatches(code);
    cart();
    try { await loading; } catch (e) { return; }
    cart(true);
  }
  async function loadBatches(code) { sell.batches[code] = await A.call('openBatches', { code, branchId: A.branchId() }); }

  /* Which deliveries a line will come from, oldest first, as the till will take it. */
  function packOf(l) { const p = sell.products.find(x => x.code === l.code); return l.pack && p ? (p.packs || []).find(k => k.name === l.pack) : null; }
  function baseQty(l) { const k = packOf(l); return k ? Math.round(l.qty * k.factor * 1000) / 1000 : l.qty; }
  function batchNote(l) {
    if (!sell.batches[l.code]) return '';
    const bs = sell.batches[l.code];
    if (!bs.length) return '<span class="bad">No stock at this branch</span>';
    if (l.batchId) { const b = bs.find(x => x.id === l.batchId); return b ? 'Chosen batch from ' + A.dateShort(b.received_at) : ''; }
    const need = baseQty(l);
    let left = need; const used = [];
    for (const b of bs) { if (left <= 0) break; used.push(A.dateShort(b.received_at)); left -= b.remaining; }
    const total = bs.reduce((t, b) => t + b.remaining, 0);
    const p = sell.products.find(x => x.code === l.code) || { unit: '' };
    return (need > total + 0.0005 ? '<span class="bad">Only ' + A.qty(total) + ' ' + A.esc(p.unit) + ' in stock. </span>' : '') + (l.pack ? A.qty(need) + ' ' + A.esc(p.unit) + ', ' : '') +
      'From the ' + used.join(' and ') + ' deliver' + (used.length > 1 ? 'ies' : 'y');
  }

  /* noTotals: only the lines are redrawn (the total on screen is still right). */
  async function cart(noTotals) {
    const el = A.$('#lines'); if (!el) return;
    const admin = A.isApprover(A.state.user);
    // Lines already on screen keep still when the cart is redrawn; only a new line rises in (see looks.css).
    const seen = sell.shown || new Set(), now = new Set();
    el.innerHTML = sell.cart.length ? sell.cart.map((l, i) => {
      const p = sell.products.find(x => x.code === l.code) || { name: l.code, unit: '', packs: [] };
      const key = l.code + '|' + (l.pack || '') + '|' + (l.batchId || ''); const kept = seen.has(key); now.add(key);
      const bs = sell.batches[l.code] || [];
      const packs = p.packs || [];
      return '<div class="cline' + (kept ? ' kept' : '') + '"><div><div class="nm">' + A.esc(p.name) + '</div><div class="small muted"><span data-unit="' + i + '">' + A.money(p.priceCents) + '</span> / ' +
        (packs.length ? '<select class="packsel" data-pack="' + i + '" data-tip="Sell by the piece or by the pack. Stock always counts in ' + A.esc(p.unit) + '."><option value="">' + A.esc(p.unit) + '</option>' +
          packs.map(k => '<option value="' + A.esc(k.name) + '"' + (k.name === l.pack ? ' selected' : '') + '>' + A.esc(k.name) + ' (' + A.qty(k.factor) + ' ' + A.esc(p.unit) + ')</option>').join('') + '</select>'
          : A.esc(p.unit)) + '</div></div>' +
        '<div class="row" style="gap:6px"><span class="qty"><button data-dec="' + i + '">−</button><input data-q="' + i + '" value="' + l.qty + '" inputmode="decimal"><button data-inc="' + i + '">+</button></span>' +
        '<button class="icon-btn" data-rm="' + i + '" title="Remove">' + A.icon('trash', 18) + '</button></div>' +
        '<div class="meta"><span>' + batchNote(l) + '</span>' +
        '<label class="row small" style="gap:4px" data-tip="Type the discount in shillings, or a percentage such as 10%.">Discount KSh <input data-disc="' + i + '" value="' + A.esc(l.discount) + '" style="width:80px;padding:4px 8px" inputmode="decimal"></label>' +
        (admin && bs.length > 1 ? '<select data-batch="' + i + '" style="width:auto;padding:4px 8px"><option value="">Oldest first</option>' + bs.map(b => '<option value="' + b.id + '"' + (b.id === l.batchId ? ' selected' : '') + '>' + A.dateShort(b.received_at) + ' · ' + A.qty(b.remaining) + ' left · cost ' + A.money(b.unit_cost_cents) + '</option>').join('') + '</select>' : '') +
        '</div></div>';
    }).join('') : '<div class="empty">' + A.icon('sell', 36) + '<p>Tap a product to start a sale.</p></div>';
    sell.shown = now;
    A.$$('[data-inc]', el).forEach(b => b.onclick = () => { const l = sell.cart[+b.dataset.inc]; l.qty = Math.round((l.qty + 1) * 1000) / 1000; cart(); });
    A.$$('[data-dec]', el).forEach(b => b.onclick = () => { const l = sell.cart[+b.dataset.dec]; l.qty = Math.round((l.qty - 1) * 1000) / 1000; if (l.qty <= 0) sell.cart.splice(+b.dataset.dec, 1); cart(); });
    A.$$('[data-rm]', el).forEach(b => b.onclick = () => { sell.cart.splice(+b.dataset.rm, 1); cart(); });
    A.$$('[data-q]', el).forEach(inp => inp.onchange = () => { const v = A.num(inp.value); const l = sell.cart[+inp.dataset.q]; if (v > 0) l.qty = Math.round(v * 1000) / 1000; else sell.cart.splice(+inp.dataset.q, 1); cart(); });
    A.$$('[data-disc]', el).forEach(inp => inp.onchange = () => {
      // "10%" is worked out here into shillings for this line (the box is in KSh; before, "10%" was taken as KSh 10).
      const i = +inp.dataset.disc, l = sell.cart[i], v = inp.value.trim();
      if (/%\s*$/.test(v)) {
        const pct = A.num(v.replace('%', '')), ql = sell.quote && sell.quote.lines && sell.quote.lines[i];
        const p = sell.products.find(x => x.code === l.code) || {};
        const gross = ql && ql.code === l.code ? ql.totalCents + ql.discountCents : Math.round((p.priceCents || 0) * l.qty);
        if (!(pct > 0 && pct <= 100)) { A.toast('A discount in % must be between 0 and 100.', 'err'); inp.value = l.discount || ''; return; }
        l.discount = (Math.round(gross * pct / 100) / 100).toFixed(2);
      } else l.discount = v;
      cart();
    });
    A.$$('[data-batch]', el).forEach(s => s.onchange = () => { sell.cart[+s.dataset.batch].batchId = s.value; cart(); });
    A.$$('[data-pack]', el).forEach(s => s.onchange = () => { sell.cart[+s.dataset.pack].pack = s.value; cart(); });
    banner();
    markTiles();
    // The count on the sale bar changes at once; the total follows when it is worked out.
    const chC = A.$('#chCount'); if (chC) { const n = sell.cart.length; chC.textContent = n ? 'Sale · ' + n + (n === 1 ? ' item' : ' items') : 'Sale is empty'; }
    if (noTotals && sell.quote && sell.quote.lines.length === sell.cart.length) { unitPrices(); return; }
    await totals();
  }
  // The unit price on each line is the one charged (wholesale customers may pay less).
  function unitPrices() { if (sell.quote) sell.quote.lines.forEach((l, i) => { const s = A.$('[data-unit="' + i + '"]'); if (s) s.innerHTML = A.money(l.priceCents) + (l.quoted ? ' <span class="pill info">Quoted</span>' : l.wholesale ? ' <span class="pill info">Wholesale</span>' : ''); }); }
  /* Products already on the sale carry their count on the tile (shown by the looks that use it, such as Functional). */
  function markTiles() {
    const qty = {}; sell.cart.forEach(l => { qty[l.code] = Math.round(((qty[l.code] || 0) + l.qty) * 1000) / 1000; });
    // Only tiles whose count changed are touched, so a tap restyles one tile, not the whole grid.
    const mark = (b, q) => { const v = q ? A.qty(q) : null; if (v === b.getAttribute('data-n')) return; if (v) b.setAttribute('data-n', v); else b.removeAttribute('data-n'); };
    A.$$('#tiles [data-add]').forEach(b => mark(b, qty[b.dataset.add]));
    // A family tile counts every size of it on the sale.
    A.$$('#tiles [data-fam]').forEach(b => { const g = sell.fams[+b.dataset.fam]; mark(b, g ? Math.round(g.members.reduce((t, p) => t + (qty[p.code] || 0), 0) * 1000) / 1000 : 0); });
    if (A.lookState.mode !== 'flow') return;
    // Liquid only: the panel knows how long the sale is, and the wave behind the screen shifts a little with each
    // change (one transform on one element, so nothing else on the page is restyled).
    const sl = A.$('.sell'); if (sl && sl.dataset.count !== String(sell.cart.length)) sl.dataset.count = sell.cart.length;
    let wave = document.getElementById('flowWave');
    if (!wave) { wave = document.createElement('div'); wave.id = 'flowWave'; wave.className = 'flow-wave'; wave.setAttribute('aria-hidden', 'true'); document.body.appendChild(wave); }
    wave.style.transform = 'translate3d(' + (-(sell.cart.length % 7) * 1.2) + '%, 0, 0)';
  }

  // The change shows while the cash is typed (on a phone the keyboard stays up, so waiting for the box to lose
  // focus left "—" there). Only the figure is updated: the box being typed in is not redrawn.
  function liveChange(cashDue) {
    const b = A.$('#chg'); if (!b) return;
    const ch = sell.tendered.trim() === '' ? null : Math.round(A.num(sell.tendered) * 100) - cashDue;
    b.textContent = ch === null ? '—' : A.money(ch); b.className = ch !== null && ch < 0 ? 'bad' : '';
  }
  async function totals() {
    const el = A.$('#totals'); if (!el) return;
    const items = sell.cart.length;
    sell.quote = null; let err = '';
    if (sell.cart.length) {
      const ask = () => A.call('quote', { customerId: sell.customerId || undefined, quoteId: sell.quoteId || undefined, points: sell.points || undefined, lines: sell.cart.map(l => ({ code: l.code, qty: l.qty, pack: l.pack || undefined, discount: l.discount || 0 })) });
      try { sell.quote = await ask(); }
      catch (e) {
        // Points chosen for a bigger sale: drop them and show the sale without, with the reason.
        if (sell.points) { err = e.message; sell.points = 0; try { sell.quote = await ask(); } catch (e2) { err = e2.message; } }
        else err = e.message;
      }
    }
    unitPrices();
    if (sell.payment === 'split' && sell.split && sell.quote && sell.split.reduce((t, p) => t + Math.round(A.num(p.amount) * 100), 0) !== sell.quote.totalCents) { sell.split = null; sell.payment = 'cash'; }
    if (sell.payment === 'split' && !sell.split) sell.payment = 'cash';
    const q = sell.quote || { subtotalCents: 0, discountCents: 0, vatCents: 0, totalCents: 0 };
    const vatOn = A.state.settings.tax.vatRegistered;
    const cashDue = sell.payment === 'split' ? (sell.split || []).filter(p => p.method === 'cash').reduce((t, p) => t + Math.round(A.num(p.amount) * 100), 0) : q.totalCents;
    const change = (sell.payment === 'cash' || (sell.payment === 'split' && cashDue > 0)) && sell.tendered !== '' ? Math.round(A.num(sell.tendered) * 100) - cashDue : null;
    const chC = A.$('#chCount'), chT = A.$('#chTotal');
    if (chC) { chC.textContent = items ? 'Sale · ' + items + (items === 1 ? ' item' : ' items') : 'Sale is empty'; chT.textContent = items ? A.money(q.totalCents) : ''; }
    el.innerHTML = (err ? '<div class="bad small" style="margin-bottom:6px">' + A.esc(err) + '</div>' : '') +
      (q.discountCents - (q.pointsCents || 0) ? '<div class="r"><span>Discounts</span><span>−' + A.money(q.discountCents - (q.pointsCents || 0)) + '</span></div>' : '') +
      (q.pointsCents ? '<div class="r"><span>Points used (' + A.int(q.points) + ') <a href="#" id="noPts" class="small">Remove</a></span><span>−' + A.money(q.pointsCents) + '</span></div>' :
        loyal() && sell.customerId && sell.custPoints > 0 && sell.cart.length ? '<div class="r small"><span class="muted">' + A.int(sell.custPoints) + ' points, worth ' + A.money(sell.custPoints * loyal().pointCents) + '</span>' +
          (sell.custPoints >= loyal().minPoints ? '<a href="#" id="usePts">Use points</a>' : '<span class="muted">usable from ' + A.int(loyal().minPoints) + '</span>') + '</div>' : '') +
      (vatOn ? '<div class="r"><span>VAT included</span><span>' + A.money(q.vatCents) + '</span></div>' : '') +
      '<div class="grand"><span style="font-size:16px;color:var(--muted)">Total</span><span>' + A.money(q.totalCents) + '</span></div>' +
      '<div class="pays" data-tour="pay">' + PAYS.map(p => '<button data-pay="' + p[0] + '" class="' + (p[0] === sell.payment ? 'on' : '') + '">' + A.icon(p[2], 18) + p[1] + '</button>').join('') + '</div>' +
      (sell.payment === 'split' && sell.split ? '<div class="split-sum small">' + sell.split.map(p => '<span>' + A.esc(PAY_NAME[p.method]) + ' <b>' + A.money(Math.round(A.num(p.amount) * 100)) + '</b></span>').join('') + ' <a href="#" id="resplit">Change</a></div>' : '') +
      (sell.payment === 'cash' || (sell.payment === 'split' && cashDue > 0) ? '<div class="row" style="margin-bottom:10px"><label class="grow small">Cash given<input id="tend" inputmode="decimal" value="' + A.esc(sell.tendered) + '" placeholder="Optional"></label>' +
        '<div class="right" style="min-width:120px"><div class="small muted">Change</div><b id="chg" style="font-size:20px" class="' + (change !== null && change < 0 ? 'bad' : '') + '">' + (change === null ? '—' : A.money(change)) + '</b></div></div>' : '') +
      (sell.payment === 'mpesa' && sell.mpesaReady && !sell.mpesaManual ? '<label class="small" style="display:block;margin-bottom:6px">Customer\'s M-Pesa number<input id="phone" inputmode="tel" value="' + A.esc(sell.phone) + '" placeholder="07XX XXX XXX"></label>' +
        (sell.unused || []).filter(u => u.amountCents === q.totalCents).map(u => '<button class="btn small" style="width:100%;margin-bottom:6px" data-useq="' + A.esc(u.checkoutId) + '">Use payment already made from ' + A.esc(u.phone) + ' (' + A.time(u.at) + ')</button>').join('') +
        '<p class="small" style="margin:0 0 10px"><a href="#" id="manual">Customer already paid? Type the M-Pesa code instead</a></p>' : '') +
      ((sell.payment === 'mpesa' && (!sell.mpesaReady || sell.mpesaManual)) || sell.payment === 'card' || sell.payment === 'bank' ? '<label class="small" style="display:block;margin-bottom:10px">' + (sell.payment === 'mpesa' ? 'M-Pesa code' : 'Reference') + '<input id="ref" value="' + A.esc(sell.ref) + '" placeholder="e.g. SKL3XXXXXX"></label>' : '') +
      (sell.payment === 'credit' ? (sell.customerId ? '<p class="small muted" style="margin:0 0 10px">On ' + A.esc(sell.customerName) + '\'s account.' + (sell.deposit ? ' Taken from their deposit of ' + A.money(sell.deposit) + (q.totalCents > sell.deposit ? '; ' + A.money(q.totalCents - sell.deposit) + ' left to pay.' : '; ' + A.money(sell.deposit - q.totalCents) + ' stays held.') : '') + '</p>' : '<p class="small bad" style="margin:0 0 10px">A credit sale needs a customer. <a href="#" id="needCust">Add the customer</a>.</p>') : '') +
      '<button class="btn primary big" style="width:100%" id="complete" data-tour="complete"' + (!sell.quote ? ' disabled' : '') + '>' + A.icon('check') +
        (sell.payment === 'mpesa' && sell.mpesaReady && !sell.mpesaManual ? (sell.paid && sell.quote && sell.paid.amountCents === sell.quote.totalCents ? ' Finish paid sale' : sell.waiting && sell.quote && sell.waiting.amountCents === sell.quote.totalCents ? ' Check payment' : ' Send M-Pesa prompt') : ' Complete sale') + '</button>';
    A.$$('[data-pay]', el).forEach(b => b.onclick = () => { if (b.dataset.pay === 'split') { splitPay(); return; } sell.payment = b.dataset.pay; sell.split = null; totals(); });
    const rs = A.$('#resplit'); if (rs) rs.onclick = e => { e.preventDefault(); splitPay(); };
    const up = A.$('#usePts'); if (up) up.onclick = e => { e.preventDefault(); usePoints(); };
    const np = A.$('#noPts'); if (np) np.onclick = e => { e.preventDefault(); sell.points = 0; totals(); };
    const nc = A.$('#needCust'); if (nc) nc.onclick = e => { e.preventDefault(); pickCustomer(); };
    const t = A.$('#tend'); if (t) { t.oninput = () => { sell.tendered = t.value; liveChange(cashDue); }; t.onchange = totals; t.onkeydown = e => { if (e.key === 'Enter') { sell.tendered = t.value; complete(); } }; }
    const r = A.$('#ref'); if (r) r.oninput = () => { sell.ref = r.value; };
    const ph = A.$('#phone'); if (ph) { ph.oninput = () => { sell.phone = ph.value; }; ph.onkeydown = e => { if (e.key === 'Enter') { sell.phone = ph.value; complete(); } }; }
    A.$$('[data-useq]', el).forEach(b => b.onclick = () => finish(b.dataset.useq));
    const mn = A.$('#manual'); if (mn) mn.onclick = e => { e.preventDefault(); sell.mpesaManual = true; totals(); };
    A.$('#complete').onclick = complete;
  }

  /* Loyalty points: the customer spends points as money off this sale. */
  function loyal() { const L = A.state.settings.loyalty; return L && L.on ? L : null; }
  function usePoints() {
    const L = loyal(); if (!L || !sell.quote) return;
    const most = Math.min(sell.custPoints, Math.floor(sell.quote.totalCents / L.pointCents));
    if (most < L.minPoints) { A.toast('This sale is too small for ' + A.int(L.minPoints) + ' points.', 'err'); return; }
    const m = A.modal('<div class="mh"><h2>Use points</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small" style="margin-top:0">' + A.esc(sell.customerName.replace(/ · wholesale$/, '')) + ' has <b>' + A.int(sell.custPoints) + '</b> points. Each point is ' + A.money(L.pointCents) + ' off. Up to ' + A.int(most) + ' can be used on this sale.</p>' +
      '<label class="field"><span>Points to use</span><input id="ptn" type="text" inputmode="numeric" value="' + most + '" autofocus></label>' +
      '<p class="small" id="ptw"></p>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ptgo">' + A.icon('check', 18) + ' Use points</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const n = () => Math.floor(A.num(A.$('#ptn').value));
    const say = () => { const v = n(); A.$('#ptw').innerHTML = v >= L.minPoints && v <= most ? A.money(v * L.pointCents) + ' off. ' + A.int(sell.custPoints - v) + ' points left.' : '<span class="bad">Use from ' + A.int(L.minPoints) + ' to ' + A.int(most) + ' points.</span>'; };
    A.$('#ptn').oninput = say; say();
    const go = () => { const v = n(); if (!(v >= L.minPoints && v <= most)) return say(); sell.points = v; A.closeModal(); totals(); };
    A.$('#ptgo').onclick = go;
    A.$('#ptn').onkeydown = e => { if (e.key === 'Enter') go(); };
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
      branchId: A.branchId(), customerId: sell.customerId || undefined, customer: sell.customerId ? undefined : (sell.customer || undefined),
      quoteId: sell.quoteId || undefined,
      payment: sell.payment === 'split' ? undefined : sell.payment, payments: sell.payment === 'split' ? sell.split : undefined,
      tendered: sell.payment === 'cash' || sell.payment === 'split' ? sell.tendered : '', paymentRef: checkoutId ? '' : sell.ref,
      mpesaCheckoutId: checkoutId || undefined, points: sell.points || undefined,
      commission: sell.commission ? { agentId: sell.commission.agentId || undefined, agentName: sell.commission.agentId ? undefined : sell.commission.agentName, phone: sell.commission.phone, amount: sell.commission.amount || undefined } : undefined,
      lines: sell.cart.map(l => ({ code: l.code, qty: l.qty, pack: l.pack || undefined, discount: l.discount || 0, batchId: l.batchId || undefined }))
    });
    if (!sale) { if (btn) btn.disabled = false; if (sell.mpesaReady) sell.unused = await A.call('mpesaUnused'); totals(); return; }
    const sold = Array.from(new Set(sell.cart.map(c => c.code)));
    Object.assign(sell, { quoteId: '', quoteNumber: '', quoteUntil: '', cart: [], tendered: '', ref: '', customer: '', customerId: '', customerName: '', deposit: 0, points: 0, custPoints: 0, split: null, payment: 'cash', batches: {}, phone: '', mpesaManual: false, paid: null, waiting: null, commission: null });
    setCommission(null);
    const cn = A.$('#custName'); if (cn) cn.textContent = 'Add customer';
    if (A.motion) A.motion.success();
    showReceipt(sale, true);
    // Only the products just sold are read again, so the till stays as quick after a year as on day one.
    const fresh = await A.call('listProducts', { codes: sold });
    const byCode = {}; fresh.forEach(p => { byCode[p.code] = p; });
    sell.products = sell.products.map(p => byCode[p.code] || p);
    tiles(); cart();
  }

  A.showSaleReceipt = (sale, fresh) => showReceipt(sale, fresh);
  function showReceipt(sale, fresh) {
    const m = A.modal('<div class="mh"><h2>' + (fresh ? '<span class="good">' + A.icon('check', 22) + '</span> Sale ' : 'Receipt ') + A.esc(sale.number) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      (fresh && sale.change_cents ? '<div class="kpi pop" style="margin-bottom:12px"><div class="l">Change to give</div><div class="v">' + A.money(sale.change_cents) + '</div></div>' : '') +
      A.receiptFrame(sale) +
      (sale.returns && sale.returns.length ? '<p class="small muted" style="margin-top:8px">Returned: ' + sale.returns.map(r => A.esc(r.number) + ' (' + A.money(r.refund_cents) + ')').join(', ') + '</p>' : '') +
      (sale.commissions && sale.commissions.length ? '<p class="small muted" style="margin-top:8px">Commission: ' + sale.commissions.map(c => A.esc(c.agent) + ' ' + A.money(c.amount_cents) + ' (' + A.esc(c.status) + ')').join(', ') + '</p>' : '') +
      '<div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap"><button class="btn small" data-a4inv data-tip="A full-page invoice with your details and the customer\'s, to print or save as PDF.">' + A.icon('quote', 16) + ' A4 invoice</button>' +
        '<button class="btn small" data-dnote data-tip="A delivery note without prices, with space for the customer to sign.">' + A.icon('box', 16) + ' Delivery note</button>' +
        '<button class="btn small" data-send data-tip="Send this receipt to the customer by WhatsApp' + (A.touch ? ' or SMS' : '') + '.">' + A.icon('arrowRight', 16) + ' Send to customer</button>' +
        (window.lqTunnel ? '<button class="btn small" data-shop data-tip="Print this receipt on the receipt printer at the shop.">' + A.icon('print', 16) + ' Print at the shop</button>' : '') +
        (sale.status !== 'voided' ? '<button class="btn small" data-addcom data-tip="Write down commission for whoever brought this customer.">' + A.icon('percent', 16) + ' Commission</button>' : '') + '</div>' +
      (window.lqTunnel ? '<p class="small muted shop-print" style="margin:8px 0 0"></p>' : '') +
      '<div class="row end" style="margin-top:14px">' + (!fresh && sale.status !== 'voided' ? '<button class="btn danger" data-void>Ask to void</button><button class="btn" data-return>Return items</button><span class="grow"></span>' : '') +
      '<button class="btn" data-close>' + (fresh ? 'New sale' : 'Close') + '</button><button class="btn primary" data-print>' + A.icon('print') + ' Print</button></div>');
    m.querySelector('[data-print]').onclick = () => A.printReceipt(sale, null, fresh ? null : { copy: true });
    m.querySelector('[data-a4inv]').onclick = () => A.showPaper(sale, 'invoice');
    m.querySelector('[data-send]').onclick = () => A.sendReceipt(sale);
    const sp = m.querySelector('[data-shop]');
    if (sp) {
      sp.onclick = () => shopPrint(m, sale, true);
      // A sale just made on the phone: the shop computer prints it by itself if it is set to; say how it went.
      if (fresh) shopPrint(m, sale, false);
    }
    m.querySelector('[data-dnote]').onclick = () => A.showPaper(sale, 'delivery');
    const ac = m.querySelector('[data-addcom]'); if (ac) ac.onclick = () => A.addCommissionTo(sale, async () => { const s2 = await A.try('getSale', { id: sale.id }); if (s2) showReceipt(s2, false); });
    const v = m.querySelector('[data-void]'); if (v) v.onclick = () => askVoid(sale);
    const rt = m.querySelector('[data-return]'); if (rt) rt.onclick = () => askReturn(sale);
  }

  /* Liquid on a phone: the receipt printed at the shop computer. ask=true sends it to print now (by hand); otherwise
     only how the automatic print went is followed. The line under the buttons says what happened, plainly. */
  async function shopPrint(m, sale, ask) {
    const line = m.querySelector('.shop-print'); if (!line) return;
    const say = (t, cls) => { if (line.isConnected) { line.textContent = t; line.className = 'small shop-print ' + (cls || 'muted'); } };
    const shop = sale.branch || 'the shop';
    if (ask) { const was = line.textContent; say('Sending to the printer at ' + shop + '…'); try { await A.call('__shopPrint', { saleId: sale.id, copy: /^Printed/.test(was) }); } catch (e) { return say(e.message, 'bad'); } }
    for (let i = 0; i < 40 && line.isConnected; i++) {
      let st; try { st = await A.call('__printStatus', { saleId: sale.id }); } catch (e) { return say(e.message, 'bad'); }
      if (st.state === 'printed') return say('Printed at ' + shop + '.', 'good');
      if (st.state === 'failed') return say('Not printed at ' + shop + ': ' + (st.reason || 'the printer did not answer') + ' Press Print at the shop to try again.', 'bad');
      if (st.state === 'off') return say('Printing phone sales at the shop is off. Press Print at the shop, or turn it on at the shop computer: Settings, Receipt.');
      if (st.state === 'other') return say('This sale is for ' + shop + '; this shop computer prints only its own shop\'s sales. Press Print at the shop to print it here anyway.');
      if (st.state === 'none' && !ask) return say('');
      if (st.state === 'waiting') say('Printing at ' + shop + '…');
      await new Promise(r => setTimeout(r, 1500));
    }
  }

  /* Items coming back: an admin approves, then the stock goes back and the money is refunded. */
  function askReturn(sale) {
    const admin = A.isApprover(A.state.user);
    const rows = sale.lines.map(l => ({ l, left: Math.round((l.qty - (sale.returned[l.line_no] || 0)) * 1000) / 1000 })).filter(x => x.left > 0);
    if (!rows.length) { A.toast('Everything on this sale has already come back.', 'err'); return; }
    const methods = [['cash', 'Cash'], ['mpesa', 'M-Pesa'], ['card', 'Card'], ['bank', 'Bank']].concat(sale.customer_id ? [['credit', 'Back to the customer\'s account']] : []);
    const m = A.modal('<div class="mh"><h2>Return from ' + A.esc(sale.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small">Type how many of each item came back. ' + (admin ? 'As an admin this happens at once.' : 'An admin approves before stock or money moves.') + '</p>' +
      '<table class="t"><tr><th>Item</th><th class="num">Sold</th><th class="num">Can return</th><th class="num">Coming back</th></tr>' +
      rows.map(x => '<tr><td>' + A.esc(x.l.name) + '</td><td class="num">' + A.qty(x.l.qty) + '</td><td class="num">' + A.qty(x.left) + '</td><td class="num"><input data-rq="' + x.l.line_no + '" data-max="' + x.left + '" inputmode="decimal" style="width:90px;text-align:right" placeholder="0"></td></tr>').join('') + '</table>' +
      '<div class="cols-2" style="margin-top:12px"><label class="field"><span>Money goes back by</span><select id="rm">' + methods.map(x => '<option value="' + x[0] + '"' + (x[0] === (sale.payment === 'split' ? 'cash' : sale.payment) ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></label>' +
      '<label class="field"><span>Why is it coming back?</span><input id="rwhy" type="text" placeholder="e.g. Wrong size"></label></div>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rgo">' + (admin ? 'Return and refund' : 'Send for approval') + '</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    m.querySelector('#rgo').onclick = async () => {
      const lines = A.$$('[data-rq]', m).map(i => ({ lineNo: +i.dataset.rq, qty: A.num(i.value) })).filter(x => x.qty > 0);
      const r = await A.try('requestReturn', { saleId: sale.id, lines, refundMethod: A.$('#rm').value, reason: A.$('#rwhy').value });
      if (!r) return;
      A.closeModal();
      if (r.status === 'approved') { A.toast('Returned. Refund ' + A.money(r.lines.reduce((t, l) => t + l.refundCents, 0)) + '. Stock is back.', 'ok'); }
      else {
        if (await A.confirm('Sent for approval', 'An admin standing next to you can approve it now with their PIN.', 'Admin approves here')) {
          const pin = await A.pinPad('Admin approval', 'An owner or admin types their PIN');
          if (pin !== null) { const d = await A.try('approveWithPin', { requestId: r.id, pin }); if (d) A.toast('Approved. Refund ' + A.money(r.lines.reduce((t, l) => t + l.refundCents, 0)) + '.', 'ok'); }
        }
      }
      A.refreshBadge();
    };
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
