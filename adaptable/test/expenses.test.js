'use strict';
/* Expenses: asking, paying, cancelling, drawer cash in the Z report, totals, the day sheet,
 * and the supplier invoice check on deliveries. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

let clock = Date.parse('2026-12-14T06:00:00Z');
const now = () => new Date(clock += 1000).toISOString();
async function fresh() {
  const db = await openDb(null);
  const s = createService(db, { now });
  s.setup({ company: { name: 'Shop' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const jane = s.userById(s.addUser(owner, { name: 'Jane', role: 'accountant', pin: '2222' }));
  const cashier = s.userById(s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' }));
  const [kam, kar] = s.listBranches().map(b => b.id);
  s.upsertProduct(owner, { code: 'HNG', name: 'Hinge', unit: 'pc', price: 250 });
  s.receiveGoods(owner, { branchId: kam, supplier: 'A', lines: [{ code: 'HNG', qty: 50, unitCost: 150 }] });
  return { db, s, owner, jane, cashier, kam, kar };
}

test('a cashier asks, the accountant pays with the M-Pesa code; only paid counts in profit', async () => {
  const { s, jane, cashier, kam } = await fresh();
  assert.throws(() => s.addExpense(cashier, { amount: 450, category: 'Lunch and food' }), /Only owner or admin or accountant/);
  const id = s.askExpense(cashier, { amount: 450, category: 'Lunch and food', branchId: kam, payee: 'Mama Lunch', note: 'Till 6670052' });
  assert.equal(s.profitAndLoss({}).expensesCents, 0, 'asking costs nothing yet');
  assert.equal(s.expensesWaiting(), 1);
  assert.deepEqual(s.listExpenses(cashier).map(e => e.id), [id], 'the cashier sees what they asked for');
  s.payExpense(jane, { id, method: 'mpesa', ref: 'ugareb5b8k' });
  const e = s.listExpenses(jane)[0];
  assert.equal(e.status, 'paid'); assert.equal(e.ref, 'UGAREB5B8K'); assert.equal(e.asked_by_name, 'Wanjiru'); assert.equal(e.decided_by_name, 'Jane');
  assert.equal(s.profitAndLoss({}).expensesCents, 45000);
  assert.throws(() => s.payExpense(jane, { id, method: 'cash' }), /already paid/);
  assert.throws(() => s.addExpense(jane, { amount: 450, category: 'Lunch and food', method: 'mpesa', ref: 'UGAREB5B8K' }), /already on expense/, 'same M-Pesa code twice');
});

test('a paid expense can never be edited or deleted, only cancelled with a reason', async () => {
  const { db, s, owner, jane } = await fresh();
  const id = s.addExpense(jane, { amount: 35000, category: 'Rent', method: 'bank', ref: 'FT123' });
  assert.throws(() => db.run('UPDATE expenses SET amount_cents=1 WHERE id=?', [id]), /never be changed/);
  assert.throws(() => db.run('DELETE FROM expenses WHERE id=?', [id]), /never be deleted/);
  assert.throws(() => s.cancelExpense(jane, { id, reason: 'x' }), /Only owner or admin/);
  assert.throws(() => s.cancelExpense(owner, { id }), /Say why/);
  s.cancelExpense(owner, { id, reason: 'Typed twice' });
  assert.equal(s.profitAndLoss({}).expensesCents, 0);
  assert.throws(() => db.run("UPDATE expenses SET status='paid' WHERE id=?", [id]), /never be changed/);
  // A cancelled code can be used again for the real record.
  s.addExpense(jane, { amount: 35000, category: 'Rent', method: 'bank', ref: 'FT123' });
});

test('cash from the drawer lowers the shift\'s expected cash; refused to cancel once the shift is closed', async () => {
  const { s, owner, jane, cashier, kam } = await fresh();
  const sh = s.openShift(cashier, { branchId: kam, float: 1000 });
  s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 2 }], payment: 'cash', tendered: 500 });
  assert.throws(() => s.addExpense(jane, { amount: 100, category: 'Fuel', method: 'till_cash' }), /needs the branch/);
  const a = s.addExpense(jane, { amount: 150, category: 'Transport and fares', method: 'till_cash', branchId: kam, payee: 'Rider' });
  s.addExpense(jane, { amount: 999, category: 'Fuel', method: 'mpesa', branchId: kam });
  const live = s.shiftStatus(kam);
  assert.equal(live.paidOutCents, 15000); assert.equal(live.expectedCashCents, 100000 + 50000 - 15000);
  const z = s.closeShift(cashier, { shiftId: sh.id, counted: 1350 });
  assert.equal(z.varianceCents, 0);
  assert.throws(() => s.cancelExpense(owner, { id: a, reason: 'wrong' }), /already closed/);
});

test('expense totals by category, branch, how paid and site; shared costs only in the all-branches view', async () => {
  const { s, jane, cashier, kam, kar } = await fresh();
  s.addExpense(jane, { amount: 35000, category: 'Rent', branchId: kar, method: 'bank' });
  s.addExpense(jane, { amount: 1200, category: 'Commission', branchId: kam, method: 'mpesa' });
  s.addExpense(jane, { amount: 4000, category: 'Materials for jobs', site: 'Mwihoko', method: 'mpesa' });
  s.askExpense(cashier, { amount: 300, category: 'Packaging', branchId: kam });
  const t = s.expenseSummary(jane, {});
  assert.equal(t.totalCents, 4020000); assert.equal(t.count, 3);
  assert.deepEqual(t.byCategory.map(r => [r.k, r.cents]), [['Rent', 3500000], ['Materials for jobs', 400000], ['Commission', 120000]]);
  assert.deepEqual(t.bySite.find(r => r.k === 'Mwihoko').cents, 400000);
  assert.deepEqual(t.asked, { n: 1, cents: 30000 });
  assert.equal(s.profitAndLoss({ branchId: kam }).expensesCents, 120000);
  assert.equal(s.profitAndLoss({}).expensesCents, 4020000);
  assert.throws(() => s.expenseSummary(cashier, {}), /Only owner or admin or accountant/);
});

test('day sheet: sales by method, credit by customer, money back, expenses, cash to bank, branch with no sales', async () => {
  const { s, owner, jane, cashier, kam } = await fresh();
  const frank = s.saveCustomer(owner, { name: 'Frank', creditLimit: 5000 });
  s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 4 }], payment: 'cash', tendered: 1000 });
  s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 2 }], payment: 'mpesa', ref: 'PAY1' });
  s.completeSale(cashier, { branchId: kam, customerId: frank.id, lines: [{ code: 'HNG', qty: 8 }], payments: [{ method: 'mpesa', amount: 300, ref: 'PAY2' }, { method: 'credit', amount: 1700 }] });
  s.receiveCustomerPayment(owner, { customerId: frank.id, branchId: kam, amount: 200, method: 'cash' });
  s.addExpense(jane, { amount: 450, category: 'Lunch and food', branchId: kam, method: 'till_cash' });
  s.addExpense(jane, { amount: 35000, category: 'Rent', method: 'bank' });
  const d = s.daySheet(jane, { date: new Date(clock).toISOString().slice(0, 10) });
  const k = d.branches.find(b => b.branch === 'Kamakis'), r = d.branches.find(b => b.branch === 'Kariobangi');
  assert.equal(k.sales, 3); assert.equal(k.totalCents, 100000 + 50000 + 200000);
  assert.deepEqual([k.byMethod.cash, k.byMethod.mpesa, k.byMethod.credit], [100000, 80000, 170000]);
  assert.deepEqual(k.credit, [{ who: 'Frank', cents: 170000 }]);
  assert.equal(k.paidBack[0].cents, 20000);
  assert.equal(k.paidOutCents, 45000);
  assert.equal(k.cashToBankCents, 100000 + 20000 - 45000);
  assert.equal(r.sales, 0);
  assert.equal(d.sharedCents, 3500000);
  assert.throws(() => s.daySheet(jane, { date: '2026-13-01' }), /real date/);
});

test('delivery: the invoice total must match the lines to the cent', async () => {
  const { db, s, jane, kam } = await fresh();
  assert.throws(() => s.receiveGoods(jane, { branchId: kam, supplier: 'B', invoiceNo: 'INV-9', invoiceTotal: 2900, lines: [{ code: 'HNG', qty: 20, unitCost: 150 }] }), /invoice total is KSh 2,900 but the lines add up to KSh 3,000/);
  const r = s.receiveGoods(jane, { branchId: kam, supplier: 'B', invoiceNo: 'INV-9', invoiceTotal: 3000, lines: [{ code: 'HNG', qty: 20, unitCost: 150 }] });
  const row = db.get('SELECT invoice_no, invoice_cents FROM receipts WHERE id=?', [r.id]);
  assert.deepEqual(row, { invoice_no: 'INV-9', invoice_cents: 300000 });
});

test('expenses can be switched off and categories kept tidy', async () => {
  const { s, owner, jane } = await fresh();
  s.updateSettings(owner, { expenses: { categories: ['Fuel', ' fuel ', '', 'Rent'] } });
  assert.deepEqual(s.publicSettings().expenses.categories, ['Fuel', 'Rent']);
  s.updateSettings(owner, { expenses: { on: false } });
  assert.equal(s.publicSettings().expenses.on, false);
  assert.throws(() => s.addExpense(jane, { amount: 10, category: 'Fuel' }), /switched off/);
});
