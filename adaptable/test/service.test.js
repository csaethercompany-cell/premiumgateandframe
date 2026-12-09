'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

let clock = Date.parse('2026-12-01T08:00:00Z');
const now = () => new Date(clock += 1000).toISOString();

async function fresh(file) {
  const db = await openDb(file || null);
  const s = createService(db, { now });
  s.setup({
    company: { name: 'Premium Gate & Frame', kraPin: 'p051234567x' },
    businessType: 'hardware',
    owner: { name: 'Charles', pin: '1234' },
    branches: ['Kamakis', 'Kariobangi']
  });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const [kam, kar] = s.listBranches();
  s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' });
  s.addUser(owner, { name: 'Otieno', role: 'accountant', pin: '7777' });
  const users = Object.fromEntries(s.listUsersForLogin().map(u => [u.name, s.userById(u.id)]));
  s.upsertProduct(owner, { code: 'R100', name: 'Rollers 100mm', unit: 'pcs', price: 1200, category: 'Gate hardware' });
  s.upsertProduct(owner, { code: 'TUBE', name: 'Square tube 1in', unit: 'm', price: 150.5, category: 'Steel', vatClass: 'standard' });
  return { db, s, owner, cashier: users.Wanjiru, accountant: users.Otieno, kam, kar };
}

test('setup creates company, branches and owner, and cannot run twice', async () => {
  const { s } = await fresh();
  const st = s.publicSettings();
  assert.equal(st.company.name, 'Premium Gate & Frame');
  assert.equal(st.company.kraPin, 'P051234567X');
  assert.equal(st.setUp, true);
  assert.deepEqual(s.listBranches().map(b => b.code), ['KAM', 'KAR']);
  assert.throws(() => s.setup({ company: { name: 'X' }, owner: { name: 'Y', pin: '1111' }, branches: ['A'] }), /already set up/);
});

test('PIN login works, wrong PINs lock after five tries', async () => {
  const { s, cashier } = await fresh();
  assert.equal(s.login(cashier.id, '5555').ok, true);
  for (let i = 0; i < 4; i++) assert.equal(s.login(cashier.id, '0000').message, 'Wrong PIN.');
  assert.match(s.login(cashier.id, '0000').message, /Locked/);
  assert.throws(() => s.login(cashier.id, '5555'), /Too many wrong PINs/);
});

test('each delivery is its own batch and sales take the oldest batch first', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, supplier: 'Steelmart', date: '2026-11-03', lines: [{ code: 'R100', qty: 10, unitCost: 850 }] });
  s.receiveGoods(accountant, { branchId: kam.id, supplier: 'Steelmart', date: '2026-12-01', lines: [{ code: 'R100', qty: 10, unitCost: 910 }] });
  const batches = s.openBatches('R100', kam.id);
  assert.deepEqual(batches.map(b => [b.unit_cost_cents, b.remaining]), [[85000, 10], [91000, 10]]);

  const sale = s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 12 }], payment: 'cash', tendered: 15000 });
  assert.equal(sale.number, 'KAM-000001');
  assert.equal(sale.total_cents, 1440000);
  assert.equal(sale.change_cents, 60000);
  // 10 from the 850 batch + 2 from the 910 batch
  assert.equal(sale.lines[0].cost_cents, 10 * 85000 + 2 * 91000);
  assert.deepEqual(s.openBatches('R100', kam.id).map(b => [b.unit_cost_cents, b.remaining]), [[91000, 8]]);
  assert.equal(s.onHand('R100', kam.id), 8);
  const pl = s.profitAndLoss({});
  assert.equal(pl.grossProfitCents, 1440000 - (850000 + 182000));
  assert.ok(owner);
});

test('selling more than is in stock is refused and nothing is saved', async () => {
  const { s, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 3, unitCost: 850 }] });
  assert.throws(() => s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 4 }] }), /Not enough Rollers 100mm in stock: 3 pcs available, 4 needed/);
  assert.equal(s.onHand('R100', kam.id), 3);
  assert.equal(s.listSales().length, 0);
});

test('only an admin can sell from a chosen batch', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-11-03', lines: [{ code: 'R100', qty: 5, unitCost: 850 }] });
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-12-01', lines: [{ code: 'R100', qty: 5, unitCost: 910 }] });
  const newer = s.openBatches('R100', kam.id)[1].id;
  assert.throws(() => s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 1, batchId: newer }] }), /Only an admin/);
  const sale = s.completeSale(owner, { branchId: kam.id, lines: [{ code: 'R100', qty: 2, batchId: newer }] });
  assert.equal(sale.lines[0].cost_cents, 2 * 91000);
  assert.equal(sale.lines[0].batch_chosen_by, owner.id);
});

