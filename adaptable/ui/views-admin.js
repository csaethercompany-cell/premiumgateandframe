/* Reports and settings. */
(function () {
  const A = window.A;

  /* ================= REPORTS ================= */
  const rep = { period: 'month', branch: '', showProfit: true, from: '', to: '' };
  A.reportState = rep;   // the printed reports use the same period, branch and profit switch
  function range() {
    const d = new Date(); const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const iso = x => x.toISOString();
    if (rep.period === 'today') return { from: iso(day), to: iso(new Date(day.getTime() + 864e5)) };
    if (rep.period === 'week') return { from: iso(new Date(day.getTime() - 6 * 864e5)), to: iso(new Date(day.getTime() + 864e5)) };
    if (rep.period === 'month') return { from: iso(new Date(d.getFullYear(), d.getMonth(), 1)), to: iso(new Date(d.getFullYear(), d.getMonth() + 1, 1)) };
    if (rep.period === 'lastmonth') return { from: iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)), to: iso(new Date(d.getFullYear(), d.getMonth(), 1)) };
    return { from: rep.from ? iso(new Date(rep.from)) : undefined, to: rep.to ? iso(new Date(new Date(rep.to).getTime() + 864e5)) : undefined };
  }
  function csv(rows) { return rows.map(r => r.map(c => { let v = String(c == null ? '' : c); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\r\n'); }
  function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
  A.csv = csv; A.download = download;

  A.views.reports = async function (el) {
    const r = range(), f = { from: r.from, to: r.to, branchId: rep.branch || undefined };
    const [pl, sales, val, transit, shifts, exp] = await Promise.all([A.call('profitAndLoss', f), A.call('listSales', Object.assign({ limit: 2000 }, f)), A.call('stockValuation'), A.call('inTransit'), A.call('listShifts', { branchId: rep.branch || undefined }), A.call('expiryReport', { days: 90 })]);
    const expiring = exp.filter(v => !rep.branch || v.branch_id === rep.branch);
    const vatOn = A.state.settings.tax.vatRegistered, P = rep.showProfit;
    const valRows = val.filter(v => !rep.branch || v.branch_id === rep.branch);
    const valTotal = valRows.reduce((t, v) => t + v.value_cents, 0);
    const kpi = (l, v, cls) => '<div class="kpi pop"><div class="l">' + l + '</div><div class="v ' + (cls || '') + '">' + v + '</div></div>';
    el.innerHTML = '<div class="row" style="margin-bottom:16px"><div class="seg" id="per">' + [['today', 'Today'], ['week', 'Last 7 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['custom', 'Dates']].map(p => '<button data-v="' + p[0] + '" class="' + (p[0] === rep.period ? 'on' : '') + '">' + p[1] + '</button>').join('') + '</div>' +
      (rep.period === 'custom' ? '<input type="date" id="rf" value="' + rep.from + '" style="width:auto"><span>to</span><input type="date" id="rt" value="' + rep.to + '" style="width:auto">' : '') +
      '<select id="rb" style="width:auto"><option value="">All branches</option>' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === rep.branch ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select>' +
      '<span class="grow"></span><label class="switch"><input type="checkbox" id="sp"' + (P ? ' checked' : '') + '><i></i> Show profit</label>' + A.exportButtons('summary') + '</div>' +
      '<div class="kpis">' + kpi('Sales', pl.sales) + kpi('Money taken', A.money(pl.revenueCents)) + (pl.returnsCents ? kpi('Refunded on returns', A.money(pl.returnsCents), 'warn') : '') + (vatOn ? kpi('VAT in sales', A.money(pl.vatCents)) + kpi('Sales before VAT', A.money(pl.netSalesCents)) : '') +
      (P ? kpi('Cost of goods sold', A.money(pl.costCents)) + kpi('Gross profit', A.money(pl.grossProfitCents), pl.grossProfitCents < 0 ? 'bad' : 'good') + kpi('Expenses', A.money(pl.expensesCents)) + (pl.stockLostCents || pl.stockFoundCents ? kpi('Stock counts: lost / found', A.money(pl.stockLostCents) + ' / ' + A.money(pl.stockFoundCents), pl.stockLostCents > pl.stockFoundCents ? 'warn' : '') : '') + (pl.jobMaterialsCents ? kpi('Materials used on jobs', A.money(pl.jobMaterialsCents)) : '') + kpi('Net profit', A.money(pl.netProfitCents), pl.netProfitCents < 0 ? 'bad' : 'good') : '') +
      (P ? kpi('Stock value at buying price', A.money(valTotal)) : '') + '</div>' +
      '<p class="small muted">' + (P ? 'Cost of goods uses the real buying price of each delivery the stock came from. Net profit also takes off stock found missing at counts or lost on the way between branches, and adds stock that turned up, at buying price. Materials used on jobs are taken off too.' : 'Profit and buying prices are hidden, so this view can be shared.') + '</p>' +
      (sales.length ? salesChart(sales, r) : '<div class="card lq-empty"><div id="emptyDrop"></div><div><b>No sales in this period yet</b><p class="small muted" style="margin:4px 0 0">Each sale shows here the moment it is made.</p></div></div>') +
      '<div class="tabs" id="rtabs"><button data-t="sales" class="on">Sales</button><button data-t="stock">Stock value</button><button data-t="transit">On the way</button><button data-t="day">Day sheet</button><button data-t="shifts">Shifts (Z reports)</button><button data-t="check">Number check</button>' + (A.usesExpiry() || expiring.length ? '<button data-t="expiry">Expiring' + (expiring.length ? ' (' + expiring.length + ')' : '') + '</button>' : '') + '<button data-t="all">' + A.icon('print', 16) + ' All reports</button></div><div id="rbody"></div>';
    if (!sales.length && A.$('#emptyDrop')) A.droplet.idle(A.$('#emptyDrop'), 'empty-state', 96);
    const bar = id => '<div class="row end" style="margin-bottom:8px">' + A.exportButtons(id) + '</div>';
    const bodies = {
      all: () => '<div id="rxall"></div>',
      check: () => bar('numberCheck') + '<div id="chk"><div class="spinner"></div></div>',
      shifts: () => bar('shifts') + '<p class="small muted">Every shift, newest first. Click a closed shift to see or print its Z report again.</p><div class="card" style="padding:6px 8px"><table class="t"><tr><th>Shift</th><th>Opened</th><th>Closed</th><th class="num">Sales</th><th class="num">Cash expected</th><th class="num">Counted</th><th class="num">Difference</th></tr>' +
        (shifts.map(s => '<tr' + (s.report ? ' class="click" data-z="' + s.id + '"' : '') + '><td>' + A.esc(s.number) + '</td><td class="small">' + A.time(s.openedAt) + '</td><td class="small">' + (s.closedAt ? A.time(s.closedAt) : '<span class="pill ok">Open</span>') + '</td>' +
          (s.report ? '<td class="num">' + A.money(s.report.totalCents) + '</td><td class="num">' + A.money(s.report.expectedCashCents) + '</td><td class="num">' + A.money(s.report.countedCashCents) + '</td><td class="num ' + (s.report.varianceCents ? 'bad' : 'good') + '">' + A.money(s.report.varianceCents) + '</td>' : '<td colspan="4"></td>') + '</tr>').join('') ||
          '<tr><td colspan="7" class="empty">No shifts yet. Open one from the Shift button at the top.</td></tr>') + '</table></div>',
      expiry: () => bar('expiry') + '<p class="small muted">Stock that has expired or expires in the next 90 days, soonest first. Expired stock cannot be sold; remove it with a stock count.</p><div class="card" style="padding:6px 8px"><table class="t"><tr><th>Expires</th><th>Product</th><th>Branch</th><th class="num">Quantity</th>' + (P ? '<th class="num">Value at buying price</th>' : '') + '</tr>' +
        (expiring.map(v => '<tr><td>' + A.esc(v.expires_on) + (v.expired ? ' <span class="pill out">Expired</span>' : '') + '</td><td>' + A.esc(v.name) + '</td><td>' + A.esc(v.branch) + '</td><td class="num">' + A.qty(v.qty) + ' ' + A.esc(v.unit) + '</td>' + (P ? '<td class="num">' + A.money(v.value_cents) + '</td>' : '') + '</tr>').join('') || '<tr><td colspan="5" class="empty">Nothing expires in the next 90 days.</td></tr>') + '</table></div>',
      sales: () => '<div class="row end" style="margin-bottom:8px">' + (sales.length >= 2000 ? '<span class="small muted grow">Only the newest 2,000 sales are listed here; the sales book has them all.</span>' : '') + '<button class="btn small ghost" id="xs">CSV</button>' + A.exportButtons('salesBook') + '</div><div class="card" style="padding:6px 8px"><table class="t"><tr><th>Receipt</th><th>Time</th><th>Branch</th><th>Cashier</th><th>Paid</th><th class="num">Total</th></tr>' +
        (sales.map(s => '<tr class="click" data-sale="' + s.id + '"><td>' + A.esc(s.number) + (s.status === 'voided' ? ' <span class="pill out">Voided</span>' : '') + '</td><td class="small">' + A.time(s.at) + '</td><td>' + A.esc(s.branch) + '</td><td>' + A.esc(s.cashier || '') + '</td><td>' + A.esc(s.payment) + '</td><td class="num">' + A.money(s.total_cents) + '</td></tr>').join('') || '<tr><td colspan="6" class="empty">No sales in this period.</td></tr>') + '</table></div>',
      stock: () => '<div class="row end" style="margin-bottom:8px"><button class="btn small ghost" id="xv">CSV</button>' + (P ? A.exportButtons('stockValue') : '') + '</div><div class="card" style="padding:6px 8px"><table class="t"><tr><th>Product</th><th>Branch</th><th class="num">Quantity</th>' + (P ? '<th class="num">Value at buying price</th>' : '') + '</tr>' +
        (valRows.map(v => '<tr><td>' + A.esc(v.name) + '</td><td>' + A.esc(v.branch) + '</td><td class="num">' + A.qty(v.qty) + '</td>' + (P ? '<td class="num">' + A.money(v.value_cents) + '</td>' : '') + '</tr>').join('') || '<tr><td colspan="4" class="empty">No stock.</td></tr>') +
        (P && valRows.length ? '<tr><td colspan="3"><b>Total</b></td><td class="num"><b>' + A.money(valTotal) + '</b></td></tr>' : '') + '</table></div>',
      transit: () => bar('transit') + '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Transfer</th><th>From</th><th>To</th><th>Sent</th><th>Product</th><th class="num">Qty</th>' + (P ? '<th class="num">Value</th>' : '') + '</tr>' +
        (transit.map(t => '<tr><td>' + A.esc(t.number) + '</td><td>' + A.esc(t.from_name) + '</td><td>' + A.esc(t.to_name) + '</td><td class="small">' + A.time(t.sent_at) + '</td><td>' + A.esc(t.name) + '</td><td class="num">' + A.qty(t.qty_sent) + '</td>' + (P ? '<td class="num">' + A.money(t.qty_sent * t.unit_cost_cents) + '</td>' : '') + '</tr>').join('') || '<tr><td colspan="7" class="empty">Nothing on the way.</td></tr>') + '</table></div>',
      day: () => '<div id="dsheet"><p class="muted">Loading the day…</p></div>' + (A.state.settings.expenses && A.state.settings.expenses.on === false ? '' : '<p class="small muted">Expenses are on their own screen: <a href="#" id="toexp">Expenses</a>.</p>')
    };
    function tab(t) {
      A.$$('#rtabs button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
      A.$('#rbody').innerHTML = bodies[t]();
      if (fresh) fresh = false; else A.reveal(A.$('#rbody'));
      // The full sales book: every sale and every return (as a minus line), no row limit, with a totals line
      // that equals the figures at the top of this page. Voided sales are listed but not counted.
      const xs = A.$('#xs'); if (xs) xs.onclick = async () => {
        const bk = await A.try('salesBook', f); if (!bk) return;
        const k = c => c == null ? '' : (c / 100).toFixed(2);
        const M = ['cash', 'mpesa', 'card', 'bank', 'credit'];
        const head = ['Type', 'Number', 'Date', 'Branch', 'Cashier', 'Customer', 'Status', 'Paid by', 'Total KSh', 'VAT KSh', 'Before VAT KSh', 'Discount KSh'].concat(M.map(m => m + ' KSh')).concat(P ? ['Cost of goods KSh'] : []);
        const rows = bk.rows.map(r => [r.kind === 'sale' ? 'Sale' : 'Return', r.number, r.at, r.branch, r.cashier, r.customer, r.status, r.payment, k(r.totalCents), k(r.vatCents), k(r.netCents), k(r.discountCents)].concat(M.map(m => k((r.byMethod || {})[m] || 0))).concat(P ? [k(r.costCents)] : []));
        const t = bk.totals;
        rows.push(['TOTAL (voided sales not counted)', '', '', '', '', '', '', '', k(t.totalCents), k(t.vatCents), k(t.netCents), k(t.discountCents)].concat(M.map(m => k(bk.rows.filter(r => r.status !== 'voided').reduce((a, r) => a + ((r.byMethod || {})[m] || 0), 0)))).concat(P ? [k(t.costCents)] : []));
        download('sales-book.csv', csv([head].concat(rows)));
      };
      const xv = A.$('#xv'); if (xv) xv.onclick = () => download('stock-value.csv', csv([['Product', 'Branch', 'Quantity'].concat(P ? ['Value KSh'] : [])].concat(valRows.map(v => [v.name, v.branch, v.qty].concat(P ? [(v.value_cents / 100).toFixed(2)] : [])))));
      A.$$('[data-sale]').forEach(r => r.onclick = async () => { const s = await A.try('getSale', { id: r.dataset.sale }); if (s) A.showReceipt(s, false); });
      A.$$('[data-z]').forEach(r => r.onclick = () => A.showZ(shifts.find(s => s.id === r.dataset.z).report, false));
      A.wireExport(A.$('#rbody'));
      if (t === 'all') A.allReports(A.$('#rxall'));
      if (t === 'check') numberCheck(A.$('#chk'));
      if (t === 'day') { A.daySheet(A.$('#dsheet')); const te = A.$('#toexp'); if (te) te.onclick = e => { e.preventDefault(); A.go('expenses'); }; }
    }
    let fresh = true;   // the first tab is revealed with the whole screen
    A.$$('#rtabs button').forEach(b => b.onclick = () => { rtab = b.dataset.t; tab(b.dataset.t); });
    A.wireExport(el.querySelector('.row'));
    A.$$('#per button').forEach(b => b.onclick = () => { rep.period = b.dataset.v; A.go('reports'); });
    A.$('#rb').onchange = e => { rep.branch = e.target.value; A.go('reports'); };
    A.$('#sp').onchange = e => { rep.showProfit = e.target.checked; A.go('reports'); };
    const rf = A.$('#rf'), rt = A.$('#rt');
    if (rf) { rf.onchange = () => { rep.from = rf.value; A.go('reports'); }; rt.onchange = () => { rep.to = rt.value; A.go('reports'); }; }
    tab(A.$('#rtabs [data-t="' + rtab + '"]') ? rtab : 'sales');
  };
  let rtab = 'sales';   // the tab stays open when the period or branch changes

  /* Every stored figure compared with the records behind it: stock with its deliveries and sales,
   * sale totals with their lines and payments, returns and transfers with the stock they moved. */
  async function numberCheck(el) {
    const r = await A.try('checkNumbers'); if (!r || !el.isConnected) return;
    el.innerHTML = r.ok
      ? '<div class="card check-ok"><div class="check-badge">' + A.icon('check', 30) + '</div><div><h3 style="margin:0 0 4px">All numbers agree</h3><p class="small muted" style="margin:0">Checked just now: ' + r.counts.products + ' products, ' + r.counts.sales + ' sales and ' + r.counts.movements +
        ' stock records. Every count equals its deliveries, sales, returns, counts and transfers; every sale equals its lines and payments; nothing was edited or deleted.</p></div></div>'
      : '<div class="card check-bad"><h3 style="margin:0 0 6px" class="bad">' + r.problems.length + ' problem' + (r.problems.length === 1 ? '' : 's') + ' found</h3><p class="small">Nothing has been changed. Send this list to Liquid support.</p><pre class="small" style="white-space:pre-wrap">' + A.esc(r.problems.join('\n')) + '</pre></div>';
  }

  /* Money taken each day of the period, as bars (at most the last 31 days shown). */
  function salesChart(sales, r) {
    if (!r.from || !r.to) return '';
    const key = t => { const x = new Date(t); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
    const byDay = {};
    sales.forEach(s => { if (s.status === 'voided') return; const k = key(s.at); byDay[k] = (byDay[k] || 0) + s.total_cents; });
    const t = new Date(), days = [], end = Math.min(new Date(r.to).getTime(), new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1).getTime()); // days to come are not drawn
    for (let d = new Date(r.from); d.getTime() < end && days.length < 400; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) days.push(key(d));
    const shown = days.slice(-31);
    if (shown.length < 2) return '';
    const max = Math.max.apply(null, shown.map(x => byDay[x] || 0)) || 1;
    // The average of the 7 days up to each day, as a line over the bars, so the direction is easy to read.
    const avg = shown.map((x, i) => { const w = days.slice(Math.max(0, days.indexOf(x) - 6), days.indexOf(x) + 1); return w.reduce((t, k) => t + (byDay[k] || 0), 0) / w.length; });
    const pts = avg.map((v, i) => ((i + 0.5) / shown.length * 100).toFixed(2) + ',' + (100 - Math.max(1, v / max * 100)).toFixed(2));
    const total = shown.reduce((t, x) => t + (byDay[x] || 0), 0);
    return '<div class="card chart-card" style="margin-bottom:16px"><div class="row"><h3 style="margin:0">Money taken each day</h3><span class="small muted"><span class="legend-line"></span> 7-day average · ' + A.esc(shown[0]) + ' to ' + A.esc(shown[shown.length - 1]) + '</span></div>' +
      '<div class="chart-hud"><span class="hud-l small muted">Best day</span><b class="kpi-inline">' + A.money(max === 1 && !total ? 0 : max) + '</b><span class="hud-l small muted">Average a day</span><b class="kpi-inline">' + A.money(Math.round(total / shown.length / 100) * 100) + '</b></div>' +
      '<div class="chart-area"><svg class="trend" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="' + pts.join(' ') + '"/></svg>' +
      '<div class="bars">' + shown.map(x => { const v = byDay[x] || 0; return '<div class="col" title="' + A.esc(x) + ': ' + A.money(v) + '"><div class="bar' + (v ? '' : ' zero') + '" style="height:' + Math.max(2, Math.round(v / max * 100)) + '%"></div><span class="d">' + x.slice(8) + '</span></div>'; }).join('') + '</div></div></div>';
  }

  /* ================= SETTINGS ================= */
  let setTab = 'business';
  A.views.settings = async function (el) {
    const s = A.state.settings = await A.call('publicSettings');
    const TABS = [['business', 'Business'], ['look', 'Look'], ['receipt', 'Receipt'], ['invoice', 'Invoices'], ['tax', 'VAT'], ['pay', 'Payments'], ['expenses', 'Expenses'], ['points', 'Points'], ['users', 'Staff'], ['branches', 'Branches'], ['cloud', 'Cloud'], ['backup', 'Backup'], ['phone', 'Phone'], ['hq', 'HQ'], ['licence', 'Licence'], ['log', 'Activity']];
    el.innerHTML = '<div class="tabs">' + TABS.map(t => '<button data-st="' + t[0] + '" class="' + (t[0] === setTab ? 'on' : '') + '">' + t[1] + '</button>').join('') + '</div><div id="sbody" class="enter"></div>';
    A.$$('[data-st]').forEach(b => b.onclick = () => { setTab = b.dataset.st; A.go('settings'); });
    await SET[setTab](A.$('#sbody'), s);
  };
  /* Design: one place, in the sidebar, for how Liquid looks. Everyone sets their own look here;
   * owners and admins also set the company design (colours, logo, the look for everyone). */
  A.views.design = async function (el) {
    const s = A.state.settings = await A.call('publicSettings');
    const u = A.state.user, l = s.look, eff = A.effectiveLook(l, u), admin = A.isApprover(u);
    const locked = l.lockMode && !admin;
    el.innerHTML = '<div class="card" style="margin-bottom:16px"><h3>My look</h3><p class="small muted" style="margin-top:-6px">Just for you. ' + (locked ? 'Your admin has set one look for everyone.' : 'Pick the one that is easiest for you to work with.') + '</p>' +
      '<div class="modes">' + A.MODE_INFO.map(x => '<button class="mode-card' + (eff.mode === x[0] ? ' on' : '') + '" data-my="' + x[0] + '"' + (locked ? ' disabled' : '') + '><span class="mode-prev" data-prev="' + x[0] + '"></span><b>' + x[1] + '</b><span class="small muted">' + x[2] + '</span></button>').join('') + '</div>' +
      (u.prefs && u.prefs.mode && !locked ? '<button class="btn ghost small" data-my="">Use the company look</button>' : '') +
      '<div class="g-pref" style="max-width:760px;margin-top:8px;border-top:1px solid var(--line)"><div><b>Animations</b><div class="small muted">The moving water, sheens and sliding highlights. Off freezes everything; colours stay.</div></div>' +
      '<div class="seg" id="myMot"><button data-v="1" class="' + (eff.motion ? 'on' : '') + '">On</button><button data-v="0" class="' + (eff.motion ? '' : 'on') + '">Off</button></div></div></div>' +
      (admin && !window.lqTunnel ? '<div id="coDesign"></div>' : admin ? '<p class="small muted">The company design (colours, logo, the look for everyone) is changed on the main shop computer, so every phone matches it.</p>' : '<p class="small muted">Company colours and the logo are set by your owner or admin on the main shop computer.</p>');
    A.$$('[data-prev]', el).forEach(p => { p.innerHTML = A.miniLogo(p.dataset.prev); });
    A.$$('[data-my]').forEach(b => b.onclick = () => A.savePrefs({ mode: b.dataset.my || null }));
    A.$$('#myMot button').forEach(b => b.onclick = () => A.savePrefs({ motion: b.dataset.v === '1' }));
    if (admin && A.$('#coDesign')) SET.look(A.$('#coDesign'), s);
  };
  /* An employee's own phone: a code to scan once. That phone opens Liquid's till as this one person, talks to
   * this computer only, and never shows the live view of every shop, reports they may not see, or the data copy. */
  async function staffPhone(u, hqOn, has) {
    if (!u) return;
    if (!hqOn) {
      if (await A.confirm('Start Liquid HQ first', 'Employee phones reach this computer through Liquid HQ, from anywhere. Start it once in Settings, HQ, then come back here.', 'Open HQ')) { setTab = 'hq'; A.go('settings'); }
      return;
    }
    const x = await window.adaptable.hq('staffLink', { userId: u.id });
    if (!x.ok) { A.toast(x.error, 'err'); return; }
    const show = v => {
      const qr = window.Receipt ? window.Receipt.qrSvg(v.url, 52) : '';
      const m = A.modal('<div class="mh"><h2>' + A.esc(u.name) + '\'s phone</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
        '<div class="row" style="align-items:flex-start;gap:22px"><div class="ph-qr">' + qr + '</div><div style="flex:1;min-width:240px">' +
        '<ol class="ph-steps"><li>On ' + A.esc(u.name) + '\'s phone, open the <b>Camera</b> and point it at this code. Tap the link.</li>' +
        '<li>Put it on the home screen: <b>Share</b>, <b>Add to Home Screen</b> on iPhone; <b>Install app</b> on Android. Open it from there and scan once more if it asks.</li>' +
        '<li>' + A.esc(u.name) + ' signs in with their own PIN and sells. Only they can sign in on that phone.</li></ol>' +
        '<p class="small muted">Their phone gets what their role allows (' + A.esc(u.role) + '): selling, quotations and their own look. It never gets the live view of every shop, alerts or the copy of your data. Every sale shows their name, here and on your phone. It talks to this computer, so keep it on and online while they sell.</p></div></div>' +
        '<div class="row end" style="margin-top:14px;gap:8px;flex-wrap:wrap"><button class="btn ghost" data-renew>New code (old one stops)</button><button class="btn danger" data-off>Switch this phone off</button><button class="btn primary" data-close>Done</button></div>', { wide: true });
      A.$$('[data-close]', m).forEach(b => b.onclick = () => { A.closeModal(); A.go('settings'); });
      m.querySelector('[data-off]').onclick = async () => {
        if (!(await A.confirm('Switch off ' + u.name + '\'s phone?', 'It is signed out at once and cannot sell any more. You can make a new code any time.', 'Switch off'))) return;
        const r = await window.adaptable.hq('staffOff', { userId: u.id });
        if (!r.ok) { A.toast(r.error, 'err'); return; }
        A.closeModal(); A.toast(u.name + '\'s phone is switched off.', 'ok'); A.go('settings');
      };
      m.querySelector('[data-renew]').onclick = async () => {
        if (!(await A.confirm('Make a new code?', 'The phone that has the old code is signed out at once. ' + u.name + ' scans the new one.', 'New code'))) return;
        const r = await window.adaptable.hq('staffLink', { userId: u.id, renew: true });
        if (!r.ok) { A.toast(r.error, 'err'); return; }
        A.closeModal(); show(r.value);
      };
    };
    show(x.value);
    if (!has) A.toast(u.name + '\'s phone link is ready. Scan it with their phone.', 'ok');
  }
  async function saveSettings(patch, msg) {
    const r = await A.try('updateSettings', patch);
    if (r) { A.state.settings = r; A.applyLook(r.look); A.toast(msg || 'Saved.', 'ok'); }
    return r;
  }

  const SET = {
    business(el, s) {
      const c = s.company, types = s.businessTypes;
      el.innerHTML = '<div class="cols-2"><div class="card stack"><h3>Business details</h3>' +
        '<label class="field"><span>Business name</span><input id="b-name" type="text" value="' + A.esc(c.name) + '"></label>' +
        '<label class="field"><span>Short line</span><input id="b-tag" type="text" value="' + A.esc(c.tagline) + '"></label>' +
        '<div class="cols-2"><label class="field"><span>Phone</span><input id="b-phone" type="text" value="' + A.esc(c.phone) + '"></label><label class="field"><span>Email</span><input id="b-email" type="email" value="' + A.esc(c.email) + '"></label></div>' +
        '<label class="field"><span>Address</span><input id="b-addr" type="text" value="' + A.esc(c.address) + '"></label>' +
        '<label class="field"><span>KRA PIN</span><input id="b-kra" type="text" value="' + A.esc(c.kraPin) + '"></label>' +
        '<button class="btn primary" id="b-save">Save</button></div>' +
        '<div class="card"><h3>Kind of business and features</h3><label class="field"><span>Kind of business</span><select id="b-type">' + Object.keys(types).filter(k => types[k].ready).map(k => '<option value="' + k + '"' + (k === s.businessType ? ' selected' : '') + '>' + A.esc(types[k].label) + '</option>').join('') + '</select></label>' +
        Object.keys(A.FEATURES).filter(f => !A.FEATURES[f].later || f === 'mpesa').map(f => '<label class="feat"><input type="checkbox" data-f="' + f + '"' + (s.features.indexOf(f) >= 0 ? ' checked' : '') + (A.FEATURES[f].later ? ' disabled' : '') + '><div><b>' + A.FEATURES[f].t + '</b>' + (A.FEATURES[f].later ? ' <span class="pill low" style="font-size:11px">Later update</span>' : '') + '<div class="d">' + A.FEATURES[f].d + '</div></div></label>').join('') +
        '<button class="btn primary" id="f-save">Save features</button></div></div>';
      A.$('#b-save').onclick = () => saveSettings({ company: { name: A.$('#b-name').value, tagline: A.$('#b-tag').value, phone: A.$('#b-phone').value, email: A.$('#b-email').value, address: A.$('#b-addr').value, kraPin: A.$('#b-kra').value.toUpperCase() } });
      A.$('#f-save').onclick = () => saveSettings({ businessType: A.$('#b-type').value, features: A.$$('[data-f]').filter(x => x.checked).map(x => x.dataset.f) });
    },
    look(el, s) {
      // Ready-made themes: colours, light or dark, and the side menu, chosen to sit well together.
      // [name, main colour, second colour, light/dark, side menu, note]. The first matches the Premium Gate & Frame website.
      const PRESETS = [
        ['Ink and silver', '#1B1C1E', '#A8A9AD', 'light', 'classic', 'Like the PGF website'],
        ['Paper', '#111827', '#9CA3AF', 'light', 'light', 'All light, very calm'],
        ['Graphite', '#2A2B2E', '#C9CBCF', 'dark', 'dark', 'All dark'],
        ['Navy and brass', '#1E2A3B', '#B08D57', 'light', 'brand', 'Navy menu'],
        ['Forest and sand', '#1F3D2B', '#C8B68A', 'light', 'brand', 'Green menu'],
        ['Oxblood and stone', '#5B1A1A', '#BFB8AE', 'light', 'brand', 'Deep red menu'],
        ['Cobalt and ice', '#1D4ED8', '#BFDBFE', 'light', 'light', 'Fresh blue'],
        ['Midnight teal', '#0F5E59', '#7DD3C8', 'dark', 'brand', 'Teal at night'],
        ['Espresso and cream', '#4A2F22', '#E7D3B8', 'light', 'brand', 'Warm brown'],
        ['Plum and rose', '#4A1D3F', '#E8B4C8', 'light', 'brand', 'Rich and soft'],
        ['Slate and mint', '#334155', '#A7E8C8', 'light', 'light', 'Clean and fresh'],
        ['Charcoal and gold', '#1C1C1E', '#C9A24B', 'dark', 'dark', 'Dark with gold']
      ];
      const SIDES = [['classic', 'Classic'], ['light', 'Light'], ['dark', 'Dark'], ['brand', 'Company colour']];
      const GLOW = [['match', 'Match my colours'], ['signature', 'Liquid pink and blue'], ['custom', 'My own pair']];
      const NAME = m => (A.MODE_INFO.find(x => x[0] === m) || [m, m])[1];
      const l = Object.assign({ glow: 'match' }, JSON.parse(JSON.stringify(s.look || {}))); let logo = s.company.logo, logoInfo = s.company.logoInfo || null;
      l.looks = l.looks && typeof l.looks === 'object' ? l.looks : {};
      const u = A.state.user, userMotion = !(u && u.prefs && u.prefs.motion === false);
      // The look whose colours are being changed: the one this person sees (their own pick, or everyone's look).
      let target = A.effectiveLook(s.look, u).mode;
      const glass = () => target === 'liquid';
      const rec = () => A.lookTheme(l, target);
      const setRec = patch => { const t = rec(); l.looks[target] = Object.assign({ own: t.own, primary: t.primary, accent: t.accent, theme: t.theme }, patch); };
      // What the theme cards, colours and light/dark show for the look being changed.
      const cur = () => glass() ? { own: false, primary: l.primary, accent: l.accent, theme: l.theme || 'light', side: l.side || 'classic' } : rec();
      const draw = async () => {
        const c = cur();
        const glowNow = A.glowFor(l, l.mode === 'liquid' || l.theme === 'dark');
        const lookChips = A.MODE_INFO.map(x => '<button data-v="' + x[0] + '" class="' + (target === x[0] ? 'on' : '') + '">' + x[1] + '</button>').join('');
        const themeCard = (p, i) => {
          const on = glass() ? (l.primary === p[1] && l.accent === p[2] && (l.theme || 'light') === p[3] && (l.side || 'classic') === p[4])
            : (!c.own && c.primary === p[1] && c.accent === p[2] && c.theme === p[3]);
          return '<button class="preset theme-card' + (on ? ' on' : '') + '" data-ti="' + i + '"><span class="th-prev th-' + p[3] + (glass() ? '' : ' th-look') + '" style="--tp:' + p[1] + ';--ta:' + p[2] + '">' +
            (glass() ? '<i class="th-side th-side-' + p[4] + '"></i>' : '') + '<i class="th-main"><b></b><b></b><b></b></i></span><span class="small"><b>' + p[0] + '</b><br><span class="muted">' + p[5] + '</span></span></button>';
        };
        const nat = A.NATIVE_COLOURS[target] || ['#1B1C1E', '#A8A9AD'];
        el.innerHTML = '<div class="cols-2" style="align-items:start"><div class="card stack"><h3>Company design</h3>' +
          '<p class="small muted" style="margin-top:-6px">Everyone in the business sees this. Changes show straight away; press Save to keep them.</p>' +
          '<div><div class="eyebrow" style="margin-bottom:8px">Logo</div><div class="dropzone" id="lg">' + (logo ? '<img src="' + A.esc(logo) + '" alt="Logo">' : A.icon('upload', 28) + '<div><b>Add your logo</b></div><div class="small muted">PNG with a see-through background</div>') + '</div>' +
          (logo && !logoInfo ? '<p class="small lnote">This logo was added before Liquid checked logos, so it is shown plainly. Upload it again as a PNG with a see-through background and Liquid will take it into its water and colours.</p>' : '') +
          (logo ? '<div class="row" style="margin-top:6px"><button class="btn small" id="lgc">' + A.icon('upload', 15) + ' Change logo</button><button class="btn ghost small" id="lgx">Remove logo</button></div>' : '') +
          '<details class="small muted" style="margin-top:8px"><summary>What logo works best</summary><ul style="margin:6px 0 0 18px;padding:0">' + A.LOGO_RULES.map(x => '<li>' + A.esc(x) + '</li>').join('') + '</ul></details></div>' +
          '<div><div class="eyebrow" style="margin-bottom:8px">Colours for the look</div><div class="seg wrap" id="lookFor">' + lookChips + '</div>' +
            '<p class="small muted" style="margin:6px 0 0">Every look keeps its own theme. You are changing <b>' + A.esc(NAME(target)) + '</b>' + (target === A.effectiveLook(s.look, u).mode ? ' (the look you are using)' : '') + '; the other looks keep theirs.</p></div>' +
          '<div><div class="eyebrow" style="margin-bottom:8px">Themes for ' + A.esc(NAME(target)) + '</div>' +
            '<p class="small muted" style="margin:-2px 0 8px">' + (glass() ? 'Glass Effect paints the whole app in your company colours, with the side menu and the edge light.' : target === 'flow' ? 'Liquid\'s wave and glints take the main and second colours.' : 'The main colour takes the place of ' + NAME(target) + '\'s own colour; the second colour is used for soft highlights and on dark bars.') + '</p><div class="swatches">' +
            (glass() ? '' : '<button class="preset theme-card' + (c.own ? ' on' : '') + '" data-own="1"><span class="th-prev th-' + (A.NATIVE_SHADE[target] || 'light') + ' th-look" style="--tp:' + nat[0] + ';--ta:' + nat[1] + '"><i class="th-main"><b></b><b></b><b></b></i></span><span class="small"><b>' + A.esc(NAME(target)) + '\'s own</b><br><span class="muted">' + (target === 'flow' ? 'Your company colours' : 'As designed') + '</span></span></button>') +
            PRESETS.map(themeCard).join('') + '</div>' +
            '<div id="sugg" class="swatches" style="margin-top:10px"></div>' +
            '<div class="row" style="margin-top:10px"><label class="row small"><input type="color" id="c1" value="' + c.primary + '"> Main colour</label><label class="row small"><input type="color" id="c2" value="' + c.accent + '"> Second colour</label></div></div>' +
          (glass() ? '<div><div class="eyebrow" style="margin-bottom:8px">Side menu</div><div class="seg" data-k="side">' + SIDES.map(o => '<button data-v="' + o[0] + '" class="' + ((l.side || 'classic') === o[0] ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>' +
            '<p class="small muted" style="margin:6px 0 0">Classic: a light menu with dark name plates. Company colour paints the whole side menu in your main colour.</p></div>' : '') +
          '<div><div class="eyebrow" style="margin-bottom:8px">Light, dark or adaptable</div><div class="seg" id="shade">' + [['light', 'Light'], ['dark', 'Dark'], ['adaptable', 'Adaptable']].map(o => '<button data-v="' + o[0] + '" class="' + (c.theme === o[0] ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>' +
            '<p class="small muted" style="margin:6px 0 0">Adaptable tints the whole room from the main colour: a deep colour gives a rich tinted room, a light colour a soft tinted one.</p>' +
            (glass() && (l.theme || 'light') === 'adaptable' ? '<div class="eyebrow" style="margin:12px 0 8px">Motion with Adaptable</div><div class="seg" data-k="adaptMotion">' + [['still', 'Still'], ['normal', 'Normal'], ['liquid', 'Liquid']].map(o => '<button data-v="' + o[0] + '" class="' + ((l.adaptMotion || 'normal') === o[0] ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>' +
              '<p class="small muted" style="margin:6px 0 0">' + ({ still: 'Nothing moves: figures and tables appear at once.', normal: 'Gentle: rows slide in, totals count up, bars grow.', liquid: 'Fuller and glassy: figures flow in with light, bars fill like liquid.' })[l.adaptMotion || 'normal'] + '</p>' : '') + '</div>' +
          '<div><div class="eyebrow" style="margin-bottom:8px">Look for everyone</div><div class="modes">' + A.MODE_INFO.map(x => '<button class="mode-card' + ((l.mode || 'normal') === x[0] ? ' on' : '') + '" data-lmode="' + x[0] + '"><span class="mode-prev" data-prev="' + x[0] + '"></span><b>' + x[1] + '</b><span class="small muted">' + x[2] + '</span></button>').join('') + '</div>' +
          '<label class="switch" style="margin-top:6px"><input type="checkbox" id="lk-lock"' + (l.lockMode ? ' checked' : '') + '><i></i> Same look for everyone (staff cannot change it)</label></div>' +
          (glass() ? '<div><div class="eyebrow" style="margin-bottom:8px">Light on the Liquid logo</div><div class="seg" id="glowSeg">' + GLOW.map(g => '<button data-g="' + g[0] + '" class="' + (l.glow === g[0] ? 'on' : '') + '">' + g[1] + '</button>').join('') + '</div>' +
          (l.glow === 'custom' ? '<div class="row" style="margin-top:10px"><label class="row small"><input type="color" id="g1" value="' + (l.glowLeft || '#FF3D9A') + '"> Left</label><label class="row small"><input type="color" id="g2" value="' + (l.glowRight || '#2F7BFF') + '"> Right</label></div>' : '') +
          '<p class="small muted" style="margin:8px 0 0">' + (l.glow === 'match' ? 'The glass box takes its light from your company colours, so the logo looks like part of your brand.' : l.glow === 'signature' ? 'The original Liquid colours: pink on the left, blue on the right.' : 'Pick any two colours.') + '</p></div>' : '') +
          '<div class="row"><button class="btn primary" id="lk-save">Save design</button><button class="btn ghost" id="lk-undo">Undo changes</button></div></div>' +
          '<div class="stack"><div class="card"><h3>Preview: ' + A.esc(NAME(target)) + '</h3>' +
            '<div class="plate-dark pv-plate" style="padding:18px;display:flex;align-items:center;gap:16px;margin-bottom:14px">' + (glass() ? (logo && logoInfo ? A.liquidCo(84, { onDark: true, settings: { company: { name: s.company.name, logo, logoInfo } } }) : !logo ? A.liquidCo(84, { onDark: true, monogram: true, settings: { company: { name: s.company.name } } }) : A.liquid(84, { onDark: true })) : A.liquid(84, { onDark: true })) + '<div style="position:relative;z-index:1"><div class="eyebrow">Point of sale</div><div style="font-family:var(--f-display);font-size:24px" class="metal-text" data-silver>' + A.esc(s.company.name) + '</div>' +
            '<button class="btn small" id="pv-water" style="margin-top:8px">Play the water</button></div></div>' +
            '<div class="row" style="margin-bottom:12px"><button class="btn primary">Main button</button><button class="btn">Normal button</button><span class="pill info">New stock</span><span class="pill out">Out</span><span class="pill ok">In stock</span></div>' +
            '<div class="row" style="margin-bottom:12px"><div class="seg"><button class="on">Today</button><button>Week</button><button>Month</button></div></div>' +
            '<div class="row"><label class="switch"><input type="checkbox" checked><i></i> A switch</label><label class="row small"><input type="checkbox" checked> A tick box</label><label class="row small"><input type="checkbox"> Another</label></div>' +
            (glass() ? '<p class="small muted" style="margin:12px 0 0">Light on the logo now: <span class="pill" style="background:linear-gradient(90deg,' + glowNow[0] + ' 0 50%,' + glowNow[1] + ' 50%);width:46px;height:18px;padding:0"></span></p>' : '') +
          '</div></div></div>';
        if (logo) { const cs = await A.coloursFromImage(logo); A.$('#sugg').innerHTML = cs.length ? '<span class="small muted" style="width:100%">From your logo: tap for the main colour, Shift-tap for the second</span>' + cs.map(x => '<div class="swatch" data-c="' + x + '" style="background:' + x + '"></div>').join('') : ''; A.$$('[data-c]').forEach(w => w.onclick = e => { setColour(e.shiftKey ? 'accent' : 'primary', w.dataset.c); preview(); draw(); }); }
        const upload = async () => {
          const res = await A.uploadLogo(); if (!res) return;
          logo = res.logo; logoInfo = res.info; l.primary = res.theme.primary; l.accent = res.theme.accent; l.glow = 'match';
          if (!glass()) setRec({ own: false, primary: res.theme.primary, accent: res.theme.accent });
          preview(); await draw(); A.toast('Logo and colours set. Press Save to keep them.', 'ok');
          if (A.motion) setTimeout(() => A.motion.pour(), 200);
        };
        A.$('#lg').onclick = upload;
        const lc = A.$('#lgc'); if (lc) lc.onclick = upload;
        const lx = A.$('#lgx'); if (lx) lx.onclick = () => { logo = ''; logoInfo = null; draw(); };
        A.$$('#lookFor button').forEach(b => b.onclick = () => { target = b.dataset.v; preview(); draw(); });
        A.$$('[data-ti]').forEach(b => b.onclick = () => {
          const p = PRESETS[+b.dataset.ti];
          if (glass()) { l.primary = p[1]; l.accent = p[2]; l.theme = p[3]; l.side = p[4]; } else setRec({ own: false, primary: p[1], accent: p[2], theme: p[3] });
          preview(); draw();
        });
        const own = A.$('[data-own]'); if (own) own.onclick = () => { setRec({ own: true, theme: A.NATIVE_SHADE[target] || 'light' }); preview(); draw(); };
        A.$('#c1').oninput = e => { setColour('primary', e.target.value); preview(); };
        A.$('#c2').oninput = e => { setColour('accent', e.target.value); preview(); };
        A.$('#c1').onchange = A.$('#c2').onchange = () => draw();
        A.$$('#shade button').forEach(b => b.onclick = () => { if (glass()) l.theme = b.dataset.v; else setRec({ theme: b.dataset.v }); preview(); draw(); });
        A.$$('.seg[data-k] button').forEach(b => b.onclick = () => { l[b.parentNode.dataset.k] = b.dataset.v; preview(); draw(); });
        A.$$('#glowSeg button').forEach(b => b.onclick = () => { l.glow = b.dataset.g; preview(); draw(); });
        A.$$('[data-prev]', el).forEach(p => { p.innerHTML = A.miniLogo(p.dataset.prev); });
        // Picking everyone's look also shows it here, so its colours can be set at once.
        A.$$('[data-lmode]').forEach(b => b.onclick = () => { l.mode = b.dataset.lmode; target = l.mode; preview(); draw(); });
        A.$('#lk-lock').onchange = e => { l.lockMode = e.target.checked; };
        const g1 = A.$('#g1'), g2 = A.$('#g2');
        if (g1) { g1.onchange = e => { l.glowLeft = e.target.value.toUpperCase(); preview(); draw(); }; g2.onchange = e => { l.glowRight = e.target.value.toUpperCase(); preview(); draw(); }; }
        A.$('#pv-water').onclick = () => { if (A.motion) A.motion.pour(true); };
        A.$('#lk-save').onclick = async () => { if (await saveSettings({ look: l, company: logo === s.company.logo ? {} : { logo, logoInfo } }, 'Your new design is saved.')) A.renderShell(); };
        A.$('#lk-undo').onclick = () => { A.applyLook(s.look); A.go(A.state.view); };
      };
      // A main or second colour picked by hand: for Glass Effect the company colours, for any other look its own theme.
      const setColour = (k, v) => { v = String(v).toUpperCase(); if (glass()) l[k] = v; else setRec({ own: false, [k]: v }); };
      // The preview shows the look being changed with these colours; the person's Animations switch is kept.
      const preview = () => A.applyLook(Object.assign({}, l, { mode: target, lockMode: true }), { prefs: { motion: userMotion } });
      preview();
      draw();
    },
    receipt(el, s) {
      const R = window.Receipt;
      const r = JSON.parse(JSON.stringify(s.receipt));
      r.logo = Object.assign({ show: true, size: 'M', image: '', style: 'bw' }, r.logo);
      r.details = Object.assign({ tagline: false, address: true, phone: true, email: false, kraPin: true }, r.details);
      r.etr = Object.assign({ cuSerial: '', note: '' }, r.etr);
      r.socials = r.socials || []; r.qrs = r.qrs || []; r.hidden = r.hidden || [];
      r.order = R.orderOf(r);
      if (r.showVatSummary === false && r.hidden.indexOf('vat') < 0) r.hidden.push('vat');
      const vat = s.tax.vatRegistered ? s.tax.vatRate : 0;
      const sample = { number: 'KAM-000123', at: new Date().toISOString(), branch: A.branchName(), cashier: A.state.user.name, payment: 'cash', status: 'complete', customer: '',
        lines: [{ name: 'V Groove Gate Rollers 100mm', qty: 2, price_cents: 120000, discount_cents: 0, vat_rate: vat, vat_cents: Math.round(240000 * vat / (100 + vat)), total_cents: 240000 },
          { name: 'Square tube 1in (m)', qty: 2.5, price_cents: 15050, discount_cents: 1250, vat_rate: vat, vat_cents: Math.round(36375 * vat / (100 + vat)), total_cents: 36375 }],
        discount_cents: 1250, total_cents: 276375, tendered_cents: 300000, change_cents: 23625 };
      sample.vat_cents = sample.lines.reduce((t, l) => t + l.vat_cents, 0);
      const out = () => { r.showVatSummary = r.hidden.indexOf('vat') < 0; return r; };
      const settings = () => Object.assign({}, s, { receipt: out() });
      const seg = (id, val, opts) => '<div class="seg" id="' + id + '">' + opts.map(o => '<button data-v="' + o[0] + '" class="' + (String(val) === String(o[0]) ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>';
      const sw = (id, on, text) => '<label class="switch"><input type="checkbox" id="' + id + '"' + (on ? ' checked' : '') + '><i></i> ' + text + '</label>';
      const group = (title, hint, body) => '<div class="card stack rd-group"><div><h3>' + title + '</h3>' + (hint ? '<p class="small muted" style="margin:2px 0 0">' + hint + '</p>' : '') + '</div>' + body + '</div>';
      const co = s.company;
      el.innerHTML = '<div class="rd"><div class="stack rd-form">' +
        group('Paper and text', 'Match the paper roll in your receipt printer.',
          '<div class="row"><div><div class="eyebrow">Paper width</div>' + seg('rw', r.width, [[58, '58 mm'], [80, '80 mm']]) + '</div>' +
          '<div><div class="eyebrow">Text size</div>' + seg('rfs', r.fontSize || 'normal', [['small', 'Small'], ['normal', 'Normal'], ['large', 'Large']]) + '</div></div>' +
          '<label class="field"><span>Printer</span><select id="rp"><option value="">Ask each time</option></select></label><p class="small" id="rpState"></p>' +
          // This computer's own switch (kept on this computer, not for the whole business): only the shop's own computer prints.
          (window.adaptable && window.adaptable.onPhonePrint ? '<label class="switch" style="margin-top:8px"><input type="checkbox" id="rphone"' + (localStorage.getItem('adaptable.phonePrint') === '1' ? ' checked' : '') + '><i></i> Print sales made on phones here</label><p class="small muted" style="margin:4px 0 0">A sale made on the Liquid phone app (from anywhere) prints its receipt on this printer at once. Only on this computer, and only for this shop\'s sales. Needs a printer chosen above.</p>' : '')) +
        group('Layout', 'Move parts up or down, and switch off the ones you do not want. The sale itself always prints.', '<div id="rorder" class="rd-order"></div>') +
        group('Logo', 'Printed at the top of every receipt. Thermal printers print in black only.',
          sw('rl-show', r.logo.show, 'Print the logo') +
          '<div class="row"><div><div class="eyebrow">Size</div>' + seg('rl-size', r.logo.size, [['S', 'Small'], ['M', 'Medium'], ['L', 'Large']]) + '</div>' +
          '<div><div class="eyebrow">Print as</div>' + seg('rl-style', r.logo.style, [['bw', 'Sharp black and white'], ['gray', 'Shades of grey']]) + '</div></div>' +
          '<div id="rl-pic"></div>') +
        group('Business details', 'The words come from Settings &gt; Business. Choose which lines print.',
          sw('rd-tagline', r.details.tagline, 'Tagline' + (co.tagline ? ' <span class="muted">(' + A.esc(co.tagline) + ')</span>' : ' <span class="muted">(none saved yet)</span>')) +
          sw('rd-address', r.details.address, 'Address') + sw('rd-phone', r.details.phone, 'Phone') + sw('rd-email', r.details.email, 'Email') + sw('rd-kra', r.details.kraPin, 'KRA PIN')) +
        group('Messages', '',
          '<label class="field"><span>Top message (under your name)</span><textarea id="rh" rows="2" placeholder="For example: Gates, grills and frames made to order">' + A.esc(r.header) + '</textarea></label>' +
          '<label class="field"><span>Bottom message</span><textarea id="rf" rows="3">' + A.esc(r.footer) + '</textarea></label>' +
          sw('rc', r.showCashier !== false, 'Show who served the customer')) +
        group('Social media', 'Up to 8. Each prints with its own small icon.',
          '<label class="field"><span>Heading above them</span><input id="rst" value="' + A.esc(r.socialsTitle == null ? 'Follow us' : r.socialsTitle) + '" placeholder="Follow us"></label><div id="rsoc" class="stack"></div>') +
        group('QR codes', 'Up to 4. A customer scans them with a phone camera. Put a web link, a WhatsApp link (https://wa.me/2547...), your M-Pesa till or any text. ' +
          'Write {receipt} to put in the receipt number, {total} for the amount, {date} for the day.', '<div id="rqr" class="stack"></div>') +
        group('ETR and tax details', 'Prints your KRA PIN with your control unit (CU) serial number and a note. Liquid is not connected to KRA eTIMS yet, so it cannot print a KRA invoice number or KRA check QR code. Those will print here once eTIMS is connected.',
          '<label class="field"><span>CU serial number</span><input id="re-cu" value="' + A.esc(r.etr.cuSerial) + '" placeholder="From your ETR or eTIMS device"></label>' +
          '<label class="field"><span>Note</span><input id="re-note" value="' + A.esc(r.etr.note) + '" placeholder="For example: Ask for your ETR receipt"></label>') +
        '</div><div class="rd-side"><div class="rd-sticky"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Live preview</h3><span class="small muted">Exactly what prints</span></div>' +
        '<div class="receipt-frame"><iframe id="rpv"></iframe></div>' +
        '<div class="row"><button class="btn primary" id="r-save">' + A.icon('check') + ' Save receipt</button><button class="btn" id="r-test">' + A.icon('print') + ' Test print</button><button class="btn ghost" id="r-undo">Undo changes</button></div></div></div></div>';

      let t = 0;
      const upd = (now) => {
        clearTimeout(t);
        t = setTimeout(() => {
          const f = A.$('#rpv'); if (!f) return;
          f.style.width = Math.round((Number(r.width) === 58 ? 58 : 80) * 3.78) + 'px';
          f.onload = () => { try { f.style.height = (f.contentDocument.body.scrollHeight + 8) + 'px'; } catch (e) { f.style.height = '640px'; } };
          f.srcdoc = R.render(sample, settings());
        }, now ? 0 : 120);
      };
      const segOn = (id, fn) => A.$$('#' + id + ' button').forEach(b => b.onclick = () => { A.$$('#' + id + ' button').forEach(x => x.classList.toggle('on', x === b)); fn(b.dataset.v); upd(); });
      segOn('rw', v => { r.width = +v; });
      segOn('rfs', v => { r.fontSize = v; });
      segOn('rl-size', v => { r.logo.size = v; });
      segOn('rl-style', v => { r.logo.style = v; });
      A.$('#rl-show').onchange = e => { r.logo.show = e.target.checked; upd(); };
      [['rd-tagline', 'tagline'], ['rd-address', 'address'], ['rd-phone', 'phone'], ['rd-email', 'email'], ['rd-kra', 'kraPin']].forEach(p => { A.$('#' + p[0]).onchange = e => { r.details[p[1]] = e.target.checked; upd(); }; });
      A.$('#rh').oninput = e => { r.header = e.target.value; upd(); };
      A.$('#rf').oninput = e => { r.footer = e.target.value; upd(); };
      A.$('#rc').onchange = e => { r.showCashier = e.target.checked; upd(); };
      A.$('#rst').oninput = e => { r.socialsTitle = e.target.value; upd(); };
      A.$('#re-cu').oninput = e => { r.etr.cuSerial = e.target.value; upd(); };
      A.$('#re-note').oninput = e => { r.etr.note = e.target.value; upd(); };

      // Layout: each part with up, down and a show switch.
      const drawOrder = () => {
        const box = A.$('#rorder');
        box.innerHTML = r.order.map((id, i) => {
          const b = R.BLOCKS.find(x => x.id === id), on = b.fixed || r.hidden.indexOf(id) < 0;
          return '<div class="rd-row' + (on ? '' : ' off') + '"><span class="rd-num">' + (i + 1) + '</span><b>' + b.name + '</b>' +
            '<button class="btn ghost small icon-only" data-up="' + i + '" title="Move up"' + (i ? '' : ' disabled') + '>' + A.icon('up', 16) + '</button>' +
            '<button class="btn ghost small icon-only" data-dn="' + i + '" title="Move down"' + (i < r.order.length - 1 ? '' : ' disabled') + '>' + A.icon('down', 16) + '</button>' +
            (b.fixed ? '<span class="small muted rd-fixed">Always</span>' : '<label class="switch" title="Print this part"><input type="checkbox" data-show="' + id + '"' + (on ? ' checked' : '') + '><i></i></label>') + '</div>';
        }).join('');
        const swap = (i, j) => { const x = r.order[i]; r.order[i] = r.order[j]; r.order[j] = x; drawOrder(); upd(); };
        A.$$('[data-up]', box).forEach(b => b.onclick = () => swap(+b.dataset.up, +b.dataset.up - 1));
        A.$$('[data-dn]', box).forEach(b => b.onclick = () => swap(+b.dataset.dn, +b.dataset.dn + 1));
        A.$$('[data-show]', box).forEach(c => c.onchange = () => {
          const id = c.dataset.show; r.hidden = r.hidden.filter(x => x !== id); if (!c.checked) r.hidden.push(id);
          c.closest('.rd-row').classList.toggle('off', !c.checked); upd();
        });
      };

      // Printer logo: by default the company logo; a separate one can be added just for receipts.
      const drawPic = () => {
        const src = r.logo.image || co.logo;
        A.$('#rl-pic').innerHTML = '<div class="row" style="align-items:center"><div class="dropzone rd-logo" id="rl-drop">' + (src ? '<img src="' + A.esc(src) + '" alt="">' : A.icon('upload', 22)) + '</div>' +
          '<div class="stack" style="gap:6px"><span class="small">' + (r.logo.image ? '<b>Receipt logo</b> (only used on receipts)' : co.logo ? 'Using your <b>company logo</b>' : 'No logo yet') + '</span>' +
          '<div class="row"><button class="btn small" id="rl-pick">' + A.icon('upload', 15) + ' ' + (r.logo.image ? 'Change receipt logo' : 'Use a different logo on receipts') + '</button>' +
          (r.logo.image ? '<button class="btn ghost small" id="rl-x">Back to company logo</button>' : '') + '</div>' +
          '<span class="small muted">Tip: a plain black logo on white prints sharpest.</span></div></div><input type="file" id="rl-file" accept="image/*" class="hidden">';
        const set = url => toPrintable(url).then(u => { r.logo.image = u; drawPic(); upd(); }).catch(() => A.toast('That picture could not be read.', 'err'));
        const pick = async () => { if (window.adaptable) { const f = await window.adaptable.openFile('image'); if (f && f.dataUrl) set(f.dataUrl); } else A.$('#rl-file').click(); };
        A.$('#rl-pick').onclick = pick; A.$('#rl-drop').onclick = pick;
        A.$('#rl-file').onchange = e => { const f = e.target.files[0]; if (f) { const fr = new FileReader(); fr.onload = () => set(fr.result); fr.readAsDataURL(f); } };
        const x = A.$('#rl-x'); if (x) x.onclick = () => { r.logo.image = ''; drawPic(); upd(); };
      };
      // Shrinks the picture to the printer's width (576 dots on 80 mm) on a white background.
      const toPrintable = url => new Promise((ok, no) => {
        const img = new Image();
        img.onload = () => {
          const k = Math.min(1, 576 / img.width, 300 / img.height), c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
          const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
          ok(c.toDataURL('image/png'));
        };
        img.onerror = no; img.src = url;
      });

      const PLAT = R.SOCIALS;
      const drawSoc = () => {
        const box = A.$('#rsoc');
        box.innerHTML = r.socials.map((x, i) => '<div class="rd-line"><select data-sp="' + i + '">' + PLAT.map(p => '<option value="' + p[0] + '"' + (p[0] === x.platform ? ' selected' : '') + '>' + p[1] + '</option>').join('') + '</select>' +
          '<input data-sh="' + i + '" value="' + A.esc(x.handle) + '" placeholder="' + (x.platform === 'website' ? 'premiumgateandframe.com' : x.platform === 'whatsapp' ? '0712 345678' : '@yourname') + '">' +
          '<button class="btn ghost small icon-only" data-sx="' + i + '" title="Remove">' + A.icon('trash', 16) + '</button></div>').join('') +
          (r.socials.length < 8 ? '<button class="btn small" id="rsoc-add">' + A.icon('plus', 15) + ' Add social media</button>' : '');
        A.$$('[data-sp]', box).forEach(e => e.onchange = () => { r.socials[+e.dataset.sp].platform = e.value; drawSoc(); upd(); });
        A.$$('[data-sh]', box).forEach(e => e.oninput = () => { r.socials[+e.dataset.sh].handle = e.value; upd(); });
        A.$$('[data-sx]', box).forEach(e => e.onclick = () => { r.socials.splice(+e.dataset.sx, 1); drawSoc(); upd(); });
        const add = A.$('#rsoc-add'); if (add) add.onclick = () => { r.socials.push({ platform: PLAT[r.socials.length % PLAT.length][0], handle: '' }); drawSoc(); const last = A.$$('[data-sh]', box).pop(); if (last) last.focus(); };
      };
      const drawQr = () => {
        const box = A.$('#rqr');
        box.innerHTML = r.qrs.map((x, i) => '<div class="rd-qr"><div class="stack" style="gap:6px;flex:1"><input data-ql="' + i + '" value="' + A.esc(x.label) + '" placeholder="Words under the code, e.g. Visit our shop online">' +
          '<input data-qc="' + i + '" value="' + A.esc(x.content) + '" placeholder="What the code opens, e.g. https://premiumgateandframe.com">' +
          '<div class="row"><span class="small muted">Size</span>' + seg('qs' + i, x.size || 'M', [['S', 'S'], ['M', 'M'], ['L', 'L']]) +
          '<button class="btn ghost small" data-qx="' + i + '">' + A.icon('trash', 15) + ' Remove</button></div></div></div>').join('') +
          (r.qrs.length < 4 ? '<button class="btn small" id="rqr-add">' + A.icon('plus', 15) + ' Add a QR code</button>' : '');
        A.$$('[data-ql]', box).forEach(e => e.oninput = () => { r.qrs[+e.dataset.ql].label = e.value; upd(); });
        A.$$('[data-qc]', box).forEach(e => e.oninput = () => { r.qrs[+e.dataset.qc].content = e.value; upd(); });
        r.qrs.forEach((x, i) => segOn('qs' + i, v => { x.size = v; }));
        A.$$('[data-qx]', box).forEach(e => e.onclick = () => { r.qrs.splice(+e.dataset.qx, 1); drawQr(); upd(); });
        const add = A.$('#rqr-add'); if (add) add.onclick = () => { r.qrs.push({ label: '', content: '', size: 'M' }); drawQr(); const last = A.$$('[data-qc]', box).pop(); if (last) last.focus(); };
      };
      drawOrder(); drawPic(); drawSoc(); drawQr(); upd(true);
      // Every printer Windows knows (USB, network or Wi-Fi) is listed. A saved printer that is missing is shown as not connected.
      let printers = [];
      const rpState = () => { const st = A.$('#rpState'); if (!st) return; const found = printers.some(p => p.name === r.printer);
        st.className = 'small ' + (!r.printer ? 'muted' : found ? 'good' : 'bad');
        st.textContent = !r.printer ? 'Windows asks which printer each time. ' + (printers.length ? printers.length + ' printer' + (printers.length === 1 ? '' : 's') + ' found.' : 'No printers found on this computer yet.')
          : found ? 'Connected. Press Print a test receipt to check the paper and layout.' : 'Not connected now. Switch it on and check the cable or Wi-Fi, or pick another printer.'; };
      if (window.adaptable) window.adaptable.printers().then(list => { printers = list; const sel = A.$('#rp'); if (!sel) return; list.forEach(p => { const o = document.createElement('option'); o.value = p.name; o.textContent = p.name + (p.isDefault ? ' (Windows default)' : ''); if (p.name === r.printer) o.selected = true; sel.appendChild(o); });
        if (r.printer && !list.some(p => p.name === r.printer)) { const o = document.createElement('option'); o.value = r.printer; o.textContent = r.printer + ' (not connected)'; o.selected = true; sel.appendChild(o); }
        rpState(); });
      A.$('#rp').onchange = e => { r.printer = e.target.value; rpState(); };
      const rph = A.$('#rphone'); if (rph) rph.onchange = () => { localStorage.setItem('adaptable.phonePrint', rph.checked ? '1' : '0'); A.toast(rph.checked ? 'Sales made on phones now print here.' : 'Sales made on phones no longer print here.', 'ok'); };
      const clean = () => Object.assign({}, out(), { socials: r.socials.filter(x => x.handle.trim()), qrs: r.qrs.filter(x => x.content.trim()) });
      A.$('#r-save').onclick = async () => { const saved = await saveSettings({ receipt: clean() }, 'Receipt saved. Every receipt prints like this now.'); if (saved) { s = saved; } };
      A.$('#r-test').onclick = () => A.printReceipt(sample, Object.assign({}, s, { receipt: clean() }));
      A.$('#r-undo').onclick = () => SET.receipt(el, s);
    },
    /* A4 invoices, quotations and delivery notes: what prints at the bottom, and the office printer. */
    invoice(el, s) {
      const v = Object.assign({ payDetails: '', terms: '', footer: '', printer: '', showLogo: true }, s.invoice || {});
      const vat = s.tax.vatRegistered ? s.tax.vatRate : 0;
      const sample = { number: 'KAM-000123', at: new Date().toISOString(), branch: A.branchName(), cashier: A.state.user.name, payment: 'split', status: 'complete', customer: 'Acme Builders Ltd',
        customer_info: { phone: '0712 345 678', address: 'Box 12, Ruiru', kraPin: 'P051234567X', email: '' },
        lines: [{ line_no: 1, product_code: 'GATE-01', name: 'Sliding gate 4m, black', qty: 1, price_cents: 1480000, discount_cents: 0, vat_rate: vat, vat_cents: Math.round(1480000 * vat / (100 + vat)), total_cents: 1480000 },
          { line_no: 2, product_code: 'RL-100', name: 'V Groove Gate Rollers 100mm', qty: 4, price_cents: 120000, discount_cents: 20000, vat_rate: vat, vat_cents: Math.round(460000 * vat / (100 + vat)), total_cents: 460000 }],
        discount_cents: 20000, total_cents: 1940000, payments: [{ method: 'mpesa', amount_cents: 1000000, ref: 'UKN6C2HXQJ' }, { method: 'credit', amount_cents: 940000 }], returns: [] };
      el.innerHTML = '<div class="rd"><div class="stack rd-form"><div class="card stack"><div><h3>A4 invoices, quotations and delivery notes</h3><p class="small muted" style="margin:2px 0 0">Open any sale (Recent sales) and press A4 invoice or Delivery note; open a quotation and press A4. Print on an office printer or save as a PDF to send by WhatsApp or email.</p></div>' +
        '<label class="switch"><input type="checkbox" id="iv-logo"' + (v.showLogo !== false ? ' checked' : '') + '><i></i> Print the company logo in colour</label>' +
        '<label class="field"><span>How to pay (prints on invoices and quotations)</span><textarea id="iv-pay" rows="4" placeholder="e.g. M-Pesa Paybill 123456, account: your invoice number&#10;Bank: Co-op Bank, Kamakis branch, account 0112...">' + A.esc(v.payDetails) + '</textarea></label>' +
        '<label class="field"><span>Terms</span><textarea id="iv-terms" rows="4" placeholder="e.g. Goods once sold are not returnable after 7 days. Payment due within 30 days.">' + A.esc(v.terms) + '</textarea></label>' +
        '<label class="field"><span>Bottom line</span><input id="iv-foot" type="text" value="' + A.esc(v.footer) + '" placeholder="e.g. Thank you for building with us"></label>' +
        '<label class="field"><span>A4 printer</span><select id="iv-pr"><option value="">Ask each time</option></select></label>' +
        '<label class="field"><span>Label printer (for barcode labels on a roll)</span><select id="iv-lp"><option value="">Ask each time</option></select></label>' +
        '<p class="small muted">Your business name, address, phone, email and KRA PIN come from Settings, Business. The customer\'s KRA PIN and address come from their customer card.</p>' +
        '<div class="row"><button class="btn primary" id="iv-save">Save</button><button class="btn" id="iv-view">' + A.icon('quote', 18) + ' Preview a sample</button></div></div></div></div>';
      if (window.adaptable) window.adaptable.printers().then(list => [['#iv-pr', v.printer], ['#iv-lp', v.labelPrinter || '']].forEach(([id, cur]) => { const sel = A.$(id); if (!sel) return;
        list.forEach(p => { const o = document.createElement('option'); o.value = p.name; o.textContent = p.name + (p.isDefault ? ' (Windows default)' : ''); if (p.name === cur) o.selected = true; sel.appendChild(o); });
        if (cur && !list.some(p => p.name === cur)) { const o = document.createElement('option'); o.value = cur; o.textContent = cur + ' (not connected)'; o.selected = true; sel.appendChild(o); } }));
      const read = () => ({ payDetails: A.$('#iv-pay').value, terms: A.$('#iv-terms').value, footer: A.$('#iv-foot').value, printer: A.$('#iv-pr').value, labelPrinter: A.$('#iv-lp').value, showLogo: A.$('#iv-logo').checked });
      A.$('#iv-save').onclick = async () => { const saved = await saveSettings({ invoice: read() }, 'Saved. Every A4 paper prints like this now.'); if (saved) A.state.settings = saved; };
      A.$('#iv-view').onclick = () => { const keep = A.state.settings; A.state.settings = Object.assign({}, keep, { invoice: read() }); A.showPaper(sample, 'invoice'); A.state.settings = keep; };
    },
    expenses(el, s) {
      const e = s.expenses || { on: true, categories: [] };
      el.innerHTML = '<div class="card" style="max-width:620px"><h3>Expenses</h3><p class="muted">Record what the business pays out (rent, lunch, fuel, transport, commission) with the M-Pesa code, and let staff ask to be paid. Switch it off if you keep expenses somewhere else.</p>' +
        '<label class="switch"><input type="checkbox" id="x-on"' + (e.on !== false ? ' checked' : '') + '><i></i> Use the Expenses screen</label>' +
        '<label class="field" style="margin-top:14px"><span>Categories, one per line</span><textarea id="x-cats" rows="12" style="width:100%">' + A.esc((e.categories || []).join('\n')) + '</textarea></label>' +
        '<p class="small muted">Renaming a category here does not change expenses already recorded under the old name.</p>' +
        '<button class="btn primary" id="x-save">Save</button></div>';
      A.$('#x-save').onclick = async () => { if (await saveSettings({ expenses: { on: A.$('#x-on').checked, categories: A.$('#x-cats').value.split('\n') } })) A.renderShell(); };
    },
    points(el, s) {
      const L = s.loyalty || { on: false, spendPerCents: 10000, pointCents: 100, minPoints: 100 };
      const ksh = c => String(c / 100);
      el.innerHTML = '<div class="card" style="max-width:620px"><h3>Loyalty points</h3><p class="muted">Saved customers earn points on what they buy and use them on a later sale as money off. Points come off the price like a discount, so VAT and profit stay exact. A return takes back the points of what came back; a void undoes them all.</p>' +
        '<label class="switch"><input type="checkbox" id="lo-on"' + (L.on ? ' checked' : '') + '><i></i> Customers earn and use points</label>' +
        '<div class="cols-2" style="margin-top:14px"><label class="field"><span>One point for every KSh</span><input id="lo-per" type="text" inputmode="decimal" value="' + ksh(L.spendPerCents) + '"></label>' +
        '<label class="field"><span>One point is worth KSh</span><input id="lo-val" type="text" inputmode="decimal" value="' + ksh(L.pointCents) + '"></label></div>' +
        '<label class="field" style="max-width:290px"><span>Points can be used from</span><input id="lo-min" type="text" inputmode="numeric" value="' + L.minPoints + '"></label>' +
        '<p class="small muted" id="lo-say"></p>' +
        '<button class="btn primary" id="lo-save">Save</button></div>';
      const say = () => {
        const per = A.num(A.$('#lo-per').value), val = A.num(A.$('#lo-val').value);
        A.$('#lo-say').textContent = per > 0 && val > 0 ? 'A customer who spends ' + A.money(Math.round(per * 100 * 100)) + ' earns 100 points, worth ' + A.money(Math.round(val * 100 * 100)) + ' off a later sale (' + (Math.round(val / per * 10000) / 100) + '% back).' : '';
      };
      ['#lo-per', '#lo-val'].forEach(q => A.$(q).oninput = say); say();
      A.$('#lo-save').onclick = () => saveSettings({ loyalty: { on: A.$('#lo-on').checked, spendPer: A.$('#lo-per').value, pointValue: A.$('#lo-val').value, minPoints: A.num(A.$('#lo-min').value) } });
    },
    tax(el, s) {
      el.innerHTML = '<div class="card" style="max-width:620px"><h3>VAT</h3><p class="muted">Prices are entered including VAT. When VAT is on, Liquid works out the VAT inside each sale and shows it on receipts and reports.</p>' +
        '<label class="switch"><input type="checkbox" id="v-on"' + (s.tax.vatRegistered ? ' checked' : '') + '><i></i> This business is registered for VAT</label>' +
        '<label class="field" style="margin-top:14px;max-width:200px"><span>Standard rate %</span><input id="v-rate" type="text" value="' + s.tax.vatRate + '"></label>' +
        '<p class="small muted">Products marked zero-rated or exempt never carry VAT. Change that per product on the Products screen. KRA eTIMS comes in a later update.</p>' +
        '<button class="btn primary" id="v-save">Save</button></div>';
      A.$('#v-save').onclick = () => saveSettings({ tax: { vatRegistered: A.$('#v-on').checked, vatRate: A.num(A.$('#v-rate').value) } });
    },
    async users(el) {
      const users = await A.call('staffOverview');
      const me = A.state.user, sales = A.state.settings.sales || {};
      // Employee phones are made here on the shop computer only (they connect to this computer through Liquid HQ).
      const hqx = window.adaptable && window.adaptable.hq ? await window.adaptable.hq('status') : null;
      const hqOn = !!(hqx && hqx.ok && hqx.value.linked), phones = hqOn ? hqx.value.staff || [] : [];
      const phoneOf = id => phones.find(p => p.userId === id);
      // The owner's own phone is the Liquid HQ phone (Settings, HQ); employee phones are for everyone else.
      const phoneCell = u => !hqx || u.pending || !u.active || u.role === 'owner' ? '' : phoneOf(u.id)
        ? '<span class="pill ok" data-tip="This person sells from their own phone. Only they can sign in on it.">Phone on</span> <button class="btn small ghost" data-phone="' + u.id + '">Show</button>'
        : '<button class="btn small" data-phone="' + u.id + '">Phone link</button>';
      // What each role can do. Kept in step with the checks in core/service.js.
      const CAN = [
        ['Sell, hold sales, add customers, take customer payments', 1, 1, 1, 1],
        ['Make, print, sell and cancel quotations', 1, 1, 1, 1],
        ['Start, end and take over shifts', 1, 1, 1, 1],
        ['Ask for stock counts, transfers, voids and returns (an admin approves)', 1, 1, 1, 1],
        ['Confirm transfers that arrive', 1, 1, 1, 1],
        ['Ask to be paid for an expense (a manager pays it)', 1, 1, 1, 1],
        ['Products, suppliers, orders, deliveries; record and pay expenses', 0, 1, 1, 1],
        ['Reports, profit and buying prices', 0, 1, 1, 1],
        ['Change selling prices, wholesale prices, packs and credit limits', 0, 0, 1, 1],
        ['Approve stock changes, voids, returns and new accounts; decline or cancel expenses', 0, 0, 1, 1],
        ['Staff, settings, branches, cloud and backups', 0, 0, 1, 1],
        ['Add or change an owner', 0, 0, 0, 1]
      ];
      const yes = '<span class="good">' + A.icon('check', 18) + '</span>', no = '<span class="muted">-</span>';
      el.innerHTML = '<div class="row" style="margin-bottom:12px"><p class="muted grow" style="margin:0">Everyone who can sign in, what they did this month and what their role lets them do.</p><button class="btn primary" id="u-add">' + A.icon('plus') + ' Add staff</button></div>' +
        '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Name</th><th>Role</th><th class="num">Sales this month</th><th class="num">Shifts</th><th>Last signed in</th><th>Status</th>' + (hqx ? '<th>Own phone</th>' : '') + '<th></th></tr>' +
        users.map(u => '<tr><td><span class="avatar" style="margin-right:8px">' + A.esc(A.initials(u.name)) + '</span>' + A.esc(u.name) + (u.email ? '<div class="small muted">' + A.esc(u.email) + '</div>' : '') + '</td><td style="text-transform:capitalize">' + A.esc(u.role) + '</td>' +
          '<td class="num">' + A.money(u.salesMonthCents) + '<div class="small muted">' + u.salesMonth + ' sale' + (u.salesMonth === 1 ? '' : 's') + '</div></td><td class="num">' + u.shiftsMonth + '</td>' +
          '<td class="small">' + (u.lastLogin ? A.time(u.lastLogin) : '<span class="muted">Never</span>') + '</td>' +
          '<td>' + (u.pending ? '<span class="pill low">Waiting</span>' : !u.active ? '<span class="pill">Off</span>' : u.openShift ? '<span class="pill ok">On shift</span>' : '<span class="pill ok">Active</span>') + '</td>' +
          (hqx ? '<td style="white-space:nowrap">' + phoneCell(u) + '</td>' : '') +
          '<td class="right">' + ((u.role !== 'owner' || me.role === 'owner') ? '<button class="btn small" data-edit="' + u.id + '">Edit</button>' : '') + '</td></tr>').join('') + '</table></div>' +
        '<div class="card" style="margin-top:14px"><h3>Shifts</h3><label class="switch"><input type="checkbox" id="u-use"' + (sales.shiftsOn ? ' checked' : '') + '><i></i> Use shifts (for bars, clubs and restaurants)</label>' +
        '<p class="small muted" style="margin:6px 0 0">A shop does not need shifts: every sale already shows who sold it, when and how it was paid, in each person\'s own account. Shifts are for places where one cash drawer changes hands during the day and is counted at each change.</p>' +
        (sales.shiftsOn ? '<label class="switch" style="margin-top:10px"><input type="checkbox" id="u-shift"' + (sales.requireShift ? ' checked' : '') + '><i></i> Each person starts their own shift before selling</label>' +
        '<p class="small muted" style="margin:6px 0 0">When on, every sale is recorded under the person whose shift is open. When someone new comes in, they take over: you count the drawer together, the old shift closes with a Z report and the new one starts with that cash.</p>' : '') + '</div>' +
        '<div class="card" style="margin-top:14px;padding:6px 8px"><h3 style="margin:10px 8px">What each role can do</h3><table class="t perm"><tr><th></th><th class="c">Cashier</th><th class="c">Accountant</th><th class="c">Admin</th><th class="c">Owner</th></tr>' +
        CAN.map(r => '<tr><td>' + r[0] + '</td>' + r.slice(1).map(v => '<td class="c">' + (v ? yes : no) + '</td>').join('') + '</tr>').join('') + '</table></div>';
      A.$('#u-use').onchange = async e => {
        const r = await A.try('updateSettings', { sales: { useShifts: e.target.checked } });
        if (r) { A.state.settings = r; A.toast(e.target.checked ? 'Shifts are on.' : 'Shifts are off. Staff just sign in and sell.', 'ok'); if (A.shiftChip) A.shiftChip(); A.go('settings'); }
        else e.target.checked = !e.target.checked;
      };
      if (A.$('#u-shift')) A.$('#u-shift').onchange = async e => {
        const r = await A.try('updateSettings', { sales: { requireShift: e.target.checked } });
        if (r) { A.state.settings = r; A.toast(e.target.checked ? 'Staff now start a shift before selling.' : 'Selling no longer needs a shift.', 'ok'); }
        else e.target.checked = !e.target.checked;
      };
      const roles = me.role === 'owner' ? ['cashier', 'accountant', 'admin', 'owner'] : ['cashier', 'accountant', 'admin'];
      const form = u => {
        const m = A.modal('<div class="mh"><h2>' + (u ? 'Edit ' + A.esc(u.name) : 'Add staff') + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
          (u ? '' : '<label class="field"><span>Name</span><input id="u-name" type="text" autofocus></label>') +
          '<label class="field"><span>Role</span><select id="u-role">' + roles.map(r => '<option value="' + r + '"' + (u && u.role === r ? ' selected' : '') + '>' + r[0].toUpperCase() + r.slice(1) + '</option>').join('') + '</select></label>' +
          '<label class="field"><span>Email (for approvals later)</span><input id="u-email" type="email" value="' + A.esc(u ? u.email || '' : '') + '"></label>' +
          '<label class="field"><span>' + (u ? 'New PIN (leave empty to keep)' : 'PIN (4 to 8 digits)') + '</span><input id="u-pin" type="password" inputmode="numeric" maxlength="8"></label>' +
          (u && u.id !== me.id ? '<label class="switch"><input type="checkbox" id="u-active"' + (u.active ? ' checked' : '') + '><i></i> Can sign in</label>' : '') +
          '<div class="row end" style="margin-top:16px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Save</button></div>');
        m.querySelector('[data-save]').onclick = async () => {
          const pin = A.$('#u-pin').value;
          const r = u ? await A.try('updateUser', Object.assign({ id: u.id, role: A.$('#u-role').value, email: A.$('#u-email').value }, pin ? { pin } : {}, A.$('#u-active') ? { active: A.$('#u-active').checked } : {}))
            : await A.try('addUser', { name: A.$('#u-name').value, role: A.$('#u-role').value, email: A.$('#u-email').value, pin });
          if (r) { A.closeModal(); A.toast('Saved.', 'ok'); A.go('settings'); }
        };
      };
      A.$('#u-add').onclick = () => form(null);
      A.$$('[data-phone]').forEach(b => b.onclick = () => staffPhone(users.find(u => u.id === b.dataset.phone), hqOn, !!phoneOf(b.dataset.phone)));
      A.$$('[data-edit]').forEach(b => b.onclick = () => form(users.find(u => u.id === b.dataset.edit)));
    },
    branches(el) {
      el.innerHTML = '<div class="card" style="max-width:620px"><h3>Branches</h3><table class="t">' + A.state.branches.map(b => '<tr><td><b>' + A.esc(b.name) + '</b></td><td class="small muted">Receipts start with ' + A.esc(b.code) + '-</td><td>' + (b.id === A.branchId() ? '<span class="pill info">This computer</span>' : '') + '</td></tr>').join('') + '</table>' +
        '<div class="row" style="margin-top:14px"><input id="br-name" type="text" placeholder="New branch name" class="grow" style="width:auto"><button class="btn primary" id="br-add">Add branch</button></div>' +
        '<p class="small muted">To run a branch on its own computer, link this computer in the Cloud tab, then make a join code for that branch.</p></div>';
      A.$('#br-add').onclick = async () => { if (await A.try('addBranch', { name: A.$('#br-name').value }) !== null) { A.state.branches = await A.call('listBranches'); A.toast('Branch added.', 'ok'); A.go('settings'); } };
    },
    licence(el, s) {
      const l = s.licence || {};
      const head = {
        trial: ['info', 'Free trial', 'Your trial has ' + l.daysLeft + ' day' + (l.daysLeft === 1 ? '' : 's') + ' left (until ' + A.esc(l.expires) + ').'],
        trial_over: ['out', 'Trial ended', 'Your free trial ended on ' + A.esc(l.expires) + '. Everything keeps working; please add a licence.'],
        active: ['ok', 'Licensed', 'Licensed to <b>' + A.esc(l.company) + '</b> · ' + A.esc(l.plan) + ' · ' + l.branches + ' branch' + (l.branches > 1 ? 'es' : '') + ' · until ' + A.esc(l.expires) + '.'],
        expiring: ['low', 'Renew soon', 'Licensed to <b>' + A.esc(l.company) + '</b> until ' + A.esc(l.expires) + ' (' + l.daysLeft + ' days left).'],
        expired: ['out', 'Licence ended', 'The licence for <b>' + A.esc(l.company) + '</b> ended on ' + A.esc(l.expires) + '. Everything keeps working; please renew.']
      }[l.state] || ['', '', ''];
      el.innerHTML = '<div class="card" style="max-width:620px"><h3>Licence</h3><p><span class="pill ' + head[0] + '">' + head[1] + '</span></p><p>' + head[2] + '</p>' +
        '<p class="small muted">Liquid never stops your tills because of the licence. It only reminds you.</p>' +
        (A.state.user.role === 'owner' ? '<label class="field"><span>Licence code from your Liquid seller</span><textarea id="lic" rows="3" style="width:100%;font-family:monospace" placeholder="ADL1...."></textarea></label><button class="btn primary" id="lic-save">Add licence</button>'
          : '<p class="muted">Only the owner can add a licence.</p>') + '</div>';
      const b = A.$('#lic-save');
      if (b) b.onclick = async () => { if (await A.try('setLicence', { code: A.$('#lic').value })) { A.toast('Licence added.', 'ok'); A.state.settings = await A.call('publicSettings'); A.licenceChip(); A.go('settings'); } };
    },
    async pay(el) {
      const c = await A.call('mpesaConfig');
      const unused = await A.call('mpesaUnused');
      const v = (k, d) => A.esc(c[k] != null && c[k] !== '' ? c[k] : (d || ''));
      const sel = (id, opts, cur) => '<select id="' + id + '">' + opts.map(o => '<option value="' + o[0] + '"' + (o[0] === cur ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>';
      el.innerHTML = '<div class="card" style="max-width:680px"><h3>M-Pesa payment prompts</h3>' +
        '<p class="muted">The till sends a prompt to the customer\'s phone; they enter their PIN and the sale completes by itself once Safaricom confirms. You need a Paybill or Till number with M-Pesa Express (STK push) switched on, and keys from the Safaricom developer portal (Daraja). Start with the sandbox keys to try it.</p>' +
        '<p class="small muted">These keys stay on this computer only. Set up each branch computer that takes M-Pesa.</p>' +
        (c.configured ? '<p><span class="pill ok">Set up</span> ' + (c.env === 'production' ? 'Live' : 'Sandbox (test money)') + ' · short code ' + A.esc(c.shortcode) + '</p>' : '') +
        '<div class="row"><label class="field grow"><span>Mode</span>' + sel('m-env', [['sandbox', 'Sandbox (testing)'], ['production', 'Live']], c.env || 'sandbox') + '</label>' +
        '<label class="field grow"><span>Money goes to</span>' + sel('m-type', [['paybill', 'Paybill'], ['till', 'Till (Buy Goods)']], c.type || 'paybill') + '</label></div>' +
        '<div class="row"><label class="field grow"><span>Business short code</span><input id="m-sc" inputmode="numeric" value="' + v('shortcode') + '"></label>' +
        '<label class="field grow"><span>Till number (Buy Goods only)</span><input id="m-till" inputmode="numeric" value="' + v('till') + '"></label></div>' +
        '<label class="field"><span>Consumer key</span><input id="m-key" type="password" autocomplete="off" placeholder="' + (c.configured ? 'Saved (ends ' + A.esc(c.consumerKeyEnd) + '). Leave empty to keep' : '') + '"></label>' +
        '<label class="field"><span>Consumer secret</span><input id="m-sec" type="password" autocomplete="off" placeholder="' + (c.hasSecret ? 'Saved. Leave empty to keep' : '') + '"></label>' +
        '<label class="field"><span>Passkey</span><input id="m-pk" type="password" autocomplete="off" placeholder="' + (c.hasPasskey ? 'Saved. Leave empty to keep' : '') + '"></label>' +
        '<label class="field"><span>Callback address (https)</span><input id="m-cb" value="' + v('callbackUrl', c.suggestedCallback) + '" placeholder="https://your-cloud-address/mpesa/callback/..."></label>' +
        '<p class="small muted" style="margin-top:-6px">Safaricom sends payment results here. The till does not depend on it: it asks Safaricom directly. Once your cloud is online, use its address.</p>' +
        '<label class="field"><span>Account reference on the customer\'s phone (up to 12 letters)</span><input id="m-ref" maxlength="12" value="' + v('accountRef', (A.state.settings.company.name || '').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 12)) + '"></label>' +
        '<div class="row end">' + (c.configured ? '<button class="btn danger" id="m-del">Remove</button><span class="grow"></span>' : '') + '<button class="btn primary" id="m-save">Save</button></div></div>' +
        (unused.length ? '<div class="card" style="max-width:680px;margin-top:16px"><h3>Paid prompts not used for a sale</h3><p class="muted">The customer paid but the sale was not finished, for example because the app was closed. On the Sell screen, ring up the same items, choose M-Pesa, and pick the payment from the list.</p><table class="t"><tr><th>When</th><th>Phone</th><th class="num">Amount</th><th>Request</th></tr>' +
          unused.map(u => '<tr><td>' + A.time(u.at) + '</td><td>' + A.esc(u.phone) + '</td><td class="num">' + A.money(u.amountCents) + '</td><td class="small">' + A.esc(u.checkoutId) + '</td></tr>').join('') + '</table></div>' : '');
      A.$('#m-save').onclick = async () => {
        const r = await A.try('mpesaSave', { env: A.$('#m-env').value, type: A.$('#m-type').value, shortcode: A.$('#m-sc').value, till: A.$('#m-till').value,
          consumerKey: A.$('#m-key').value, consumerSecret: A.$('#m-sec').value, passkey: A.$('#m-pk').value, callbackUrl: A.$('#m-cb').value, accountRef: A.$('#m-ref').value });
        if (r) { A.toast('M-Pesa prompts are set up on this computer.', 'ok'); A.go('settings'); }
      };
      const d = A.$('#m-del');
      if (d) d.onclick = async () => { if (await A.confirm('Remove M-Pesa keys from this computer?', 'The till goes back to typing M-Pesa codes by hand.', 'Remove') && await A.try('mpesaClear') !== null) A.go('settings'); };
    },
    async cloud(el) {
      const st = await A.call('syncStatus');
      const me = A.state.user;
      const users = await A.call('listUsers');
      const meRow = users.find(u => u.id === me.id) || {};
      const webPw = '<div class="card" style="max-width:620px;margin-top:16px"><h3>Owner website</h3>' +
        '<p class="muted">Approve requests and see every branch from a browser or phone. You sign in with your email' + (meRow.email ? ' (<b>' + A.esc(meRow.email) + '</b>)' : '') + ' and this password. Approval emails also go to that address.</p>' +
        (meRow.email ? '' : '<p class="warn">Add your email first: Settings, Staff, Edit.</p>') +
        '<div class="row"><input id="wp" type="password" placeholder="' + (meRow.webPassword ? 'New password (8 or more characters)' : 'Password (8 or more characters)') + '" class="grow" style="width:auto" autocomplete="new-password"><button class="btn primary" id="wp-save">' + (meRow.webPassword ? 'Change password' : 'Set password') + '</button></div>' +
        (st.linked ? '<p class="small muted">Website: <b>' + A.esc(st.cloudUrl) + '</b></p>' : '') + '</div>';
      if (!st.linked) {
        el.innerHTML = '<div class="card" style="max-width:620px"><h3>Link to the Liquid cloud</h3>' +
          '<p class="muted">Linking lets each branch run on its own computer: stock moves between branches with confirmation, and you approve requests from anywhere. This computer keeps working when the internet is down and catches up later.</p>' +
          (me.role !== 'owner' ? '<p class="warn">Only the owner can link the business.</p>' :
            '<label class="field"><span>Cloud address</span><input id="c-url" type="text" value="http://127.0.0.1:8787"></label>' +
            '<label class="field"><span>Company key (from your Liquid seller)</span><input id="c-key" type="text" placeholder="ADP-XXXX-XXXX-XXXX-XXXX" autocomplete="off"></label>' +
            '<label class="field"><span>Which branch is this computer at?</span><select id="c-br">' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === A.branchId() ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>' +
            '<label class="field"><span>Name for this computer (optional)</span><input id="c-name" type="text" maxlength="60" placeholder="e.g. Kamakis till"></label>' +
            '<p class="small muted">After linking, this computer sells and moves stock only for that branch. Each other branch gets its own computer with a join code.</p>' +
            '<button class="btn primary" id="c-go">Link this computer</button>') + '</div>' + (A.isApprover(me) ? webPw : '');
        const go = A.$('#c-go');
        if (go) go.onclick = async () => {
          go.disabled = true; go.textContent = 'Linking and copying your business up…';
          const r = await A.try('cloudActivate', { cloudUrl: A.$('#c-url').value, companyKey: A.$('#c-key').value, branchId: A.$('#c-br').value, deviceName: A.$('#c-name').value });
          go.disabled = false; go.textContent = 'Link this computer';
          if (r) { A.toast('Linked. This computer is ' + r.branchName + '.', 'ok'); await A.relinked(); }
        };
      } else {
        const others = A.state.branches.filter(b => b.id !== st.branchId);
        el.innerHTML = '<div class="card" style="max-width:620px"><h3>Cloud</h3><table class="t">' +
          '<tr><td>This computer</td><td><b>' + A.esc(st.branchName) + '</b></td></tr>' +
          '<tr><td>Last sync</td><td>' + (st.lastSyncAt ? A.time(st.lastSyncAt) : 'Not yet') + '</td></tr>' +
          '<tr><td>Changes waiting to go up</td><td>' + st.waiting + '</td></tr>' +
          (st.lastError ? '<tr><td>Problem</td><td class="warn">' + A.esc(st.lastError) + '</td></tr>' : '') + '</table>' +
          '<div class="row" style="margin-top:12px"><button class="btn" id="c-sync">' + A.icon('check') + ' Sync now</button></div></div>' +
          (A.isApprover(me) ? '<div class="card" style="max-width:620px;margin-top:16px"><h3>Add a computer for another branch</h3>' +
            '<p class="muted">Make a code here, then on the new computer install Liquid and choose "Join with a code" on the first screen. A code works once, for 48 hours. Making a code for a branch that already has a computer replaces that computer when the new one joins.</p>' +
            (others.length ? others.map(b => '<div class="row" style="margin-bottom:8px"><span class="grow"><b>' + A.esc(b.name) + '</b></span><button class="btn" data-jc="' + b.id + '">Make join code</button></div>').join('') : '<p class="muted">Add the branch first in the Branches tab.</p>') +
            '<div id="jc-out"></div></div>' + webPw : '');
        A.$('#c-sync').onclick = async () => { const r = await A.try('syncNow'); if (r) { A.toast(r.lastError ? r.lastError : 'Up to date.', r.lastError ? 'err' : 'ok'); A.go('settings'); } };
        A.$$('[data-jc]').forEach(b => b.onclick = async () => {
          const r = await A.try('cloudJoinCode', { branchId: b.dataset.jc });
          if (r) A.$('#jc-out').innerHTML = '<div class="card" style="margin-top:10px;background:var(--panel-2)"><p style="margin:0">Join code for <b>' + A.esc(r.branch) + '</b></p><p class="code-big" style="margin:6px 0">' + A.esc(r.code) + '</p>' +
            '<p class="small muted" style="margin:0">Works once, until ' + A.time(r.expiresAt) + '.' + (r.replaces ? ' The computer now linked to ' + A.esc(r.branch) + ' stops syncing when the new one joins.' : '') + '</p></div>';
        });
      }
      if (st.linked && A.isApprover(me)) {
        const w = A.state.settings.website || {};
        const feedUrl = st.cloudUrl + '/feed/' + (w.feedId || '') + '.json';
        const card = document.createElement('div');
        card.className = 'card'; card.style.cssText = 'max-width:620px;margin-top:16px';
        card.innerHTML = '<h3>Your website</h3><p class="muted">Your website can show your products with today\'s prices and whether each is in stock. Quantities and buying prices are never shown. Products without a price are left out.</p>' +
          '<label class="switch" style="margin-bottom:10px"><input type="checkbox" id="wf-on"' + (w.feed ? ' checked' : '') + '><i></i> Share my product list with my website</label>' +
          '<label class="field"><span>Count stock at</span><select id="wf-br"><option value="">Any branch</option>' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === w.branchId ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>' +
          '<button class="btn primary" id="wf-save">Save</button>' +
          (w.feed && w.feedId ? '<p class="small" style="margin-top:12px">Product list address: <b style="word-break:break-all">' + A.esc(feedUrl) + '</b><br><span class="muted">Updates within a minute of each sync. Your website reads it from here once the cloud is online.</span></p>' : '');
        el.appendChild(card);
        A.$('#wf-save').onclick = async () => { if (await saveSettings({ website: { feed: A.$('#wf-on').checked, branchId: A.$('#wf-br').value } }, 'Website setting saved.')) A.go('settings'); };
      }
      const wp = A.$('#wp-save');
      if (wp) wp.onclick = async () => { if (await A.try('setWebPassword', { password: A.$('#wp').value }) !== null) { A.toast('Website password saved.', 'ok'); A.go('settings'); } };
    },
    async phone(el) {
      if (!window.adaptable || !window.adaptable.phone) { el.innerHTML = '<div class="card" style="max-width:620px"><h3>Phone</h3><p class="muted">Phone access is turned on from Liquid on the computer.</p></div>'; return; }
      const r = await window.adaptable.phone('status');
      if (!r.ok) { el.innerHTML = '<div class="card"><p class="bad">' + A.esc(r.error) + '</p></div>'; return; }
      const st = r.value;
      const qr = st.on && st.url && window.Receipt ? window.Receipt.qrSvg(st.url, 52) : '';
      el.innerHTML = '<div class="card" style="max-width:680px"><h3>Use Liquid on your phone</h3>' +
        '<p class="muted">Your iPhone or Android phone opens Liquid from this computer, with the same data, over the shop Wi-Fi. Each person still signs in with their own PIN, and can do only what their role allows. Nothing is opened to the internet.</p>' +
        '<div class="g-pref"><div><b>Phone access</b><div class="small muted">' + (st.on ? 'On since ' + A.time(st.startedAt) + '. ' + st.phones + (st.phones === 1 ? ' phone' : ' phones') + ' signed in.' : 'Off. It also turns off by itself when Liquid closes.') + '</div></div>' +
        '<div class="seg" id="phSeg"><button data-v="on" class="' + (st.on ? 'on' : '') + '">On</button><button data-v="off" class="' + (st.on ? '' : 'on') + '">Off</button></div></div>' +
        (st.on ? (st.url ? '<div class="row" style="align-items:flex-start;gap:22px;margin-top:16px"><div class="ph-qr">' + qr + '</div><div style="flex:1;min-width:240px">' +
            '<ol class="ph-steps"><li>Join the phone to the <b>same Wi-Fi</b> as this computer.</li><li>Open the phone\'s <b>Camera</b> and point it at the code. Tap the link that appears.</li><li>Tap your name and type your PIN.</li><li>On iPhone, tap <b>Share</b>, then <b>Add to Home Screen</b>, to get a Liquid icon.</li></ol>' +
            '<p class="small muted">Or type this into the phone\'s browser:<br><code class="ph-url">' + A.esc(st.url) + '</code></p>' +
            (st.urls.length > 1 ? '<p class="small muted">If that does not open, this computer has other addresses: ' + st.urls.slice(1).map(u => '<code class="ph-url">' + A.esc(u) + '</code>').join(' ') + '</p>' : '') + '</div></div>'
          : '<p class="warn">This computer is not on a Wi-Fi or network right now. Connect it, then turn phone access off and on.</p>') +
          '<p class="small muted" style="margin-top:12px">The first time, Windows may ask whether Liquid may use the network: choose <b>Private networks</b> and Allow. Turning phone access off and on makes a new code, and phones that used the old one must scan again.</p>' : '') +
        '</div><div id="anyCard"></div>';
      this.anywhere(A.$('#anyCard'));
      A.$$('#phSeg button').forEach(b => b.onclick = async () => {
        const x = await window.adaptable.phone(b.dataset.v);
        if (!x.ok) { A.toast(x.error, 'err'); return; }
        A.toast(b.dataset.v === 'on' ? 'Phone access is on. Scan the code with your phone.' : 'Phone access is off. Phones are signed out.', 'ok');
        A.go('settings');
      });
    },
    /* Liquid HQ: this computer sends a locked update to the company's HQ, which the owner's phone app opens. */
    async hq(el) {
      if (!window.adaptable || !window.adaptable.hq) { el.innerHTML = '<div class="card" style="max-width:680px"><h3>Liquid HQ</h3><p class="muted">Liquid HQ is set up from Liquid on the computer.</p></div>'; return; }
      const r = await window.adaptable.hq('status');
      if (!r.ok) { el.innerHTML = '<div class="card"><p class="bad">' + A.esc(r.error) + '</p></div>'; return; }
      const st = r.value, me = this;
      const intro = '<p class="muted">See every branch live on your phone: money taken, sales, stock that is low, and requests to approve. While this computer is online it sends a short update every minute. The update is locked on this computer with your company\'s own key, so the HQ server only ever holds locked text. Only your linked computers and your phone can open it.</p>';
      if (!st.linked) {
        el.innerHTML = '<div class="card" style="max-width:680px"><h3>Liquid HQ</h3>' + intro +
          '<div class="cols-2" style="margin-top:8px"><div class="card" style="box-shadow:inset 0 0 0 1px var(--line);margin:0"><h3>Start HQ</h3><p class="small muted">On the first computer. Use the HQ address and setup key from your HQ setup.</p>' +
            '<label class="field"><span>HQ address</span><input id="hq-relay" type="text" placeholder="liquid-hq.yourname.workers.dev"></label>' +
            '<label class="field"><span>Setup key</span><input id="hq-key" type="password" autocomplete="off"></label>' +
            '<button class="btn primary" id="hq-create">Start HQ</button></div>' +
          '<div class="card" style="box-shadow:inset 0 0 0 1px var(--line);margin:0"><h3>Join HQ</h3><p class="small muted">On every other shop computer. Paste the computer code from a computer that is already linked (Settings, HQ).</p>' +
            '<label class="field"><span>Computer code</span><textarea id="hq-code" rows="3" style="font-family:monospace;font-size:12px"></textarea></label>' +
            '<button class="btn primary" id="hq-join">Join HQ</button></div></div></div>';
        A.$('#hq-create').onclick = async () => {
          const b = A.$('#hq-create'); b.disabled = true;
          const x = await window.adaptable.hq('create', { relay: A.$('#hq-relay').value, setupKey: A.$('#hq-key').value });
          b.disabled = false;
          if (!x.ok) { A.toast(x.error, 'err'); return; }
          A.toast('Liquid HQ is started. Now link your phone.', 'ok'); me.hq(el);
        };
        A.$('#hq-join').onclick = async () => {
          const b = A.$('#hq-join'); b.disabled = true;
          const x = await window.adaptable.hq('join', { code: A.$('#hq-code').value });
          b.disabled = false;
          if (!x.ok) { A.toast(x.error, 'err'); return; }
          A.toast('This computer is linked to Liquid HQ.', 'ok'); me.hq(el);
        };
        return;
      }
      const sent = st.lastSentAt ? 'Last update sent ' + A.time(st.lastSentAt) + '.' : 'No update sent yet.';
      el.innerHTML = '<div class="card" style="max-width:680px"><h3>Liquid HQ</h3>' + intro +
        '<div class="g-pref"><div><b>Linked</b><div class="small muted">' + A.esc(st.deviceName || '') + ', linked by ' + A.esc(st.linkedBy || '?') + '. ' + A.esc(sent) + '</div>' +
          (st.lastError ? '<div class="small bad" style="margin-top:4px">' + A.esc(st.lastError) + '</div>' : '') + '</div><button class="btn" id="hq-send">Send now</button></div>' +
        '<h3 style="margin-top:18px">Your phone</h3><div id="hq-phone"><button class="btn primary" id="hq-showphone">Show the phone code</button>' +
          '<p class="small muted">Only show it to the owner\'s phone. Anyone with that phone link sees every branch.</p></div>' +
        '<h3 style="margin-top:18px">Other shop computers</h3><div id="hq-comp"><button class="btn" id="hq-showcomp">Show the computer code</button>' +
          '<p class="small muted">Type or paste it on the other computer, in Settings, HQ, Join HQ. Do not send it in a group chat.</p></div>' +
        '<h3 style="margin-top:18px">If a phone is lost</h3><p class="small muted">Make a new phone link. The old link stops working at once, on every phone. Then show the new code to your phone.</p>' +
          '<div class="row" style="gap:10px;flex-wrap:wrap"><button class="btn" id="hq-renew">Make a new phone link</button><button class="btn ghost" id="hq-leave">Stop sending from this computer</button></div></div>';
      A.$('#hq-send').onclick = async () => { const x = await window.adaptable.hq('sendNow'); if (!x.ok) { A.toast(x.error, 'err'); return; } A.toast(x.value.lastError ? x.value.lastError : 'Update sent.', x.value.lastError ? 'err' : 'ok'); me.hq(el); };
      const showPhone = (url) => {
        const qr = window.Receipt ? window.Receipt.qrSvg(url, 52) : '';
        A.$('#hq-phone').innerHTML = '<div class="row" style="align-items:flex-start;gap:22px;margin-top:6px"><div class="ph-qr">' + qr + '</div><div style="flex:1;min-width:240px">' +
          '<ol class="ph-steps"><li>Open the iPhone\'s <b>Camera</b> and point it at the code. Tap the link: Liquid HQ opens in Safari.</li><li>Tap <b>Share</b>, then <b>Add to Home Screen</b>, then Add.</li><li>Open Liquid HQ from its new icon. It works from anywhere, on Wi-Fi or mobile data.</li></ol>' +
          '<button class="btn ghost small" id="hq-hide">Hide the code</button></div></div>';
        A.$('#hq-hide').onclick = () => me.hq(el);
      };
      A.$('#hq-showphone').onclick = async () => { const x = await window.adaptable.hq('phoneLink'); if (!x.ok) { A.toast(x.error, 'err'); return; } showPhone(x.value); };
      A.$('#hq-showcomp').onclick = async () => {
        const x = await window.adaptable.hq('computerCode'); if (!x.ok) { A.toast(x.error, 'err'); return; }
        A.$('#hq-comp').innerHTML = '<code class="ph-url" style="display:block;margin-top:6px">' + A.esc(x.value) + '</code><div class="row" style="gap:8px;margin-top:8px"><button class="btn small" id="hq-copy">Copy</button><button class="btn ghost small" id="hq-hide2">Hide</button></div>';
        A.$('#hq-copy').onclick = () => { navigator.clipboard.writeText(x.value).then(() => A.toast('Copied.', 'ok'), () => A.toast('Select the code and copy it.', 'err')); };
        A.$('#hq-hide2').onclick = () => me.hq(el);
      };
      A.$('#hq-renew').onclick = async () => {
        if (!(await A.confirm('Make a new phone link?', 'The old link stops working at once, on every phone that has it.', 'Make a new link'))) return;
        const x = await window.adaptable.hq('renewPhone'); if (!x.ok) { A.toast(x.error, 'err'); return; }
        A.toast('New phone link made. Scan the new code with your phone.', 'ok'); me.hq(el).then(() => showPhone(x.value));
      };
      A.$('#hq-leave').onclick = async () => {
        if (!(await A.confirm('Stop sending from this computer?', 'Liquid HQ will no longer show this computer. You can join again later with a computer code.', 'Stop sending'))) return;
        const x = await window.adaptable.hq('leave'); if (!x.ok) { A.toast(x.error, 'err'); return; }
        A.toast('This computer no longer sends to Liquid HQ.', 'ok'); me.hq(el);
      };
    },
    /* Phone from anywhere: a second door, through a free Cloudflare Tunnel on this computer. */
    async anywhere(el) {
      if (!el || !window.adaptable.anywhere) return;
      const r = await window.adaptable.anywhere('status');
      if (!r.ok) { el.innerHTML = '<div class="card" style="max-width:680px;margin-top:16px"><p class="bad">' + A.esc(r.error) + '</p></div>'; return; }
      const st = r.value;
      const qr = st.on && st.url && window.Receipt ? window.Receipt.qrSvg(st.url, 52) : '';
      el.innerHTML = '<div class="card" style="max-width:680px;margin-top:16px"><h3>Use Liquid on your phone from anywhere</h3>' +
        '<p class="muted">Away from the shop, on mobile data or any Wi-Fi. Your phone reaches this computer through a free Cloudflare Tunnel at your own address, over https. This computer must be on and online. Each person still signs in with their own PIN and can do only what their role allows.</p>' +
        '<label class="field"><span>Your Liquid address</span><div class="row" style="gap:8px"><input id="anyAddr" type="text" placeholder="liquid.yourcompany.com" value="' + A.esc((st.address || '').replace(/^https:\/\//, '')) + '" style="flex:1"><button class="btn" id="anySave">Save</button></div></label>' +
        '<div class="g-pref"><div><b>From anywhere</b><div class="small muted">' + (st.on ? st.phones + (st.phones === 1 ? ' phone' : ' phones') + ' signed in. Stays on when Liquid restarts.' : (st.wanted ? 'Starting...' : 'Off.')) + '</div></div>' +
        '<div class="seg" id="anySeg"><button data-v="on" class="' + (st.on ? 'on' : '') + '">On</button><button data-v="off" class="' + (st.on ? '' : 'on') + '">Off</button></div></div>' +
        (st.on && st.url ? '<div class="row" style="align-items:flex-start;gap:22px;margin-top:16px"><div class="ph-qr">' + qr + '</div><div style="flex:1;min-width:240px">' +
          '<ol class="ph-steps"><li>Scan the code with the phone\'s <b>Camera</b> and tap the link. You only do this once.</li><li>Tap your name and type your PIN.</li><li>On iPhone, tap <b>Share</b>, then <b>Add to Home Screen</b>. From then on the Liquid icon opens it from anywhere.</li></ol>' +
          '<p class="small muted">The link is private: anyone who has it can reach the sign-in screen. If a phone is lost or someone leaves, make a new link. Every phone is signed out and must scan again.</p>' +
          '<button class="btn" id="anyRenew">Make a new link</button></div></div>' : '') +
        '<details style="margin-top:14px"><summary><b>How to set up the free Cloudflare Tunnel (once)</b></summary><ol class="ph-steps" style="margin-top:10px">' +
          '<li>Make a free account at <b>dash.cloudflare.com</b> and add your website\'s domain to it. Cloudflare shows two name servers: put them in at the place where you bought the domain. Your website keeps working.</li>' +
          '<li>In Cloudflare open <b>Networking</b>, then <b>Tunnels</b>, and choose <b>Create a tunnel</b>. Name it after this shop.</li>' +
          '<li>Choose Windows. Copy the install command it shows, open <b>Command Prompt as administrator</b> on this computer, paste it and press Enter. Wait until the tunnel shows Healthy.</li>' +
          '<li>On the tunnel\'s <b>Routes</b> tab choose <b>Add route</b>, then <b>Published application</b>: subdomain <b>liquid</b>, your domain, Service URL <b>http://localhost:8791</b>. Choose Add route.</li>' +
          '<li>Type that address above, Save, and turn From anywhere on.</li></ol></details></div>';
      const save = async () => { const x = await window.adaptable.anywhere('address', A.$('#anyAddr').value); if (!x.ok) { A.toast(x.error, 'err'); return false; } return true; };
      A.$('#anySave').onclick = async () => { if (await save()) { A.toast('Address saved.', 'ok'); this.anywhere(el); } };
      A.$$('#anySeg button').forEach(b => b.onclick = async () => {
        if (b.dataset.v === 'on' && !(await save())) return;
        const x = await window.adaptable.anywhere(b.dataset.v);
        if (!x.ok) { A.toast(x.error, 'err'); return; }
        A.toast(b.dataset.v === 'on' ? 'On. Scan the code with your phone.' : 'Off. Phones away from the shop are signed out.', 'ok');
        this.anywhere(el);
      });
      const rn = A.$('#anyRenew'); if (rn) rn.onclick = async () => {
        const x = await window.adaptable.anywhere('renew');
        if (!x.ok) { A.toast(x.error, 'err'); return; }
        A.toast('New link made. Every phone is signed out.', 'ok'); this.anywhere(el);
      };
    },
    backup(el) {
      el.innerHTML = '<div class="card" style="max-width:620px"><h3>Backups</h3><p class="muted">Liquid saves every sale to this computer the moment it happens, and keeps an automatic copy each day for the last 30 days.</p>' +
        '<p class="small muted">The data on this computer and the daily copies are encrypted and locked to this Windows account, so a copied file cannot be read anywhere else. Every stock record, sold line and activity entry is permanent: nothing can be edited or deleted, only added.</p>' +
        '<p>Save an extra copy to a USB drive or another folder at least once a week. That copy is <b>not</b> encrypted, so it can be opened on a new computer if this one is lost: keep the USB drive somewhere safe.</p>' +
        (window.adaptable ? '<button class="btn primary" id="bk">Save a backup copy</button>' : '<p class="warn">Backups work in the desktop app.</p>') +
        (window.adaptable && A.state.user.role === 'owner' ? '<h3 style="margin-top:22px">Put a backup back</h3><p class="small muted">Only if something went wrong. Pick a backup copy (from a USB drive, or one of the daily copies). Liquid shows what is in it before anything changes, keeps today\'s data as a separate copy first, then restarts on the backup.</p><button class="btn" id="rs">Choose a backup to put back</button>' : '') +
        '<p class="small muted" style="margin-top:14px">Online backup to the Liquid cloud comes in a later update.</p></div>';
      const b = A.$('#bk'); if (b) b.onclick = async () => { const r = await window.adaptable.backupNow(); if (r && r.ok) { A.toast('Backup saved to ' + r.path, 'ok'); let s = A.$('#bkDone'); if (!s) { s = document.createElement('div'); s.id = 'bkDone'; b.after(s); } A.droplet.once(s, 'backup-complete', 'Backup saved.'); } else if (r && r.error) A.toast(r.error, 'err'); };
      const rs = A.$('#rs'); if (rs) rs.onclick = async () => {
        const p = await window.adaptable.restorePick();
        if (!p || !p.ok) { if (p && p.error) A.toast(p.error, 'err'); return; }
        const ok = await A.confirm('Put this backup back?', p.file + ': ' + (p.company || 'business') + ', ' + p.products + ' products, ' + p.sales + ' sales, last sale ' + (p.lastSale ? A.time(p.lastSale) : 'none') +
          '. Everything after that backup will be replaced. Today\'s data is kept first as a separate copy in the backups folder. Liquid restarts.', 'Put it back and restart');
        if (!ok) return;
        const r = await window.adaptable.restoreApply();
        if (r && !r.ok) A.toast(r.error, 'err');
      };
    },
    async log(el) {
      const rows = await A.call('auditLog', { limit: 400 });
      el.innerHTML = '<div class="row end" style="margin-bottom:8px"><span class="small muted grow">The newest 400 changes. Print or export any period, up to 5,000 changes.</span>' + A.previewButton('activity', 'Print or export') + '</div>' +
        '<div class="card" style="padding:6px 8px"><table class="t small"><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr>' +
        rows.map(r => '<tr><td class="nowrap">' + A.time(r.at) + '</td><td>' + A.esc(r.user || '') + '</td><td>' + A.esc(r.action) + '</td><td class="muted">' + A.esc(r.detail || '') + '</td></tr>').join('') + '</table></div>';
      A.wirePreview(el);
    }
  };
})();
