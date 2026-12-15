/* Every report Liquid can print, save as a PDF or open in Excel, in one list.
 * Each report reads the shop's own records through the same calls the screens use and describes the paper
 * (see report.js). Nothing is worked out twice: totals come from the records and are checked against the
 * lines before anything is printed.
 *
 * build(call, f, ctx) -> report
 *   call(method, args): the screens' call (or the API in tests)
 *   f: { from, to, period, branchId, branch, showProfit, date, customerId, supplier, code, blind, owingOnly }
 *   ctx: { settings, branches: [{ id, name }], user: { name, role } } */
(function (root) {
  'use strict';
  const MANAGERS = ['owner', 'admin', 'accountant'], APPROVERS = ['owner', 'admin'], ALL = ['owner', 'admin', 'accountant', 'cashier'];
  const PAY = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'On account', till_cash: 'Till cash', split: 'Split', cheque: 'Cheque' };
  const METHODS = ['cash', 'mpesa', 'card', 'bank', 'credit'];
  const sum = (list, k) => list.reduce((t, x) => t + (x[k] || 0), 0);
  const round3 = q => Math.round(q * 1000) / 1000;
  const within = (at, f) => (!f.from || at >= f.from) && (!f.to || at < f.to);
  const vatOn = ctx => !!((ctx.settings || {}).tax || {}).vatRegistered;
  function localDay(at) { const d = new Date(at); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function dayLabel(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }) : iso; }
  function profitNote(f) { return f.showProfit ? [] : ['Buying prices and profit hidden']; }
  function needOne(cond, msg) { if (!cond) { const e = new Error(msg); e.userError = true; throw e; } }
  function branchName(ctx, id) { return (ctx.branches.find(b => b.id === id) || {}).name || ''; }

  /* ================= money ================= */
  async function summary(call, f, ctx) {
    const filt = { from: f.from, to: f.to, branchId: f.branchId || undefined };
    const pl = await call('profitAndLoss', filt);
    const P = f.showProfit, V = vatOn(ctx);
    const kpis = [{ label: 'Sales', value: pl.sales, type: 'int' }, { label: 'Money taken', value: pl.revenueCents, type: 'money', hint: 'after returns' }];
    if (P) kpis.push({ label: 'Gross profit', value: pl.grossProfitCents, type: 'money', tone: pl.grossProfitCents < 0 ? 'bad' : '' }, { label: 'Net profit', value: pl.netProfitCents, type: 'money', tone: pl.netProfitCents < 0 ? 'bad' : 'good' });
    else if (V) kpis.push({ label: 'VAT in sales', value: pl.vatCents, type: 'money' });
    // The statement: each total line must equal the lines above it, to the cent (checked in report.js).
    const lines = [
      { label: 'Sales', cents: pl.revenueCents + pl.returnsCents, hint: pl.sales + ' sales, voided sales not counted' },
      { label: 'Returns refunded', cents: pl.returnsCents, sign: -1, hint: pl.returns + ' returns' },
      { label: 'Money taken', cents: pl.revenueCents, kind: 'total' }];
    if (V) lines.push({ label: 'VAT in the prices (for KRA)', cents: pl.vatCents, sign: -1 }, { label: 'Sales before VAT', cents: pl.netSalesCents, kind: 'total' });
    if (P) {
      lines.push({ label: 'Cost of goods sold', cents: pl.costCents, sign: -1, hint: 'the real buying price of each delivery the goods came from' },
        { label: 'Gross profit', cents: pl.grossProfitCents, kind: 'total' },
        { label: 'Expenses paid', cents: pl.expensesCents, sign: -1 });
      if (pl.stockLostCents) lines.push({ label: 'Stock missing at counts or lost between branches', cents: pl.stockLostCents, sign: -1 });
      if (pl.stockFoundCents) lines.push({ label: 'Stock that turned up at counts', cents: pl.stockFoundCents });
      if (pl.jobMaterialsCents) lines.push({ label: 'Materials used on jobs', cents: pl.jobMaterialsCents, sign: -1 });
      lines.push({ label: 'Net profit', cents: pl.netProfitCents, kind: 'total', strong: true });
    }
    if (pl.discountCents) lines.push({ label: 'Discounts given (already taken off the sales)', cents: pl.discountCents, kind: 'info' });
    const blocks = [{ type: 'statement', title: P ? 'Profit and loss' : 'Sales', lines }];
    // Money taken each day, from the sales book (sales less returns, voided sales not counted).
    const bk = await call('salesBook', filt);
    const days = {};
    bk.rows.forEach(r => { if (r.status === 'voided') return; const k = localDay(r.at); days[k] = (days[k] || 0) + r.totalCents; });
    if (f.from && f.to) {
      const t = new Date(), items = [], end = Math.min(Date.parse(f.to), new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1).getTime());
      for (let d = new Date(f.from); d.getTime() < end && items.length < 62; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) { const k = localDay(d); items.push({ label: String(d.getDate()), day: k, cents: days[k] || 0 }); }
      needOne(sum(items, 'cents') === Object.keys(days).filter(k => items.some(i => i.day === k)).reduce((t, k) => t + days[k], 0), 'Day totals disagree.');
      if (items.length >= 2 && items.length <= 62) blocks.push({ type: 'bars', title: 'Money taken each day', items });
    }
    // Each branch, when the whole business is shown. Money not tied to a branch is its own line, so the totals equal the statement.
    if (!f.branchId && ctx.branches.length > 1) {
      const per = [];
      for (const b of ctx.branches) per.push(Object.assign({ branch: b.name }, await call('profitAndLoss', Object.assign({}, filt, { branchId: b.id }))));
      const keys = ['sales', 'revenueCents', 'vatCents', 'costCents', 'grossProfitCents', 'expensesCents', 'netProfitCents'];
      const rest = { branch: 'Not tied to one branch' }; let any = false;
      keys.forEach(k => { rest[k] = pl[k] - sum(per, k); if (rest[k]) any = true; });
      const rows = per.concat(any ? [Object.assign(rest, { _cls: 'muted' })] : []);
      const cols = [{ key: 'branch', label: 'Branch' }, { key: 'sales', label: 'Sales', type: 'int', total: true }, { key: 'revenueCents', label: 'Money taken', type: 'money', total: true }];
      if (V) cols.push({ key: 'vatCents', label: 'VAT', type: 'money', total: true });
      if (P) cols.push({ key: 'costCents', label: 'Cost of goods', type: 'money', total: true }, { key: 'grossProfitCents', label: 'Gross profit', type: 'money', total: true },
        { key: 'expensesCents', label: 'Expenses', type: 'money', total: true }, { key: 'netProfitCents', label: 'Net profit', type: 'money', total: true });
      blocks.push({ type: 'table', title: 'By branch', columns: cols, rows, totals: { sales: pl.sales, revenueCents: pl.revenueCents, vatCents: pl.vatCents, costCents: pl.costCents, grossProfitCents: pl.grossProfitCents, expensesCents: pl.expensesCents, netProfitCents: pl.netProfitCents } });
    }
    return { title: P ? 'Profit and loss' : 'Sales summary', kind: 'Summary', period: f.period, branch: f.branch, meta: profitNote(f), kpis, blocks, landscape: false };
  }

  async function salesBook(call, f, ctx) {
    const bk = await call('salesBook', { from: f.from, to: f.to, branchId: f.branchId || undefined });
    const P = f.showProfit, V = vatOn(ctx);
    const counted = bk.rows.filter(r => r.status !== 'voided'), voided = bk.rows.filter(r => r.status === 'voided');
    const row = r => {
      const x = { type: r.kind === 'sale' ? 'Sale' : 'Return', number: r.number, at: r.at, branch: r.branch, cashier: r.cashier || '', customer: r.customer || '', status: r.kind === 'sale' ? '' : r.status,
        payment: PAY[r.payment] || r.payment || '', total: r.totalCents, vat: r.vatCents, net: r.netCents, discount: r.discountCents, cost: r.costCents };
      METHODS.forEach(m => { x[m] = (r.byMethod || {})[m] || 0; });
      if (r.kind !== 'sale') x._cls = 'alert';
      return x;
    };
    const cols = [{ key: 'type', label: 'Type', pdf: false }, { key: 'number', label: 'Number', sub: 'status', nowrap: true }, { key: 'at', label: 'Date', type: 'datetime', nowrap: true }, { key: 'branch', label: 'Branch' },
      { key: 'cashier', label: 'Cashier' }, { key: 'customer', label: 'Customer' }, { key: 'status', label: 'Note', pdf: false }, { key: 'payment', label: 'Paid by' }, { key: 'total', label: 'Total', type: 'money', total: true }]
      .concat(V ? [{ key: 'vat', label: 'VAT', type: 'money', total: true }, { key: 'net', label: 'Before VAT', type: 'money', total: true, pdf: false }] : [])
      .concat([{ key: 'discount', label: 'Discount', type: 'money', total: true }])
      .concat(METHODS.map(m => ({ key: m, label: PAY[m], type: 'money', total: true, pdf: false })))
      .concat(P ? [{ key: 'cost', label: 'Cost of goods', type: 'money', total: true }] : []);
    const rows = counted.map(row);
    const totals = { total: bk.totals.totalCents, vat: bk.totals.vatCents, net: bk.totals.netCents, discount: bk.totals.discountCents, cost: bk.totals.costCents };
    const blocks = [{ type: 'table', title: 'Sales and returns', note: 'Every sale and every return (as a minus line) in the period, oldest first. The totals equal the profit and loss.', columns: cols, rows: rows.slice().reverse().sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0), totals }];
    if (voided.length) blocks.push({ type: 'table', title: 'Voided sales (not counted)', columns: cols.filter(c => !METHODS.includes(c.key)).map(c => Object.assign({}, c, { total: false })), rows: voided.map(row).map(r => Object.assign(r, { _cls: 'strike' })) });
    return { title: 'Sales book', kind: 'For the accountant', period: f.period, branch: f.branch, meta: profitNote(f), landscape: true,
      kpis: [{ label: 'Sales', value: counted.filter(r => r.kind === 'sale').length, type: 'int' }, { label: 'Returns', value: counted.filter(r => r.kind !== 'sale').length, type: 'int' },
        { label: 'Total', value: bk.totals.totalCents, type: 'money' }].concat(V ? [{ label: 'VAT', value: bk.totals.vatCents, type: 'money' }] : []).concat(P ? [{ label: 'Cost of goods', value: bk.totals.costCents, type: 'money' }] : []),
      blocks };
  }

  async function daySheet(call, f, ctx) {
    const d = await call('daySheet', { date: f.date || undefined, branchId: f.branchId || undefined });
    const P = f.showProfit;
    const HOW = { till_cash: 'from the till', mpesa: 'M-Pesa', bank: 'bank', cash: 'cash', card: 'card' };
    const KIND = { payment: 'Paid their debt', deposit: 'Deposit', refund: 'Deposit given back' };
    const blocks = d.branches.map(b => {
      const lines = [{ label: 'Sales (' + b.sales + ')', cents: b.totalCents, strong: true }];
      METHODS.filter(k => b.byMethod[k]).forEach(k => lines.push({ label: PAY[k], cents: b.byMethod[k], indent: true }));
      b.credit.forEach(c => lines.push({ label: 'Unpaid: ' + c.who, cents: c.cents, kind: 'info' }));
      b.paidBack.forEach(p => lines.push({ label: (KIND[p.kind || 'payment'] || 'Paid') + ': ' + p.who + ' (' + (PAY[p.method] || p.method) + ')', cents: p.cents, kind: 'info' }));
      if (b.refundsCents) lines.push({ label: 'Refunds', cents: -b.refundsCents, kind: 'info' });
      b.expenses.forEach(e => lines.push({ label: 'Expense: ' + e.category + (e.payee ? ' (' + e.payee + ')' : '') + (e.method ? ', ' + (HOW[e.method] || e.method) + (e.ref ? ' ' + e.ref : '') : ''), cents: -e.amount_cents, kind: 'info' }));
      b.shifts.forEach(z => lines.push({ label: 'Shift ' + z.number + ' counted' + (z.varianceCents ? ' (' + (z.varianceCents > 0 ? 'over ' : 'short ') + (Math.abs(z.varianceCents) / 100).toLocaleString('en-KE', { minimumFractionDigits: 2 }) + ')' : ', exact'), cents: z.countedCents, kind: 'info' }));
      lines.push({ label: 'Cash to take to the bank', cents: b.cashToBankCents, kind: 'info', strong: true });
      if (P && b.split && b.split.takenCents) {
        lines.push({ label: 'Takings split: money for the goods sold (to restock)', cents: b.split.goodsCents, kind: 'info' });
        if (b.split.vatCents) lines.push({ label: 'Takings split: VAT in the prices (for KRA)', cents: b.split.vatCents, kind: 'info' });
        lines.push({ label: 'Takings split: profit before expenses', cents: b.split.profitCents, kind: 'info' });
      }
      return { type: 'table', title: b.branch + (b.sales ? '' : ': no sales'), columns: [{ key: 'label', label: 'What', bold: false }, { key: 'cents', label: 'KSh', type: 'money' }], rows: lines.map(l => ({ label: l.label, cents: l.cents, _cls: l.strong ? 'strong' : l.indent ? 'indent' : '' })) };
    });
    if (d.shared.length) blocks.push({ type: 'table', title: 'All branches', columns: [{ key: 'label', label: 'Expense' }, { key: 'cents', label: 'KSh', type: 'money', total: true }], rows: d.shared.map(e => ({ label: e.category + (e.payee ? ' (' + e.payee + ')' : ''), cents: -e.amount_cents })) });
    blocks.push({ type: 'note', text: 'Cash to take to the bank = cash sales + debts paid in cash, less cash refunds and cash paid out of the drawer. The float is not included.' });
    blocks.push({ type: 'sign', labels: ['Prepared by', 'Checked by'] });
    return { title: 'Day sheet', kind: 'End of day', period: dayLabel(d.date), branch: f.branch, fileTag: d.date, meta: profitNote(f),
      kpis: [{ label: 'Sales', value: sum(d.branches, 'sales'), type: 'int' }, { label: 'Money taken', value: sum(d.branches, 'totalCents'), type: 'money' }, { label: 'Cash to the bank', value: sum(d.branches, 'cashToBankCents'), type: 'money' }],
      blocks };
  }

  async function shifts(call, f) {
    const list = (await call('listShifts', { branchId: f.branchId || undefined, from: f.from, to: f.to, limit: 2000 })).filter(s => within(s.openedAt, f));
    const rows = list.map(s => {
      const r = s.report || {};
      return { number: s.number, branch: r.branch || '', by: r.openedBy ? r.openedBy + (r.closedBy && r.closedBy !== r.openedBy ? ' / ' + r.closedBy : '') : '', opened: s.openedAt, closed: s.closedAt || '',
        sales: s.report ? r.sales : null, total: s.report ? r.totalCents : null, expected: s.report ? r.expectedCashCents : null, counted: s.report ? r.countedCashCents : null, diff: s.report ? r.varianceCents : null, _cls: s.report ? (r.varianceCents < 0 ? '' : '') : 'muted' };
    }).reverse();
    return { title: 'Shifts and Z reports', kind: 'Cash', period: f.period, branch: f.branch, landscape: true,
      kpis: [{ label: 'Shifts', value: rows.length, type: 'int' }, { label: 'Sold in shifts', value: sum(rows, 'total'), type: 'money' }, { label: 'Cash short (-) or over', value: sum(rows, 'diff'), type: 'money', tone: sum(rows, 'diff') < 0 ? 'bad' : '' }],
      blocks: [{ type: 'table', columns: [{ key: 'number', label: 'Shift', nowrap: true }, { key: 'branch', label: 'Branch' }, { key: 'by', label: 'Opened / closed by' }, { key: 'opened', label: 'Opened', type: 'datetime' }, { key: 'closed', label: 'Closed', type: 'datetime' },
        { key: 'sales', label: 'Sales', type: 'int', total: true }, { key: 'total', label: 'Sold', type: 'money', total: true }, { key: 'expected', label: 'Cash expected', type: 'money', total: true }, { key: 'counted', label: 'Cash counted', type: 'money', total: true }, { key: 'diff', label: 'Difference', type: 'money', total: true }],
      rows, empty: 'No shifts in this period.' }] };
  }

  async function expenses(call, f) {
    const filt = { from: f.from, to: f.to, branchId: f.branchId || undefined };
    const [list, sm] = [await call('listExpenses', Object.assign({ status: 'paid', limit: 5000 }, filt)), await call('expenseSummary', filt)];
    needOne(list.length === sm.count, 'More than 5,000 expenses in this period: choose a shorter period.');
    const rows = list.slice().reverse().map(e => ({ number: e.number, at: e.at, branch: e.branch || 'All branches', category: e.category, who: [e.payee, e.site].filter(Boolean).join(' · '), how: PAY[e.method] || e.method || '', ref: e.ref || '', note: e.note || '', by: e.recorded_by || '', amount: e.amount_cents }));
    const by = (title, list2, label) => ({ type: 'table', title, columns: [{ key: 'k', label }, { key: 'n', label: 'Count', type: 'int', total: true }, { key: 'cents', label: 'Amount', type: 'money', total: true }],
      rows: list2.map(x => ({ k: x.k == null ? (label === 'Site or job' ? 'No site' : 'All branches') : (label === 'Paid how' ? PAY[x.k] || x.k : x.k), n: x.n, cents: x.cents })), totals: { n: sm.count, cents: sm.totalCents } });
    return { title: 'Expenses', kind: 'Money out', period: f.period, branch: f.branch, landscape: true,
      kpis: [{ label: 'Expenses paid', value: sm.count, type: 'int' }, { label: 'Total paid', value: sm.totalCents, type: 'money' }].concat(sm.asked && sm.asked.n ? [{ label: 'Waiting for approval', value: sm.asked.cents, type: 'money', tone: 'warn', hint: sm.asked.n + ' asked, not counted' }] : []),
      blocks: [by('By category', sm.byCategory, 'Category'), by('By branch', sm.byBranch, 'Branch'), by('Paid how', sm.byMethod, 'Paid how'),
        { type: 'table', title: 'Every expense paid', columns: [{ key: 'number', label: 'Number', nowrap: true }, { key: 'at', label: 'Date', type: 'datetime' }, { key: 'branch', label: 'Branch' }, { key: 'category', label: 'Category' },
          { key: 'who', label: 'Paid to / site' }, { key: 'how', label: 'Paid how' }, { key: 'ref', label: 'Code' }, { key: 'note', label: 'Note' }, { key: 'by', label: 'Recorded by', pdf: false }, { key: 'amount', label: 'Amount', type: 'money', total: true }],
          rows, totals: { amount: sm.totalCents }, empty: 'No expenses paid in this period.' }] };
  }

  async function commission(call, f) {
    const filt = { from: f.from, to: f.to, branchId: f.branchId || undefined };
    const [r, lines] = [await call('commissionReport', filt), await call('listCommissions', Object.assign({ limit: 5000 }, filt))];
    const STATUS = { owed: 'Owed', paid: 'Paid', cancelled: 'Cancelled' };
    const kept = lines.filter(c => c.status !== 'cancelled');
    return { title: 'Commission', kind: 'Agents and fundis', period: f.period, branch: f.branch, landscape: true,
      kpis: [{ label: 'Earned', value: r.totals.earnedCents, type: 'money' }, { label: 'Paid', value: r.totals.paidCents, type: 'money' }, { label: 'Still owed', value: r.totals.owedCents, type: 'money', tone: r.totals.owedCents ? 'warn' : '' },
        { label: 'Owed from all time', value: r.owedAll.cents, type: 'money', hint: r.owedAll.count + ' lines' }],
      blocks: [{ type: 'table', title: 'By agent', columns: [{ key: 'name', label: 'Agent', sub: 'phone' }, { key: 'rate', label: 'Rate' }, { key: 'sales', label: 'Sales', type: 'int', total: true }, { key: 'salesCents', label: 'Sales value', type: 'money', total: true },
        { key: 'earnedCents', label: 'Earned', type: 'money', total: true }, { key: 'paidCents', label: 'Paid', type: 'money', total: true }, { key: 'owedCents', label: 'Owed', type: 'money', total: true }],
      rows: r.agents.filter(a => a.sales || a.earnedCents || a.owedCents).map(a => Object.assign({}, a, { rate: a.rate ? a.rate + '%' : '' })), totals: { earnedCents: r.totals.earnedCents, paidCents: r.totals.paidCents, owedCents: r.totals.owedCents }, empty: 'No commission in this period.' },
      { type: 'table', title: 'Every commission line', columns: [{ key: 'sale_at', label: 'Sale date', type: 'datetime' }, { key: 'sale_number', label: 'Sale', nowrap: true }, { key: 'branch', label: 'Branch' }, { key: 'customer', label: 'Customer' },
        { key: 'agent', label: 'Agent', sub: 'agent_phone' }, { key: 'state', label: 'Status' }, { key: 'paid', label: 'Paid on', sub: 'paid_ref' }, { key: 'amount_cents', label: 'Commission', type: 'money', total: true }],
      rows: kept.slice().reverse().map(c => Object.assign({}, c, { customer: c.customer || '', state: STATUS[c.status] || c.status, paid: c.expense_number || '', paid_ref: c.paid_ref || '' })), totals: { amount_cents: r.totals.earnedCents } }] };
  }

  async function staffSales(call, f) {
    const r = await call('commissionReport', { from: f.from, to: f.to, branchId: f.branchId || undefined });
    const P = f.showProfit && r.staff.every(s => s.profitCents != null);
    return { title: 'Sales by staff', kind: 'People', period: f.period, branch: f.branch, meta: profitNote(f),
      blocks: [{ type: 'table', note: 'Returns count against whoever made the sale, on the day of the return.', columns: [{ key: 'name', label: 'Staff' }, { key: 'sales', label: 'Sales', type: 'int', total: true }, { key: 'totalCents', label: 'Money taken', type: 'money', total: true },
        { key: 'returnsCents', label: 'Returns', type: 'money', total: true }, { key: 'netCents', label: 'Before VAT', type: 'money', total: true }].concat(P ? [{ key: 'profitCents', label: 'Gross profit', type: 'money', total: true }] : []), rows: r.staff, empty: 'No sales in this period.' }] };
  }

  /* ================= stock ================= */
  async function stockOnHand(call, f, ctx) {
    const products = await call('listProducts', {});
    const brs = f.branchId ? ctx.branches.filter(b => b.id === f.branchId) : ctx.branches;
    const rows = products.filter(p => p.active !== false).map(p => {
      const x = { code: p.code, name: p.name, category: p.category || '', unit: p.unit || '' };
      brs.forEach(b => { x['b_' + b.id] = round3(p.stock[b.id] || 0); });
      x.all = round3(brs.reduce((t, b) => t + (p.stock[b.id] || 0), 0));
      if (x.all <= 0) x._cls = 'alert';
      return x;
    }).sort((a, b) => (a.category + a.name).localeCompare(b.category + b.name));
    const cols = [{ key: 'code', label: 'Code', nowrap: true }, { key: 'name', label: 'Product' }, { key: 'category', label: 'Category', pdf: false }, { key: 'unit', label: 'Unit' }]
      .concat(brs.map(b => ({ key: 'b_' + b.id, label: b.name, type: 'qty' }))).concat(brs.length > 1 ? [{ key: 'all', label: 'All', type: 'qty', bold: true }] : []);
    return { title: 'Stock on hand', kind: 'Stock', subtitle: 'As at ' + new Date().toLocaleString('en-KE', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }), branch: f.branch,
      kpis: [{ label: 'Products', value: rows.length, type: 'int' }, { label: 'Out of stock', value: rows.filter(r => r.all <= 0).length, type: 'int', tone: 'warn' }],
      blocks: [{ type: 'table', columns: cols, rows, groupBy: 'category' }] };
  }

  async function countSheet(call, f, ctx) {
    const bId = f.branchId || (ctx.branches[0] || {}).id;
    needOne(bId, 'Choose a branch to count.');
    const products = await call('listProducts', {});
    const rows = products.filter(p => p.active !== false).sort((a, b) => ((a.category || '') + a.name).localeCompare((b.category || '') + b.name))
      .map((p, i) => ({ n: i + 1, code: p.code, name: p.name, category: p.category || '', unit: p.unit || '', system: round3(p.stock[bId] || 0), counted: '', diff: '' }));
    const cols = [{ key: 'n', label: '#', type: 'int' }, { key: 'code', label: 'Code', nowrap: true }, { key: 'name', label: 'Product' }, { key: 'category', label: 'Category', pdf: false }, { key: 'unit', label: 'Unit' }]
      .concat(f.blind ? [] : [{ key: 'system', label: 'Liquid says', type: 'qty' }]).concat([{ key: 'counted', label: 'Counted', type: 'blank', width: '24mm' }, { key: 'diff', label: 'Difference', type: 'blank', width: '22mm' }]);
    return { title: 'Stock count sheet', kind: 'Stock', branch: branchName(ctx, bId), facts: [['Date of count', '', 'write']], landscape: false,
      meta: [f.blind ? 'Blind count: what Liquid says is not shown, so the shelf is counted as it is' : 'What Liquid says is as at ' + new Date().toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })],
      blocks: [{ type: 'note', text: 'Count what is on the shelf and in the store, write it in Counted, then type the counts into Liquid (Stock, Count stock). An admin approves any change.', strong: false },
        { type: 'table', columns: cols, rows, lined: true, groupBy: 'category' }, { type: 'sign', labels: ['Counted by', 'Checked by', 'Date'] }] };
  }

  async function stockValue(call, f) {
    needOne(f.showProfit, 'Stock value uses buying prices. Switch on Show profit to print it.');
    const val = (await call('stockValuation')).filter(v => !f.branchId || v.branch_id === f.branchId);
    const rows = val.map(v => ({ code: v.code, name: v.name, branch: v.branch, qty: v.qty, value: v.value_cents }));
    return { title: 'Stock value', kind: 'Stock', subtitle: 'At buying price, as at ' + new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }), branch: f.branch,
      kpis: [{ label: 'Stock value', value: sum(rows, 'value'), type: 'money' }, { label: 'Product lines', value: rows.length, type: 'int' }],
      blocks: [{ type: 'table', note: 'Each delivery keeps its own buying price; the value is what the stock still on the shelf cost.', columns: [{ key: 'code', label: 'Code', nowrap: true }, { key: 'name', label: 'Product' }, { key: 'branch', label: 'Branch' }, { key: 'qty', label: 'Quantity', type: 'qty' }, { key: 'value', label: 'Value at buying price', type: 'money', total: true }], rows, empty: 'No stock.' }] };
  }

  async function priceList(call, f, ctx) {
    const products = (await call('listProducts', {})).filter(p => p.active !== false).sort((a, b) => ((a.category || '') + a.name).localeCompare((b.category || '') + b.name));
    const ws = products.some(p => p.wholesalePriceCents), V = vatOn(ctx);
    const rows = products.map(p => ({ code: p.code, name: p.name, category: p.category || '', unit: p.unit || '', price: p.priceCents, wholesale: p.wholesalePriceCents || null, vat: V ? (p.vatClass === 'standard' ? 'Incl. VAT' : 'Exempt') : '' }));
    return { title: 'Price list', kind: 'Prices', subtitle: 'Valid from ' + new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }),
      blocks: [{ type: 'table', columns: [{ key: 'code', label: 'Code', nowrap: true }, { key: 'name', label: 'Product' }, { key: 'category', label: 'Category', pdf: false }, { key: 'unit', label: 'Unit' }, { key: 'price', label: 'Price', type: 'money' }]
        .concat(ws ? [{ key: 'wholesale', label: 'Wholesale', type: 'money' }] : []).concat(V ? [{ key: 'vat', label: 'VAT' }] : []), rows, groupBy: 'category' }] };
  }

  async function whatToOrder(call, f, ctx) {
    const bId = f.branchId || (ctx.branches[0] || {}).id;
    needOne(bId, 'Choose a branch.');
    const r = await call('whatToOrder', { branchId: bId });
    const P = f.showProfit;
    const rows = r.lines.slice().sort((a, b) => (a.supplier || '~').localeCompare(b.supplier || '~') || a.name.localeCompare(b.name))
      .map(l => ({ supplier: l.supplier || 'No supplier yet', name: l.name, code: l.code, unit: l.unit, onHand: l.onHand, onOrder: l.onOrder || null, perDay: l.perDay, daysLeft: l.daysLeft == null ? '' : l.daysLeft, qty: l.qty, unitCost: l.unitCostCents, cost: l.costCents, _cls: l.urgency === 'out' || l.urgency === 'now' ? 'alert' : '' }));
    return { title: 'What to order', kind: 'Buying', branch: r.branch, subtitle: 'Enough for ' + r.coverDays + ' days, from the last ' + r.days + ' days of selling', meta: profitNote(f),
      kpis: [{ label: 'Products to order', value: rows.length, type: 'int' }].concat(P ? [{ label: 'Order cost at last buying price', value: sum(rows, 'cost'), type: 'money' }] : []),
      blocks: [{ type: 'table', columns: [{ key: 'supplier', label: 'Supplier' }, { key: 'name', label: 'Product', sub: 'code' }, { key: 'code', label: 'Code', pdf: false }, { key: 'unit', label: 'Unit' }, { key: 'onHand', label: 'On hand', type: 'qty' }, { key: 'onOrder', label: 'Ordered', type: 'qty' },
        { key: 'perDay', label: 'Sold a day', type: 'qty' }, { key: 'daysLeft', label: 'Days left', type: 'qty' }, { key: 'qty', label: 'Order', type: 'qty', bold: true }].concat(P ? [{ key: 'unitCost', label: 'Last buying price', type: 'money' }, { key: 'cost', label: 'Cost', type: 'money', total: true }] : []),
      rows, empty: 'Nothing needs ordering.' }] };
  }

  async function transit(call, f) {
    const P = f.showProfit;
    const rows = (await call('inTransit')).map(t => ({ number: t.number, from: t.from_name, to: t.to_name, sent: t.sent_at, name: t.name, code: t.product_code, qty: t.qty_sent, value: P ? Math.round(t.qty_sent * t.unit_cost_cents) : null }));
    return { title: 'Stock on the way', kind: 'Transfers', subtitle: 'Sent from one branch, not yet received by the other', meta: profitNote(f),
      blocks: [{ type: 'table', columns: [{ key: 'number', label: 'Transfer', nowrap: true }, { key: 'from', label: 'From' }, { key: 'to', label: 'To' }, { key: 'sent', label: 'Sent', type: 'datetime' }, { key: 'name', label: 'Product', sub: 'code' }, { key: 'qty', label: 'Quantity', type: 'qty' }]
        .concat(P ? [{ key: 'value', label: 'Value at buying price', type: 'money', total: true }] : []), rows, empty: 'Nothing is on the way.' }] };
  }

  async function transfers(call, f) {
    const list = (await call('listTransfers', { branchId: f.branchId || undefined })).filter(t => within(t.sent_at, f));
    const STATUS = { in_transit: 'On the way', received: 'Received' };
    const rows = [];
    list.slice().reverse().forEach(t => t.lines.forEach(l => rows.push({ number: t.number, sent: t.sent_at, from: t.from_name, to: t.to_name, status: STATUS[t.status] || t.status, name: l.name, code: l.product_code, sentQty: l.qty_sent, gotQty: t.status === 'received' ? l.qty_received : null,
      short: t.status === 'received' && l.qty_received < l.qty_sent ? round3(l.qty_sent - l.qty_received) : null, by: t.sent_by_name || '', _cls: t.status === 'received' && l.qty_received < l.qty_sent ? 'alert' : '' })));
    return { title: 'Transfers between branches', kind: 'Transfers', period: f.period, branch: f.branch, landscape: true,
      kpis: [{ label: 'Transfers', value: list.length, type: 'int' }, { label: 'On the way', value: list.filter(t => t.status === 'in_transit').length, type: 'int' }],
      blocks: [{ type: 'table', columns: [{ key: 'number', label: 'Transfer', nowrap: true }, { key: 'sent', label: 'Sent', type: 'datetime' }, { key: 'from', label: 'From' }, { key: 'to', label: 'To' }, { key: 'status', label: 'Status' },
        { key: 'name', label: 'Product', sub: 'code' }, { key: 'sentQty', label: 'Sent', type: 'qty' }, { key: 'gotQty', label: 'Received', type: 'qty' }, { key: 'short', label: 'Missing', type: 'qty' }, { key: 'by', label: 'Sent by' }], rows, empty: 'No transfers in this period.' }] };
  }

  async function expiry(call, f) {
    const P = f.showProfit;
    const rows = (await call('expiryReport', { days: 90 })).filter(v => !f.branchId || v.branch_id === f.branchId)
      .map(v => ({ expires: v.expires_on, state: v.expired ? 'Expired' : '', name: v.name, branch: v.branch, qty: v.qty, unit: v.unit, value: P ? v.value_cents : null, _cls: v.expired ? 'alert' : '' }));
    return { title: 'Expiring stock', kind: 'Stock', subtitle: 'Expired, or expiring in the next 90 days', branch: f.branch, meta: profitNote(f),
      blocks: [{ type: 'table', columns: [{ key: 'expires', label: 'Expires', type: 'date' }, { key: 'state', label: '' }, { key: 'name', label: 'Product' }, { key: 'branch', label: 'Branch' }, { key: 'qty', label: 'Quantity', type: 'qty' }, { key: 'unit', label: 'Unit' }]
        .concat(P ? [{ key: 'value', label: 'Value at buying price', type: 'money', total: true }] : []), rows, empty: 'Nothing expires in the next 90 days.' }] };
  }

  async function productHistory(call, f, ctx) {
    needOne(f.code, 'Choose a product.');
    const h = await call('productHistory', { code: f.code });
    const br = f.branchId ? branchName(ctx, f.branchId) : '';
    const ev = h.events.filter(e => (!br || e.kind === 'change' || e.branch === br) && within(e.at, f)).slice().reverse();
    return { title: 'Product history', kind: 'Stock', subtitle: h.name + ' (' + h.code + ')', fileTag: h.code + ' ' + (f.period || ''), period: f.period, branch: f.branch, landscape: true,
      kpis: ctx.branches.filter(b => !f.branchId || b.id === f.branchId).map(b => ({ label: 'On hand at ' + b.name, value: h.onHand[b.id] || 0, type: 'qty' })),
      blocks: [{ type: 'table', note: 'Every delivery, sale, return, count, transfer and change, with the count before and after at that branch.',
        columns: [{ key: 'at', label: 'When', type: 'datetime' }, { key: 'what', label: 'What' }, { key: 'branch', label: 'Branch' }, { key: 'change', label: 'Change', type: 'qty', signed: true }, { key: 'before', label: 'Before', type: 'qty' }, { key: 'after', label: 'After', type: 'qty', bold: true },
          { key: 'user', label: 'By' }, { key: 'shift', label: 'Shift' }, { key: 'ref', label: 'Record' }, { key: 'detail', label: 'Details' }],
        rows: ev.map(e => e.kind === 'change' ? { at: e.at, what: e.what, branch: '', user: e.user, detail: e.detail, _cls: 'muted' } : { at: e.at, what: e.what, branch: e.branch, change: e.change, before: e.before, after: e.after, user: e.user, shift: e.shift || '', ref: e.ref || '', detail: e.detail || '' }),
        empty: 'Nothing happened to this product in this period.' }] };
  }

  async function jobs(call, f) {
    const P = f.showProfit;
    const list = (await call('listJobs', {})).filter(j => !f.branchId || j.branchId === f.branchId);
    return { title: 'Jobs', kind: 'Work sites', branch: f.branch, meta: profitNote(f),
      blocks: [{ type: 'table', columns: [{ key: 'number', label: 'Job', nowrap: true }, { key: 'name', label: 'Name' }, { key: 'branch', label: 'Branch' }, { key: 'state', label: 'Status' }, { key: 'openedAt', label: 'Opened', type: 'date' }, { key: 'closedAt', label: 'Closed', type: 'date' }]
        .concat(P ? [{ key: 'materialsCents', label: 'Materials', type: 'money', total: true }, { key: 'expensesCents', label: 'Expenses', type: 'money', total: true }, { key: 'totalCents', label: 'Total cost', type: 'money', total: true }] : []),
      rows: list.map(j => Object.assign({}, j, { state: j.status === 'open' ? 'Open' : 'Closed', closedAt: j.closedAt || '' })), empty: 'No jobs yet.' }] };
  }

  /* ================= people ================= */
  async function customerBalances(call, f) {
    const list = await call('listCustomers', {});
    const rows = list.filter(c => !f.owingOnly || c.balanceCents).map(c => ({ name: c.name, phone: c.phone || '', list: c.priceList === 'wholesale' ? 'Wholesale' : 'Retail', limit: c.creditLimitCents || null, owes: c.balanceCents > 0 ? c.balanceCents : null, held: c.balanceCents < 0 ? -c.balanceCents : null, _cls: c.creditLimitCents && c.balanceCents > c.creditLimitCents ? 'alert' : '' }))
      .sort((a, b) => (b.owes || 0) - (a.owes || 0) || a.name.localeCompare(b.name));
    return { title: 'Customers who owe', kind: 'Debtors', subtitle: 'As at ' + new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }),
      kpis: [{ label: 'Owed to us', value: sum(rows, 'owes'), type: 'money' }, { label: 'Customers owing', value: rows.filter(r => r.owes).length, type: 'int' }, { label: 'Deposits we hold', value: sum(rows, 'held'), type: 'money' }],
      blocks: [{ type: 'table', columns: [{ key: 'name', label: 'Customer', sub: 'phone' }, { key: 'list', label: 'Price list' }, { key: 'limit', label: 'Credit limit', type: 'money' }, { key: 'owes', label: 'Owes', type: 'money', total: true }, { key: 'held', label: 'Deposit held', type: 'money', total: true }], rows, empty: 'No customers owe anything.' }] };
  }

  /* A statement's running balance must step from line to line and end at the balance on record. */
  function checkRunning(rows, end, who) {
    let b = 0;
    rows.forEach(r => { b += r.cents; if (r.balanceCents !== b) throw new Error('The statement for ' + who + ' does not add up at ' + r.what + '.'); });
    if (b !== end) throw new Error('The statement for ' + who + ' does not end at the balance on record.');
  }
  async function customerStatement(call, f) {
    needOne(f.customerId, 'Choose a customer.');
    const st = await call('customerStatement', { id: f.customerId });
    const c = st.customer;
    checkRunning(st.rows, c.balanceCents, c.name);
    const rows = st.rows.map(r => ({ at: r.at, what: r.what, add: r.cents > 0 ? r.cents : null, less: r.cents < 0 ? -r.cents : null, balance: r.balanceCents }));
    return { title: 'Customer statement', kind: 'Statement', subtitle: c.name, fileTag: c.name, facts: [['Phone', c.phone || ''], ['KRA PIN', c.kraPin || ''], ['Credit limit', c.creditLimitCents ? 'KSh ' + (c.creditLimitCents / 100).toLocaleString('en-KE', { minimumFractionDigits: 2 }) : '']],
      kpis: [{ label: c.balanceCents < 0 ? 'Deposit held for you' : 'Balance owed', value: Math.abs(c.balanceCents), type: 'money', tone: c.balanceCents > 0 ? 'warn' : 'good' }],
      blocks: [{ type: 'table', columns: [{ key: 'at', label: 'Date', type: 'datetime' }, { key: 'what', label: 'Details' }, { key: 'add', label: 'Bought on account', type: 'money', total: true }, { key: 'less', label: 'Paid or returned', type: 'money', total: true }, { key: 'balance', label: 'Balance', type: 'money' }], rows, empty: 'Nothing on this account yet.' },
        { type: 'note', text: c.balanceCents > 0 ? 'Balance due: KSh ' + (c.balanceCents / 100).toLocaleString('en-KE', { minimumFractionDigits: 2 }) + '. Thank you for your business.' : c.balanceCents < 0 ? 'We hold a deposit of KSh ' + (-c.balanceCents / 100).toLocaleString('en-KE', { minimumFractionDigits: 2 }) + ' for you.' : 'Nothing is owed. Thank you for your business.', strong: true }] };
  }

  async function supplierBalances(call) {
    const list = await call('supplierBalances');
    const rows = list.map(s => ({ name: s.name, deliveries: s.deliveries, oldest: s.oldestAt || '', number: s.oldestNumber || '', due: s.dueOn || '', state: s.overdue ? 'Overdue' : '', lastPaid: s.lastPaidAt || '', owed: s.owedCents, _cls: s.overdue ? 'alert' : '' }));
    return { title: 'What we owe suppliers', kind: 'Creditors', subtitle: 'As at ' + new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }),
      kpis: [{ label: 'Owed to suppliers', value: sum(rows, 'owed'), type: 'money' }, { label: 'Overdue', value: sum(rows.filter(r => r.state), 'owed'), type: 'money', tone: rows.some(r => r.state) ? 'bad' : '' }],
      blocks: [{ type: 'table', columns: [{ key: 'name', label: 'Supplier' }, { key: 'deliveries', label: 'Unpaid deliveries', type: 'int' }, { key: 'oldest', label: 'Oldest unpaid', type: 'date', sub: 'number' }, { key: 'due', label: 'Due', type: 'date' }, { key: 'state', label: '' },
        { key: 'lastPaid', label: 'Last paid', type: 'date' }, { key: 'owed', label: 'Owed', type: 'money', total: true }], rows, empty: 'Nothing is owed to suppliers.' }] };
  }

  async function supplierStatement(call, f) {
    needOne(f.supplier, 'Choose a supplier.');
    const st = await call('supplierStatement', { supplier: f.supplier });
    checkRunning(st.rows, st.owedCents, st.name);
    return { title: 'Supplier statement', kind: 'Statement', subtitle: st.name, fileTag: st.name,
      kpis: [{ label: 'We owe', value: st.owedCents, type: 'money', tone: st.owedCents > 0 ? 'warn' : 'good' }],
      blocks: [{ type: 'table', columns: [{ key: 'at', label: 'Date', type: 'datetime' }, { key: 'what', label: 'Details' }, { key: 'add', label: 'Delivered on credit', type: 'money', total: true }, { key: 'less', label: 'Paid', type: 'money', total: true }, { key: 'balance', label: 'Balance', type: 'money' }],
        rows: st.rows.map(r => ({ at: r.at, what: r.what, add: r.cents > 0 ? r.cents : null, less: r.cents < 0 ? -r.cents : null, balance: r.balanceCents })), empty: 'Nothing bought on credit from this supplier.' }] };
  }

  async function quotes(call, f) {
    const STATE = { open: 'Open', expired: 'Expired', sold: 'Sold', cancelled: 'Cancelled' };
    const list = (await call('listQuotes', { branchId: f.branchId || undefined, limit: 2000 })).filter(q => within(q.at, f));
    const rows = list.slice().reverse().map(q => ({ number: q.number, at: q.at, customer: q.customer, phone: q.phone || '', branch: q.branch, by: q.cashier || '', valid: q.valid_until || '', state: STATE[q.state] || q.state, total: q.total_cents, _cls: q.state === 'cancelled' || q.state === 'expired' ? 'muted' : '' }));
    const open = rows.filter(r => r.state === 'Open'), sold = rows.filter(r => r.state === 'Sold');
    return { title: 'Quotations', kind: 'Sales', period: f.period, branch: f.branch,
      kpis: [{ label: 'Quotations', value: rows.length, type: 'int' }, { label: 'Still open', value: sum(open, 'total'), type: 'money', hint: open.length + ' quotations' }, { label: 'Turned into sales', value: sum(sold, 'total'), type: 'money', hint: sold.length + ' quotations' }],
      blocks: [{ type: 'table', columns: [{ key: 'number', label: 'Quotation', nowrap: true }, { key: 'at', label: 'Date', type: 'date' }, { key: 'customer', label: 'Customer', sub: 'phone' }, { key: 'branch', label: 'Branch' }, { key: 'by', label: 'By' }, { key: 'valid', label: 'Valid until', type: 'date' }, { key: 'state', label: 'Status' }, { key: 'total', label: 'Total', type: 'money' }], rows, empty: 'No quotations in this period.' }] };
  }

  async function purchaseOrders(call, f) {
    const STATUS = { open: 'Open', partial: 'Part delivered', received: 'Delivered', cancelled: 'Cancelled' };
    const P = f.showProfit;
    const list = (await call('listPOs')).filter(p => within(p.at, f) && (!f.branchId || p.branch_id === f.branchId));
    const rows = [];
    list.slice().reverse().forEach(po => po.lines.forEach(l => rows.push({ number: po.number, at: po.at, supplier: po.supplier || '', branch: po.branch, status: STATUS[po.status] || po.status, name: l.name, code: l.product_code, qty: l.qty, got: l.received_qty, left: round3(Math.max(0, l.qty - l.received_qty)), unit: P ? l.unit_cost_cents : null, _cls: po.status === 'cancelled' ? 'strike' : '' })));
    return { title: 'Purchase orders', kind: 'Buying', period: f.period, branch: f.branch, landscape: true, meta: profitNote(f),
      kpis: [{ label: 'Orders', value: list.length, type: 'int' }, { label: 'Still waiting', value: list.filter(p => p.status === 'open' || p.status === 'partial').length, type: 'int' }],
      blocks: [{ type: 'table', columns: [{ key: 'number', label: 'Order', nowrap: true }, { key: 'at', label: 'Date', type: 'date' }, { key: 'supplier', label: 'Supplier' }, { key: 'branch', label: 'Branch' }, { key: 'status', label: 'Status' }, { key: 'name', label: 'Product', sub: 'code' },
        { key: 'qty', label: 'Ordered', type: 'qty' }, { key: 'got', label: 'Delivered', type: 'qty' }, { key: 'left', label: 'Still to come', type: 'qty' }].concat(P ? [{ key: 'unit', label: 'Buying price', type: 'money' }] : []), rows, empty: 'No purchase orders in this period.' }] };
  }

  const ACTION = { 'sale.complete': 'Sale', 'sale.void': 'Sale voided', 'expense.add': 'Expense recorded', 'expense.pay': 'Expense paid', 'expense.ask': 'Expense asked for', 'expense.decline': 'Expense declined', 'expense.cancel': 'Expense cancelled',
    'request.decide': 'Request decided', 'stock.receive': 'Delivery received', 'product.upsert': 'Product saved', 'settings.update': 'Settings changed', 'user.add': 'Staff added', 'user.update': 'Staff changed', 'login': 'Signed in', 'shift.open': 'Shift opened', 'shift.close': 'Shift closed',
    'transfer.receive': 'Transfer received', 'job.send': 'Sent to a job', 'job.back': 'Back from a job', 'job.open': 'Job opened', 'job.close': 'Job closed', 'customer.payment': 'Customer paid', 'supplier.pay': 'Supplier paid', 'commission.pay': 'Commission paid', 'support.problem': 'Problem reported' };
  function detailText(d) {
    if (!d) return '';
    let o; try { o = JSON.parse(d); } catch (e) { return String(d).slice(0, 160); }
    if (!o || typeof o !== 'object') return String(o);
    return Object.keys(o).filter(k => o[k] != null && typeof o[k] !== 'object').map(k => k + ' ' + o[k]).join(', ').slice(0, 160);
  }
  async function activity(call, f) {
    const list = (await call('auditLog', { limit: 5000 })).filter(a => within(a.at, f));
    const rows = list.slice().reverse().map(a => ({ at: a.at, who: a.user || '', what: ACTION[a.action] || a.action, detail: detailText(a.detail), seq: a.seq }));
    return { title: 'Activity record', kind: 'Who did what', period: f.period, landscape: true, meta: ['Newest 5,000 records at most'],
      kpis: [{ label: 'Records', value: rows.length, type: 'int' }],
      blocks: [{ type: 'table', note: 'Every change made in Liquid, oldest first. Records are never edited or deleted.', columns: [{ key: 'seq', label: 'No.', type: 'int' }, { key: 'at', label: 'When', type: 'datetime' }, { key: 'who', label: 'Who' }, { key: 'what', label: 'What' }, { key: 'detail', label: 'Details' }], rows, empty: 'Nothing in this period.' }] };
  }

  async function numberCheck(call) {
    const r = await call('checkNumbers');
    return { title: 'Number check', kind: 'Accuracy', subtitle: 'Checked ' + new Date(r.checkedAt || Date.now()).toLocaleString('en-KE', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      kpis: [{ label: 'Products', value: r.counts.products, type: 'int' }, { label: 'Sales', value: r.counts.sales, type: 'int' }, { label: 'Stock records', value: r.counts.movements, type: 'int' }],
      blocks: [r.ok ? { type: 'stamp', ok: true, head: 'All numbers agree', text: 'Every stock count equals its deliveries, sales, returns, counts and transfers; every sale equals its lines and payments; nothing was edited or deleted.' }
        : { type: 'stamp', ok: false, head: r.problems.length + ' problem' + (r.problems.length === 1 ? '' : 's') + ' found', text: 'Nothing has been changed. Send this paper to Liquid support.' }]
        .concat(r.ok ? [] : [{ type: 'table', columns: [{ key: 'n', label: '#', type: 'int' }, { key: 'p', label: 'Problem' }], rows: r.problems.map((p, i) => ({ n: i + 1, p })) }]) };
  }

  /* id, title, group, who may print it, what to choose, the builder, and a line saying what it is. */
  const LIST = [
    { id: 'summary', title: 'Profit and loss', group: 'Money', roles: MANAGERS, period: true, branch: true, profit: true, build: summary, desc: 'Sales, returns, VAT, cost of goods, expenses and net profit, with each day and each branch.' },
    { id: 'salesBook', title: 'Sales book', group: 'Money', roles: MANAGERS, period: true, branch: true, profit: true, build: salesBook, desc: 'Every sale and return with VAT, discount and how it was paid. For the accountant.' },
    { id: 'daySheet', title: 'Day sheet', group: 'Money', roles: MANAGERS, date: true, branch: true, profit: true, build: daySheet, desc: 'One day per branch: takings by payment, debts, expenses, shifts and cash to bank.' },
    { id: 'shifts', title: 'Shifts and Z reports', group: 'Money', roles: MANAGERS, period: true, branch: true, build: shifts, desc: 'Each shift: who, what was sold, cash expected, counted and the difference.' },
    { id: 'expenses', title: 'Expenses', group: 'Money', roles: MANAGERS, period: true, branch: true, build: expenses, desc: 'Totals by category, branch and payment, and every expense paid.' },
    { id: 'commission', title: 'Commission', group: 'Money', roles: MANAGERS, period: true, branch: true, build: commission, desc: 'What each agent and fundi earned, was paid and is still owed.' },
    { id: 'staffSales', title: 'Sales by staff', group: 'Money', roles: MANAGERS, period: true, branch: true, profit: true, build: staffSales, desc: 'Each person’s sales, returns and profit.' },
    { id: 'stockOnHand', title: 'Stock on hand', group: 'Stock', roles: ALL, branch: true, build: stockOnHand, desc: 'Every product and how many are at each branch right now.' },
    { id: 'countSheet', title: 'Stock count sheet', group: 'Stock', roles: ALL, branch: true, needBranch: true, options: [{ key: 'blind', label: 'Blind count (hide what Liquid says)' }], build: countSheet, desc: 'A sheet to count the shelves with, with space to write and sign.' },
    { id: 'stockValue', title: 'Stock value', group: 'Stock', roles: MANAGERS, branch: true, profit: true, needProfit: true, build: stockValue, desc: 'What the stock on the shelves cost, at each delivery’s own buying price.' },
    { id: 'priceList', title: 'Price list', group: 'Stock', roles: ALL, build: priceList, desc: 'Every product with its selling price, for customers or the counter.' },
    { id: 'whatToOrder', title: 'What to order', group: 'Stock', roles: MANAGERS, branch: true, needBranch: true, profit: true, build: whatToOrder, desc: 'What is running low, by supplier, and how much to order.' },
    { id: 'purchaseOrders', title: 'Purchase orders', group: 'Stock', roles: MANAGERS, period: true, branch: true, profit: true, build: purchaseOrders, desc: 'Orders to suppliers and what has been delivered.', when: s => !Array.isArray(s.features) || s.features.indexOf('purchase_orders') >= 0 },
    { id: 'transfers', title: 'Transfers between branches', group: 'Stock', roles: MANAGERS, period: true, branch: true, build: transfers, desc: 'What each branch sent and received, and anything missing.', multi: true },
    { id: 'transit', title: 'Stock on the way', group: 'Stock', roles: MANAGERS, profit: true, build: transit, desc: 'Sent between branches, not yet received.', multi: true },
    { id: 'expiry', title: 'Expiring stock', group: 'Stock', roles: MANAGERS, branch: true, profit: true, build: expiry, desc: 'Expired or expiring in the next 90 days.' },
    { id: 'jobs', title: 'Jobs', group: 'Stock', roles: MANAGERS, branch: true, profit: true, build: jobs, desc: 'Each job site with its materials and expenses.' },
    { id: 'customerBalances', title: 'Customers who owe', group: 'People', roles: MANAGERS, options: [{ key: 'owingOnly', label: 'Only customers with a balance', on: true }], build: customerBalances, desc: 'What each customer owes, against their credit limit, and deposits held.' },
    { id: 'customerStatement', title: 'Customer statement', group: 'People', roles: ALL, pick: 'customer', build: customerStatement, desc: 'One customer’s account: bought on credit, paid, and the balance.' },
    { id: 'supplierBalances', title: 'What we owe suppliers', group: 'People', roles: MANAGERS, build: supplierBalances, desc: 'Each supplier: unpaid deliveries, when due, and the amount.' },
    { id: 'supplierStatement', title: 'Supplier statement', group: 'People', roles: MANAGERS, pick: 'supplier', build: supplierStatement, desc: 'One supplier’s account: deliveries on credit, payments, balance.' },
    { id: 'quotes', title: 'Quotations', group: 'People', roles: ALL, period: true, branch: true, build: quotes, desc: 'Every quotation in the period and whether it became a sale.' },
    { id: 'activity', title: 'Activity record', group: 'Checks', roles: APPROVERS, period: true, build: activity, desc: 'Who did what and when: every change made in Liquid.' },
    { id: 'numberCheck', title: 'Number check', group: 'Checks', roles: MANAGERS, build: numberCheck, desc: 'Proof that every stock count and sale agrees with its records.' },
    { id: 'productHistory', title: 'Product history', group: 'Stock', roles: ALL, period: true, branch: true, hidden: true, build: productHistory, desc: 'Everything that happened to one product.' }
  ];
  /* The accountant's workbook: the main reports, one sheet each. */
  const PACK = ['summary', 'salesBook', 'expenses', 'stockValue', 'supplierBalances', 'customerBalances', 'shifts', 'commission', 'staffSales'];

  function find(id) { return LIST.find(r => r.id === id); }
  async function build(id, call, f, ctx) {
    const def = find(id);
    if (!def) throw new Error('Unknown report ' + id);
    const spec = await def.build(call, Object.assign({}, f), ctx);
    spec.id = id;
    return spec;
  }
  const api = { LIST, PACK, find, build, localDay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Reports = api;
})(this);