test('VAT is off until registered, then 16% is inside the price', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 5, unitCost: 850 }] });
  let sale = s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 1 }] });
  assert.equal(sale.vat_cents, 0);
  s.updateSettings(owner, { tax: { vatRegistered: true } });
  sale = s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 1 }] });
  assert.equal(sale.total_cents, 120000);
  assert.equal(sale.vat_cents, Math.round(120000 * 16 / 116)); // 16552
  assert.throws(() => s.updateSettings(cashier, { tax: { vatRegistered: false } }), /Only owner or admin/);
});

test('fractional quantities and prices add up to the cent', async () => {
  const { s, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'TUBE', qty: 6.1, unitCost: 120.25 }] });
  const sale = s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'TUBE', qty: 2.3 }, { code: 'TUBE', qty: 0.1 }] });
  assert.equal(sale.total_cents, Math.round(15050 * 2.3) + Math.round(15050 * 0.1));
  assert.equal(s.onHand('TUBE', kam.id), 3.7);
});

test('a cashier stock count waits for an admin, then applies the difference found', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-11-03', lines: [{ code: 'R100', qty: 10, unitCost: 850 }] });
  const req = s.requestAdjustment(cashier, { branchId: kam.id, reason: 'Shelf count', lines: [{ code: 'R100', counted: 7 }] });
  assert.equal(req.status, 'pending');
  assert.deepEqual(req.lines[0], { code: 'R100', name: 'Rollers 100mm', unit: 'pcs', from: 10, to: 7, change: -3 });
  assert.equal(s.onHand('R100', kam.id), 10, 'nothing changes before approval');
  assert.throws(() => s.decide(cashier, { requestId: req.id, approve: true }), /Only owner or admin/);
  assert.throws(() => s.decide(accountant, { requestId: req.id, approve: true }), /Only owner or admin/);
  // a sale happens while the request waits
  s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 1 }] });
  const done = s.decide(owner, { requestId: req.id, approve: true });
  assert.equal(done.status, 'approved');
  assert.equal(s.onHand('R100', kam.id), 6);
  assert.throws(() => s.decide(owner, { requestId: req.id, approve: true }), /already approved/);
});

test('a rejected request changes nothing', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 10, unitCost: 850 }] });
  const req = s.requestAdjustment(cashier, { branchId: kam.id, reason: 'Count', lines: [{ code: 'R100', counted: 2 }] });
  s.decide(owner, { requestId: req.id, approve: false, note: 'Count again' });
  assert.equal(s.onHand('R100', kam.id), 10);
  assert.equal(s.getRequest(req.id).decision_note, 'Count again');
});

test('found stock becomes a new batch at the latest buying price', async () => {
  const { s, owner, accountant, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-11-03', lines: [{ code: 'R100', qty: 2, unitCost: 850 }] });
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-11-20', lines: [{ code: 'R100', qty: 2, unitCost: 900 }] });
  const r = s.requestAdjustment(owner, { branchId: kam.id, reason: 'Found in store', lines: [{ code: 'R100', counted: 5 }] });
  assert.equal(r.status, 'approved', 'admin changes apply at once and are recorded');
  const b = s.openBatches('R100', kam.id);
  assert.equal(b.length, 3);
  assert.equal(b[2].unit_cost_cents, 90000);
  assert.equal(b[2].remaining, 1);
});

test('transfer: request, admin approval, in transit, confirm on receive with dates and costs kept', async () => {
  const { s, owner, accountant, cashier, kam, kar } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-11-03', lines: [{ code: 'R100', qty: 30, unitCost: 850 }] });
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-12-01', lines: [{ code: 'R100', qty: 20, unitCost: 910 }] });
  const req = s.requestTransfer(accountant, { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'R100', qty: 40 }] });
  assert.equal(req.status, 'pending');
  assert.equal(s.onHand('R100', kam.id), 50);
  s.decide(owner, { requestId: req.id, approve: true });
  assert.equal(s.onHand('R100', kam.id), 10, 'left Kamakis');
  assert.equal(s.onHand('R100', kar.id), 0, 'not at Kariobangi until confirmed');
  const t = s.listTransfers({ status: 'in_transit' })[0];
  assert.equal(t.lines.length, 2); // 30 from the old batch, 10 from the new
  assert.equal(s.inTransit().length, 2);
  // Kariobangi cashier counts 39: one roller missing from the second line
  const got = s.receiveTransfer(cashier, { transferId: t.id, lines: [{ lineNo: 2, qtyReceived: 9 }] });
  assert.equal(got.status, 'received_short');
  assert.equal(s.onHand('R100', kar.id), 39);
  const kb = s.openBatches('R100', kar.id);
  assert.deepEqual(kb.map(b => [b.received_at.slice(0, 10), b.unit_cost_cents, b.remaining]), [['2026-11-03', 85000, 30], ['2026-12-01', 91000, 9]]);
  assert.throws(() => s.resolveShortfall(cashier, { transferId: t.id, lineNo: 2, action: 'return' }), /Only owner or admin/);
  s.resolveShortfall(owner, { transferId: t.id, lineNo: 2, action: 'return' });
  assert.equal(s.onHand('R100', kam.id), 11);
  assert.throws(() => s.receiveTransfer(cashier, { transferId: t.id }), /already received/);
});

