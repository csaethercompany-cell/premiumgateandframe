'use strict';
/* Goods sent back to a supplier: they leave from the batches of the delivery they came in on, at that delivery's
 * buying price; the bill (what is owed) drops by exactly that much, or the supplier pays it back. Profit does not
 * move, stock value drops by the goods' cost, and the records can never be changed or deleted. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

async function fresh() {
  const db = await openDb(null);
  let clock = Date.parse('2026-11-01T06:00:00Z');
  const s = createService(db, { now: () => new Date(clock += 60000).toISOString() });
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const [kam, kar] = s.listBranches().map(b => b.id);
  s.upsertProduct(owner, { code: 'ROL', name: 'Roller 60mm', unit: 'pc', price: 1200 });
  s.upsertProduct(owner, { code: 'ROD', name: 'Welding rod', unit: 'kg', price: 333.33 });
  return { db, s, owner, kam, kar };
}
const value = s => s.stockValuation().reduce((t, v) => t + v.value_cents, 0);

test('sent back on credit: stock leaves from that delivery at its buying price and the bill drops by exactly that', async () => {
  const { db, s, owner, kam } = await fresh();
  s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', lines: [{ code: 'ROL', qty: 5, unitCost: 700 }] });             // older, cheaper, paid
  const g = s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', onCredit: true, lines: [{ code: 'ROL', qty: 10, unitCost: 750.37 }, { code: 'ROD', qty: 20.5, unitCost: 201.13 }] });
  s.completeSale(owner, { branchId: kam, lines: [{ code: 'ROL', qty: 7 }], payment: 'cash' });                         // FIFO: 5 old + 2 from g
  const owedBefore = s.supplierBalances()[0].owedCents, plBefore = s.profitAndLoss({}), valBefore = value(s);
  const list = s.listReceipts(owner, {});
  const d = list.find(r => r.id === g.id);
  const rol = d.lines.find(l => l.code === 'ROL'), rod = d.lines.find(l => l.code === 'ROD');
  assert.equal(rol.left, 8); assert.equal(rol.received, 10);
  assert.throws(() => s.returnToSupplier(owner, { receiptId: g.id, reason: 'Bent', lines: [{ batchId: rol.batchId, qty: 9 }] }), /Only 8 pc/);
  assert.throws(() => s.returnToSupplier(owner, { receiptId: g.id, lines: [{ batchId: rol.batchId, qty: 1 }] }), /say why/);
  assert.throws(() => s.returnToSupplier(owner, { receiptId: g.id, reason: 'x', lines: [{ batchId: rol.batchId, qty: 1 }, { batchId: rol.batchId, qty: 1 }] }), /twice/);
  const r = s.returnToSupplier(owner, { receiptId: g.id, reason: 'Bent wheels', settle: 'refund', method: 'cash', lines: [{ batchId: rol.batchId, qty: 3 }, { batchId: rod.batchId, qty: 2.25 }] });
  assert.equal(r.settle, 'credit', 'a delivery on credit is always settled by taking it off the bill');
  const cents = Math.round(3 * 75037) + Math.round(2.25 * 20113);
  assert.equal(r.totalCents, cents);
  assert.equal(s.supplierBalances()[0].owedCents, owedBefore - cents, 'owed drops by exactly the goods\' buying price');
  // Stock value rounds each batch's remaining value to the cent, so with part-kilos it can differ by under a cent per line.
  assert.ok(Math.abs(value(s) - (valBefore - cents)) <= 2, 'stock value drops by the same amount');
  const pl = s.profitAndLoss({});
  assert.equal(pl.netProfitCents, plBefore.netProfitCents, 'profit does not move');
  assert.equal(s.listProducts({}).find(p => p.code === 'ROL').stock[kam], 5);
  const st = s.supplierStatement('Doshi');
  assert.equal(st.owedCents, owedBefore - cents);
  assert.ok(st.rows.some(x => /Goods sent back/.test(x.what) && x.cents === -cents));
  const h = s.productHistory('ROL');
  assert.equal(h.events[0].what, 'Sent back to supplier'); assert.equal(h.events[0].change, -3); assert.equal(h.events[0].before, 8); assert.equal(h.events[0].after, 5);
  assert.match(h.events[0].detail, /To Doshi from delivery .*Bent wheels/);
  assert.ok(s.checkNumbers().ok, s.checkNumbers().problems.join('; '));
  // Never changed, never deleted.
  assert.throws(() => db.run("UPDATE supplier_returns SET total_cents=1"), /never be changed/);
  assert.throws(() => db.run("DELETE FROM supplier_return_lines"), /never be deleted/);
  // A cashier cannot send stock out of the business.
  const cashier = s.userById(s.addUser(owner, { name: 'Duta', role: 'cashier', pin: '5555' }));
  assert.throws(() => s.returnToSupplier(cashier, { receiptId: g.id, reason: 'x', lines: [{ batchId: rol.batchId, qty: 1 }] }), /Only/);
  // Paying the supplier is limited to what is still owed after the return.
  assert.throws(() => s.paySupplier(owner, { supplier: 'Doshi', amount: (owedBefore - cents) / 100 + 0.01, method: 'bank' }), /more than/);
});

test('a paid delivery: the supplier pays back (method needed) or keeps it as credit; owed never changes for a refund', async () => {
  const { s, owner, kam } = await fresh();
  const g = s.receiveGoods(owner, { branchId: kam, supplier: 'Bolt', lines: [{ code: 'ROL', qty: 4, unitCost: 500 }] });
  const b = s.listReceipts(owner, {})[0].lines[0].batchId;
  assert.throws(() => s.returnToSupplier(owner, { receiptId: g.id, reason: 'Wrong size', settle: 'refund', lines: [{ batchId: b, qty: 1 }] }), /how the supplier paid/);
  const r1 = s.returnToSupplier(owner, { receiptId: g.id, reason: 'Wrong size', settle: 'refund', method: 'mpesa', ref: 'QX9', lines: [{ batchId: b, qty: 1 }] });
  assert.equal(r1.settle, 'refund');
  assert.equal(s.supplierBalances().length, 0, 'a refund leaves nothing owed either way');
  s.returnToSupplier(owner, { receiptId: g.id, reason: 'Wrong size', settle: 'credit', lines: [{ batchId: b, qty: 1 }] });
  assert.equal(s.supplierBalances()[0].owedCents, -50000, 'credit kept with the supplier shows as money they hold for us');
  const d = s.listReceipts(owner, {})[0];
  assert.equal(d.sentBackCents, 100000); assert.equal(d.returns.length, 2); assert.equal(d.lines[0].left, 2); assert.equal(d.lines[0].sentBack, 2);
  assert.ok(s.checkNumbers().ok);
});

test('goods that moved to another branch cannot be sent back from the delivery branch; random run keeps every number exact', async () => {
  const { s, owner, kam, kar } = await fresh();
  let seed = 7; const R = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  const model = { owed: 0, onHand: { ROL: 0, ROD: 0 } };
  const codes = ['ROL', 'ROD'];
  for (let i = 0; i < 400; i++) {
    const k = R();
    if (k < 0.3) {
      const code = codes[i % 2], qty = code === 'ROD' ? Math.round(R() * 400) / 10 + 1 : 1 + Math.floor(R() * 12), cost = Math.round(R() * 90000 + 1000) / 100, credit = R() < 0.6;
      const g = s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', onCredit: credit, lines: [{ code, qty, unitCost: cost }] });
      if (credit) model.owed += g.totalCents;
      model.onHand[code] = Math.round((model.onHand[code] + qty) * 1000) / 1000;
    } else if (k < 0.55) {
      const code = codes[Math.floor(R() * 2)], have = model.onHand[code];
      if (have < 1) continue;
      const qty = code === 'ROD' ? Math.round(Math.min(have, R() * 5 + 0.1) * 1000) / 1000 : Math.min(have, 1 + Math.floor(R() * 3));
      s.completeSale(owner, { branchId: kam, lines: [{ code, qty }], payment: 'cash' });
      model.onHand[code] = Math.round((have - qty) * 1000) / 1000;
    } else if (k < 0.85) {
      const ds = s.listReceipts(owner, {}).filter(d => d.lines.some(l => l.left > 0));
      if (!ds.length) continue;
      const d = ds[Math.floor(R() * ds.length)], l = d.lines.find(x => x.left > 0);
      const qty = l.code === 'ROD' ? Math.round(Math.min(l.left, R() * 3 + 0.01) * 1000) / 1000 : Math.min(l.left, 1 + Math.floor(R() * 2));
      const settle = R() < 0.5 ? 'credit' : 'refund';
      const r = s.returnToSupplier(owner, { receiptId: d.id, reason: 'Faulty', settle, method: 'cash', lines: [{ batchId: l.batchId, qty }] });
      assert.equal(r.totalCents, Math.round(qty * l.unitCostCents));
      if (r.settle === 'credit') model.owed -= r.totalCents;
      model.onHand[l.code] = Math.round((model.onHand[l.code] - qty) * 1000) / 1000;
    } else {
      const owed = s.supplierBalances().find(x => x.name === 'Doshi');
      if (owed && owed.owedCents > 100) { const a = Math.floor(R() * owed.owedCents) + 1; s.paySupplier(owner, { supplier: 'Doshi', amount: a / 100, method: 'bank' }); model.owed -= a; }
    }
    if (i % 25 === 0) {
      const p = s.listProducts({});
      codes.forEach(c => assert.equal(p.find(x => x.code === c).stock[kam] || 0, model.onHand[c], c + ' on hand at step ' + i));
      const b = s.supplierBalances().find(x => x.name === 'Doshi');
      assert.equal(b ? b.owedCents : 0, model.owed, 'owed at step ' + i);
      const chk = s.checkNumbers(); assert.ok(chk.ok, chk.problems.join('; '));
    }
  }
  // A delivery whose goods were all moved to Kariobangi has nothing left to send back from Kamakis.
  const g = s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', lines: [{ code: 'ROL', qty: 2, unitCost: 600 }] });
  const t = s.requestTransfer(owner, { fromBranchId: kam, toBranchId: kar, lines: [{ code: 'ROL', qty: model.onHand.ROL + 2 }] });
  assert.ok(t);
  const line = s.listReceipts(owner, {}).find(d => d.id === g.id).lines[0];
  assert.equal(line.left, 0);
  assert.throws(() => s.returnToSupplier(owner, { receiptId: g.id, reason: 'x', lines: [{ batchId: line.batchId, qty: 1 }] }), /Only 0 pc/);
  assert.ok(s.checkNumbers().ok);
});
