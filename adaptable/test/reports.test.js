'use strict';
/* Printed reports: every report in the list is made from real records through the API, its paper and
 * Excel file carry the company's name and the Liquid sign-off, and every total on them equals the records
 * to the cent. A total that does not add up is refused, never printed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');
const Report = require('../ui/report.js');
const Reports = require('../ui/report-list.js');

/* Reads the parts of an .xlsx back (the writer stores sizes in each local header). */
function unzip(bytes) {
  const b = Buffer.from(bytes), out = {};
  let o = 0;
  while (b.readUInt32LE(o) === 0x04034b50) {
    const method = b.readUInt16LE(o + 8), size = b.readUInt32LE(o + 18), n = b.readUInt16LE(o + 26), x = b.readUInt16LE(o + 28);
    const name = b.toString('utf8', o + 30, o + 30 + n), start = o + 30 + n + x, data = b.subarray(start, start + size);
    out[name] = (method === 8 ? zlib.inflateRawSync(data) : data).toString('utf8');
    o = start + size;
  }
  return out;
}

async function shop() {
  let clock = Date.parse('2026-12-01T06:00:00Z');
  const api = createApi(await openDb(null), { now: () => new Date(clock += 60000).toISOString() });
  const ok = (m, a) => { const r = api.call(m, a); if (!r.ok) throw new Error(m + ': ' + r.error); return r.value; };
  ok('setup', { company: { name: 'Premium Gate & Frame', address: 'Kamakis\nNairobi', kraPin: 'P051234567X', phone: '0712 345 678' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  ok('updateSettings', { tax: { vatRegistered: true, vatRate: 16 } });
  const [kam, kar] = ok('listBranches');
  ok('upsertProduct', { code: 'GATE', name: 'Sliding gate', category: 'Gates', unit: 'pc', price: 14800 });
  ok('upsertProduct', { code: 'HNG', name: 'Hinge 4 inch', category: 'Hinges', unit: 'pc', price: 250.5 });
  ok('upsertProduct', { code: 'ROD', name: 'Welding rod', category: 'Welding', unit: 'kg', price: 333.33, vatClass: 'exempt' });
  ok('receiveGoods', { branchId: kam.id, supplier: 'Doshi', onCredit: true, lines: [{ code: 'GATE', qty: 10, unitCost: 9000.37 }, { code: 'HNG', qty: 200, unitCost: 150.11 }, { code: 'ROD', qty: 50.5, unitCost: 199.99 }] });
  ok('receiveGoods', { branchId: kar.id, supplier: 'Tropical', lines: [{ code: 'HNG', qty: 80, unitCost: 151.07 }, { code: 'ROD', qty: 20, unitCost: 201.13 }] });
  const cust = ok('saveCustomer', { name: 'Otieno Builders', phone: '0722 000 111', creditLimit: 100000 });
  const sales = [];
  for (let i = 0; i < 30; i++) {
    const b = i % 3 ? kam : kar;
    const lines = [{ code: 'HNG', qty: 1 + (i % 4) }, { code: 'ROD', qty: 0.25 * (1 + (i % 3)) }].concat(b === kam && i % 5 === 0 ? [{ code: 'GATE', qty: 1, discount: 37.5 }] : []);
    const pay = i % 7 === 0 ? { payment: 'credit', customerId: cust.id } : i % 2 ? { payment: 'mpesa', paymentRef: 'QW' + i } : { payment: 'cash' };
    sales.push(ok('completeSale', Object.assign({ branchId: b.id, lines }, pay)));
  }
  ok('requestReturn', { saleId: sales[4].id, lines: [{ lineNo: 1, qty: 1 }], reason: 'Wrong size', refundMethod: 'cash' });
  ok('requestVoid', { saleId: sales[6].id, reason: 'Typed twice' });
  ok('addExpense', { amount: 350, category: 'Transport', branchId: kam.id, method: 'mpesa', ref: 'AB12' });
  ok('addExpense', { amount: 1200.75, category: 'Rent', method: 'bank' });
  ok('receiveCustomerPayment', { customerId: cust.id, branchId: kam.id, amount: 500.5, method: 'mpesa', ref: 'QX1' });
  ok('paySupplier', { supplier: 'Doshi', amount: 5000, method: 'bank', branchId: kam.id });
  ok('requestTransfer', { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'HNG', qty: 5 }] });
  ok('saveQuote', { branchId: kam.id, customer: 'Mama Njeri', validDays: 7, lines: [{ code: 'GATE', qty: 2 }] });
  ok('addCommission', { saleId: sales[1].id, agentName: 'Raphael', phone: '0797', amount: 120 });
  const call = async (m, a) => { const r = api.call(m, a); if (!r.ok) { const e = new Error(r.error); e.userError = true; throw e; } return r.value; };
  const settings = ok('publicSettings');
  const ctx = { settings, branches: ok('listBranches'), user: { name: 'Charles', role: 'owner' } };
  const f = { from: '2026-12-01T00:00:00.000Z', to: '2027-01-01T00:00:00.000Z', period: 'December 2026', branch: 'All branches', showProfit: true, customerId: cust.id, supplier: 'Doshi', code: 'HNG', date: '2026-12-01' };
  return { api, ok, call, ctx, f, settings, kam, kar };
}

test('every report is made from the records, with the company on top and the Liquid sign-off at the end', async () => {
  const { call, ctx, f, settings } = await shop();
  for (const def of Reports.LIST) {
    const spec = await Reports.build(def.id, call, f, ctx);
    const html = Report.html(spec, settings, { by: 'Charles', now: '2026-12-15T09:00:00Z' });
    assert.match(html, /Premium Gate &amp; Frame/, def.id + ' shows the company');
    assert.match(html, /Powered by Liquid<\/b>, made by C&#39;saether Vision/, def.id + ' ends with the sign-off');
    assert.match(html, /<svg[^>]*aria-label="Liquid"/, def.id + ' carries the Liquid logo');
    assert.match(html, /counter\(pages\)/, def.id + ' numbers its pages');
    assert.doesNotMatch(html, /<script/i, def.id + ' has no scripts');
    const parts = unzip(await Report.xlsx(spec, settings, { by: 'Charles' }));
    assert.ok(parts['xl/workbook.xml'] && parts['xl/styles.xml'] && parts['xl/worksheets/sheet1.xml'], def.id + ' is a complete workbook');
    assert.match(parts['xl/worksheets/sheet1.xml'], /Premium Gate &amp; Frame/);
    assert.match(parts['xl/worksheets/sheet1.xml'], /Powered by Liquid, made by C'saether Vision/);
  }
});

test('profit and loss on paper and in Excel equals the profit report to the cent, branches included', async () => {
  const { call, ctx, f, settings, ok } = await shop();
  const pl = ok('profitAndLoss', { from: f.from, to: f.to });
  const spec = await Reports.build('summary', call, f, ctx);
  const st = spec.blocks.find(b => b.type === 'statement');
  const net = st.lines.find(l => l.label === 'Net profit'), taken = st.lines.find(l => l.label === 'Money taken');
  assert.equal(net.cents, pl.netProfitCents); assert.equal(taken.cents, pl.revenueCents);
  assert.ok(pl.returnsCents > 0 && pl.expensesCents === 155075, 'the shop has returns and expenses (one shared by all branches)');
  const by = spec.blocks.find(b => b.title === 'By branch');
  Report.check(spec);
  assert.equal(by.sums.netProfitCents, pl.netProfitCents); assert.equal(by.sums.expensesCents, pl.expensesCents);
  assert.ok(by.rows.some(r => r.branch === 'Not tied to one branch' && r.expensesCents === 120075), 'rent paid for the whole business has its own line');
  const sheet = unzip(await Report.xlsx(spec, settings))['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.indexOf('<v>' + pl.netProfitCents / 100 + '</v>') > 0, 'Excel holds the same net profit');
});

test('the sales book totals equal the records, voided sales listed apart, and Excel adds the same', async () => {
  const { call, ctx, f, settings, ok } = await shop();
  const bk = ok('salesBook', { from: f.from, to: f.to });
  const spec = await Reports.build('salesBook', call, f, ctx);
  Report.check(spec);
  const [main, voided] = spec.blocks;
  assert.equal(main.sums.total, bk.totals.totalCents); assert.equal(main.sums.vat, bk.totals.vatCents); assert.equal(main.sums.cost, bk.totals.costCents);
  assert.equal(voided.rows.length, 1); assert.equal(main.rows.length, bk.rows.length - 1);
  assert.equal(['cash', 'mpesa', 'card', 'bank', 'credit'].reduce((t, m) => t + main.sums[m], 0), bk.totals.totalCents, 'payment columns add up to the total');
  const sheet = unzip(await Report.xlsx(spec, settings))['xl/worksheets/sheet1.xml'];
  const totals = [...sheet.matchAll(/<f>SUBTOTAL\(9,([A-Z]+)(\d+):[A-Z]+(\d+)\)<\/f><v>([^<]+)<\/v>/g)];
  assert.ok(totals.length >= 9);
  totals.forEach(m => {
    // The cached total equals the cells it adds up, to the cent.
    let s = 0;
    for (let r = +m[2]; r <= +m[3]; r++) { const c = new RegExp('<c r="' + m[1] + r + '"[^>]*><v>([^<]+)</v>').exec(sheet); if (c) s += Math.round(+c[1] * 100); }
    assert.equal(s, Math.round(+m[4] * 100), 'column ' + m[1]);
  });
});

test('statements step from line to line and end at the balance on record; stock reports match stock', async () => {
  const { call, ctx, f, ok, kam } = await shop();
  const c = await Reports.build('customerStatement', call, f, ctx);
  const cust = ok('listCustomers', {})[0];
  assert.equal(c.blocks[0].rows[c.blocks[0].rows.length - 1].balance, cust.balanceCents);
  const s = await Reports.build('supplierStatement', call, f, ctx);
  assert.equal(s.kpis[0].value, ok('supplierBalances').find(x => x.name === 'Doshi').owedCents);
  const count = await Reports.build('countSheet', call, Object.assign({}, f, { branchId: kam.id }), ctx);
  const hng = count.blocks[1].rows.find(r => r.code === 'HNG');
  assert.equal(hng.system, ok('listProducts', {}).find(p => p.code === 'HNG').stock[kam.id]);
  const blind = await Reports.build('countSheet', call, Object.assign({}, f, { branchId: kam.id, blind: true }), ctx);
  assert.ok(!blind.blocks[1].columns.some(x => x.key === 'system'), 'a blind count hides what Liquid says');
  const val = await Reports.build('stockValue', call, f, ctx);
  Report.check(val);
  assert.equal(val.blocks[0].sums.value, ok('stockValuation').reduce((t, v) => t + v.value_cents, 0));
  await assert.rejects(Reports.build('stockValue', call, Object.assign({}, f, { showProfit: false }), ctx), /Show profit/);
});

test('a total that does not add up is refused, and hidden profit stays hidden', async () => {
  const { call, ctx, f, settings } = await shop();
  const spec = await Reports.build('expenses', call, f, ctx);
  spec.blocks[3].totals.amount += 1;
  assert.throws(() => Report.html(spec, settings), /does not add up/);
  const st = { title: 'x', blocks: [{ type: 'statement', lines: [{ label: 'A', cents: 100 }, { label: 'B', cents: 30, sign: -1 }, { label: 'Left', cents: 71, kind: 'total' }] }] };
  assert.throws(() => Report.check(st), /does not add up/);
  assert.throws(() => Report.check({ title: 'x', blocks: [{ type: 'table', columns: [{ key: 'a', label: 'A', type: 'money', total: true }], rows: [{ a: 10.5 }] }] }), /whole cents/);
  const shared = await Reports.build('summary', call, Object.assign({}, f, { showProfit: false }), ctx);
  const html = Report.html(shared, settings);
  assert.doesNotMatch(html, /Gross profit|Net profit|Cost of goods/);
  const book = await Reports.build('salesBook', call, Object.assign({}, f, { showProfit: false }), ctx);
  assert.ok(!book.blocks[0].columns.some(c => c.key === 'cost'));
});

test('who may print what follows the roles', async () => {
  for (const def of Reports.LIST) {
    assert.ok(def.roles.length && def.roles.every(r => ['owner', 'admin', 'accountant', 'cashier'].indexOf(r) >= 0), def.id);
    if (['salesBook', 'summary', 'stockValue', 'activity', 'supplierBalances'].indexOf(def.id) >= 0) assert.ok(def.roles.indexOf('cashier') < 0, def.id + ' is not for cashiers');
  }
  const { api, ok, call, ctx, f } = await shop();
  ok('addUser', { name: 'Wanjiru', role: 'cashier', pin: '5555' });
  ok('logout');
  const w = ok('listUsersForLogin').find(u => u.name === 'Wanjiru');
  assert.equal(api.call('login', { userId: w.id, pin: '5555' }).ok, true);
  const sheet = await Reports.build('countSheet', call, Object.assign({}, f, { branchId: ctx.branches[0].id }), Object.assign({}, ctx, { user: { name: 'Wanjiru', role: 'cashier' } }));
  assert.ok(sheet.blocks[1].rows.length === 3);
  await assert.rejects(Reports.build('salesBook', call, f, ctx), /Only owner or admin or accountant/);
});
