'use strict';
/* Split payments, customers and credit, wholesale prices, held sales, returns, shifts. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

let clock = Date.parse('2026-12-14T06:00:00Z');
const now = () => new Date(clock += 1000).toISOString();
async function fresh() {
  const db = await openDb(null);
  const s = createService(db, { now });
  s.setup({ company: { name: 'Shop' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Main'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const cashier = s.userById(s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' }));
  const br = s.listBranches()[0].id;
  s.upsertProduct(owner, { code: 'TUBE', name: 'Tube', unit: 'm', price: 100, wholesalePrice: 80 });
  s.upsertProduct(owner, { code: 'HNG', name: 'Hinge', unit: 'pc', price: 250 });
  s.receiveGoods(owner, { branchId: br, supplier: 'A', lines: [{ code: 'TUBE', qty: 10, unitCost: 60 }, { code: 'HNG', qty: 5, unitCost: 150 }] });
  s.receiveGoods(owner, { branchId: br, supplier: 'A', lines: [{ code: 'TUBE', qty: 10, unitCost: 70 }] });
  return { db, s, owner, cashier, br };
}

test('split payment must add up to the total exactly; change only on the cash part', async () => {
  const { s, cashier, br } = await fresh();
  const lines = [{ code: 'TUBE', qty: 3 }];   // 300
  assert.throws(() => s.completeSale(cashier, { branchId: br, lines, payments: [{ method: 'cash', amount: 100 }, { method: 'mpesa', amount: 150 }] }), /add up to KSh 250 but the total is KSh 300/);
  const sale = s.completeSale(cashier, { branchId: br, lines, tendered: 200, payments: [{ method: 'cash', amount: 100 }, { method: 'mpesa', amount: 200, ref: 'SKL1' }] });
  assert.equal(sale.payment, 'split'); assert.equal(sale.change_cents, 10000);
  assert.deepEqual(sale.payments.map(p => [p.method, p.amount_cents]), [['cash', 10000], ['mpesa', 20000]]);
});

test('customers: wholesale price, credit limit, balance and paying it off', async () => {
  const { s, owner, cashier, br } = await fresh();
  assert.throws(() => s.saveCustomer(cashier, { name: 'Builder Ltd', priceList: 'wholesale' }), /Only an admin/);
  const c = s.saveCustomer(owner, { name: 'Builder Ltd', priceList: 'wholesale', creditLimit: 500 });
  const q = s.quote([{ code: 'TUBE', qty: 2 }, { code: 'HNG', qty: 1 }], { customerId: c.id });
  assert.equal(q.totalCents, 2 * 8000 + 25000, 'wholesale where set, normal price otherwise');
  s.completeSale(cashier, { branchId: br, customerId: c.id, lines: [{ code: 'TUBE', qty: 5 }], payment: 'credit' });   // 400 owed
  assert.equal(s.customerBalance(c.id), 40000);
  assert.throws(() => s.completeSale(cashier, { branchId: br, customerId: c.id, lines: [{ code: 'TUBE', qty: 2 }], payment: 'credit' }), /above their credit limit/);
  assert.throws(() => s.receiveCustomerPayment(cashier, { customerId: c.id, branchId: br, amount: 500, method: 'cash' }), /owes KSh 400/);
  s.receiveCustomerPayment(cashier, { customerId: c.id, branchId: br, amount: 150, method: 'mpesa' });
  const st = s.customerStatement(c.id);
  assert.equal(st.customer.balanceCents, 25000);
  assert.deepEqual(st.rows.map(r => r.balanceCents), [40000, 25000]);
});

test('held sales are parked and taken once', async () => {
  const { s, cashier, br } = await fresh();
  const h = s.holdSale(cashier, { branchId: br, label: 'Man in blue', cart: [{ code: 'TUBE', qty: 2 }] });
  assert.equal(s.listHeld(br).length, 1);
  assert.deepEqual(s.takeHeld(cashier, h.id).cart, [{ code: 'TUBE', qty: 2 }]);
  assert.throws(() => s.takeHeld(cashier, h.id), /already taken/);
});

test('returns: cashier asks, admin approves, stock goes back to its batch, money and profit are exact', async () => {
  const { s, owner, cashier, br } = await fresh();
  // 12 tubes: 10 from the 60 batch, 2 from the 70 batch. Price 100, so revenue 1200, cost 740.
  const sale = s.completeSale(cashier, { branchId: br, lines: [{ code: 'TUBE', qty: 12 }], payment: 'cash' });
  const before = s.onHand('TUBE', br);
  const r = s.requestReturn(cashier, { saleId: sale.id, lines: [{ lineNo: 1, qty: 3 }], reason: 'Wrong size', refundMethod: 'cash' });
  assert.equal(r.status, 'pending');
  assert.equal(s.onHand('TUBE', br), before, 'nothing moves before approval');
  assert.throws(() => s.requestReturn(cashier, { saleId: sale.id, lines: [{ lineNo: 1, qty: 10 }], reason: 'x' }), /Only 9 of Tube/);
  s.decide(owner, { requestId: r.id, approve: true });
  assert.equal(s.onHand('TUBE', br), before + 3);
  // The newest batch the sale used goes back first: 2 at 70, then 1 at 60 = 200.
  const pl = s.profitAndLoss({});
  assert.equal(pl.returnsCents, 30000); assert.equal(pl.revenueCents, 120000 - 30000);
  // Cost of goods comes down by the cost of those exact batches (not an average), so it matches the stock value.
  assert.equal(pl.costCents, 74000 - (2 * 7000 + 6000));
  // Returning the rest gives back exactly what was paid.
  const r2 = s.requestReturn(owner, { saleId: sale.id, lines: [{ lineNo: 1, qty: 9 }], reason: 'All back', refundMethod: 'cash' });
  assert.equal(r2.status, 'approved');
  const pl2 = s.profitAndLoss({});
  assert.equal(pl2.revenueCents, 0); assert.equal(pl2.costCents, 0); assert.equal(s.onHand('TUBE', br), 20);
});

test('shift: Z report counts payments by method, refunds and customer payments; variance is counted minus expected', async () => {
  const { s, owner, cashier, br } = await fresh();
  const sh = s.openShift(cashier, { branchId: br, float: 1000 });
  assert.throws(() => s.openShift(cashier, { branchId: br }), /already open/);
  const c = s.saveCustomer(owner, { name: 'Akinyi', creditLimit: 0 });
  s.completeSale(cashier, { branchId: br, lines: [{ code: 'HNG', qty: 2 }], payments: [{ method: 'cash', amount: 300 }, { method: 'card', amount: 200 }] });
  const credit = s.completeSale(cashier, { branchId: br, customerId: c.id, lines: [{ code: 'TUBE', qty: 1 }], payment: 'credit' });
  s.receiveCustomerPayment(cashier, { customerId: c.id, branchId: br, amount: 50, method: 'cash' });
  s.requestReturn(owner, { saleId: credit.id, lines: [{ lineNo: 1, qty: 1 }], reason: 'Not needed', refundMethod: 'credit' });
  const z = s.closeShift(cashier, { shiftId: sh.id, counted: 1340 });
  assert.equal(z.byMethod.cash, 30000); assert.equal(z.byMethod.card, 20000); assert.equal(z.byMethod.credit, 10000);
  assert.equal(z.refunds.credit, 10000); assert.equal(z.collected.cash, 5000);
  assert.equal(z.expectedCashCents, 100000 + 30000 + 5000);
  assert.equal(z.varianceCents, -1000);
  assert.equal(s.customerBalance(c.id), 10000 - 10000 - 5000, 'paid 50 and the item came back: they are owed 50');
  assert.equal(s.shiftStatus(br), null);
});

test('shift per person: with "start a shift to sell" on, sales need your own shift; handover passes the counted cash on', async () => {
  const { s, owner, cashier, br } = await fresh();
  const otis = s.userById(s.addUser(owner, { name: 'Otieno', role: 'cashier', pin: '7777' }));
  s.updateSettings(owner, { sales: { useShifts: true, requireShift: true } });
  const line = [{ code: 'HNG', qty: 1 }];
  assert.throws(() => s.completeSale(cashier, { branchId: br, lines: line, payment: 'cash' }), /Start your shift first/);
  const sh = s.openShift(cashier, { branchId: br, float: 500 });
  s.completeSale(cashier, { branchId: br, lines: line, payment: 'cash' });
  assert.throws(() => s.completeSale(otis, { branchId: br, lines: line, payment: 'cash' }), /Wanjiru's shift is open/);
  assert.throws(() => s.takeOverShift(cashier, { shiftId: sh.id, counted: 750 }), /already your shift/);
  const t = s.takeOverShift(otis, { shiftId: sh.id, counted: 750 });
  assert.equal(t.report.expectedCashCents, 75000); assert.equal(t.report.varianceCents, 0);
  assert.equal(t.report.handedTo, 'Otieno'); assert.equal(t.report.closedBy, 'Otieno');
  assert.deepEqual(t.report.byPerson.map(p => [p.name, p.sales, p.totalCents]), [['Wanjiru', 1, 25000]]);
  const now2 = s.shiftStatus(br);
  assert.equal(now2.openedBy, 'Otieno'); assert.equal(now2.floatCents, 75000); assert.equal(now2.sales, 0);
  s.completeSale(otis, { branchId: br, lines: line, payment: 'mpesa' });
  assert.equal(s.shiftStatus(br).byPerson[0].name, 'Otieno');
  assert.equal(s.listShifts({})[1].report.handedTo, 'Otieno');
  const staff = s.staffOverview(owner);
  assert.equal(staff.find(u => u.name === 'Wanjiru').salesMonth, 1);
  assert.equal(staff.find(u => u.name === 'Otieno').openShift.branch, 'Main');
  assert.throws(() => s.staffOverview(cashier), /./);
});
