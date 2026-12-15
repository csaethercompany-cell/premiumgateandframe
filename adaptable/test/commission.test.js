'use strict';
/* Commission: agents and fundis who bring a sale, staff on a rate, paying through one expense,
 * voids and returns, and the guards that keep paid commission fixed. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

let clock = Date.parse('2026-12-15T06:00:00Z');
const now = () => new Date(clock += 1000).toISOString();
async function fresh(vat) {
  const db = await openDb(null);
  const s = createService(db, { now });
  s.setup({ company: { name: 'Shop' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  if (vat) s.updateSettings(owner, { tax: { vatRegistered: true, vatRate: 16 } });
  const jane = s.userById(s.addUser(owner, { name: 'Jane', role: 'accountant', pin: '2222' }));
  const cashier = s.userById(s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' }));
  const [kam, kar] = s.listBranches().map(b => b.id);
  s.upsertProduct(owner, { code: 'GATE', name: 'Gate', unit: 'pc', price: 14800 });
  s.upsertProduct(owner, { code: 'HNG', name: 'Hinge', unit: 'pc', price: 250 });
  s.receiveGoods(owner, { branchId: kam, supplier: 'A', lines: [{ code: 'GATE', qty: 10, unitCost: 9000 }, { code: 'HNG', qty: 50, unitCost: 150 }] });
  return { db, s, owner, jane, cashier, kam, kar };
}

test('a fundi earns typed commission at the till; the accountant pays it with the M-Pesa code; profit counts it once', async () => {
  const { s, jane, cashier, kam } = await fresh();
  const sale = s.completeSale(cashier, { branchId: kam, lines: [{ code: 'GATE', qty: 1 }], payment: 'mpesa', paymentRef: 'UKN1', commission: { agentName: 'Raphael', phone: '0797000000', amount: 1850 } });
  const [c] = s.listCommissions(jane, { saleId: sale.id });
  assert.equal(c.agent, 'Raphael'); assert.equal(c.amount_cents, 185000); assert.equal(c.status, 'owed'); assert.equal(c.sale_number, sale.number);
  assert.equal(s.profitAndLoss({}).expensesCents, 0, 'owed commission is not an expense yet');
  assert.equal(s.listAgents()[0].owedCents, 185000);
  assert.throws(() => s.payCommission(cashier, { agentId: c.agent_id, ids: [c.id], method: 'mpesa' }), /Only owner or admin or accountant/);
  const paid = s.payCommission(jane, { agentId: c.agent_id, ids: [c.id], method: 'mpesa', ref: 'ulaki66e66', branchId: kam, expectCents: 185000 });
  assert.equal(paid.totalCents, 185000);
  const e = s.listExpenses(jane)[0];
  assert.equal(e.category, 'Commission'); assert.equal(e.ref, 'ULAKI66E66'); assert.equal(e.payee, 'Raphael 0797000000'); assert.match(e.note, new RegExp(sale.number));
  assert.equal(s.profitAndLoss({}).expensesCents, 185000);
  assert.equal(s.listCommissions(jane, {})[0].status, 'paid');
  assert.throws(() => s.payCommission(jane, { agentId: c.agent_id, ids: [c.id], method: 'cash' }), /already paid/);
  const r = s.commissionReport(jane, {});
  assert.equal(r.agents[0].earnedCents, 185000); assert.equal(r.agents[0].paidCents, 185000); assert.equal(r.agents[0].owedCents, 0);
  assert.equal(r.agents[0].salesCents, 1480000);
});

test('rate commission is % of the sale before VAT; a typo bigger than the sale is refused', async () => {
  const { s, owner, cashier, kam } = await fresh(true);
  const a = s.saveAgent(owner, { name: 'Kirui', phone: '0705', rate: '5' });
  const sale = s.completeSale(cashier, { branchId: kam, lines: [{ code: 'GATE', qty: 1 }], payment: 'cash', commission: { agentId: a.id } });
  const c = s.listCommissions(owner, { saleId: sale.id })[0];
  const net = sale.total_cents - sale.lines.reduce((t, l) => t + l.vat_cents, 0);
  assert.equal(net, 1275862); // 14,800 incl. 16% VAT
  assert.equal(c.amount_cents, Math.round(net * 0.05)); // 63,793.10 -> 63,793
  const sale2 = s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 2 }], payment: 'cash' });
  assert.throws(() => s.addCommission(cashier, { saleId: sale2.id, agentId: a.id, amount: 18500 }), /more than the sale total/);
  assert.throws(() => s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 1 }], payment: 'cash', commission: { agentName: 'X', amount: 0 } }), /more than zero/);
  assert.equal(s.listSales({}).length, 2, 'the refused sale left nothing behind');
  assert.equal(s.onHand('HNG', kam), 48);
  // Two agents on one sale can never be paid more than the sale.
  s.addCommission(owner, { saleId: sale2.id, agentId: a.id, amount: 300 });
  assert.throws(() => s.addCommission(owner, { saleId: sale2.id, agentName: 'Second', amount: 300 }), /what is left on the sale, KSh 200/);
});

test('cashiers add commission only to their own sales of today', async () => {
  const { s, owner, cashier, kam } = await fresh();
  const mine = s.completeSale(owner, { branchId: kam, lines: [{ code: 'HNG', qty: 1 }], payment: 'cash' });
  assert.throws(() => s.addCommission(cashier, { saleId: mine.id, agentName: 'A', amount: 10 }), /Only a manager/);
  s.addCommission(owner, { saleId: mine.id, agentName: 'A', amount: 10 });
  const r = s.listCommissions(cashier, {});
  assert.equal(r.length, 0, 'a cashier sees only commission they added');
});

test('voiding a sale cancels commission still owed; paid commission on a voided sale is flagged', async () => {
  const { s, owner, jane, cashier, kam } = await fresh();
  const s1 = s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 4 }], payment: 'cash', commission: { agentName: 'Fundi', amount: 100 } });
  const s2 = s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 4 }], payment: 'cash', commission: { agentName: 'Fundi', amount: 120 } });
  s.requestVoid(owner, { saleId: s1.id, reason: 'mistake' });
  assert.equal(s.listCommissions(jane, { saleId: s1.id })[0].status, 'cancelled');
  const c2 = s.listCommissions(jane, { saleId: s2.id })[0];
  s.payCommission(jane, { agentId: c2.agent_id, ids: [c2.id], method: 'cash' });
  s.requestVoid(owner, { saleId: s2.id, reason: 'customer left' });
  assert.equal(s.listCommissions(jane, { saleId: s2.id })[0].status, 'paid', 'money already paid stays on record');
  assert.equal(s.commissionReport(jane, {}).paidOnVoided.length, 1);
  assert.throws(() => s.addCommission(owner, { saleId: s1.id, agentName: 'Fundi', amount: 5 }), /voided/);
});

test('cancelling the paying expense puts commission back to owed; paid commission never changes; nothing deleted', async () => {
  const { db, s, owner, jane, cashier, kam } = await fresh();
  const sale = s.completeSale(cashier, { branchId: kam, lines: [{ code: 'GATE', qty: 1 }], payment: 'cash', commission: { agentName: 'Rolex', amount: 740 } });
  const c = s.listCommissions(jane, { saleId: sale.id })[0];
  assert.throws(() => s.changeCommission(jane, { id: c.id, amount: 800 }), /Say why/);
  s.changeCommission(jane, { id: c.id, amount: 800, reason: 'agreed 800' });
  const p = s.payCommission(jane, { agentId: c.agent_id, ids: [c.id], method: 'mpesa', ref: 'UGL6' });
  assert.throws(() => db.run('UPDATE commissions SET amount_cents=1 WHERE id=?', [c.id]), /never be changed/);
  assert.throws(() => db.run('DELETE FROM commissions WHERE id=?', [c.id]), /never be deleted/);
  assert.throws(() => db.run('DELETE FROM agents'), /never be deleted/);
  assert.throws(() => s.changeCommission(jane, { id: c.id, amount: 1, reason: 'x' }), /already paid/);
  s.cancelExpense(owner, { id: p.expenseId, reason: 'sent to wrong number' });
  const back = s.listCommissions(jane, { saleId: sale.id })[0];
  assert.equal(back.status, 'owed'); assert.equal(back.expense_id, null);
  assert.equal(s.profitAndLoss({}).expensesCents, 0);
  s.payCommission(jane, { agentId: c.agent_id, ids: [c.id], method: 'mpesa', ref: 'UGL7' });
  assert.equal(s.profitAndLoss({}).expensesCents, 80000);
  s.changeCommission(owner, { id: s.addCommission(owner, { saleId: sale.id, agentName: 'Other', amount: 50 }).id, cancel: true, reason: 'not his customer' });
  assert.equal(s.commissionReport(jane, {}).totals.earnedCents, 80000);
});

test('sales by staff: sales less returns, profit for managers, matches the profit report', async () => {
  const { s, owner, jane, cashier, kam } = await fresh();
  const a = s.completeSale(cashier, { branchId: kam, lines: [{ code: 'HNG', qty: 10 }], payment: 'cash' });
  s.completeSale(owner, { branchId: kam, lines: [{ code: 'GATE', qty: 1 }], payment: 'cash' });
  s.requestReturn(owner, { saleId: a.id, lines: [{ lineNo: 1, qty: 2 }], refundMethod: 'cash', reason: 'extra' });
  const r = s.commissionReport(jane, {});
  const w = r.staff.find(x => x.name === 'Wanjiru'), c = r.staff.find(x => x.name === 'Charles');
  assert.equal(w.totalCents, 200000); assert.equal(w.returnsCents, 50000); assert.equal(w.profitCents, 80000);
  assert.equal(c.totalCents, 1480000); assert.equal(c.profitCents, 580000);
  const pl = s.profitAndLoss({});
  assert.equal(r.staff.reduce((t, x) => t + x.totalCents, 0), pl.revenueCents);
  assert.equal(r.staff.reduce((t, x) => t + x.profitCents, 0), pl.grossProfitCents);
  assert.throws(() => s.commissionReport(cashier, {}), /Only owner or admin or accountant/);
});

test('customer KRA PIN and address are kept for A4 invoices', async () => {
  const { s, owner } = await fresh();
  assert.throws(() => s.saveCustomer(owner, { name: 'Acme', kraPin: '123' }), /KRA PIN/);
  const c = s.saveCustomer(owner, { name: 'Acme Builders', kraPin: 'p051234567x', address: 'Box 1, Ruiru' });
  assert.equal(c.kraPin, 'P051234567X'); assert.equal(c.address, 'Box 1, Ruiru');
});
