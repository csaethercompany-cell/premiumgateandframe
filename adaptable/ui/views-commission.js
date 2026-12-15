/* Commission: who brought which sale, what is owed to each agent, paying it with the M-Pesa code,
 * and each member of staff's own selling for the month. */
(function () {
  const A = window.A;
  const HOW = [['mpesa', 'M-Pesa'], ['till_cash', 'Cash from the drawer'], ['cash', 'Other cash'], ['bank', 'Bank'], ['cheque', 'Cheque']];
  const ST = { owed: ['info', 'Owed'], paid: ['ok', 'Paid'], cancelled: ['', 'Cancelled'] };
  const cm = { tab: 'owed', month: '', branch: '' };
  const monthNow = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  function monthRange(m) { const [y, mo] = m.split('-').map(Number); return { from: new Date(y, mo - 1, 1).toISOString(), to: new Date(y, mo, 1).toISOString() }; }
  const monthName = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' }); };
  const close = m => A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);

  A.views.commission = async function (el) {
    if (!cm.month) cm.month = monthNow();
    const r = monthRange(cm.month);
    const rep = await A.call('commissionReport', { from: r.from, to: r.to, branchId: cm.branch || undefined });
    el.innerHTML = '<div class="row" style="margin-bottom:14px"><p class="muted grow" style="margin:0">Commission is written down on the sale (on the till, press Commission). It is owed until you pay it here with the M-Pesa code; paying records one expense, so profit counts it once.</p>' +
      A.exportButtons('commission') + '<button class="btn" id="cm-agent">' + A.icon('plus') + ' New agent</button></div>' +
      '<div class="kpis"><div class="kpi pop"><div class="l">Owed now</div><div class="v ' + (rep.owedAll.cents ? 'warn' : '') + '">' + A.money(rep.owedAll.cents) + '</div><div class="small muted">' + rep.owedAll.count + ' sale' + (rep.owedAll.count === 1 ? '' : 's') + '</div></div>' +
      '<div class="kpi pop"><div class="l">Earned in ' + A.esc(monthName(cm.month)) + '</div><div class="v">' + A.money(rep.totals.earnedCents) + '</div></div>' +
      '<div class="kpi pop"><div class="l">Of that, paid</div><div class="v good">' + A.money(rep.totals.paidCents) + '</div></div></div>' +
      (rep.paidOnVoided.length ? '<div class="card" style="margin-top:14px;border-left:4px solid var(--bad)"><b>Paid on sales that were voided later</b><p class="small muted" style="margin:4px 0 8px">The sale is cancelled but the commission was already paid. Recover it from the agent or record why it stays.</p>' +
        rep.paidOnVoided.map(c => '<div class="small">' + A.esc(c.agent) + ' · ' + A.money(c.amount_cents) + ' on ' + A.esc(c.sale_number) + ' · paid ' + A.esc(c.expense_number || '') + '</div>').join('') + '</div>' : '') +
      '<div class="tabs" id="cmtabs" style="margin-top:16px"><button data-t="owed">Owed</button><button data-t="month">Month</button><button data-t="staff">Sales by staff</button><button data-t="agents">Agents</button></div><div id="cmbody"></div>';
    A.$('#cm-agent').onclick = () => agentForm(null);
    A.wireExport(el, () => A.monthOver(cm.month, cm.branch));
    A.$$('#cmtabs button').forEach(b => { b.classList.toggle('on', b.dataset.t === cm.tab); b.onclick = () => { cm.tab = b.dataset.t; A.go('commission'); }; });
    const body = A.$('#cmbody');
    if (cm.tab === 'month') return month(body, rep);
    if (cm.tab === 'staff') return staff(body, rep);
    if (cm.tab === 'agents') return agents(body);
    return owed(body);
  };

  function filters(withMonth) {
    return '<div class="row wrap" style="margin:12px 0">' + (withMonth ? '<label class="field inline"><span>Month</span><input id="cmm" type="month" value="' + cm.month + '"></label>' : '') +
      '<label class="field inline"><span>Branch</span><select id="cmb"><option value="">All</option>' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === cm.branch ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label><span class="grow"></span><span id="cmx"></span></div>';
  }
  function wire() {
    const m = A.$('#cmm'); if (m) m.onchange = e => { cm.month = e.target.value || monthNow(); A.go('commission'); };
    A.$('#cmb').onchange = e => { cm.branch = e.target.value; A.go('commission'); };
  }

  /* Owed, grouped by agent: tick what is being paid now, then Pay. */
  async function owed(el) {
    const rows = await A.call('listCommissions', { status: 'owed', branchId: cm.branch || undefined, limit: 5000 });
    const by = {};
    rows.forEach(c => { (by[c.agent_id] = by[c.agent_id] || { id: c.agent_id, name: c.agent, phone: c.agent_phone, rows: [] }).rows.push(c); });
    const groups = Object.keys(by).map(k => by[k]).sort((a, b) => a.name.localeCompare(b.name));
    el.innerHTML = filters(false) + (groups.length ? groups.map(g => {
      const total = g.rows.reduce((t, c) => t + c.amount_cents, 0);
      return '<div class="card" style="margin-bottom:12px;padding:10px 12px"><div class="row"><h3 class="grow" style="margin:0">' + A.esc(g.name) + ' <span class="small muted">' + A.esc(g.phone || '') + '</span></h3><b>' + A.money(total) + '</b>' +
        '<button class="btn primary small" data-pay="' + g.id + '">' + A.icon('cash', 16) + ' Pay</button></div>' +
        '<table class="t" style="margin-top:6px"><tr><th></th><th>Sale</th><th>Date</th><th>Customer</th><th class="num">Sale total</th><th class="num">Commission</th><th></th></tr>' +
        g.rows.map(c => '<tr><td><input type="checkbox" data-tick="' + g.id + '" value="' + c.id + '" data-amt="' + c.amount_cents + '" checked></td><td><a href="#" data-sale="' + c.sale_id + '">' + A.esc(c.sale_number) + '</a>' + (c.returns ? ' <span class="pill low">Items returned</span>' : '') + '</td>' +
          '<td class="small">' + A.date(c.sale_at) + '</td><td>' + A.esc(c.customer || '') + '</td><td class="num">' + A.money(c.sale_total_cents) + '</td><td class="num">' + A.money(c.amount_cents) + (c.reason ? '<div class="small muted">' + A.esc(c.reason) + '</div>' : '') + '</td>' +
          '<td class="num"><button class="btn small ghost" data-fix="' + c.id + '">Change</button></td></tr>').join('') + '</table></div>';
    }).join('') : '<div class="card"><div class="empty">' + A.icon('percent', 36) + '<p>Nothing owed. On the till, press Commission to write it down on a sale.</p></div></div>');
    wire();
    A.$$('[data-sale]', el).forEach(a => a.onclick = async e => { e.preventDefault(); const s = await A.try('getSale', { id: a.dataset.sale }); if (s) A.showReceipt(s, false); });
    A.$$('[data-fix]', el).forEach(b => b.onclick = () => fixForm(rows.find(c => c.id === b.dataset.fix)));
    A.$$('[data-pay]', el).forEach(b => b.onclick = () => {
      const g = by[b.dataset.pay];
      const ticked = A.$$('[data-tick="' + g.id + '"]', el).filter(x => x.checked).map(x => g.rows.find(c => c.id === x.value));
      if (!ticked.length) { A.toast('Tick the commission to pay.', 'err'); return; }
      payForm(g, ticked);
    });
  }

  function payForm(g, ticked) {
    const total = ticked.reduce((t, c) => t + c.amount_cents, 0);
    const branch = ticked.every(c => c.branch_id === ticked[0].branch_id) ? ticked[0].branch_id : A.branchId();
    const m = A.modal('<div class="mh"><h2>Pay ' + A.esc(g.name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="kpi pop" style="margin-bottom:12px"><div class="l">' + ticked.length + ' sale' + (ticked.length === 1 ? '' : 's') + ': ' + A.esc(ticked.map(c => c.sale_number).join(', ')) + '</div><div class="v">' + A.money(total) + '</div></div>' +
      '<div class="cols-2"><label class="field"><span>Paid by</span><select id="cp-how">' + HOW.map(h => '<option value="' + h[0] + '">' + h[1] + '</option>').join('') + '</select></label>' +
      '<label class="field"><span>M-Pesa or bank code</span><input id="cp-ref" type="text" placeholder="e.g. ULAKI66E66" autofocus></label></div>' +
      '<label class="field"><span>Branch that pays</span><select id="cp-br"><option value="">All branches (shared cost)</option>' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === branch ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>' +
      '<p class="small muted">' + A.esc(g.phone ? 'Send to ' + g.phone + '. ' : '') + 'This records one expense under Commission. It can be cancelled later with a reason, and the commission is then owed again.</p>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cp-go">' + A.icon('check', 18) + ' Paid ' + A.money(total) + '</button></div>');
    close(m);
    A.$('#cp-go').onclick = async () => {
      const how = A.$('#cp-how').value, ref = A.$('#cp-ref').value.trim();
      if ((how === 'mpesa' || how === 'bank') && !ref && !await A.confirm('No code typed', 'Without the M-Pesa or bank code it is harder to match this payment later. Pay anyway?', 'Pay without a code')) return;
      const r = await A.try('payCommission', { agentId: g.id, ids: ticked.map(c => c.id), method: how, ref, branchId: A.$('#cp-br').value || null, expectCents: total });
      if (!r) return;
      A.closeModal(); A.toast('Paid ' + A.money(r.totalCents) + ' to ' + g.name + ' (' + r.expenseNumber + ').', 'ok');
      if (A.motion) A.motion.success();
      A.go('commission');
    };
  }

  function fixForm(c) {
    const m = A.modal('<div class="mh"><h2>Commission on ' + A.esc(c.sale_number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small">' + A.esc(c.agent) + ', owed ' + A.money(c.amount_cents) + '. Sale total ' + A.money(c.sale_total_cents) + '.</p>' +
      '<div class="cols-2"><label class="field"><span>New amount KSh</span><input id="cf-amt" type="text" inputmode="decimal" value="' + (c.amount_cents / 100) + '"></label>' +
      '<label class="field"><span>Why?</span><input id="cf-why" type="text" placeholder="e.g. Agreed 1,400 not 1,850"></label></div>' +
      '<div class="row end"><button class="btn danger" id="cf-cancel">Cancel this commission</button><span class="grow"></span><button class="btn" data-close>Close</button><button class="btn primary" id="cf-save">Save</button></div>');
    close(m);
    A.$('#cf-save').onclick = async () => { if (await A.try('changeCommission', { id: c.id, amount: A.$('#cf-amt').value, reason: A.$('#cf-why').value })) { A.closeModal(); A.toast('Changed.', 'ok'); A.go('commission'); } };
    A.$('#cf-cancel').onclick = async () => { if (await A.try('changeCommission', { id: c.id, cancel: true, reason: A.$('#cf-why').value })) { A.closeModal(); A.toast('Cancelled.', 'ok'); A.go('commission'); } };
  }

  /* The month by agent, and every commission line, with a download for the accountant. */
  async function month(el, rep) {
    const r = monthRange(cm.month);
    const rows = await A.call('listCommissions', { from: r.from, to: r.to, branchId: cm.branch || undefined, limit: 5000 });
    el.innerHTML = filters(true) + '<div class="card" style="padding:6px 8px;margin-bottom:12px"><table class="t"><tr><th>Agent</th><th class="num">Rate</th><th class="num">Sales</th><th class="num">Sales value</th><th class="num">Earned</th><th class="num">Paid</th><th class="num">Owed</th></tr>' +
      (rep.agents.map(a => '<tr><td><b>' + A.esc(a.name) + '</b> <span class="small muted">' + A.esc(a.phone) + '</span></td><td class="num">' + (a.rate ? a.rate + '%' : '') + '</td><td class="num">' + a.sales + '</td><td class="num">' + A.money(a.salesCents) + '</td>' +
        '<td class="num">' + A.money(a.earnedCents) + '</td><td class="num good">' + A.money(a.paidCents) + '</td><td class="num ' + (a.owedCents ? 'warn' : '') + '">' + A.money(a.owedCents) + '</td></tr>').join('') ||
        '<tr><td colspan="7" class="empty">No commission on sales in ' + A.esc(monthName(cm.month)) + '.</td></tr>') +
      (rep.agents.length ? '<tr><th>Total</th><th></th><th></th><th></th><th class="num">' + A.money(rep.totals.earnedCents) + '</th><th class="num">' + A.money(rep.totals.paidCents) + '</th><th class="num">' + A.money(rep.totals.owedCents) + '</th></tr>' : '') + '</table></div>' +
      '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Sale</th><th>Date</th><th>Agent</th><th>Status</th><th class="num">Commission</th></tr>' +
      (rows.map(c => '<tr><td>' + A.esc(c.sale_number) + (c.sale_status === 'voided' ? ' <span class="pill out">Voided</span>' : '') + '</td><td class="small">' + A.date(c.sale_at) + '</td><td>' + A.esc(c.agent) + '</td>' +
        '<td><span class="pill ' + ST[c.status][0] + '">' + ST[c.status][1] + '</span>' + (c.status === 'paid' ? ' <span class="small muted">' + A.esc((c.expense_number || '') + (c.paid_ref ? ' ' + c.paid_ref : '')) + '</span>' : '') + (c.reason ? '<div class="small muted">' + A.esc(c.reason) + '</div>' : '') + '</td>' +
        '<td class="num">' + A.money(c.amount_cents) + '</td></tr>').join('') || '<tr><td colspan="5" class="empty">Nothing this month.</td></tr>') + '</table></div>';
    wire();
    A.$('#cmx').innerHTML = '<button class="btn" id="cm-csv">' + A.icon('down', 18) + ' Download for the accountant</button>';
    A.$('#cm-csv').onclick = () => {
      const k = c => (c / 100).toFixed(2);
      const out = rows.map(c => [c.sale_at.slice(0, 10), c.sale_number, c.branch, c.customer || '', k(c.sale_total_cents), c.agent, c.agent_phone || '', k(c.amount_cents), c.status, c.expense_number || '', c.paid_ref || '', c.reason || '']);
      const counted = rows.filter(c => c.status !== 'cancelled');
      out.push(['TOTAL (cancelled not counted)', '', '', '', '', '', '', k(counted.reduce((t, c) => t + c.amount_cents, 0))]);
      A.download('commission-' + cm.month + '.csv', A.csv([['Sale date', 'Sale', 'Branch', 'Customer', 'Sale total KSh', 'Agent', 'Phone', 'Commission KSh', 'Status', 'Paid on expense', 'Code', 'Note']].concat(out)));
    };
  }

  /* Each person's own selling for the month: sales less returns, and profit at real buying prices. */
  function staff(el, rep) {
    const t = rep.staff.reduce((a, x) => ({ total: a.total + x.totalCents, net: a.net + x.netCents, profit: a.profit + (x.profitCents || 0), sales: a.sales + x.sales }), { total: 0, net: 0, profit: 0, sales: 0 });
    const vat = A.state.settings.tax.vatRegistered;
    el.innerHTML = filters(true) + '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Staff</th><th class="num">Sales</th><th class="num">Returns</th><th class="num">Sold, less returns</th>' + (vat ? '<th class="num">Before VAT</th>' : '') + '<th class="num">Profit</th><th class="num">Share</th></tr>' +
      (rep.staff.map(x => '<tr><td><b>' + A.esc(x.name) + '</b></td><td class="num">' + x.sales + '</td><td class="num">' + (x.returnsCents ? '-' + A.money(x.returnsCents) : '') + '</td><td class="num">' + A.money(x.totalCents) + '</td>' +
        (vat ? '<td class="num">' + A.money(x.netCents) + '</td>' : '') + '<td class="num">' + A.money(x.profitCents || 0) + '</td><td class="num">' + (t.total ? Math.round(x.totalCents / t.total * 100) + '%' : '') + '</td></tr>').join('') ||
        '<tr><td colspan="7" class="empty">No sales in ' + A.esc(monthName(cm.month)) + '.</td></tr>') +
      (rep.staff.length ? '<tr><th>Total</th><th class="num">' + t.sales + '</th><th></th><th class="num">' + A.money(t.total) + '</th>' + (vat ? '<th class="num">' + A.money(t.net) + '</th>' : '') + '<th class="num">' + A.money(t.profit) + '</th><th></th></tr>' : '') + '</table>' +
      '<p class="small muted" style="margin:8px 4px">The total equals Sales in Reports for the same month and branch. Returns count against whoever made the sale, on the day of the return.</p></div>';
    wire();
  }

  async function agents(el) {
    const list = await A.call('listAgents', { includeInactive: true });
    el.innerHTML = '<div class="card" style="padding:6px 8px;margin-top:12px"><table class="t"><tr><th>Agent</th><th>Phone</th><th class="num">Rate</th><th>Staff</th><th class="num">Owed</th><th></th></tr>' +
      (list.map(a => '<tr><td><b>' + A.esc(a.name) + '</b>' + (a.active ? '' : ' <span class="pill">Off</span>') + (a.note ? '<div class="small muted">' + A.esc(a.note) + '</div>' : '') + '</td><td>' + A.esc(a.phone) + '</td><td class="num">' + (a.rate ? a.rate + '%' : '<span class="muted">Typed each time</span>') + '</td>' +
        '<td>' + A.esc(a.userName) + '</td><td class="num ' + (a.owedCents ? 'warn' : '') + '">' + A.money(a.owedCents) + '</td><td class="num"><button class="btn small" data-edit="' + a.id + '">Edit</button></td></tr>').join('') ||
        '<tr><td colspan="6" class="empty">No agents yet. Add one here, or type a new name on the till.</td></tr>') + '</table></div>';
    A.$$('[data-edit]', el).forEach(b => b.onclick = () => agentForm(list.find(a => a.id === b.dataset.edit)));
  }

  async function agentForm(a) {
    const users = await A.call('listUsers').catch(() => []);
    const v = a || { name: '', phone: '', rate: 0, note: '', userId: '', active: true };
    const m = A.modal('<div class="mh"><h2>' + (a ? 'Edit agent' : 'New agent') + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small" style="margin-top:-4px">Anyone who earns commission: a fundi who brings customers, a sales rep, or one of your staff.</p>' +
      '<div class="cols-2"><label class="field"><span>Name</span><input id="ag-name" type="text" value="' + A.esc(v.name) + '" autofocus></label>' +
      '<label class="field"><span>Phone (M-Pesa)</span><input id="ag-phone" type="text" inputmode="tel" value="' + A.esc(v.phone) + '"></label></div>' +
      '<div class="cols-2"><label class="field"><span>Rate % of the sale before VAT (0 = type it each time)</span><input id="ag-rate" type="text" inputmode="decimal" value="' + (v.rate || 0) + '"></label>' +
      '<label class="field"><span>Is a member of staff (optional)</span><select id="ag-user"><option value="">No</option>' + users.filter(u => u.active).map(u => '<option value="' + u.id + '"' + (u.id === v.userId ? ' selected' : '') + '>' + A.esc(u.name) + '</option>').join('') + '</select></label></div>' +
      '<label class="field"><span>Note</span><input id="ag-note" type="text" value="' + A.esc(v.note) + '" placeholder="e.g. Welder, Mwihoko"></label>' +
      (a ? '<label class="switch"><input type="checkbox" id="ag-active"' + (v.active ? ' checked' : '') + '><i></i> Active</label>' : '') +
      '<div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ag-save">Save</button></div>');
    close(m);
    A.$('#ag-save').onclick = async () => {
      const r = await A.try('saveAgent', { id: a ? a.id : undefined, name: A.$('#ag-name').value, phone: A.$('#ag-phone').value, rate: A.$('#ag-rate').value, userId: A.$('#ag-user').value, note: A.$('#ag-note').value, active: a ? A.$('#ag-active').checked : true });
      if (!r) return;
      A.closeModal(); A.toast('Saved.', 'ok'); cm.tab = 'agents'; A.go('commission');
    };
  }

  /* From a sale's receipt: add commission for whoever brought this customer. */
  A.addCommissionTo = async function (sale, done) {
    const list = await A.call('listAgents', {});
    const m = A.modal('<div class="mh"><h2>Commission on ' + A.esc(sale.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted small" style="margin-top:-4px">Sale total ' + A.money(sale.total_cents) + (sale.customer ? ', ' + A.esc(sale.customer) : '') + '.</p>' +
      '<label class="field"><span>Agent</span><select id="ac-ag"><option value="">New agent...</option>' + list.map(a => '<option value="' + a.id + '">' + A.esc(a.name) + (a.rate ? ' (' + a.rate + '%)' : '') + '</option>').join('') + '</select></label>' +
      '<div class="cols-2" id="ac-new"><label class="field"><span>New agent\'s name</span><input id="ac-name" type="text"></label><label class="field"><span>Phone</span><input id="ac-phone" type="text" inputmode="tel"></label></div>' +
      '<label class="field"><span>Commission KSh</span><input id="ac-amt" type="text" inputmode="decimal" placeholder="Leave empty to use the agent\'s rate"></label>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ac-go">' + A.icon('check', 18) + ' Save</button></div>');
    close(m);
    const sel = A.$('#ac-ag');
    sel.onchange = () => { A.$('#ac-new').style.display = sel.value ? 'none' : ''; };
    if (list.length) { sel.value = list[0].id; sel.onchange(); }
    A.$('#ac-go').onclick = async () => {
      const r = await A.try('addCommission', { saleId: sale.id, agentId: sel.value || undefined, agentName: sel.value ? undefined : A.$('#ac-name').value, phone: A.$('#ac-phone').value, amount: A.$('#ac-amt').value });
      if (!r) return;
      A.closeModal(); A.toast('Commission ' + A.money(r.amount_cents) + ' for ' + r.agent + ' written down.', 'ok');
      if (done) done(r);
    };
  };
})();
