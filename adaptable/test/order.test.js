'use strict';
/* What to order: worked out from what a branch really used (sales less voids, and materials sent to jobs)
 * in the period, what it has, and what is already on order. It only reads: nothing changes. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

const DAY = 86400000;
let clock = Date.parse('2026-11-01T06:00:00Z');
const now = () => new Date(clock += 1000).toISOString();

test('what to order: usage, on hand, on order, reorder level and quantity, last price and supplier', async () => {
  const db = await openDb(null);
  const s = createService(db, { now });
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const jane = s.userById(s.addUser(owner, { name: 'Jane', role: 'accountant', pin: '2222' }));
  const cashier = s.userById(s.addUser(owner, { name: 'Fridah', role: 'cashier', pin: '5555' }));
  const [kam, kar] = s.listBranches().map(b => b.id);
  s.upsertProduct(owner, { code: 'ROL', name: 'Roller', unit: 'pc', price: 1300 });
  s.upsertProduct(owner, { code: 'PAD', name: 'Padlock', unit: 'pc', price: 650, reorderLevel: 10, reorderQty: 24 });
  s.upsertProduct(owner, { code: 'OLD', name: 'Old stock', unit: 'pc', price: 100 });
  s.upsertProduct(owner, { code: 'BIG', name: 'Plenty', unit: 'pc', price: 100 });
  s.upsertProduct(owner, { code: 'ROD', name: 'Welding rod', unit: 'kg', price: 400 });
  s.receiveGoods(owner, { branchId: kam, supplier: 'Mabati', lines: [{ code: 'ROL', qty: 100, unitCost: 500 }, { code: 'PAD', qty: 4, unitCost: 300 }, { code: 'OLD', qty: 5, unitCost: 50 }, { code: 'BIG', qty: 1000, unitCost: 50 }, { code: 'ROD', qty: 50, unitCost: 250 }] });
  s.receiveGoods(owner, { branchId: kar, supplier: 'Mabati', lines: [{ code: 'ROL', qty: 10, unitCost: 500 }] });
  clock += 5 * DAY;
  s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', lines: [{ code: 'ROL', qty: 100, unitCost: 550 }] });
  // 30 days of selling 3 rollers a day at Kamakis, and 1 of plenty; one sale of 3 is voided.
  let voidMe = null;
  for (let d = 0; d < 30; d++) {
    clock += DAY;
    const sale = s.completeSale(owner, { branchId: kam, lines: [{ code: 'ROL', qty: 3 }, { code: 'BIG', qty: 1 }], payment: 'cash', tendered: 100000 });
    if (d === 20) voidMe = sale;
  }
  s.requestVoid(owner, { saleId: voidMe.id, reason: 'Typed twice' });
  // 10 kg of rod went to a job: that is usage too.
  const job = s.openJob(owner, { name: 'Mwihoko gate', branchId: kam });
  s.sendToJob(owner, { jobId: job.id, lines: [{ code: 'ROD', qty: 10 }] });
  // 20 rollers already ordered and not delivered yet.
  s.createPO(owner, { branchId: kam, supplier: 'Doshi', lines: [{ code: 'ROL', qty: 20, unitCost: 550 }] });
  clock += 1000;

  assert.throws(() => s.whatToOrder(cashier, { branchId: kam }), /Only owner or admin or accountant/);
  const moves = db.get('SELECT COUNT(*) AS n FROM movements').n;
  const w = s.whatToOrder(jane, { branchId: kam, days: 30, coverDays: 60 });
  assert.equal(db.get('SELECT COUNT(*) AS n FROM movements').n, moves); // reading only
  const by = Object.fromEntries(w.lines.map(l => [l.code, l]));
  // Roller: used 90 - 3 voided = 87 in 30 days (2.9 a day). On hand 200 - 87 = 113, 20 on order.
  // 60 days need 174: order 174 - 113 - 20 = 41, at the newest price (550) from the newest supplier.
  assert.equal(by.ROL.usedQty, 87);
  assert.equal(by.ROL.onHand, 113);
  assert.equal(by.ROL.onOrder, 20);
  assert.equal(by.ROL.qty, 41);
  assert.equal(by.ROL.unitCostCents, 55000);
  assert.equal(by.ROL.costCents, 41 * 55000);
  assert.equal(by.ROL.supplier, 'Doshi');
  assert.equal(by.ROL.daysLeft, 38.9);
  // Padlock: nothing sold, 4 on hand, reorder level 10: at least the reorder quantity, 24.
  assert.equal(by.PAD.qty, 24);
  assert.equal(by.PAD.urgency, 'soon');
  // Rod: 10 kg to a job in the period: 1/3 kg a day, 60 days need 20; 40 on hand: nothing to order.
  assert.equal(by.ROD, undefined);
  const w2 = s.whatToOrder(jane, { branchId: kam, days: 30, coverDays: 150 });
  assert.equal(w2.lines.find(l => l.code === 'ROD').qty, 10);
  // Never sold and no reorder level: left out. Plenty in stock: left out.
  assert.equal(by.OLD, undefined);
  assert.equal(by.BIG, undefined);
  assert.equal(w.totalCents, w.lines.reduce((t, l) => t + l.costCents, 0));
  // Kariobangi sold nothing: Kamakis's selling does not make it order.
  assert.equal(s.whatToOrder(jane, { branchId: kar }).lines.length, 0);
  // Older than the period does not count: 10 days back sees only the last 10 days.
  const w10 = s.whatToOrder(jane, { branchId: kam, days: 10, coverDays: 60 });
  assert.equal(w10.lines.find(l => l.code === 'ROL').usedQty, 27); // 30 sold, the voided sale (day 21) inside it
  assert.equal(s.checkNumbers().ok, true);
});
