'use strict';
/* What the business owes its suppliers: deliveries on credit, payments, balances and statements. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

async function fresh() {
  const db = await openDb(null);
  const s = createService(db, {});
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const br = s.listBranches()[0].id;
  s.upsertProduct(owner, { code: 'ROL', name: 'Roller', unit: 'pc', price: 1200, packs: [{ name: 'Box of 10', factor: 10 }] });
  s.upsertProduct(owner, { code: 'GUI', name: 'Guider', unit: 'pc', price: 900 });
  return { db, s, owner, br };
}

test('deliveries on credit add up to what is owed; payments bring it down, oldest delivery first', async () => {
  const { db, s, owner, br } = await fresh();
  assert.throws(() => s.receiveGoods(owner, { branchId: br, onCredit: true, lines: [{ code: 'ROL', qty: 1, unitCost: 1 }] }), /needs the supplier/);
  assert.throws(() => s.receiveGoods(owner, { branchId: br, supplier: 'Mabati', onCredit: true, dueOn: '2026-02-30', lines: [{ code: 'ROL', qty: 1, unitCost: 1 }] }), /real date/);
  const g1 = s.receiveGoods(owner, { branchId: br, supplier: 'Mabati Steel', onCredit: true, dueOn: '2000-01-31', date: '2026-11-01', lines: [{ code: 'ROL', qty: 2, pack: 'Box of 10', unitCost: 8000 }, { code: 'GUI', qty: 5, unitCost: 600.5 }] });
  assert.equal(g1.totalCents, 1600000 + 300250);
  s.receiveGoods(owner, { branchId: br, supplier: 'mabati steel', onCredit: true, date: '2026-12-01', lines: [{ code: 'GUI', qty: 10, unitCost: 600 }] });
  s.receiveGoods(owner, { branchId: br, supplier: 'Bolt Ltd', lines: [{ code: 'GUI', qty: 3, unitCost: 600 }] }); // paid at once: not owed
  let b = s.supplierBalances();
  assert.deepEqual(b.map(x => [x.name.toLowerCase(), x.owedCents, x.deliveries]), [['mabati steel', 1900250 + 600000, 2]]);
  assert.equal(b[0].overdue, true);
  assert.throws(() => s.paySupplier(owner, { supplier: 'Mabati Steel', amount: 30000, method: 'bank' }), /cannot be more than/);
  assert.throws(() => s.paySupplier(owner, { supplier: 'Bolt Ltd', amount: 10, method: 'cash' }), /Nothing is owed/);
  const p = s.paySupplier(owner, { supplier: 'MABATI STEEL', amount: 19002.5, method: 'bank', ref: 'EFT 22' });
  assert.equal(p.owedCents, 600000);
  b = s.supplierBalances();
  assert.equal(b[0].owedCents, 600000);
  assert.equal(b[0].overdue, false, 'the overdue delivery is now paid');
  const st = s.supplierStatement('Mabati Steel');
  assert.deepEqual(st.rows.map(r => [r.cents, r.balanceCents]), [[1900250, 1900250], [600000, 2500250], [-1900250, 600000]]);
  const cashier = s.userById(s.addUser(owner, { name: 'Duta', role: 'cashier', pin: '5555' }));
  assert.throws(() => s.paySupplier(cashier, { supplier: 'Mabati Steel', amount: 1, method: 'cash' }), /Only/);
  assert.throws(() => db.run('DELETE FROM supplier_payments'), /never be deleted/);
  assert.equal(s.checkNumbers().ok, true);
});