test('cannot receive more than was sent, or transfer more than is in stock', async () => {
  const { s, owner, accountant, kam, kar } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 5, unitCost: 850 }] });
  assert.throws(() => s.requestTransfer(owner, { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'R100', qty: 6 }] }), /Only 5 pcs/);
  s.requestTransfer(owner, { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'R100', qty: 5 }] });
  const t = s.listTransfers()[0];
  assert.throws(() => s.receiveTransfer(owner, { transferId: t.id, lines: [{ lineNo: 1, qtyReceived: 6 }] }), /More Rollers 100mm arrived/);
});

test('approval re-checks stock: a transfer that no longer fits is refused', async () => {
  const { s, owner, accountant, cashier, kam, kar } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 5, unitCost: 850 }] });
  const req = s.requestTransfer(cashier, { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'R100', qty: 5 }] });
  s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 2 }] });
  assert.throws(() => s.decide(owner, { requestId: req.id, approve: true }), /Not enough/);
  assert.equal(s.getRequest(req.id).status, 'pending');
  assert.equal(s.onHand('R100', kam.id), 3);
});

test('void needs admin approval and returns stock to the same batches', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-11-03', lines: [{ code: 'R100', qty: 2, unitCost: 850 }] });
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-12-01', lines: [{ code: 'R100', qty: 2, unitCost: 910 }] });
  const sale = s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 3 }] });
  const req = s.requestVoid(cashier, { saleId: sale.id, reason: 'Customer changed mind' });
  assert.equal(req.status, 'pending');
  assert.throws(() => s.requestVoid(cashier, { saleId: sale.id, reason: 'again' }), /already waiting/);
  assert.equal(s.onHand('R100', kam.id), 1);
  s.decide(owner, { requestId: req.id, approve: true });
  assert.equal(s.getSale(sale.id).status, 'voided');
  assert.deepEqual(s.openBatches('R100', kam.id).map(b => [b.unit_cost_cents, b.remaining]), [[85000, 2], [91000, 2]]);
  assert.equal(s.profitAndLoss({}).revenueCents, 0);
});

test('purchase order: partial receipts, no over-receiving, status follows', async () => {
  const { s, accountant, kam } = await fresh();
  const po = s.createPO(accountant, { supplier: 'Steelmart', branchId: kam.id, lines: [{ code: 'R100', qty: 10, unitCost: 850 }] });
  s.receiveGoods(accountant, { poId: po.id, lines: [{ lineNo: 1, qty: 4 }] });
  assert.equal(s.listPOs()[0].status, 'partial');
  assert.throws(() => s.receiveGoods(accountant, { poId: po.id, lines: [{ lineNo: 1, qty: 7 }] }), /more than was ordered/);
  s.receiveGoods(accountant, { poId: po.id, lines: [{ lineNo: 1, qty: 6, unitCost: 860 }] });
  assert.equal(s.listPOs()[0].status, 'received');
  assert.deepEqual(s.openBatches('R100', kam.id).map(b => [b.unit_cost_cents, b.remaining]), [[85000, 4], [86000, 6]]);
});

