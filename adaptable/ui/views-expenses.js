/* Expenses: ask to be paid, pay with the M-Pesa code, month totals, and the day sheet. */
(function () {
  const A = window.A;
  const HOW = { mpesa: 'M-Pesa', bank: 'Bank', till_cash: 'Cash from the drawer', cash: 'Other cash', cheque: 'Cheque' };
  const ST = { asked: ['info', 'Waiting to be paid'], paid: ['ok', 'Paid'], declined: ['', 'Declined'], cancelled: ['bad', 'Cancelled'] };
  const ex = { tab: 'paid', month: '', branch: '', category: '' };
  const KIND = { payment: 'Paid back', deposit: 'Deposit', refund: 'Deposit given back' };
  const monthNow = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  const todayLocal = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  function monthRange(m) {
    const [y, mo] = m.split('-').map(Number);
    return { from: new Date(y, mo - 1, 1).toISOString(), to: new Date(y, mo, 1).toISOString() };
  }
  const monthName = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' }); };
  const pct = (a, b) => { if (!b || !a) return '0%'; const p = Math.round(a / b * 100); return p < 1 ? '<1%' : p + '%'; };
  const cats = () => (A.state.settings.expenses && A.state.settings.expenses.categories) || ['Other'];
  const branchOpts = (sel, shared) => (shared ? '<option value="">All branches (shared cost)</option>' : '') +
    A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === sel ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('');
  const howText = e => e.method ? HOW[e.method] + (e.ref ? ' ' + e.ref : '') : '';

  /* Record a cost from another screen (a job's page), with the site filled in. */
  A.recordExpense = opts => recordModal(null, opts);
  A.views.expenses = async function (el) {
    const u = A.state.user, mgr = A.isManager(u);
    if (A.state.settings.expenses && A.state.settings.expenses.on === false) {
      el.innerHTML = '<div class="card"><h3>Expenses are switched off</h3><p class="muted">An owner or admin can switch them on in Settings &gt; Expenses.</p></div>';
      return;
    }
    if (!ex.month) ex.month = monthNow();
    if (!mgr) return mine(el);
    const waiting = await A.call('listExpenses', { status: 'asked' });
    el.innerHTML = '<div class="row" style="margin-bottom:14px"><p class="muted grow" style="margin:0">Every payment the business makes, with how it was paid and the M-Pesa code. A paid expense is never edited or deleted; a wrong one is cancelled with a reason.</p>' +
      '<button class="btn" id="x-ask">' + A.icon('plus') + ' Ask to pay</button><button class="btn primary" id="x-add">' + A.icon('cash') + ' Record an expense</button></div>' +
      '<div class="tabs" id="xtabs"><button data-t="paid">Paid</button><button data-t="asked">Waiting to be paid' + (waiting.length ? ' (' + waiting.length + ')' : '') + '</button><button data-t="month">Month totals</button></div><div id="xbody"></div>';
    A.$('#x-add').onclick = () => recordModal();
    A.$('#x-ask').onclick = () => askModal();
    A.$$('#xtabs button').forEach(b => { b.classList.toggle('on', b.dataset.t === ex.tab); b.onclick = () => { ex.tab = b.dataset.t; A.go('expenses'); }; });
    const body = A.$('#xbody');
    if (ex.tab === 'asked') return askedList(body, waiting);
    if (ex.tab === 'month') return monthTotals(body);
    return paidList(body);
  };

  /* Staff who are not managers: ask for a payment and follow what happened to it. */
  async function mine(el) {
    const list = await A.call('listExpenses', {});
    el.innerHTML = '<div class="row" style="margin-bottom:14px"><p class="muted grow" style="margin:0">Need money for lunch, transport or something for the shop? Ask here. A manager pays it and you can see when it is done.</p>' +
      '<button class="btn primary" id="x-ask">' + A.icon('plus') + ' Ask to pay</button></div>' +
      '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Asked</th><th>For</th><th>Paid to</th><th>Status</th><th class="num">Amount</th></tr>' +
      (list.map(e => '<tr><td>' + A.time(e.asked_at || e.at) + '</td><td>' + A.esc(e.category) + (e.note ? '<div class="small muted">' + A.esc(e.note) + '</div>' : '') + '</td><td>' + A.esc(e.payee || '') + '</td>' +
        '<td><span class="pill ' + ST[e.status][0] + '">' + ST[e.status][1] + '</span>' + (e.status === 'paid' ? '<div class="small muted">' + A.esc(howText(e)) + '</div>' : '') + (e.reason ? '<div class="small muted">' + A.esc(e.reason) + '</div>' : '') + '</td>' +
        '<td class="num">' + A.money(e.amount_cents) + '</td></tr>').join('') || '<tr><td colspan="5" class="empty">Nothing asked yet.</td></tr>') + '</table></div>';
    A.$('#x-ask').onclick = () => askModal();
  }

  function filters() {
    return '<div class="row wrap" style="margin:12px 0"><label class="field inline"><span>Month</span><input id="xm" type="month" value="' + ex.month + '"></label>' +
      '<label class="field inline"><span>Branch</span><select id="xb"><option value="">All</option>' + branchOpts(ex.branch) + '</select></label>' +
      '<label class="field inline"><span>Category</span><select id="xc"><option value="">All</option>' + cats().map(c => '<option' + (c === ex.category ? ' selected' : '') + '>' + A.esc(c) + '</option>').join('') + '</select></label>' +
      '<span class="grow"></span><button class="btn small ghost" id="xcsv">CSV</button>' + A.exportButtons('expenses') + '</div>';
  }
  function wireFilters(rows) {
    A.$('#xm').onchange = e => { ex.month = e.target.value || monthNow(); A.go('expenses'); };
    A.$('#xb').onchange = e => { ex.branch = e.target.value; A.go('expenses'); };
    A.$('#xc').onchange = e => { ex.category = e.target.value; A.go('expenses'); };
    A.wireExport(A.$('#xcsv').parentNode, () => A.monthOver(ex.month, ex.branch));
    A.$('#xcsv').onclick = () => {
      const k = c => (c / 100).toFixed(2);
      const head = ['Date', 'Number', 'Category', 'Amount KSh', 'Paid by', 'Code', 'Branch', 'Site or job', 'Paid to', 'Note', 'Status', 'Recorded by', 'Asked by', 'Reason'];
      const paid = rows.filter(e => e.status === 'paid');
      const out = rows.map(e => [e.at.slice(0, 10), e.number || '', e.category, k(e.amount_cents), e.method ? HOW[e.method] : '', e.ref || '', e.branch || 'All branches', e.site || '', e.payee || '', e.note || '', e.status, e.recorded_by || '', e.asked_by_name || '', e.reason || '']);
      out.push(['TOTAL PAID (cancelled not counted)', '', '', k(paid.reduce((t, e) => t + e.amount_cents, 0))]);
      A.download('expenses-' + ex.month + '.csv', A.csv([head].concat(out)));
    };
  }

  async function paidList(el) {
    const r = monthRange(ex.month);
    const rows = (await A.call('listExpenses', { from: r.from, to: r.to, branchId: ex.branch || undefined, category: ex.category || undefined, limit: 5000 })).filter(e => e.status === 'paid' || e.status === 'cancelled');
    const total = rows.filter(e => e.status === 'paid').reduce((t, e) => t + e.amount_cents, 0);
    const can = A.isApprover(A.state.user);
    el.innerHTML = filters() + '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Date</th><th>No.</th><th>Category</th><th>Paid to / note</th><th>Branch / site</th><th>How</th><th class="num">Amount</th><th></th></tr>' +
      (rows.map(e => '<tr class="' + (e.status === 'cancelled' ? 'struck' : '') + '"><td class="nowrap">' + A.date(e.at) + '</td><td class="small nowrap">' + A.esc(e.number || '') + '</td><td>' + A.esc(e.category) + '</td>' +
        '<td>' + A.esc(e.payee || '') + (e.note ? '<div class="small muted">' + A.esc(e.note) + '</div>' : '') + (e.status === 'cancelled' ? '<div class="small bad">Cancelled: ' + A.esc(e.reason || '') + '</div>' : '') + '</td>' +
        '<td>' + A.esc(e.branch || 'All branches') + (e.site ? '<div class="small muted">' + A.esc(e.site) + '</div>' : '') + '</td><td class="small">' + A.esc(howText(e)) + '</td>' +
        '<td class="num">' + A.money(e.amount_cents) + '</td><td class="right">' + (can && e.status === 'paid' ? '<button class="btn ghost small" data-xcancel="' + e.id + '">Cancel</button>' : '') + '</td></tr>').join('') ||
        '<tr><td colspan="8" class="empty">No expenses in this month.</td></tr>') +
      (rows.length ? '<tr><td colspan="6"><b>Total paid</b></td><td class="num"><b>' + A.money(total) + '</b></td><td></td></tr>' : '') + '</table></div>';
    wireFilters(rows);
    A.$$('[data-xcancel]').forEach(b => b.onclick = () => {
      const e = rows.find(x => x.id === b.dataset.xcancel);
      const m = A.modal('<div class="mh"><h2>Cancel ' + A.esc(e.number || 'expense') + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
        '<p class="muted">' + A.esc(e.category) + ', ' + A.money(e.amount_cents) + '. It stays in the list, crossed out, and stops counting in profit. Nothing is deleted.</p>' +
        '<label class="field"><span>Why is it being cancelled?</span><input id="xr" type="text" placeholder="e.g. typed twice"></label>' +
        '<div class="row end"><button class="btn" data-close>Keep it</button><button class="btn primary" id="xgo">Cancel expense</button></div>');
      A.$$('[data-close]', m).forEach(x => x.onclick = A.closeModal);
      A.$('#xgo').onclick = async () => { if (await A.try('cancelExpense', { id: e.id, reason: A.$('#xr').value }) !== null) { A.closeModal(); A.toast('Cancelled.', 'ok'); A.go('expenses'); } };
    });
  }

  function askedList(el, list) {
    const can = A.isApprover(A.state.user);
    el.innerHTML = '<div class="card" style="padding:6px 8px;margin-top:12px"><table class="t"><tr><th>Asked</th><th>By</th><th>For</th><th>Paid to / note</th><th>Branch</th><th class="num">Amount</th><th></th></tr>' +
      (list.map(e => '<tr><td>' + A.time(e.asked_at) + '</td><td>' + A.esc(e.asked_by_name || '') + '</td><td>' + A.esc(e.category) + '</td><td>' + A.esc(e.payee || '') + (e.note ? '<div class="small muted">' + A.esc(e.note) + '</div>' : '') + '</td>' +
        '<td>' + A.esc(e.branch || 'All branches') + (e.site ? '<div class="small muted">' + A.esc(e.site) + '</div>' : '') + '</td><td class="num">' + A.money(e.amount_cents) + '</td>' +
        '<td class="right"><button class="btn small primary" data-xpay="' + e.id + '">Pay</button>' + (can ? ' <button class="btn ghost small" data-xdecline="' + e.id + '">Decline</button>' : '') + '</td></tr>').join('') ||
        '<tr><td colspan="7" class="empty">Nothing is waiting.</td></tr>') + '</table></div>';
    A.$$('[data-xpay]').forEach(b => b.onclick = () => recordModal(list.find(x => x.id === b.dataset.xpay)));
    A.$$('[data-xdecline]').forEach(b => b.onclick = async () => {
      if (await A.confirm('Decline this payment?', 'The person who asked will see it was declined.', 'Decline') && await A.try('declineExpense', { id: b.dataset.xdecline }) !== null) A.go('expenses');
    });
  }

  async function monthTotals(el) {
    const r = monthRange(ex.month);
    const t = await A.call('expenseSummary', { from: r.from, to: r.to, branchId: ex.branch || undefined, category: ex.category || undefined });
    const rows = await A.call('listExpenses', { from: r.from, to: r.to, branchId: ex.branch || undefined, category: ex.category || undefined, limit: 5000 });
    const block = (title, list, name) => '<div class="card"><h3>' + title + '</h3><table class="t">' +
      (list.map(x => '<tr><td>' + A.esc(name(x.k)) + ' <span class="small muted">(' + x.n + ')</span></td><td class="num">' + A.money(x.cents) + '</td><td class="num small muted">' + pct(x.cents, t.totalCents) + '</td></tr>').join('') || '<tr><td class="empty">Nothing.</td></tr>') + '</table></div>';
    const kpi = (l, v, cls) => '<div class="kpi pop"><div class="l">' + l + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>';
    el.innerHTML = filters() + '<div class="kpis">' + kpi('Paid in ' + A.esc(monthName(ex.month)), A.money(t.totalCents)) + kpi('Payments', t.count) + kpi('Waiting to be paid (all months)', A.money(t.asked.cents), t.asked.n ? 'warn' : '') + '</div>' +
      '<div class="cols-2" style="margin-top:14px">' + block('By category', t.byCategory, k => k) + block('By branch', t.byBranch, k => k || 'All branches (shared)') +
      block('By how it was paid', t.byMethod, k => k ? HOW[k] : 'Not recorded') + block('By site or job', t.bySite, k => k || 'No site') + '</div>';
    wireFilters(rows);
  }

  /* Record a payment, or pay one that someone asked for. */
  function recordModal(asked, opts) {
    const o = opts || {};
    const sites = [];
    const m = A.modal('<div class="mh"><h2>' + (asked ? 'Pay ' + A.esc(asked.number || '') : 'Record an expense') + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      (asked ? '<p class="muted">' + A.esc(asked.asked_by_name || '') + ' asked for ' + A.esc(asked.category) + (asked.payee ? ', to ' + A.esc(asked.payee) : '') + (asked.note ? ': ' + A.esc(asked.note) : '') + '</p>' : '') +
      '<div class="cols-2"><label class="field"><span>Category</span><select id="xcat"' + (asked ? ' disabled' : '') + '>' + cats().concat(asked && cats().indexOf(asked.category) < 0 ? [asked.category] : []).map(c => '<option' + ((asked && c === asked.category) || (!asked && o.category && c === o.category) ? ' selected' : '') + '>' + A.esc(c) + '</option>').join('') + '</select></label>' +
      '<label class="field"><span>Amount KSh</span><input id="xamt" inputmode="decimal" value="' + (asked ? asked.amount_cents / 100 : '') + '"></label></div>' +
      '<div class="field pay"><span>How was it paid?</span><div class="seg" id="xhow">' + Object.keys(HOW).map((k, i) => '<button data-h="' + k + '"' + (i === 0 ? ' class="on"' : '') + '>' + HOW[k] + '</button>').join('') + '</div></div>' +
      '<div class="cols-2"><label class="field" data-ref><span>M-Pesa or bank code</span><input id="xref" type="text" placeholder="e.g. UGAREB5B8K" autocapitalize="characters"></label>' +
      '<label class="field" data-date' + (asked ? ' style="display:none"' : '') + '><span>Date paid</span><input id="xdate" type="date" value="' + todayLocal() + '" max="' + todayLocal() + '"></label></div>' +
      '<div class="cols-2"><label class="field"><span>Branch</span><select id="xbr">' + branchOpts(asked ? asked.branch_id : A.branchId(), true) + '</select></label>' +
      (asked ? '' : '<label class="field"><span>Paid to (optional)</span><input id="xpayee" type="text" placeholder="Name or till number"></label>') + '</div>' +
      (asked ? '' : '<div class="cols-2"><label class="field"><span>Site or job (optional)</span><input id="xsite" type="text" list="xsites" placeholder="e.g. Mwihoko" value="' + A.esc(o.site || '') + '"></label><label class="field"><span>Note (optional)</span><input id="xnote" type="text"></label></div><datalist id="xsites"></datalist>') +
      '<p class="small muted" id="xdrawer" style="display:none">Cash from the drawer is taken now, at this computer\'s branch, and comes off the open shift\'s expected cash so the Z report still balances.</p>' +
      '<div class="row end" style="margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="xsave">' + (asked ? 'Mark as paid' : 'Save expense') + '</button></div>');
    A.$$('[data-close]', m).forEach(x => x.onclick = A.closeModal);
    let how = 'mpesa';
    A.$$('#xhow button', m).forEach(b => b.onclick = () => {
      how = b.dataset.h;
      A.$$('#xhow button', m).forEach(x => x.classList.toggle('on', x === b));
      const drawer = how === 'till_cash', needsRef = how === 'mpesa' || how === 'bank' || how === 'cheque';
      m.querySelector('[data-ref]').style.display = needsRef ? '' : 'none';
      if (!asked) m.querySelector('[data-date]').style.display = drawer ? 'none' : '';
      A.$('#xdrawer', m).style.display = drawer ? '' : 'none';
      if (drawer) A.$('#xbr', m).value = A.branchId();
    });
    // Sites used before, so "Mwihoko" is typed the same way every time.
    // Open jobs come first: typing a job's name links the cost to that job.
    if (!asked) Promise.all([A.call('listJobs', { status: 'open' }).catch(() => []), A.call('expenseSummary', {})]).then(([jobs, t]) => { jobs.forEach(j => sites.push(j.name)); t.bySite.forEach(x => { if (x.k && sites.indexOf(x.k) < 0) sites.push(x.k); }); const dl = A.$('#xsites', m); if (dl) dl.innerHTML = sites.map(x => '<option value="' + A.esc(x) + '">').join(''); }).catch(() => {});
    A.$('#xsave', m).onclick = async () => {
      const ref = how === 'mpesa' || how === 'bank' || how === 'cheque' ? A.$('#xref', m).value : '';
      const r = asked
        ? await A.try('payExpense', { id: asked.id, amount: A.$('#xamt', m).value, method: how, ref, branchId: A.$('#xbr', m).value || null })
        : await A.try('addExpense', { category: A.$('#xcat', m).value, amount: A.$('#xamt', m).value, method: how, ref, date: A.$('#xdate', m).value, branchId: A.$('#xbr', m).value || null,
          payee: A.$('#xpayee', m).value, site: A.$('#xsite', m).value, note: A.$('#xnote', m).value });
      if (r === null) return;
      A.closeModal(); A.toast(asked ? 'Paid.' : 'Expense saved.', 'ok'); refreshWaiting(); if (o.after) o.after(); else A.go('expenses');
    };
  }

  function askModal() {
    const m = A.modal('<div class="mh"><h2>Ask to pay</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      '<p class="muted">Nothing is paid or counted until a manager pays it.</p>' +
      '<div class="cols-2"><label class="field"><span>What for</span><select id="acat">' + cats().map(c => '<option>' + A.esc(c) + '</option>').join('') + '</select></label>' +
      '<label class="field"><span>Amount KSh</span><input id="aamt" inputmode="decimal"></label></div>' +
      '<div class="cols-2"><label class="field"><span>Pay to</span><input id="apayee" type="text" placeholder="Name, phone, till or paybill number"></label>' +
      '<label class="field"><span>Branch</span><select id="abr">' + branchOpts(A.branchId(), true) + '</select></label></div>' +
      '<div class="cols-2"><label class="field"><span>Site or job (optional)</span><input id="asite" type="text"></label><label class="field"><span>Details (optional)</span><input id="anote" type="text" placeholder="e.g. lunch Sat, Mon, Tue"></label></div>' +
      '<div class="row end" style="margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ago">Send</button></div>');
    A.$$('[data-close]', m).forEach(x => x.onclick = A.closeModal);
    A.$('#ago', m).onclick = async () => {
      const r = await A.try('askExpense', { category: A.$('#acat', m).value, amount: A.$('#aamt', m).value, payee: A.$('#apayee', m).value, branchId: A.$('#abr', m).value || null, site: A.$('#asite', m).value, note: A.$('#anote', m).value });
      if (r === null) return;
      A.closeModal(); A.toast('Sent. A manager will pay it.', 'ok'); refreshWaiting(); A.go('expenses');
    };
  }

  /* The little number on Expenses in the menu: payments people are waiting for. */
  async function refreshWaiting() {
    if (!A.isManager(A.state.user)) return;
    let n = 0; try { n = await A.call('expensesWaiting'); } catch (e) { return; }
    A.$$('[data-xbadge]').forEach(b => { b.textContent = n; b.classList.toggle('hidden', !n); });
  }
  A.refreshExpenseBadge = refreshWaiting;

  /* ================= DAY SHEET (in Reports) ================= */
  const ds = { date: '' };
  const NAME = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'Credit' };
  A.daySheet = async function (el) {
    if (!ds.date) ds.date = todayLocal();
    const d = await A.try('daySheet', { date: ds.date });
    if (!d || !el.isConnected) return;
    const co = A.state.settings.company.name;
    const n = c => (c / 100).toLocaleString('en-KE', { maximumFractionDigits: 2 });
    // The same day as plain text, ready to paste into WhatsApp.
    const txt = ['*' + co + ' day sheet, ' + A.dayText(d.date) + '*'];
    d.branches.forEach(b => {
      txt.push('');
      if (!b.sales) txt.push('*' + b.branch + '*: NO SALES');
      else { txt.push('*' + b.branch + '*'); txt.push('Sales: ' + b.sales + ', total ' + n(b.totalCents)); }
      if (!b.sales && !b.paidBack.length && !b.expenses.length && !b.refundsCents && !b.shifts.length) return;
      const parts = Object.keys(NAME).filter(k => b.byMethod[k]).map(k => NAME[k] + ' ' + n(b.byMethod[k]));
      if (parts.length) txt.push(parts.join(' | '));
      b.credit.forEach(c => txt.push('Unpaid: ' + c.who + ' ' + n(c.cents)));
      b.paidBack.forEach(p => txt.push(KIND[p.kind || 'payment'] + ': ' + p.who + ' ' + n(p.cents) + ' (' + NAME[p.method] + ')'));
      if (b.refundsCents) txt.push('Refunds: ' + n(b.refundsCents));
      b.expenses.forEach(e => txt.push('Expense: ' + e.category + (e.payee ? ' (' + e.payee + ')' : '') + ' ' + n(e.amount_cents) + (e.method ? ', ' + HOW[e.method] + (e.ref ? ' ' + e.ref : '') : '')));
      b.shifts.forEach(z => txt.push('Shift ' + z.number + ': counted ' + n(z.countedCents) + (z.varianceCents ? ', ' + (z.varianceCents > 0 ? 'over ' : 'short ') + n(Math.abs(z.varianceCents)) : ', exact')));
      if (b.split && b.split.takenCents) txt.push('Goods (restock): ' + n(b.split.goodsCents) + ' | Profit: ' + n(b.split.profitCents) + (b.split.vatCents ? ' | VAT: ' + n(b.split.vatCents) : ''));
      if (b.cashToBankCents || b.sales) txt.push('Cash to bank: ' + n(b.cashToBankCents));
    });
    if (d.shared.length) { txt.push(''); txt.push('*All branches*'); d.shared.forEach(e => txt.push('Expense: ' + e.category + (e.payee ? ' (' + e.payee + ')' : '') + ' ' + n(e.amount_cents) + (e.method ? ', ' + HOW[e.method] + (e.ref ? ' ' + e.ref : '') : ''))); }
    const text = txt.join('\n');
    const row = (l, v, cls) => '<tr><td>' + l + '</td><td class="num ' + (cls || '') + '">' + v + '</td></tr>';
    el.innerHTML = '<div class="row wrap" style="margin:12px 0"><label class="field inline"><span>Day</span><input id="dsd" type="date" value="' + d.date + '" max="' + todayLocal() + '"></label><span class="grow"></span>' +
      A.exportButtons('daySheet') + '<button class="btn primary" id="dscopy">' + A.icon('check', 18) + ' Copy for WhatsApp</button></div>' +
      '<div class="cols-2">' + d.branches.map(b => '<div class="card"><h3>' + A.esc(b.branch) + (b.sales ? '' : ' <span class="pill">No sales</span>') + '</h3><table class="t">' +
        row('Sales (' + b.sales + ')', A.money(b.totalCents), 'b') + Object.keys(NAME).filter(k => b.byMethod[k]).map(k => row('&nbsp;&nbsp;' + NAME[k], A.money(b.byMethod[k]))).join('') +
        b.credit.map(c => row('Unpaid: ' + A.esc(c.who), A.money(c.cents), 'warn')).join('') +
        b.paidBack.map(p => row(KIND[p.kind || 'payment'] + ': ' + A.esc(p.who) + ' (' + NAME[p.method] + ')', A.money(p.cents))).join('') +
        (b.refundsCents ? row('Refunds', '-' + A.money(b.refundsCents)) : '') +
        b.expenses.map(e => row('Expense: ' + A.esc(e.category) + (e.method ? ' <span class="small muted">' + A.esc(HOW[e.method] + (e.ref ? ' ' + e.ref : '')) + '</span>' : ''), '-' + A.money(e.amount_cents))).join('') +
        b.shifts.map(z => row('Shift ' + A.esc(z.number) + ' counted', A.money(z.countedCents) + (z.varianceCents ? ' <span class="' + (z.varianceCents < 0 ? 'bad' : 'warn') + '">(' + (z.varianceCents > 0 ? '+' : '') + A.money(z.varianceCents) + ')</span>' : ''))).join('') +
        row('<b>Cash to take to the bank</b>', '<b>' + A.money(b.cashToBankCents) + '</b>') + '</table>' +
        (b.split && b.split.takenCents ? '<div class="eyebrow" style="margin:14px 0 6px">Today\'s takings, split</div><table class="t">' +
          row('Money for the goods sold <span class="small muted">(their buying price: set aside to restock)</span>', A.money(b.split.goodsCents)) +
          (b.split.vatCents ? row('VAT in the prices <span class="small muted">(for KRA)</span>', A.money(b.split.vatCents)) : '') +
          row('<b>Profit</b> <span class="small muted">(before expenses)</span>', '<b class="' + (b.split.profitCents < 0 ? 'bad' : 'good') + '">' + A.money(b.split.profitCents) + '</b>') + '</table>' : '') +
        '</div>').join('') +
        (d.shared.length ? '<div class="card"><h3>All branches</h3><table class="t">' + d.shared.map(e => row('Expense: ' + A.esc(e.category), '-' + A.money(e.amount_cents))).join('') + '</table></div>' : '') + '</div>' +
      '<p class="small muted">Cash to take to the bank = cash sales + debts paid in cash − cash refunds − cash paid out of the drawer. The float is not included.</p>' +
      '<textarea id="dstext" readonly rows="8" style="width:100%;margin-top:8px;font-family:inherit" class="small">' + A.esc(text) + '</textarea>';
    A.$('#dsd').onchange = e => { ds.date = e.target.value || todayLocal(); A.daySheet(el); };
    A.wireExport(el, () => ({ date: d.date, branchId: '' }));
    A.$('#dscopy').onclick = async () => {
      const ta = A.$('#dstext');
      try { await navigator.clipboard.writeText(text); } catch (e) { ta.select(); document.execCommand('copy'); }
      A.toast('Copied. Paste it into WhatsApp.', 'ok');
    };
  };
})();
