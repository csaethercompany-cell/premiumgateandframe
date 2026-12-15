'use strict';
/* Deposits: a customer pays before buying, a later sale on account uses it, a deposit can be given back,
 * and the drawer, day sheet and statement show each exactly once. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

let clock = Date.parse('2026-12-15T06:00:00Z');
const now = () => new Date(clock += 1000).toISOString();
async function fresh() {
  const db = await openDb(null);
  const s = createService(db, { now });
  s.setup({ company: { name: 'Shop' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const cashier = s.userById(s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' }));
  const [kam] = s.listBranches().map(b => b.id);
  s.upsertProduct(owner, { code: 'GATE', name: 'Gate', unit: 'pc', price: 14800 });
  s.receiveGoods(owner, { branchId: kam, supplier: 'A', lines: [{ code: 'GATE', qty: 5, unitCost: 9000 }] });
  const acme = s.saveCustomer(owner, { name: 'Acme' });
  return { db, s, owner, cashier, kam, acme };
}

test('a deposit is held on the account; the sale on account takes it; the rest is owed', async () => {
  const { s, cashier, kam, acme } = await fresh();
  assert.throws(() => s.receiveCustomerPayment(cashier, { customerId: acme.id, branchId: kam, amount: 5000, method: 'mpesa' }), /owes nothing. If they are paying ahead, take a deposit/);
  const d = s.receiveCustomerPayment(cashier, { customerId: acme.id, branchId: kam, amount: 10000, method: 'mpesa', ref: 'UKN1', deposit: true, note: 'Gate 4m' });
  assert.equal(d.balanceCents, -1000000);
  assert.equal(s.profitAndLoss({}).revenueCents, 0, 'a deposit is not a sale');
  s.completeSale(cashier, { branchId: kam, customerId: acme.id, lines: [{ code: 'GATE', qty: 1 }], payment: 'credit' });
  assert.equal(s.customerBalance(acme.id), 480000, '14,800 less the 10,000 deposit');
  const st = s.customerStatement(acme.id);
  assert.match(st.rows[0].what, /^Deposit .*Gate 4m/);
  s.receiveCustomerPayment(cashier, { customerId: acme.id, branchId: kam, amount: 4800, method: 'cash' });
  assert.equal(s.customerBalance(acme.id), 0);
});

test('a deposit given back: managers only, never more than held, cash leaves the drawer', async () => {
  const { db, s, owner, cashier, kam, acme } = await fresh();
  s.openShift(cashier, { branchId: kam, float: 1000 });
  s.receiveCustomerPayment(cashier, { customerId: acme.id, branchId: kam, amount: 3000, method: 'cash', deposit: true });
  assert.equal(s.shiftStatus(kam).expectedCashCents, 400000);
  assert.throws(() => s.refundDeposit(cashier, { customerId: acme.id, branchId: kam, amount: 1000, method: 'cash', reason: 'x' }), /Only owner or admin or accountant/);
  assert.throws(() => s.refundDeposit(owner, { customerId: acme.id, branchId: kam, amount: 1000, method: 'cash' }), /Say why/);
  assert.throws(() => s.refundDeposit(owner, { customerId: acme.id, branchId: kam, amount: 3001, method: 'cash', reason: 'cancelled' }), /cannot give back more than that/);
  const r = s.refundDeposit(owner, { customerId: acme.id, branchId: kam, amount: 1000, method: 'cash', reason: 'Order cancelled' });
  assert.equal(r.balanceCents, -200000);
  assert.equal(s.shiftStatus(kam).expectedCashCents, 300000);
  const sheet = s.daySheet(owner, {}).branches[0];
  assert.deepEqual(sheet.paidBack.map(p => [p.kind, p.cents]).sort(), [['deposit', 300000], ['refund', -100000]]);
  assert.equal(sheet.cashToBankCents, 200000);
  assert.throws(() => db.run('UPDATE customer_payments SET amount_cents=1'), /never be changed/);
  assert.throws(() => db.run('DELETE FROM customer_payments'), /never be deleted/);
  assert.ok(s.checkNumbers().ok);
});
