'use strict';
/* A full year of trading at two hardware shops, played through Liquid's own rules, day by day.
 *
 * It is not part of `npm test` (it takes minutes). Run it with:  node test/year-run.js [days] [seed]
 *
 * Every working day each branch opens a shift, sells (busy Saturdays, quiet Sundays, a December rush),
 * takes M-Pesa, cash, card, credit and split payments, pays small costs from the drawer, takes returns
 * and the odd void, closes the shift with a small cash difference and prints the day sheet. Weekly the
 * shops restock from suppliers (some on credit), monthly they count stock, move goods between branches,
 * collect from credit customers and pay suppliers.
 *
 * It measures how long each kind of action takes as the year's data grows (the till must never lag),
 * and at the end checks: the Number check finds nothing, the sales book equals the profit and loss,
 * no stock is negative, and the accountant's stock identity holds. */
const assert = require('node:assert/strict');
const { openDb, seal } = require('../core/db');
const KEY = require('crypto').randomBytes(32);
const { createService } = require('../core/service');

const DAYS = Number(process.argv[2] || 365), SEED = Number(process.argv[3] || 2026);
function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
const R = rng(SEED), pick = a => a[Math.floor(R() * a.length)], int = (a, b) => a + Math.floor(R() * (b - a + 1));

const KINDS = [['Gate hinge', [3, 4, 6]], ['V groove roller', [40, 50, 60, 80, 100]], ['Gate guider', [40, 60]], ['Door handle', [1, 2]], ['Padlock', [40, 50, 60]],
  ['Welding rod', [2.5, 3.2]], ['Self drilling screw', [1, 2]], ['Caster wheel', [3, 4, 5]], ['Square tube', [20, 25, 40]], ['Round bar', [10, 12, 16]],
  ['Gate wheel', [60, 80]], ['Drop bolt', [8, 12]], ['Tower bolt', [4, 6, 8]], ['Spear head', [1, 2]], ['Ball', [50, 75, 100]], ['Flat bar', [20, 25]],
  ['Cutting disc', [4, 7, 9]], ['Grinding disc', [4, 7]], ['Primer paint', [1, 4]], ['Anti rust', [1, 4]], ['Silicone', [1]], ['Rivet', [3, 4]],
  ['Railing bracket', [1, 2]], ['Glass clamp', [1, 2]], ['Gate lock', [1, 2, 3]], ['Sliding track', [3, 6]], ['Stopper', [1, 2]], ['Pivot hinge', [1, 2]]];

const timings = {};
function timed(name, fn) {
  const t = process.hrtime.bigint();
  try { return fn(); } finally {
    const ms = Number(process.hrtime.bigint() - t) / 1e6, x = timings[name] || (timings[name] = { n: 0, total: 0, max: 0, last: 0 });
    x.n++; x.total += ms; x.max = Math.max(x.max, ms); x.last = ms;
  }
}

