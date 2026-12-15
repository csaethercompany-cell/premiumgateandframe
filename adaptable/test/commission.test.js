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

test('random day of commission: owed + paid + cancelled always add up, profit counts paid once, number check stays clean', async () => {
  const { s, owner, jane, cashier, kam } = await fresh();
  let seed = 7; const rnd = n => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) % n; };
  s.receiveGoods(owner, { branchId: kam, supplier: 'A', lines: [{ code: 'GATE', qty: 2000, unitCost: 9100 }, { code: 'HNG', qty: 2000, unitCost: 155 }] });
  const agents = ['Raphael', 'Kirui', 'Magdaline'].map((n, i) => s.saveAgent(owner, { name: n, phone: '07' + i, rate: i === 1 ? 2.5 : 0 }));
  const sales = [];
  for (let i = 0; i < 400; i++) {
    const r = rnd(10);
    try {
      if (r < 4) {
        const a = agents[rnd(3)];
        sales.push(s.completeSale(cashier, { branchId: kam, lines: [{ code: rnd(2) ? 'HNG' : 'GATE', qty: 1 + rnd(2) }], payment: 'cash', commission: rnd(3) ? { agentId: a.id, amount: a.rate ? undefined : 1 + rnd(900) } : undefined }));
      } else if (r < 5) {
        const owed = s.listCommissions(jane, { status: 'owed' });
        if (owed.length) { const a = owed[rnd(owed.length)]; const mine = owed.filter(c => c.agent_id === a.agent_id && c.sale_status === 'complete'); if (mine.length) s.payCommission(jane, { agentId: a.agent_id, ids: mine.slice(0, 1 + rnd(2)).map(c => c.id), method: 'mpesa', ref: 'R' + i }); }
      } else if (r < 7 && sales.length) {
        s.requestVoid(owner, { saleId: sales[rnd(sales.length)].id, reason: 'x' });
      } else if (r < 8) {
        const paid = s.listExpenses(owner, { status: 'paid', category: 'Commission' });
        if (paid.length) s.cancelExpense(owner, { id: paid[rnd(paid.length)].id, reason: 'wrong' });
      } else if (r < 9 && sales.length) {
        const sale = s.getSale(sales[rnd(sales.length)].id);
        if (sale.status === 'complete' && !(sale.returned[1] >= sale.lines[0].qty)) s.requestReturn(owner, { saleId: sale.id, lines: [{ lineNo: 1, qty: 1 }], refundMethod: 'cash', reason: 'r' });
      } else if (sales.length) {
        s.addCommission(owner, { saleId: sales[rnd(sales.length)].id, agentId: agents[rnd(3)].id, amount: 1 + rnd(500) });
      }
    } catch (e) { if (!e.userError) throw e; if (process.env.DBG) console.log(r, e.message); }
    if (i % 50 === 49) {
      const all = s.listCommissions(jane, { limit: 5000 });
      const paidCents = all.filter(c => c.status === 'paid').reduce((t, c) => t + c.amount_cents, 0);
      assert.equal(s.profitAndLoss({}).expensesCents, paidCents, 'profit counts exactly the paid commission');
      const rep = s.commissionReport(jane, {});
      assert.equal(rep.totals.paidCents, paidCents);
      assert.equal(rep.totals.owedCents, all.filter(c => c.status === 'owed').reduce((t, c) => t + c.amount_cents, 0));
      assert.equal(rep.owedAll.cents, rep.totals.owedCents);
      all.filter(c => c.status === 'owed').forEach(c => assert.equal(c.sale_status, 'complete', 'nothing owed on a voided sale'));
      const chk = s.checkNumbers();
      assert.ok(chk.ok, chk.problems.join('\n'));
    }
  }
  const st = {}; s.listCommissions(jane, { limit: 5000 }).forEach(c => { st[c.status] = (st[c.status] || 0) + 1; });
  assert.ok(st.owed > 5 && st.paid > 5 && st.cancelled > 5, 'every path was used: ' + JSON.stringify(st));
  assert.ok(s.listExpenses(owner, { status: 'cancelled' }).length > 3, 'payments were cancelled too');
});
