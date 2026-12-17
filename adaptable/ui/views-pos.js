/* Liquid: customers (accounts, credit, wholesale) and till shifts with the end-of-day Z report. */
(function () {
  const A = window.A;
  const METHODS = [['cash', 'Cash'], ['mpesa', 'M-Pesa'], ['card', 'Card'], ['bank', 'Bank']];
  const NAME = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'Credit' };

  /* ================= CUSTOMERS ================= */
  let custQ = '';
  A.views.customers = async function (el) {
    const list = await A.call('listCustomers', { includeInactive: true });
    const owed = list.reduce((t, c) => t + Math.max(0, c.balanceCents), 0);
    el.innerHTML = '<div class="kpis"><div class="kpi pop"><div class="l">Customers</div><div class="v">' + list.filter(c => c.active).length + '</div></div>' +
      '<div class="kpi pop"><div class="l">Owed to you on credit</div><div class="v ' + (owed ? 'warn' : '') + '">' + A.money(owed) + '</div></div>' +
      '<div class="kpi pop"><div class="l">Wholesale customers</div><div class="v">' + list.filter(c => c.active && c.priceList === 'wholesale').length + '</div></div></div>' +
      '<div class="row" style="margin:14px 0"><div class="search grow">' + A.icon('search') + '<input id="cuq" type="search" placeholder="Search by name or phone" value="' + A.esc(custQ) + '"></div>' +
      A.previewButton('customerBalances', 'Who owes') + '<button class="btn primary" id="cadd" data-tip="Save a customer so you can sell on credit, give wholesale prices and print their statement.">' + A.icon('plus', 18) + ' New customer</button></div>' +
      '<div class="card" style="padding:6px 8px"><table class="t" id="ctab"></table></div>';
    const draw = () => {
      const t = custQ.toLowerCase();
      const rows = list.filter(c => !t || (c.name + ' ' + (c.phone || '')).toLowerCase().indexOf(t) >= 0);
      const lo = A.state.settings.loyalty && A.state.settings.loyalty.on;
      A.$('#ctab').innerHTML = '<tr><th>Name</th><th>Phone</th><th>Prices</th><th class="num">Credit limit</th>' + (lo ? '<th class="num">Points</th>' : '') + '<th class="num">Owes</th><th></th></tr>' +
        (rows.map(c => '<tr class="click" data-c="' + c.id + '"><td><b>' + A.esc(c.name) + '</b>' + (c.active ? '' : ' <span class="pill">Off</span>') + '</td><td>' + A.esc(c.phone || '') + '</td>' +
          '<td>' + (c.priceList === 'wholesale' ? '<span class="pill info">Wholesale</span>' : 'Retail') + '</td><td class="num">' + (c.creditLimitCents ? A.money(c.creditLimitCents) : '<span class="muted">No limit</span>') + '</td>' + (lo ? '<td class="num">' + A.int(c.points || 0) + '</td>' : '') +
          '<td class="num ' + (c.balanceCents > 0 ? 'warn' : '') + '">' + (c.balanceCents < 0 ? '<span class="pill ok">Deposit ' + A.money(-c.balanceCents) + '</span>' : A.money(c.balanceCents)) + '</td><td class="num"><button class="btn small" data-edit="' + c.id + '">Edit</button></td></tr>').join('') ||
          '<tr><td colspan="7" class="empty">' + (list.length ? 'No customer matches.' : 'No customers yet. Press New customer, or add one from the till.') + '</td></tr>');
      A.$$('[data-c]').forEach(r => r.onclick = e => { if (e.target.closest('[data-edit]')) return; statement(r.dataset.c); });
      A.$$('[data-edit]').forEach(b => b.onclick = () => A.customerForm(list.find(c => c.id === b.dataset.edit), () => A.go('customers')));
    };
    A.$('#cuq').oninput = e => { custQ = e.target.value; draw(); };
    A.$('#cadd').onclick = () => A.customerForm(null, () => A.go('customers'));
    A.wirePreview(el);
    draw();
  };

  /* Add or edit a customer. Price list and credit limit are for admins only. */
  A.customerForm = function (c, done) {
    const admin = A.isApprover(A.state.user);
    const v = c || { name: '', phone: '', email: '', note: '', priceList: 'retail', creditLimitCents: 0, active: true };
    const m = A.modal('<div class="mh"><h2>' + (c ? 'Edit customer' : 'New customer') + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<label class="field"><span>Name</span><input id="cu-name" type="text" value="' + A.esc(v.name) + '" autofocus></label>' +
      '<div class="cols-2"><label class="field"><span>Phone</span><input id="cu-phone" type="text" inputmode="tel" value="' + A.esc(v.phone || '') + '"></label>' +
      '<label class="field"><span>Email (optional)</span><input id="cu-email" type="text" value="' + A.esc(v.email || '') + '"></label></div>' +
      '<div class="cols-2"><label class="field"><span>Prices</span><select id="cu-list"' + (admin ? '' : ' disabled') + '><option value="retail">Retail (normal prices)</option><option value="wholesale"' + (v.priceList === 'wholesale' ? ' selected' : '') + '>Wholesale prices</option></select></label>' +
      '<label class="field"><span>Credit limit KSh (0 = no limit)</span><input id="cu-limit" type="text" inputmode="decimal" value="' + (v.creditLimitCents / 100) + '"' + (admin ? '' : ' disabled') + '></label></div>' +
      (admin ? '' : '<p class="small muted">Only an admin can give wholesale prices or set a credit limit.</p>') +
      '<div class="cols-2"><label class="field"><span>KRA PIN (for invoices)</span><input id="cu-kra" type="text" value="' + A.esc(v.kraPin || '') + '" placeholder="P051234567X"></label>' +
      '<label class="field"><span>Address (for invoices)</span><input id="cu-addr" type="text" value="' + A.esc(v.address || '') + '" placeholder="e.g. Box 12, Ruiru"></label></div>' +
      '<label class="field"><span>Note</span><input id="cu-note" type="text" value="' + A.esc(v.note || '') + '" placeholder="e.g. Contractor, pays every Friday"></label>' +
      (c ? '<label class="switch"><input type="checkbox" id="cu-active"' + (v.active ? ' checked' : '') + '><i></i> Active</label>' : '') +
      '<div class="row end" style="margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cu-save">Save</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$('#cu-save').onclick = async () => {
      const g = id => A.$('#cu-' + id).value;
      const r = await A.try('saveCustomer', { id: c ? c.id : undefined, name: g('name'), phone: g('phone'), email: g('email'), kraPin: g('kra'), address: g('addr'), note: g('note'), priceList: g('list'), creditLimit: g('limit'), active: c ? A.$('#cu-active').checked : true });
      if (!r) return;
      A.closeModal(); A.toast('Customer saved.', 'ok');
      if (done) done(r);
    };
  };

  async function statement(id) {
    const st = await A.call('customerStatement', { id });
    const c = st.customer;
    const pt = await A.try('customerPoints', { id });
    const d = A.drawer('<div class="row"><h2 class="grow" style="margin:0">' + A.esc(c.name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">' + A.esc([c.phone, c.priceList === 'wholesale' ? 'Wholesale prices' : 'Retail prices', c.creditLimitCents ? 'Limit ' + A.money(c.creditLimitCents) : ''].filter(Boolean).join(' · ')) + '</p>' +
      '<div class="kpis"><div class="kpi"><div class="l">' + (c.balanceCents < 0 ? 'Deposit held for them' : 'Owes now') + '</div><div class="v ' + (c.balanceCents > 0 ? 'warn' : 'good') + '">' + A.money(Math.abs(c.balanceCents)) + '</div></div>' +
        (pt && (pt.on || pt.points) ? '<div class="kpi"><div class="l">Loyalty points</div><div class="v">' + A.int(pt.points) + '</div><div class="small muted">worth ' + A.money(pt.worthCents) + '</div></div>' : '') + '</div>' +
      (c.balanceCents < 0 ? '<p class="small muted">On the till, pick ' + A.esc(c.name) + ' and choose Credit (on account): the sale is taken from this deposit first.</p>' : '') +
      '<div class="row wrap" style="margin:12px 0">' + (c.balanceCents > 0 ? '<button class="btn primary" id="cpay">' + A.icon('cash', 18) + ' Receive payment</button>' : '') +
        '<button class="btn" id="cdep" data-tip="Money paid before buying, such as a deposit on a gate being made. It stays on their account until a sale uses it.">' + A.icon('wallet', 18) + ' Take a deposit</button>' +
        (c.balanceCents < 0 && A.isManager(A.state.user) ? '<button class="btn" id="cback">Give deposit back</button>' : '') +
        (pt && (pt.on || pt.points || pt.rows.length) ? '<button class="btn" id="cpts">Points history</button>' : '') +
        '<button class="btn" id="cprint">' + A.icon('print', 18) + ' Receipt printer</button>' + A.exportButtons('customerStatement') + '</div>' +
      '<table class="t"><tr><th>Date</th><th>What</th><th class="num">Amount</th><th class="num">Balance</th></tr>' +
      (st.rows.map(r => '<tr><td class="small">' + A.date(r.at) + '</td><td>' + A.esc(r.what) + '</td><td class="num">' + A.money(r.cents) + '</td><td class="num">' + A.money(r.balanceCents) + '</td></tr>').join('') || '<tr><td colspan="4" class="empty">Nothing on credit yet.</td></tr>') + '</table>');
    A.$$('[data-close]', d).forEach(b => b.onclick = A.closeDrawer);
    const p = A.$('#cpay'); if (p) p.onclick = () => receivePayment(c);
    A.$('#cdep').onclick = () => receivePayment(c, 'deposit');
    const bk = A.$('#cback'); if (bk) bk.onclick = () => receivePayment(c, 'refund');
    A.$('#cprint').onclick = () => A.printHtml(statementHtml(st));
    const cp = A.$('#cpts'); if (cp) cp.onclick = () => { A.closeDrawer(); pointsHistory(c); };
    A.wireExport(d, { customerId: c.id });
  }

  /* Every change to a customer's points, newest first, with who and why. Managers can put points right with a reason. */
  const PKIND = { earn: 'Earned', spend: 'Used', return: 'Return', void: 'Sale voided', adjust: 'Put right' };
  async function pointsHistory(c) {
    const pt = await A.try('customerPoints', { id: c.id });
    if (!pt) return;
    const boss = A.isApprover(A.state.user);
    const m = A.modal('<div class="mh"><h2>Points: ' + A.esc(c.name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="kpis" style="margin-bottom:12px"><div class="kpi"><div class="l">Points now</div><div class="v">' + A.int(pt.points) + '</div></div><div class="kpi"><div class="l">Worth</div><div class="v">' + A.money(pt.worthCents) + '</div></div></div>' +
      '<div style="max-height:46vh;overflow:auto"><table class="t"><tr><th>Date</th><th>What</th><th>Sale</th><th>By</th><th class="num">Points</th><th class="num">After</th></tr>' +
      (pt.rows.map(r => '<tr><td class="small">' + A.time(r.at) + '</td><td>' + A.esc(PKIND[r.kind] || r.kind) + (r.kind === 'spend' ? ' <span class="small muted">' + A.money(r.value_cents) + ' off</span>' : '') + (r.note ? '<div class="small muted">' + A.esc(r.note) + '</div>' : '') + '</td>' +
        '<td class="small">' + A.esc(r.ret || r.sale || '') + '</td><td class="small">' + A.esc(r.user || '') + '</td><td class="num ' + (r.points < 0 ? 'warn' : 'good') + '">' + (r.points > 0 ? '+' : '') + A.int(r.points) + '</td><td class="num">' + A.int(r.balance) + '</td></tr>').join('') ||
        '<tr><td colspan="6" class="empty">No points yet. They are earned on sales to ' + A.esc(c.name) + '.</td></tr>') + '</table></div>' +
      (boss ? '<div class="row" style="margin-top:12px;gap:8px;align-items:flex-end"><label class="field" style="margin:0;max-width:150px"><span>Add or take off</span><input id="pa-n" type="text" inputmode="numeric" placeholder="e.g. 500 or -200"></label>' +
        '<label class="field grow" style="margin:0"><span>Why</span><input id="pa-why" type="text" placeholder="e.g. Points card from the old system"></label><button class="btn" id="pa-go">Put right</button></div>' : '') +
      '<div class="row end" style="margin-top:12px"><button class="btn" data-close>Close</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const go = A.$('#pa-go'); if (go) go.onclick = async () => {
      const r = await A.try('adjustPoints', { customerId: c.id, points: Math.trunc(Number(String(A.$('#pa-n').value).replace(/[ ,]/g, ''))), note: A.$('#pa-why').value });
      if (r) { A.toast(c.name + ' now has ' + A.int(r.points) + ' points.', 'ok'); pointsHistory(c); }
    };
  }

  /* kind: payment (paying what they owe), deposit (paying before buying) or refund (a deposit given back). */
  function receivePayment(c, kind) {
    const k = kind || 'payment';
    A.closeDrawer();
    const held = Math.max(0, -c.balanceCents);
    const title = { payment: 'Payment from ', deposit: 'Deposit from ', refund: 'Give deposit back to ' }[k] + A.esc(c.name);
    const intro = k === 'payment' ? 'They owe ' + A.money(c.balanceCents) + '.' : k === 'deposit' ? (c.balanceCents > 0 ? 'They already owe ' + A.money(c.balanceCents) + '; this pays that first, the rest is held for them.' : held ? 'They already have ' + A.money(held) + ' on their account.' : 'The money is held on their account until a sale uses it.') : 'Their account holds ' + A.money(held) + '.';
    const m = A.modal('<div class="mh"><h2>' + title + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">' + intro + ' The money is counted in this shift at ' + A.esc(A.branchName()) + '.</p>' +
      '<div class="cols-2"><label class="field"><span>Amount KSh</span><input id="rp-amt" inputmode="decimal" value="' + (k === 'payment' ? c.balanceCents / 100 : k === 'refund' ? held / 100 : '') + '" autofocus></label>' +
      '<label class="field"><span>' + (k === 'refund' ? 'Given back by' : 'Paid by') + '</span><select id="rp-m">' + METHODS.map(x => '<option value="' + x[0] + '">' + x[1] + '</option>').join('') + '</select></label></div>' +
      '<label class="field"><span>Reference (M-Pesa code, cheque no.)</span><input id="rp-ref" type="text"></label>' +
      (k !== 'payment' ? '<label class="field"><span>' + (k === 'refund' ? 'Why is it given back?' : 'What is it for? (optional)') + '</span><input id="rp-note" type="text" placeholder="' + (k === 'refund' ? 'e.g. Order cancelled' : 'e.g. Gate 4m, ready Friday') + '"></label>' : '') +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="rp-go">' + (k === 'refund' ? 'Give back' : k === 'deposit' ? 'Save deposit' : 'Save payment') + '</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$('#rp-go').onclick = async () => {
      const note = A.$('#rp-note') ? A.$('#rp-note').value : '';
      const args = { customerId: c.id, branchId: A.branchId(), amount: A.$('#rp-amt').value, method: A.$('#rp-m').value, ref: A.$('#rp-ref').value };
      const r = k === 'refund' ? await A.try('refundDeposit', Object.assign(args, { reason: note })) : await A.try('receiveCustomerPayment', Object.assign(args, { deposit: k === 'deposit', note }));
      if (!r) return;
      A.closeModal();
      A.toast((k === 'refund' ? 'Given back ' : k === 'deposit' ? 'Deposit ' : 'Payment ') + r.number + ' saved. ' + (r.balanceCents > 0 ? 'Still owes ' + A.money(r.balanceCents) + '.' : r.balanceCents < 0 ? 'Held for them: ' + A.money(-r.balanceCents) + '.' : 'Account is at zero.'), 'ok');
      if (A.motion) A.motion.success();
      if (A.state.view === 'customers') A.go('customers');
    };
  }

  /* ================= SHIFTS ================= */
  /* A small chip in the top bar: open a shift with a float, close it with the counted cash. */
  A.shiftChip = async function (ask) {
    const chip = A.$('#shiftChip');
    if (!chip) return;
    let s = null;
    try { s = await A.call('shiftStatus', { branchId: A.branchId() }); } catch (e) { chip.classList.add('hidden'); return; }
    const me = A.state.user, mine = s && s.openedById === me.id;
    // Shifts off (a shop): no chip, unless one is still open from before and needs closing.
    const on = !!(A.state.settings.sales && A.state.settings.sales.shiftsOn);
    if (!on && !s) { chip.classList.add('hidden'); return; }
    chip.classList.remove('hidden');
    chip.innerHTML = A.icon('cash', 16) + (!s ? 'Start shift' : mine ? 'My shift' : A.esc(s.openedBy) + '\'s shift');
    chip.classList.toggle('on', !!mine);
    chip.classList.toggle('other', !!s && !mine);
    chip.onclick = () => !s ? openShift() : mine ? closeShift(s) : takeOver(s);
    // When every sale must belong to a shift, ask right away after signing in.
    if (ask && on && A.state.settings.sales.requireShift && !mine && !A.$('.modal')) chip.onclick();
  };

  function openShift() {
    const m = A.modal('<div class="mh"><h2>Start your shift</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">Count the cash in the drawer before you start selling. This is the float. Your sales are recorded under your shift, and at the end Liquid tells you how much cash should be there.</p>' +
      '<label class="field"><span>Cash in the drawer now (KSh)</span><input id="sh-float" inputmode="decimal" placeholder="0" autofocus></label>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="sh-go">Start shift</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$('#sh-go').onclick = async () => {
      const r = await A.try('openShift', { branchId: A.branchId(), float: A.$('#sh-float').value });
      if (!r) return;
      A.closeModal(); A.toast('Your shift ' + r.number + ' has started.', 'ok'); A.shiftChip();
    };
  }

  function closeShift(s) {
    const line = (l, v, cls) => '<tr><td>' + l + '</td><td class="num ' + (cls || '') + '">' + v + '</td></tr>';
    const m = A.modal('<div class="mh"><h2>End my shift ' + A.esc(s.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">Opened ' + A.time(s.openedAt) + ' by ' + A.esc(s.openedBy || '') + '. ' + s.sales + ' sale' + (s.sales === 1 ? '' : 's') + ' so far.</p>' +
      '<table class="t">' + Object.keys(NAME).filter(k => s.byMethod[k]).map(k => line(NAME[k] + ' sales', A.money(s.byMethod[k]))).join('') +
      (s.refundsCents ? line('Refunds', '-' + A.money(s.refundsCents)) : '') + (s.paidOutCents ? line('Paid out from the drawer (expenses)', '-' + A.money(s.paidOutCents)) : '') + '</table>' +
      '<p class="small muted" style="margin-top:12px">Count the cash in the drawer and type it below. Liquid will compare it with what should be there.</p>' +
      '<label class="field"><span>Cash counted (KSh)</span><input id="sh-count" inputmode="decimal" autofocus></label>' +
      '<label class="field"><span>Note (optional)</span><input id="sh-note" type="text" placeholder="Anything the next person should know"></label>' +
      '<p class="small muted">Someone taking over from you? Let them sign in and press your shift at the top instead. You count the cash together and their shift starts with it.</p>' +
      '<div class="row end"><button class="btn" data-close>Not yet</button><button class="btn primary" id="sh-close">End shift and print Z report</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$('#sh-close').onclick = async () => {
      const r = await A.try('closeShift', { shiftId: s.id, counted: A.$('#sh-count').value, note: A.$('#sh-note').value });
      if (!r) return;
      A.closeModal(); A.shiftChip();
      A.showZ(r, true);
    };
  }

  /* Handover: the next person and the person leaving count the drawer together. */
  function takeOver(s) {
    const admin = A.isApprover(A.state.user);
    const m = A.modal('<div class="mh"><h2>Take over from ' + A.esc(s.openedBy) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">' + A.esc(s.openedBy) + '\'s shift started ' + A.time(s.openedAt) + ' with ' + s.sales + ' sale' + (s.sales === 1 ? '' : 's') + ' so far. Count the cash in the drawer together and type it below. ' +
      A.esc(s.openedBy) + '\'s shift closes on that count, and your shift starts with the same cash.</p>' +
      '<label class="field"><span>Cash counted together (KSh)</span><input id="to-count" inputmode="decimal" autofocus></label>' +
      '<label class="field"><span>Note (optional)</span><input id="to-note" type="text"></label>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button>' + (admin ? '<button class="btn" id="to-close" data-tip="End their shift without starting one for you, for example at closing time.">Only end their shift</button>' : '') +
      '<button class="btn primary" id="to-go">Take over</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$('#to-go').onclick = async () => {
      const r = await A.try('takeOverShift', { shiftId: s.id, counted: A.$('#to-count').value, note: A.$('#to-note').value });
      if (!r) return;
      A.closeModal(); A.shiftChip(); A.showZ(r.report, true);
      A.toast('Your shift ' + r.shift.number + ' has started.', 'ok');
    };
    const c = A.$('#to-close'); if (c) c.onclick = async () => {
      const r = await A.try('closeShift', { shiftId: s.id, counted: A.$('#to-count').value, note: A.$('#to-note').value });
      if (!r) return;
      A.closeModal(); A.shiftChip(); A.showZ(r, true);
    };
  }

  /* The Z report: what was sold, how it was paid, and whether the cash drawer is right. */
  A.showZ = function (r, fresh) {
    const v = r.varianceCents;
    const m = A.modal('<div class="mh"><h2>Z report ' + A.esc(r.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      (fresh ? '<p class="' + (v === 0 ? 'good' : 'bad') + '" style="font-weight:700">' + (v === 0 ? 'The cash is exactly right.' : v > 0 ? 'There is ' + A.money(v) + ' more cash than expected.' : 'There is ' + A.money(-v) + ' less cash than expected.') + '</p>' : '') +
      '<div class="receipt-frame"><iframe style="width:' + (Number(A.state.settings.receipt.width) === 58 ? 220 : 302) + 'px;height:440px" srcdoc="' + A.esc(zHtml(r)) + '"></iframe></div>' +
      '<div class="row end" style="margin-top:12px"><button class="btn" data-close>Close</button><button class="btn primary" id="zprint">' + A.icon('print', 18) + ' Print</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$('#zprint').onclick = () => A.printHtml(zHtml(r));
  };

  const esc = s => A.esc(s);
  const mo = c => window.Receipt.money(c);
  function paper(title, body) {
    const w = Number(A.state.settings.receipt.width) === 58 ? 58 : 80, fs = w === 58 ? 11 : 12;
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(title) + '</title><style>@page{size:' + w + 'mm auto;margin:0}body{width:' + (w - 6) + 'mm;margin:3mm;font:' + fs + 'px/1.35 "Courier New",monospace;color:#000}' +
      'table{width:100%;border-collapse:collapse}td{padding:0;vertical-align:top}.r{text-align:right}.b{font-weight:700}.c{text-align:center}hr{border:0;border-top:1px dashed #000;margin:2mm 0}</style></head><body>' + body + '</body></html>';
  }
  function zHtml(r) {
    const row = (l, v, b) => '<tr' + (b ? ' class="b"' : '') + '><td>' + l + '</td><td class="r">' + v + '</td></tr>';
    const co = A.state.settings.company;
    return paper('Z report ' + r.number,
      '<div class="c b">' + esc(co.name) + '</div><div class="c b">Z REPORT</div><hr><table>' +
      row('Shift', esc(r.number)) + row('Branch', esc(r.branch)) + row('Opened', esc(new Date(r.from).toLocaleString('en-KE'))) + row('Closed', esc(new Date(r.to).toLocaleString('en-KE'))) +
      row('Opened by', esc(r.openedBy || '')) + row('Closed by', esc(r.closedBy || '')) + (r.handedTo ? row('Handed over to', esc(r.handedTo)) : '') + '</table><hr><table>' +
      row('Sales', r.sales) + Object.keys(NAME).filter(k => r.byMethod[k]).map(k => row(NAME[k], mo(r.byMethod[k]))).join('') + row('TOTAL SALES', mo(r.totalCents), true) + '</table>' +
      (r.byPerson && r.byPerson.length ? '<hr><div class="b">Sold by</div><table>' + r.byPerson.map(p => row(esc(p.name) + ' (' + p.sales + ')', mo(p.totalCents))).join('') + '</table>' : '') +
      (r.refundsCents ? '<hr><table>' + Object.keys(NAME).filter(k => r.refunds[k]).map(k => row('Refund ' + NAME[k], '-' + mo(r.refunds[k]))).join('') + '</table>' : '') +
      (Object.values(r.collected).some(Boolean) ? '<hr><table>' + Object.keys(r.collected).filter(k => r.collected[k]).map(k => row('Credit paid ' + NAME[k], mo(r.collected[k]))).join('') + '</table>' : '') +
      (r.voided ? '<hr><table>' + row('Voided sales', r.voided + ' (' + mo(r.voidedCents) + ')') + '</table>' : '') +
      (r.paidOutCents ? '<hr><table>' + row('Paid out (' + r.paidOutCount + ')', '-' + mo(r.paidOutCents)) + '</table>' : '') +
      '<hr><table>' + row('Float', mo(r.floatCents)) + row('Cash expected', mo(r.expectedCashCents), true) + row('Cash counted', mo(r.countedCashCents), true) +
      row('Difference', (r.varianceCents > 0 ? '+' : '') + mo(r.varianceCents), true) + '</table>' +
      (r.note ? '<hr><div>' + esc(r.note) + '</div>' : '') + '<hr><div class="c">Powered by Liquid</div>');
  }
  function statementHtml(st) {
    const c = st.customer, co = A.state.settings.company;
    return paper('Statement ' + c.name,
      '<div class="c b">' + esc(co.name) + '</div><div class="c b">CUSTOMER STATEMENT</div><hr><div class="b">' + esc(c.name) + '</div>' + (c.phone ? '<div>' + esc(c.phone) + '</div>' : '') +
      '<div>' + esc(new Date().toLocaleDateString('en-KE')) + '</div><hr><table>' +
      st.rows.map(r => '<tr><td colspan="2">' + esc(new Date(r.at).toLocaleDateString('en-KE')) + ' ' + esc(r.what) + '</td></tr><tr><td class="r">' + mo(r.cents) + '</td><td class="r">' + mo(r.balanceCents) + '</td></tr>').join('') +
      '</table><hr><table><tr class="b"><td>BALANCE KSh</td><td class="r">' + mo(c.balanceCents) + '</td></tr></table><hr><div class="c">Powered by Liquid</div>');
  }
  /* ================= QUOTATIONS ================= */
  const QSTATE = { open: ['ok', 'Open'], expired: ['low', 'Expired'], overdue: ['low', 'Overdue'], sold: ['info', 'Sold'], cancelled: ['', 'Cancelled'] };
  let quoteQ = '', quoteF = 'open';
  A.views.quotes = async function (el) {
    const list = await A.call('listQuotes', {});
    const live = list.filter(q => q.state === 'open');
    el.innerHTML = '<div class="kpis"><div class="kpi pop"><div class="l">Open quotations</div><div class="v">' + live.length + '</div></div>' +
      '<div class="kpi pop"><div class="l">Value of open quotations</div><div class="v">' + A.money(live.reduce((t, q) => t + q.total_cents, 0)) + '</div></div>' +
      '<div class="kpi pop"><div class="l">Sold from a quotation</div><div class="v">' + list.filter(q => q.state === 'sold').length + '</div></div></div>' +
      '<div class="row" style="margin:14px 0"><div class="search grow">' + A.icon('search') + '<input id="qq" type="search" placeholder="Search by number, customer or phone" value="' + A.esc(quoteQ) + '"></div>' +
      '<div class="seg" id="qf">' + [['open', 'Open'], ['layby', 'Lay-by'], ['expired', 'Expired'], ['sold', 'Sold'], ['cancelled', 'Cancelled'], ['', 'All']].map(x => '<button data-f="' + x[0] + '" class="' + (x[0] === quoteF ? 'on' : '') + '">' + x[1] + '</button>').join('') + '</div>' +
      A.previewButton('quotes', 'Print') + '<button class="btn primary" id="qnew" data-tip="Quotations are made on the till: add the products, then press Quote.">' + A.icon('plus', 18) + ' New quotation</button></div>' +
      '<div class="card" style="padding:6px 8px"><table class="t" id="qtab"></table></div>';
    const draw = () => {
      const t = quoteQ.trim().toLowerCase();
      const rows = list.filter(q => (!quoteF || (quoteF === 'layby' ? q.layby && (q.state === 'open' || q.state === 'overdue') : q.state === quoteF)) && (!t || (q.number + ' ' + (q.customer || '') + ' ' + (q.phone || '')).toLowerCase().indexOf(t) >= 0));
      A.$('#qtab').innerHTML = '<tr><th>Number</th><th>Date</th><th>For</th><th class="num">Items</th><th class="num">Total</th><th>Valid until</th><th></th></tr>' +
        (rows.map(q => '<tr class="click" data-q="' + q.id + '"><td><b>' + A.esc(q.number) + '</b></td><td class="small">' + A.date(q.at) + '</td><td>' + A.esc(q.customer || '') + (q.phone ? ' <span class="small muted">' + A.esc(q.phone) + '</span>' : '') + '</td>' +
          '<td class="num">' + q.items + '</td><td class="num">' + A.money(q.total_cents) + (q.layby ? '<div class="small muted">paid ' + A.money(q.paid_cents) + '</div>' : '') + '</td><td class="small">' + A.esc(A.dayText(q.valid_until)) + '</td><td><span class="pill ' + QSTATE[q.state][0] + '">' + QSTATE[q.state][1] + '</span></td></tr>').join('') ||
          '<tr><td colspan="7" class="empty">' + (list.length ? 'No quotation matches.' : 'No quotations yet. On the till, add products and press Quote.') + '</td></tr>');
      A.$$('[data-q]').forEach(r => r.onclick = async () => { const q = await A.try('getQuote', { id: r.dataset.q }); if (q) A.showQuote(q); });
    };
    A.$('#qq').oninput = e => { quoteQ = e.target.value; draw(); };
    A.$$('#qf [data-f]').forEach(b => b.onclick = () => { quoteF = b.dataset.f; A.$$('#qf [data-f]').forEach(x => x.classList.toggle('on', x === b)); draw(); if (A.reveal) A.reveal(A.$('#qtab')); });
    A.wirePreview(el);
    A.$('#qnew').onclick = () => { A.go('sell'); A.toast('Add the products, then press Quote.', 'ok'); };
    draw();
  };

  /* One quotation: look at it, print it, sell it, or cancel it. */
  /* A lay-by: what is paid and left, take a part payment, hand the goods over, or cancel. */
  const PM = [['cash', 'Cash'], ['mpesa', 'M-Pesa'], ['card', 'Card'], ['bank', 'Bank']];
  function payForm(prefix, def) {
    return '<div class="field"><span>Paid by</span><div class="seg" id="' + prefix + 'pm">' + PM.map(p => '<button data-v="' + p[0] + '" class="' + (p[0] === def ? 'on' : '') + '">' + p[1] + '</button>').join('') + '</div></div>' +
      '<label class="field"><span>M-Pesa code or reference (optional)</span><input id="' + prefix + 'ref" type="text"></label>';
  }
  function wirePm(m, prefix, set) { A.$$('#' + prefix + 'pm [data-v]', m).forEach(b => b.onclick = () => { set(b.dataset.v); A.$$('#' + prefix + 'pm [data-v]', m).forEach(x => x.classList.toggle('on', x === b)); }); }
  function showLayby(q, fresh) {
    const st = QSTATE[q.state] || QSTATE.open, open = q.state === 'open' || q.state === 'overdue';
    const left = q.total_cents - q.paid_cents;
    const m = A.modal('<div class="mh"><h2>' + (fresh ? '<span class="good">' + A.icon('check', 22) + '</span> ' : '') + 'Lay-by ' + A.esc(q.number) + ' <span class="pill ' + st[0] + '">' + st[1] + '</span></h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="kpis" style="margin-bottom:12px"><div class="kpi"><div class="l">Total</div><div class="v">' + A.money(q.total_cents) + '</div></div><div class="kpi"><div class="l">Paid</div><div class="v">' + A.money(q.paid_cents) + '</div></div>' +
      (q.state === 'cancelled' ? '<div class="kpi"><div class="l">Kept on account</div><div class="v">' + A.money(q.paid_cents) + '</div></div></div>' :
        '<div class="kpi"><div class="l">Left to pay</div><div class="v ' + (open && left > 0 ? 'warn' : '') + '">' + A.money(open ? left : 0) + '</div></div></div>') +
      '<p class="small muted" style="margin-top:0">For <b>' + A.esc(q.customer || '') + '</b> at ' + A.esc(q.branch) + '. ' + (open ? 'Held until ' + A.esc(A.dayText(q.valid_until)) + (q.state === 'overdue' ? ' (overdue: still set aside until you cancel it)' : '') + '. The prices are kept.' : q.state === 'sold' ? 'Collected as ' + A.esc(q.sale_number || '') + '.' : 'Cancelled. Any money paid stays on the customer\'s account.') + '</p>' +
      (q.payments && q.payments.length ? '<table class="t" style="margin-bottom:10px">' + q.payments.map(p => '<tr><td>' + A.esc(p.number) + '</td><td class="small">' + A.time(p.at) + '</td><td>' + A.esc(({ cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank' })[p.method] || p.method) + (p.ref ? ' ' + A.esc(p.ref) : '') + '</td><td class="small">' + A.esc(p.user || '') + '</td><td class="num">' + A.money(p.kind === 'refund' ? -p.amount_cents : p.amount_cents) + '</td></tr>').join('') + '</table>' : '') +
      A.receiptFrame(q, null, { quote: true }) +
      '<div class="row end" style="margin-top:14px">' + (open ? '<button class="btn danger" data-cancell>Cancel lay-by</button><span class="grow"></span>' : '') +
      '<button class="btn" data-close>Close</button><button class="btn" data-a4q>' + A.icon('quote', 18) + ' A4</button><button class="btn" data-print>' + A.icon('print') + ' Print</button>' +
      (open && left > 0 ? '<button class="btn" data-payl>Take a payment</button>' : '') + (open ? '<button class="btn primary" data-collect>' + A.icon('sell', 18) + ' Hand over</button>' : '') + '</div>', { wide: true });
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    m.querySelector('[data-print]').onclick = () => A.printReceipt(q, null, { quote: true });
    m.querySelector('[data-a4q]').onclick = () => A.showPaper(q, 'quote');
    const again = async () => { const n = await A.try('getQuote', { id: q.id }); if (A.state.view === 'quotes') await A.go('quotes'); if (n) showLayby(n); };
    const pl = m.querySelector('[data-payl]'); if (pl) pl.onclick = () => {
      let method = 'cash';
      const pm = A.modal('<div class="mh"><h2>Payment towards ' + A.esc(q.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
        '<p class="small muted" style="margin-top:0">' + A.money(left) + ' is left to pay.</p><label class="field"><span>Amount KSh</span><input id="lpamt" type="text" inputmode="decimal" autofocus></label>' + payForm('lp', method) +
        '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lpgo">Save payment</button></div>');
      A.$$('[data-close]', pm).forEach(b => b.onclick = () => again());
      wirePm(pm, 'lp', v => { method = v; });
      A.$('#lpgo').onclick = async () => { const r = await A.try('payLayby', { quoteId: q.id, amount: A.$('#lpamt').value, method, ref: A.$('#lpref').value }); if (r) { A.toast(r.number + ' saved. ' + A.money(r.leftCents) + ' left.', 'ok'); again(); } };
    };
    const co = m.querySelector('[data-collect]'); if (co) co.onclick = () => {
      let method = 'cash';
      const cm = A.modal('<div class="mh"><h2>Hand over ' + A.esc(q.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
        '<p>' + (left > 0 ? A.money(q.paid_cents) + ' is already paid. <b>' + A.money(left) + '</b> is paid now.' : 'Fully paid. The goods leave stock now and the sale is recorded.') + '</p>' + (left > 0 ? payForm('lc', method) : '') +
        '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="lcgo">' + A.icon('check', 18) + ' Hand over</button></div>');
      A.$$('[data-close]', cm).forEach(b => b.onclick = () => again());
      wirePm(cm, 'lc', v => { method = v; });
      A.$('#lcgo').onclick = async () => {
        const sale = await A.try('collectLayby', { quoteId: q.id, method: left > 0 ? method : undefined, ref: A.$('#lcref') ? A.$('#lcref').value : undefined });
        if (!sale) return;
        A.closeModal(); if (A.state.view === 'quotes') await A.go('quotes'); if (A.motion) A.motion.success();
        if (A.showSaleReceipt) A.showSaleReceipt(sale, true); else A.toast('Sale ' + sale.number + ' recorded.', 'ok');
      };
    };
    const cl = m.querySelector('[data-cancell]'); if (cl) cl.onclick = async () => {
      if (!await A.confirm('Cancel lay-by ' + q.number + '?', 'The goods go back on sale. ' + (q.paid_cents ? A.money(q.paid_cents) + ' paid stays on ' + (q.customer || 'the customer') + '\'s account: use it for another sale, or give it back from Customers.' : ''), 'Cancel lay-by')) return;
      if (await A.try('cancelQuote', { id: q.id })) { A.toast('Lay-by cancelled.', 'ok'); A.go('quotes'); }
    };
  }
  A.showQuote = function (q, fresh) {
    if (q.layby) return showLayby(q, fresh);
    const st = QSTATE[q.state] || QSTATE.open;
    const canSell = q.state === 'open' || q.state === 'expired';
    const m = A.modal('<div class="mh"><h2>' + (fresh ? '<span class="good">' + A.icon('check', 22) + '</span> ' : '') + 'Quotation ' + A.esc(q.number) + ' <span class="pill ' + st[0] + '">' + st[1] + '</span></h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      (q.state === 'expired' ? '<p class="small warn">The prices were held until ' + A.esc(A.dayText(q.valid_until)) + '. Selling it now uses today\'s prices.</p>' : '') +
      (q.state === 'sold' ? '<p class="small muted">Sold as ' + A.esc(q.sale_number || '') + '.</p>' : '') +
      A.receiptFrame(q, null, { quote: true }) +
      '<div class="row end" style="margin-top:14px">' + (canSell ? '<button class="btn danger" data-cancelq>Cancel quotation</button><span class="grow"></span>' : '') +
      '<button class="btn" data-close>Close</button><button class="btn" data-a4q>' + A.icon('quote', 18) + ' A4</button><button class="btn" data-print>' + A.icon('print') + ' Print</button>' +
      (canSell ? '<button class="btn primary" data-sellq>' + A.icon('sell', 18) + ' Sell this</button>' : '') + '</div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    m.querySelector('[data-print]').onclick = () => A.printReceipt(q, null, { quote: true });
    m.querySelector('[data-a4q]').onclick = () => A.showPaper(q, 'quote');
    const sq = m.querySelector('[data-sellq]'); if (sq) sq.onclick = () => A.sellFromQuote(q);
    const cq = m.querySelector('[data-cancelq]'); if (cq) cq.onclick = async () => {
      if (!await A.confirm('Cancel quotation ' + q.number + '?', 'Use this when the customer turned it down. It stays in the list as Cancelled.', 'Cancel quotation')) return;
      if (await A.try('cancelQuote', { id: q.id })) { A.toast('Quotation cancelled.', 'ok'); A.go('quotes'); }
    };
  };
})();