test('cashiers cannot receive goods, change prices or enter opening stock', async () => {
  const { s, accountant, cashier, kam } = await fresh();
  assert.throws(() => s.receiveGoods(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 1, unitCost: 1 }] }), /Only owner or admin or accountant/);
  assert.throws(() => s.upsertProduct(cashier, { code: 'R100', name: 'Rollers 100mm', price: 1 }), /Only owner or admin or accountant/);
  assert.throws(() => s.upsertProduct(accountant, { code: 'R100', name: 'Rollers 100mm', price: 1 }), /Only an admin can change a selling price/);
  assert.throws(() => s.addOpeningStock(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 1, unitCost: 1 }] }), /Only owner or admin/);
});

test('a product with no price cannot be sold', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.upsertProduct(owner, { code: 'NP', name: 'No price yet', price: 0 });
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'NP', qty: 1, unitCost: 10 }] });
  assert.throws(() => s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'NP', qty: 1 }] }), /no selling price/);
});

test('data survives closing and reopening the database file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adaptable-'));
  const file = path.join(dir, 'shop.sqlite');
  const a = await fresh(file);
  a.s.receiveGoods(a.accountant, { branchId: a.kam.id, lines: [{ code: 'R100', qty: 3, unitCost: 850 }] });
  a.s.completeSale(a.cashier, { branchId: a.kam.id, lines: [{ code: 'R100', qty: 1 }] });
  a.db.close();
  const db2 = await openDb(file);
  const s2 = createService(db2, { now });
  assert.equal(s2.onHand('R100', a.kam.id), 2);
  assert.equal(s2.listSales().length, 1);
  assert.ok(fs.existsSync(file + '.prev'));
  db2.close();
});

test('every change is in the activity log', async () => {
  const { s, owner, accountant, cashier, kam } = await fresh();
  s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 3, unitCost: 850 }] });
  s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 1 }] });
  const actions = s.auditLog(owner).map(a => a.action);
  assert.ok(actions.includes('goods.receive'));
  assert.ok(actions.includes('sale'));
  assert.throws(() => s.auditLog(cashier), /Only owner or admin/);
});

test('expiry dates: earliest expiry sold first, expired stock never sold or sent, counted out first', async () => {
  const { s, owner, accountant, cashier, kam, kar } = await fresh();
  // clock is 2026-12-01; the Kenyan date is used.
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-10-01', lines: [{ code: 'R100', qty: 5, unitCost: 100, expiry: '2027-06-30' }] });
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-11-01', lines: [{ code: 'R100', qty: 4, unitCost: 120, expiry: '2027-01-31' }] });
  s.receiveGoods(accountant, { branchId: kam.id, date: '2026-09-01', lines: [{ code: 'R100', qty: 3, unitCost: 90, expiry: '2026-11-30' }] });
  assert.throws(() => s.receiveGoods(accountant, { branchId: kam.id, lines: [{ code: 'R100', qty: 1, unitCost: 1, expiry: '2027-02-30' }] }), /real date/);
  assert.deepEqual(s.openBatches('R100', kam.id).map(b => b.expires_on), ['2026-11-30', '2027-01-31', '2027-06-30']);

  const sale = s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 6 }] });
  assert.equal(sale.lines[0].cost_cents, 4 * 12000 + 2 * 10000, 'the January batch first, then June; the expired one is skipped');
  assert.throws(() => s.completeSale(cashier, { branchId: kam.id, lines: [{ code: 'R100', qty: 4 }] }), /3 pcs available, 4 needed \(3 more have expired\)/);
  const expiredBatch = s.openBatches('R100', kam.id).find(b => b.expires_on === '2026-11-30').id;
  assert.throws(() => s.completeSale(owner, { branchId: kam.id, lines: [{ code: 'R100', qty: 1, batchId: expiredBatch }] }), /expired and cannot be sold/);
  assert.throws(() => s.requestTransfer(owner, { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'R100', qty: 4 }] }), /Not enough/);

  const rep = s.expiryReport({ days: 90 });
  assert.deepEqual(rep.map(r => [r.expires_on, r.qty, r.expired]), [['2026-11-30', 3, true]]);
  // A count that finds the 3 expired ones thrown away removes exactly those.
  s.requestAdjustment(owner, { branchId: kam.id, reason: 'Expired thrown away', lines: [{ code: 'R100', counted: 3 }] });
  assert.deepEqual(s.openBatches('R100', kam.id).map(b => [b.expires_on, b.remaining]), [['2027-06-30', 3]]);
  // Transfers keep the expiry date.
  const t = s.requestTransfer(owner, { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'R100', qty: 1 }] });
  s.receiveTransfer(owner, { transferId: t.result_ref });
  assert.equal(s.openBatches('R100', kar.id)[0].expires_on, '2027-06-30');
});