(async () => {
  let tick = Date.parse('2026-01-01T05:00:00Z');
  const db = await openDb(null);
  const s = createService(db, { now: () => new Date(tick).toISOString() });
  s.setup({ company: { name: 'PGF year run' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const [A, B] = s.listBranches().map(b => b.id);
  const cashiers = { [A]: s.userById(s.addUser(owner, { name: 'Fridah', role: 'cashier', pin: '5551' })), [B]: s.userById(s.addUser(owner, { name: 'Duta', role: 'cashier', pin: '5552' })) };
  s.updateSettings(owner, { tax: Object.assign({}, s.getSettings().tax, { vatRegistered: true, vatRate: 16 }) });

  // About 300 products, with buying and selling prices like a hardware shop's.
  const products = [];
  KINDS.forEach(([kind, sizes], ki) => sizes.forEach(sz => ['', ' heavy'].forEach(v => {
    if (products.length >= 300) return;
    const code = 'P' + String(products.length + 1).padStart(3, '0');
    const cost = int(20, 6000), price = Math.round(cost * (1.25 + R() * 0.5) / 5) * 5;
    s.upsertProduct(owner, { code, name: kind + ' ' + sz + (sz < 10 ? ' inch' : 'mm') + v, unit: 'pc', price, wholesalePrice: R() < 0.4 ? Math.round(price * 0.92) : undefined,
      category: kind, reorderLevel: 10, reorderQty: 40, vatClass: ki % 9 === 0 ? 'exempt' : 'standard' });
    products.push({ code, cost, price, popular: R() });
  })));
  while (products.length < 300) {
    const code = 'P' + String(products.length + 1).padStart(3, '0'), cost = int(20, 3000), price = Math.round(cost * 1.4 / 5) * 5;
    s.upsertProduct(owner, { code, name: 'Fitting ' + code, unit: 'pc', price, category: 'Fittings', reorderLevel: 5, reorderQty: 20 });
    products.push({ code, cost, price, popular: R() * 0.3 });
  }
  products.sort((a, b) => b.popular - a.popular);
  const weighted = () => products[Math.floor(Math.pow(R(), 2.2) * products.length)];   // a few products sell most
  for (const br of [A, B]) s.addOpeningStock(owner, { branchId: br, lines: products.map(p => ({ code: p.code, qty: int(20, 120), unitCost: p.cost })) });

  const customers = [];
  for (let i = 0; i < 40; i++) customers.push(s.saveCustomer(owner, { name: 'Customer ' + (i + 1), priceList: i < 12 ? 'wholesale' : 'retail', creditLimit: i < 15 ? 200000 : 0 }).id);
  const credit = customers.slice(0, 15);
  const suppliers = ['Mabati Rolling', 'Tropical Forest Suppliers', 'Doshi Hardware', 'China import'];

  const stats = { sales: 0, refused: {}, returns: 0, voids: 0, expenses: 0, deliveries: 0, transfers: 0, counts: 0, shifts: 0, quotes: 0, custPays: 0, supPays: 0 };
  const refuse = (what, e) => { if (!(e instanceof s.UserError) && !e.userError) throw e; stats.refused[what] = stats.refused[what] || {}; const k = e.message.replace(/Not enough .* in stock/, 'Not enough stock').replace(/Customer \d+/, 'Customer').replace(/[\d,.]+/g, '#').slice(0, 60); stats.refused[what][k] = (stats.refused[what][k] || 0) + 1; };
  const tryDo = (what, fn) => { try { return timed(what, fn); } catch (e) { refuse(what, e); return null; } };
  const recent = { [A]: [], [B]: [] };
  const monthly = [];
  let daysTaken = 0, daysGoods = 0, job = null;

  for (let day = 0; day < DAYS; day++) {
    const date = new Date(Date.parse('2026-01-01T00:00:00Z') + day * 86400000), dow = date.getUTCDay(), month = date.getUTCMonth();
    tick = date.getTime() + 5 * 3600000;    // 08:00 in Nairobi
    const busy = (dow === 6 ? 1.5 : dow === 0 ? 0.35 : 1) * (month === 11 ? 1.4 : 1);
    for (const br of [A, B]) {
      const who = cashiers[br];
      const sh = tryDo('openShift', () => s.openShift(who, { branchId: br, float: 2000 }));
      if (!sh) continue;
      const n = Math.round((br === A ? 34 : 24) * busy * (0.8 + R() * 0.4));
      let cashIn = 2000;
      for (let k = 0; k < n; k++) {
        tick += Math.floor(600000 / busy * R()) + 60000;
        const cu = R() < 0.18 ? pick(customers) : null;
        const lines = [];
        const lc = R() < 0.6 ? 1 : int(2, 6);
        for (let j = 0; j < lc; j++) { const p = weighted(); if (!lines.some(l => l.code === p.code)) lines.push({ code: p.code, qty: R() < 0.8 ? int(1, 4) : int(5, 30), discount: R() < 0.06 ? int(1, 5) * 10 : 0 }); }
        const q = tryDo('quote', () => s.quote(lines, { customerId: cu || undefined }));
        if (!q) continue;
        const total = q.totalCents !== undefined ? q.totalCents : q.total_cents;
        let payments;
        const r = R();
        if (cu && credit.includes(cu) && r < 0.35) payments = [{ method: 'credit', amount: total / 100 }];
        else if (r < 0.08 && total > 200) { const part = Math.floor(total / 200) * 100; payments = [{ method: 'cash', amount: part / 100 }, { method: 'mpesa', amount: (total - part) / 100 }]; cashIn += part; }
        else { const m = R() < 0.55 ? 'mpesa' : R() < 0.85 ? 'cash' : pick(['card', 'bank']); payments = [{ method: m, amount: total / 100 }]; if (m === 'cash') cashIn += total; }
        const sale = tryDo('completeSale', () => s.completeSale(who, { branchId: br, customerId: cu || undefined, payments, lines }));
        if (sale) { stats.sales++; recent[br].push(sale.id); if (recent[br].length > 60) recent[br].shift(); }
        if (R() < 0.02) tryDo('listSales', () => s.listSales({ branchId: br, limit: 50 }));
      }
      // A return or a void now and then (the owner approves at the till).
      if (R() < 0.35 && recent[br].length) {
        const sale = s.getSale(pick(recent[br]));
        if (sale && sale.status !== 'voided' && sale.lines && sale.lines.length) {
          const l = sale.lines[0];
          if (tryDo('requestReturn', () => s.requestReturn(owner, { saleId: sale.id, lines: [{ lineNo: l.line_no, qty: 1 }], refundMethod: sale.customer_id ? 'credit' : 'mpesa', reason: 'Wrong size' }))) stats.returns++;
        }
      }
      if (R() < 0.08 && recent[br].length) { if (tryDo('requestVoid', () => s.requestVoid(owner, { saleId: recent[br][recent[br].length - 1], reason: 'Rung up twice' }))) stats.voids++; }
      // Small costs: lunch from the drawer, fare by M-Pesa.
      if (R() < 0.7) { const amt = pick([150, 200, 300, 450]); if (tryDo('addExpense', () => s.addExpense(owner, { amount: amt, category: 'Lunch', branchId: br, method: 'till_cash' }))) { stats.expenses++; cashIn -= amt * 100; } }
      if (R() < 0.4) { tryDo('addExpense', () => s.addExpense(owner, { amount: pick([100, 200, 500, 1500]), category: 'Transport', branchId: br, method: 'mpesa', ref: 'YR' + day + br.slice(-4) + int(1000, 9999) })) && stats.expenses++; }
      tick = date.getTime() + 15 * 3600000;     // 18:00
      const counted = Math.max(0, cashIn + (R() < 0.8 ? 0 : int(-500, 300)));
      if (tryDo('closeShift', () => s.closeShift(who, { shiftId: sh.id, counted: counted / 100 }))) stats.shifts++;
    }
    const ds = tryDo('daySheet', () => s.daySheet(owner, { date: date.toISOString().slice(0, 10) }));
    if (ds) ds.branches.forEach(b => { const x = b.split; assert.equal(x.goodsCents + x.vatCents + x.profitCents, x.takenCents, 'day sheet split adds up'); daysTaken += x.takenCents; daysGoods += x.goodsCents; });
    tick = date.getTime() + 16 * 3600000;
    // Weekly restock of what ran low, from one supplier, some on credit.
    if (dow === 1) for (const br of [A, B]) {
      const low = products.filter(p => s.onHand(p.code, br) < 25 + p.popular * 40);
      if (!low.length) continue;
      const lines = low.map(p => ({ code: p.code, qty: Math.round(40 + p.popular * 120 + int(0, 20)), unitCost: Math.round(p.cost * (0.95 + R() * 0.12) * 100) / 100 }));
      if (tryDo('receiveGoods', () => s.receiveGoods(owner, { branchId: br, supplier: pick(suppliers), onCredit: R() < 0.4, lines }))) stats.deliveries++;
    }
    // A job site each month from Kamakis: tubes, rods and fittings go out twice a week, labour is paid, leftovers come back at month end.
    if (date.getUTCDate() === 2) { const j = tryDo('openJob', () => s.openJob(owner, { name: 'Site ' + (month + 1), branchId: A })); if (j) { stats.jobs = (stats.jobs || 0) + 1; job = j; } }
    if (job && (dow === 2 || dow === 4)) {
      const lines = []; for (let k = 0; k < 3; k++) { const p = weighted(); if (!lines.some(l => l.code === p.code) && s.onHand(p.code, A) > 5) lines.push({ code: p.code, qty: int(1, 5) }); }
      if (lines.length) tryDo('sendToJob', () => s.sendToJob(owner, { jobId: job.id, lines }));
      tryDo('addExpense', () => s.addExpense(owner, { amount: 1500, category: 'Labour', branchId: A, method: 'mpesa', ref: 'JB' + day + int(10000, 99999), jobId: job.id }));
    }
    if (job && date.getUTCDate() === 27) {
      const d = s.getJob(owner, job.id);
      const back = d.materials.filter(m => m.used > 1).slice(0, 4).map(m => ({ code: m.code, qty: Math.floor(m.used / 2) }));
      if (back.length) tryDo('bringBackFromJob', () => s.bringBackFromJob(owner, { jobId: job.id, lines: back }));
      tryDo('closeJob', () => s.closeJob(owner, { jobId: job.id })); job = null;
    }
    // Monthly: count 20 products, move goods to the other branch, collect from credit customers, pay suppliers.
    if (date.getUTCDate() === 28) {
      for (const br of [A, B]) {
        const lines = products.slice(0, 300).filter(() => R() < 0.07).map(p => { const h = s.onHand(p.code, br); return { code: p.code, counted: Math.max(0, Math.round(h + (R() < 0.7 ? 0 : int(-3, 2)))) }; });
        if (lines.length && tryDo('requestAdjustment', () => s.requestAdjustment(owner, { branchId: br, reason: 'Month-end count', lines }))) stats.counts++;
      }
      const p = weighted(), qty = Math.min(10, Math.floor(s.onHand(p.code, A) / 3));
      if (qty > 0) {
        const req = tryDo('requestTransfer', () => s.requestTransfer(owner, { fromBranchId: A, toBranchId: B, lines: [{ code: p.code, qty }] }));
        if (req) { tick += 3600000; const tid = s.getRequest(req.id).result_ref; if (tryDo('receiveTransfer', () => s.receiveTransfer(owner, { transferId: tid, lines: [] }))) stats.transfers++; }
      }
      credit.forEach(c => { const bal = s.customerBalance(c); if (bal > 0 && tryDo('receiveCustomerPayment', () => s.receiveCustomerPayment(owner, { customerId: c, branchId: A, amount: Math.ceil(bal * 0.7) / 100, method: 'mpesa' }))) stats.custPays++; });
      s.supplierBalances().forEach(x => { if (x.owedCents > 0 && tryDo('paySupplier', () => s.paySupplier(owner, { supplier: x.name, amount: x.owedCents / 100, method: 'bank', branchId: A }))) stats.supPays++; });
      // How long the reports take with the data so far (these are what the owner opens).
      const m = { month: month + 1, sales: stats.sales };
      m.pl = timed('report:profitAndLoss', () => s.profitAndLoss({})) && timings['report:profitAndLoss'].last;
      m.book = timed('report:salesBook', () => s.salesBook({ from: new Date(date.getTime() - 27 * 86400000).toISOString().slice(0, 10) }, { showCost: true })) && timings['report:salesBook'].last;
      m.val = timed('report:stockValuation', () => s.stockValuation()) && timings['report:stockValuation'].last;
      m.prods = timed('listProducts', () => s.listProducts({ branchId: A })) && timings.listProducts.last;
      m.check = timed('report:checkNumbers', () => s.checkNumbers()) && timings['report:checkNumbers'].last;
      m.mb = +(db.exportBytes().length / 1048576).toFixed(2); m.save = timed('db:saveEncrypted', () => seal(KEY, db.exportBytes())) && timings['db:saveEncrypted'].last;
      monthly.push(m);
      process.stderr.write('month ' + (month + 1) + ': ' + stats.sales + ' sales; sale ' + timings.completeSale.last.toFixed(1) + 'ms; P&L ' + m.pl.toFixed(0) + 'ms; check ' + m.check.toFixed(0) + 'ms; db ' + m.mb + 'MB save ' + m.save + 'ms\n');
    }
  }

  // ---------- the end-of-year checks ----------
  const chk = s.checkNumbers();
  const pl = s.profitAndLoss({});
  const bk = s.salesBook({}, { showCost: true });
  const neg = db.all ? db.all('SELECT product_code, branch_id, SUM(qty) q FROM movements GROUP BY product_code, branch_id HAVING q < -0.0005') : [];
  const bytes = db.exportBytes().length;
  const out = {
    days: DAYS, stats, numberCheck: chk.ok ? 'ok' : chk.problems.slice(0, 10),
    profitAndLoss: { sales: pl.sales, revenue: pl.revenueCents / 100, cost: pl.costCents / 100, gross: pl.grossProfitCents / 100, expenses: pl.expensesCents / 100, lost: pl.stockLostCents / 100, found: pl.stockFoundCents / 100, jobMaterials: pl.jobMaterialsCents / 100, net: pl.netProfitCents / 100 },
    salesBookMatches: bk.totals.totalCents === pl.revenueCents && bk.totals.costCents === pl.costCents && bk.totals.vatCents === pl.vatCents,
    negativeStock: neg.length, databaseMB: +(bytes / 1048576).toFixed(1),
    timingsMs: Object.fromEntries(Object.entries(timings).map(([k, v]) => [k, { n: v.n, avg: +(v.total / v.n).toFixed(2), max: +v.max.toFixed(1) }])),
    monthly
  };
  if (process.env.YEAR_DB) require('fs').writeFileSync(process.env.YEAR_DB, db.exportBytes());
  console.log(JSON.stringify(out, null, 1));
  assert.equal(daysTaken, pl.revenueCents, 'the day sheets add up to the year');
  assert.equal(daysGoods, pl.costCents, 'goods money on the day sheets adds up to the cost of goods');
  assert.ok(chk.ok, 'Number check: ' + chk.problems.join('; '));
  assert.ok(out.salesBookMatches, 'sales book equals profit and loss');
  assert.equal(neg.length, 0, 'no negative stock');
})().catch(e => { console.error(e); process.exit(1); });
