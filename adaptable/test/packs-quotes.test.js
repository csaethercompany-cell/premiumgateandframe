'use strict';
/* Buying and selling in packs, and quotations. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

async function fresh() {
  const db = await openDb(null);
  const s = createService(db, {});
  s.setup({ company: { name: 'Shop' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Main'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const branchId = s.listBranches()[0].id;
  s.upsertProduct(owner, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 5, vatClass: 'exempt',
    packs: [{ name: 'Box of 100', factor: 100, price: 450, barcode: 'BOX100' }, { name: 'Pack of 10', factor: 10 }] });
  return { db, s, owner, branchId };
}

test('packs are saved with the product; only an admin changes them; bad packs are refused in plain words', async () => {
  const { s, owner } = await fresh();
  const p = s.listProducts({}).find(x => x.code === 'SCR');
  assert.deepEqual(p.packs.map(k => [k.name, k.factor, k.priceCents, k.barcode]), [['Pack of 10', 10, 0, ''], ['Box of 100', 100, 45000, 'BOX100']]);
  const acc = s.userById(s.addUser(owner, { name: 'Akinyi', role: 'accountant', pin: '5555' }));
  assert.throws(() => s.upsertProduct(acc, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 5, vatClass: 'exempt', packs: [] }), /Only an admin can change packs/);
  // Saving the same packs again is not a change, so staff may still edit other details.
  s.upsertProduct(acc, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 5, vatClass: 'exempt', category: 'Fixings', packs: p.packs.map(k => ({ name: k.name, factor: k.factor, price: k.priceCents / 100, barcode: k.barcode })) });
  const bad = packs => () => s.upsertProduct(owner, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 5, packs });
  assert.throws(bad([{ name: 'Box', factor: 10 }, { name: 'box', factor: 20 }]), /Two packs are called/);
  assert.throws(bad([{ name: 'pcs', factor: 10 }]), /own unit/);
  assert.throws(bad([{ name: 'Box', factor: 0 }]), /how many pcs/);
  assert.throws(bad([{ name: 'Box', factor: 1 }]), /holds 1/);
  s.upsertProduct(owner, { code: 'NUT', name: 'Nut', unit: 'pcs', price: 2, barcode: 'NUT1' });
  assert.throws(bad([{ name: 'Box', factor: 10, barcode: 'NUT1' }]), /already used by NUT/);
  // Removing a pack switches it off; adding it again brings the same row back.
  s.upsertProduct(owner, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 5, packs: [{ name: 'Box of 100', factor: 100, price: 450, barcode: 'BOX100' }] });
  assert.deepEqual(s.listProducts({}).find(x => x.code === 'SCR').packs.map(k => k.name), ['Box of 100']);
  assert.throws(() => s.quote([{ code: 'SCR', qty: 1, pack: 'Pack of 10' }]), /no pack called/);
  s.upsertProduct(owner, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 5, packs: [{ name: 'pack of 10', factor: 10 }, { name: 'Box of 100', factor: 100, price: 450, barcode: 'BOX100' }] });
  assert.equal(s.listProducts({}).find(x => x.code === 'SCR').packs.length, 2);
});

test('bought by the box, sold by the piece and by the box: stock, cost and money stay exact', async () => {
  const { s, owner, branchId } = await fresh();
  // 3 boxes of 100 at KSh 300 a box = 300 pieces at KSh 3 each.
  const g = s.receiveGoods(owner, { branchId, supplier: 'Bolt Ltd', lines: [{ code: 'SCR', qty: 3, pack: 'Box of 100', unitCost: 300 }] });
  assert.ok(g.number);
  assert.equal(s.onHand('SCR', branchId), 300);
  assert.equal(s.openBatches('SCR', branchId)[0].unit_cost_cents, 300);

  const q = s.quote([{ code: 'SCR', qty: 2, pack: 'box of 100' }, { code: 'SCR', qty: 3, pack: 'Pack of 10' }, { code: 'SCR', qty: 7 }]);
  assert.deepEqual(q.lines.map(l => [l.qty, l.packName, l.packQty, l.priceCents, l.totalCents]),
    [[200, 'Box of 100', 2, 45000, 90000], [30, 'Pack of 10', 3, 5000, 15000], [7, null, null, 500, 3500]]);
  const sale = s.completeSale(owner, { branchId, payment: 'cash', lines: [{ code: 'SCR', qty: 2, pack: 'Box of 100' }, { code: 'SCR', qty: 5 }] });
  assert.equal(sale.total_cents, 92500);
  assert.equal(s.onHand('SCR', branchId), 95);
  assert.deepEqual(sale.lines.map(l => [l.qty, l.pack_name, l.pack_qty, l.price_cents, l.cost_cents]), [[200, 'Box of 100', 2, 45000, 60000], [5, null, null, 500, 1500]]);
  assert.throws(() => s.completeSale(owner, { branchId, payment: 'cash', lines: [{ code: 'SCR', qty: 1, pack: 'Box of 100' }] }), /stock|only/i);

  // Half of one box comes back: the pieces and the money go back in proportion.
  const r = s.requestReturn(owner, { saleId: sale.id, lines: [{ lineNo: 1, qty: 50 }], refundMethod: 'cash', reason: 'Too many' });
  assert.equal(r.status, 'approved');
  assert.equal(s.onHand('SCR', branchId), 145);
  assert.equal(s.getSale(sale.id).returns[0].refund_cents, 22500, "a quarter of KSh 900");
});

test('a purchase order in packs keeps the product unit, and is received in units or packs', async () => {
  const { s, owner, branchId } = await fresh();
  const po = s.createPO(owner, { supplier: 'Bolt Ltd', branchId, lines: [{ code: 'SCR', qty: 2, pack: 'Box of 100', unitCost: 350 }] });
  const pl = s.listPOs().find(x => x.id === po.id).lines[0];
  assert.equal(pl.qty, 200); assert.equal(pl.unit_cost_cents, 350);
  s.receiveGoods(owner, { poId: po.id, lines: [{ lineNo: 1, qty: 1, pack: 'Box of 100' }] });
  assert.equal(s.onHand('SCR', branchId), 100);
  s.receiveGoods(owner, { poId: po.id, lines: [{ lineNo: 1, qty: 10, pack: 'Pack of 10', unitCost: 40 }] });
  assert.equal(s.onHand('SCR', branchId), 200);
  const costs = s.openBatches('SCR', branchId).map(b => b.unit_cost_cents);
  assert.deepEqual(costs, [350, 400]);
  assert.equal(s.listPOs().find(x => x.id === po.id).status, 'received');
});

test('a quotation moves no stock, keeps its prices while valid, and is sold once', async () => {
  const { s, owner, branchId } = await fresh();
  s.receiveGoods(owner, { branchId, lines: [{ code: 'SCR', qty: 500, unitCost: 3 }] });
  assert.throws(() => s.saveQuote(owner, { branchId, lines: [{ code: 'SCR', qty: 1 }], validDays: 14 }), /Who is the quotation for/);
  assert.throws(() => s.saveQuote(owner, { branchId, customer: 'Otieno', lines: [{ code: 'SCR', qty: 1 }], validDays: 0 }), /1 to 365/);
  const qt = s.saveQuote(owner, { branchId, customer: 'Otieno Builders', phone: '0700 000 000', validDays: 14, lines: [{ code: 'SCR', qty: 1, pack: 'Box of 100' }, { code: 'SCR', qty: 20, discount: 10 }] });
  assert.match(qt.number, /-QT-000001$/);
  assert.equal(qt.total_cents, 45000 + 10000 - 1000);
  assert.equal(qt.state, 'open');
  assert.equal(s.onHand('SCR', branchId), 500, 'no stock moves');
  // Prices go up after the quote; selling from the quote keeps the quoted prices.
  s.upsertProduct(owner, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 6, vatClass: 'exempt', packs: [{ name: 'Box of 100', factor: 100, price: 520, barcode: 'BOX100' }, { name: 'Pack of 10', factor: 10 }] });
  const lines = [{ code: 'SCR', qty: 1, pack: 'Box of 100' }, { code: 'SCR', qty: 20, discount: 10 }];
  assert.equal(s.quote(lines).totalCents, 52000 + 12000 - 1000, 'without the quote: today\'s prices');
  const viaQuote = s.quote(lines, { quoteId: qt.id });
  assert.equal(viaQuote.totalCents, qt.total_cents);
  assert.ok(viaQuote.lines.every(l => l.quoted));
  const sale = s.completeSale(owner, { branchId, payment: 'cash', quoteId: qt.id, customer: qt.customer, lines });
  assert.equal(sale.total_cents, qt.total_cents);
  const after = s.getQuote(qt.id);
  assert.equal(after.state, 'sold'); assert.equal(after.sale_number, sale.number);
  assert.throws(() => s.completeSale(owner, { branchId, payment: 'cash', quoteId: qt.id, lines }), /already sold/);
  assert.throws(() => s.cancelQuote(owner, qt.id), /already sold/);

  const q2 = s.saveQuote(owner, { branchId, customer: 'Wambui', validDays: 7, lines: [{ code: 'SCR', qty: 3 }] });
  assert.equal(s.cancelQuote(owner, q2.id).state, 'cancelled');
  assert.throws(() => s.completeSale(owner, { branchId, payment: 'cash', quoteId: q2.id, lines: [{ code: 'SCR', qty: 3 }] }), /already cancelled/);
  assert.deepEqual(s.listQuotes({}).map(x => x.state), ['cancelled', 'sold']);
});

test('an expired quotation shows as expired and sells at today\'s prices', async () => {
  const { s, db, owner, branchId } = await fresh();
  s.receiveGoods(owner, { branchId, lines: [{ code: 'SCR', qty: 50, unitCost: 3 }] });
  const qt = s.saveQuote(owner, { branchId, customer: 'Kamau', validDays: 1, lines: [{ code: 'SCR', qty: 10 }] });
  db.run("UPDATE quotes SET valid_until='2000-01-01' WHERE id=?", [qt.id]);
  assert.equal(s.getQuote(qt.id).state, 'expired');
  s.upsertProduct(owner, { code: 'SCR', name: 'Screw 1in', unit: 'pcs', price: 6, vatClass: 'exempt' });
  assert.equal(s.quote([{ code: 'SCR', qty: 10 }], { quoteId: qt.id }).totalCents, 6000);
});
