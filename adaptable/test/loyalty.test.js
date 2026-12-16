'use strict';
/* Loyalty points: a saved customer earns points on what they pay and spends them at the till as a discount.
 * Spending points is a discount spread over the lines to the cent, so VAT, profit and every report stay exact.
 * A return takes back the points of what came back; a void undoes every point the sale moved. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

async function fresh(on) {
  const db = await openDb(null);
  let clock = Date.parse('2026-11-01T06:00:00Z');
  const s = createService(db, { now: () => new Date(clock += 60000).toISOString() });
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const [kam] = s.listBranches().map(b => b.id);
  s.updateSettings(owner, { tax: { vatRegistered: true, vatRate: 16, pricesIncludeVat: true } });
  if (on !== false) s.updateSettings(owner, { loyalty: { on: true, spendPer: 1, pointValue: 1, minPoints: 50 } });
  s.upsertProduct(owner, { code: 'ROL', name: 'Roller 60mm', unit: 'pc', price: 1200 });
  s.upsertProduct(owner, { code: 'ROD', name: 'Welding rod', unit: 'kg', price: 333.33 });
  s.upsertProduct(owner, { code: 'HNG', name: 'Hinge', unit: 'pc', price: 85 });
  s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', lines: [{ code: 'ROL', qty: 500, unitCost: 700 }, { code: 'ROD', qty: 900, unitCost: 201.13 }, { code: 'HNG', qty: 900, unitCost: 40 }] });
  const cust = s.saveCustomer(owner, { name: 'Wanjiru Builders', phone: '0722 111 222' });
  return { db, s, owner, kam, cust };
}
const pts = (s, owner, id) => s.customerPoints(owner, { id }).points;

test('earn on a sale, spend as a discount that adds up to the cent, settings checked', async () => {
  const { s, owner, kam, cust } = await fresh();
  assert.throws(() => s.updateSettings(owner, { loyalty: { spendPer: 0.5 } }), /at least KSh 1/);
  assert.throws(() => s.updateSettings(owner, { loyalty: { spendPer: 100, pointValue: 200 } }), /no more than/);
  // Walk-in sales earn nothing; here a saved customer earns 1 point per KSh 1.
  s.completeSale(owner, { branchId: kam, lines: [{ code: 'ROL', qty: 1 }], payment: 'cash' });
  const a = s.completeSale(owner, { branchId: kam, customerId: cust.id, lines: [{ code: 'ROL', qty: 2 }, { code: 'ROD', qty: 1.5 }], payment: 'cash' });
  assert.equal(a.total_cents, 240000 + 50000);
  assert.equal(pts(s, owner, cust.id), 2900);
  assert.equal(s.getSale(a.id).loyalty.earned, 2900);
  // Spending: needs the customer, the minimum, and no more than they have.
  assert.throws(() => s.completeSale(owner, { branchId: kam, lines: [{ code: 'HNG', qty: 1 }], payment: 'cash', points: 60 }), /saved customer/);
  assert.throws(() => s.completeSale(owner, { branchId: kam, customerId: cust.id, lines: [{ code: 'HNG', qty: 1 }], payment: 'cash', points: 10 }), /from 50 points/);
  assert.throws(() => s.completeSale(owner, { branchId: kam, customerId: cust.id, lines: [{ code: 'ROL', qty: 30 }], payment: 'cash', points: 3000 }), /has 2900 points/);
  assert.throws(() => s.completeSale(owner, { branchId: kam, customerId: cust.id, lines: [{ code: 'HNG', qty: 1 }], payment: 'cash', points: 100 }), /Use at most 85 points/);
  // 777 points = KSh 777 off three lines; the line parts add up exactly and VAT is worked on what is paid.
  const pre = s.quote([{ code: 'ROL', qty: 1 }, { code: 'ROD', qty: 1 }, { code: 'HNG', qty: 3, discount: 5 }], { customerId: cust.id });
  const b = s.completeSale(owner, { branchId: kam, customerId: cust.id, lines: [{ code: 'ROL', qty: 1 }, { code: 'ROD', qty: 1 }, { code: 'HNG', qty: 3, discount: 5 }], payment: 'mpesa', points: 777 });
  assert.equal(b.total_cents, pre.totalCents - 77700);
  assert.equal(b.discount_cents, pre.discountCents + 77700);
  assert.equal(b.lines.reduce((t, l) => t + l.total_cents, 0), b.total_cents);
  assert.equal(b.lines.reduce((t, l) => t + l.vat_cents, 0), b.vat_cents);
  b.lines.forEach(l => assert.ok(l.total_cents >= 0 && l.points_cents <= l.discount_cents));
  assert.equal(b.lines.reduce((t, l) => t + l.points_cents, 0), 77700);
  const lb = s.getSale(b.id).loyalty;
  assert.equal(lb.used, 777); assert.equal(lb.usedCents, 77700);
  assert.equal(lb.earned, Math.floor(b.total_cents / 100));
  assert.equal(pts(s, owner, cust.id), 2900 - 777 + lb.earned);
  assert.equal(s.checkNumbers().ok, true);
  // A manager can put points right, with a reason, never below zero.
  assert.throws(() => s.adjustPoints(owner, { customerId: cust.id, points: 10 }), /why/);
  assert.throws(() => s.adjustPoints(owner, { customerId: cust.id, points: -999999, note: 'x' }), /cannot take off/);
  s.adjustPoints(owner, { customerId: cust.id, points: 500, note: 'Card from the old system' });
  assert.equal(s.listCustomers({}).find(c => c.id === cust.id).points, 2900 - 777 + lb.earned + 500);
});

test('return takes back the points of what came back; void undoes every point; switched off earns nothing', async () => {
  const { s, owner, kam, cust } = await fresh();
  const a = s.completeSale(owner, { branchId: kam, customerId: cust.id, lines: [{ code: 'ROL', qty: 4 }], payment: 'cash' });
  assert.equal(pts(s, owner, cust.id), 4800);
  s.requestReturn(owner, { saleId: a.id, lines: [{ lineNo: 1, qty: 1 }], refundMethod: 'cash', reason: 'bent' });
  assert.equal(pts(s, owner, cust.id), 3600);
  s.requestReturn(owner, { saleId: a.id, lines: [{ lineNo: 1, qty: 3 }], refundMethod: 'cash', reason: 'bent' });
  assert.equal(pts(s, owner, cust.id), 0);
  s.adjustPoints(owner, { customerId: cust.id, points: 1000, note: 'Opening' });
  const b = s.completeSale(owner, { branchId: kam, customerId: cust.id, lines: [{ code: 'ROD', qty: 3 }], payment: 'cash', points: 600 });
  const after = pts(s, owner, cust.id);
  assert.equal(after, 1000 - 600 + Math.floor(b.total_cents / 100));
  s.requestVoid(owner, { saleId: b.id, reason: 'mistake' });
  assert.equal(pts(s, owner, cust.id), 1000);
  assert.equal(s.checkNumbers().ok, true);
  const off = await fresh(false);
  off.s.completeSale(off.owner, { branchId: off.kam, customerId: off.cust.id, lines: [{ code: 'ROL', qty: 4 }], payment: 'cash' });
  assert.equal(pts(off.s, off.owner, off.cust.id), 0);
  assert.throws(() => off.s.completeSale(off.owner, { branchId: off.kam, customerId: off.cust.id, lines: [{ code: 'ROL', qty: 1 }], payment: 'cash', points: 100 }), /switched off/);
});

test('random run: points never go wrong, sale money always adds up', async () => {
  const { db, s, owner, kam, cust } = await fresh();
  const c2 = s.saveCustomer(owner, { name: 'Otieno Fabricators' });
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 16) % n; };
  const codes = ['ROL', 'ROD', 'HNG'];
  const sales = [];
  for (let i = 0; i < 300; i++) {
    const c = rnd(2) ? cust : c2;
    const lines = []; const n = 1 + rnd(3);
    for (let k = 0; k < n; k++) { const code = codes[rnd(3)]; lines.push({ code, qty: code === 'ROD' ? (1 + rnd(9)) / 4 : 1 + rnd(3), discount: rnd(5) === 0 ? rnd(30) : 0 }); }
    const have = pts(s, owner, c.id);
    const tot = s.quote(lines, { customerId: c.id }).totalCents;
    const use = have >= 50 && rnd(3) === 0 ? Math.min(have, 50 + rnd(4000), Math.floor(tot / 100)) : 0;
    try {
      const sale = s.completeSale(owner, { branchId: kam, customerId: c.id, lines, payment: 'cash', points: use >= 50 ? use : 0 });
      assert.equal(sale.lines.reduce((t, l) => t + l.total_cents, 0), sale.total_cents);
      assert.equal(sale.lines.reduce((t, l) => t + l.vat_cents, 0), sale.vat_cents);
      sales.push(sale);
    } catch (e) { if (!e.userError) throw e; }
    if (rnd(6) === 0 && sales.length) {
      const sl = sales[rnd(sales.length)], g = s.getSale(sl.id);
      if (g.status === 'complete') {
        const ln = g.lines.find(l => (g.returned[l.line_no] || 0) < l.qty);
        const hasReturn = Object.keys(g.returned).length > 0;
        if (rnd(2) && !hasReturn) { try { s.requestVoid(owner, { saleId: g.id, reason: 'r' }); } catch (e) { if (!e.userError) throw e; } }
        else if (ln) { try { s.requestReturn(owner, { saleId: g.id, lines: [{ lineNo: ln.line_no, qty: ln.qty - (g.returned[ln.line_no] || 0) }], refundMethod: 'cash', reason: 'r' }); } catch (e) { if (!e.userError) throw e; } }
      }
    }
  }
  const chk = s.checkNumbers();
  assert.equal(chk.ok, true, JSON.stringify(chk).slice(0, 600));
  const kinds = {}; db.all('SELECT kind, COUNT(*) AS n FROM loyalty GROUP BY kind').forEach(r => { kinds[r.kind] = r.n; });
  assert.ok(kinds.spend > 20 && kinds.return > 5 && kinds.void > 5, JSON.stringify(kinds));
  // Every customer's points are exactly what they earned, minus spent, minus taken back, plus voids undone.
  [cust, c2].forEach(c => assert.equal(pts(s, owner, c.id), db.get('SELECT SUM(points) AS p FROM loyalty WHERE customer_id=?', [c.id]).p));
});
