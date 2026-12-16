'use strict';
/* Lay-by: goods set aside for a saved customer at today's prices, paid for in parts, handed over (collected) as an
 * ordinary sale. While it is open nobody else can sell, send or move those goods. Every shilling is counted once:
 * part payments are deposits on the customer's account, the sale is revenue on the day it is collected. */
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
  s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', lines: [{ code: 'ROL', qty: 5, unitCost: 700 }, { code: 'ROD', qty: 40, unitCost: 201.13 }] });
  const cust = s.saveCustomer(owner, { name: 'Wanjiru Builders', phone: '0722 111 222' });
  return { db, s, owner, kam, kar, cust };
}
const stock = (s, code, br) => s.listProducts({}).find(p => p.code === code).stock[br] || 0;

test('set aside, paid in parts, collected at the kept price; nobody else can take the goods meanwhile', async () => {
  const { s, owner, kam, kar, cust } = await fresh();
  assert.throws(() => s.saveQuote(owner, { branchId: kam, layby: true, customer: 'Walk-in', validDays: 30, lines: [{ code: 'ROL', qty: 1 }] }), /saved customer/);
  assert.throws(() => s.saveQuote(owner, { branchId: kam, layby: true, customerId: cust.id, validDays: 30, lines: [{ code: 'ROL', qty: 6 }] }), /Not enough|free/);
  const lb = s.saveQuote(owner, { branchId: kam, layby: true, customerId: cust.id, validDays: 30, deposit: 1000, method: 'cash', lines: [{ code: 'ROL', qty: 3 }, { code: 'ROD', qty: 2.5 }] });
  assert.match(lb.number, /-LB-/);
  const total = 3 * 120000 + Math.round(2.5 * 33333);
  assert.equal(lb.total_cents, total); assert.equal(lb.paid_cents, 100000);
  assert.equal(s.listProducts({}).find(p => p.code === 'ROL').reserved[kam], 3);
  // The set-aside goods cannot be sold, sent or moved by anything else.
  assert.throws(() => s.completeSale(owner, { branchId: kam, lines: [{ code: 'ROL', qty: 3 }], payment: 'cash' }), /Only 2 pc of Roller 60mm is free here. Set aside on lay-by: 3 pc/);
  s.completeSale(owner, { branchId: kam, lines: [{ code: 'ROL', qty: 2 }], payment: 'cash' });
  assert.throws(() => s.requestTransfer(owner, { fromBranchId: kam, toBranchId: kar, lines: [{ code: 'ROL', qty: 1 }] }), /free/);
  assert.throws(() => s.completeSale(owner, { branchId: kam, quoteId: lb.id, customerId: cust.id, lines: [{ code: 'ROL', qty: 3 }], payment: 'cash' }), /is a lay-by/);
  // Prices go up: the lay-by keeps its price, even past its date.
  s.upsertProduct(owner, { code: 'ROL', name: 'Roller 60mm', unit: 'pc', price: 1500 });
  // Part payments, never more than is left.
  assert.throws(() => s.payLayby(owner, { quoteId: lb.id, amount: total / 100, method: 'mpesa' }), /Only KSh/);
  const p2 = s.payLayby(owner, { quoteId: lb.id, amount: 2000, method: 'mpesa', ref: 'QA1' });
  assert.equal(p2.leftCents, total - 300000);
  const plBefore = s.profitAndLoss({});
  // Collect with the rest paid now by card.
  assert.throws(() => s.collectLayby(owner, { quoteId: lb.id }), /still to pay/);
  const sale = s.collectLayby(owner, { quoteId: lb.id, method: 'card' });
  assert.equal(s.getSale(sale.id).layby, lb.number);
  const got = s.getSale(sale.id);
  assert.equal(got.total_cents, total, 'collected at the lay-by price');
  const pays = Object.fromEntries(got.payments.map(p => [p.method, p.amount_cents]));
  assert.deepEqual(pays, { credit: 300000, card: total - 300000 });
  assert.equal(s.customerBalance(cust.id), 0, 'the deposits were used exactly');
  assert.equal(stock(s, 'ROL', kam), 0); assert.equal(stock(s, 'ROD', kam), 37.5);
  assert.equal(s.listProducts({}).find(p => p.code === 'ROL').reserved[kam], undefined);
  const pl = s.profitAndLoss({});
  assert.equal(pl.revenueCents - plBefore.revenueCents, total, 'revenue counted once, when collected');
  assert.equal(s.getQuote(lb.id).status, 'sold');
  assert.throws(() => s.payLayby(owner, { quoteId: lb.id, amount: 1, method: 'cash' }), /collected/);
  const chk = s.checkNumbers(); assert.ok(chk.ok, chk.problems.join('; '));
});

test('fully paid lay-by is collected from the deposits alone; a cancelled one frees the goods and keeps the money for the customer', async () => {
  const { s, owner, kam, cust } = await fresh();
  const a = s.saveQuote(owner, { branchId: kam, layby: true, customerId: cust.id, validDays: 7, lines: [{ code: 'ROL', qty: 1 }] });
  s.payLayby(owner, { quoteId: a.id, amount: 1200, method: 'cash' });
  const sale = s.collectLayby(owner, { quoteId: a.id });
  assert.deepEqual(s.getSale(sale.id).payments.map(p => [p.method, p.amount_cents]), [['credit', 120000]]);
  const b = s.saveQuote(owner, { branchId: kam, layby: true, customerId: cust.id, validDays: 7, deposit: 500, method: 'mpesa', lines: [{ code: 'ROL', qty: 4 }] });
  assert.throws(() => s.completeSale(owner, { branchId: kam, lines: [{ code: 'ROL', qty: 1 }], payment: 'cash' }), /free/);
  s.cancelQuote(owner, b.id);
  s.completeSale(owner, { branchId: kam, lines: [{ code: 'ROL', qty: 1 }], payment: 'cash' });
  assert.equal(s.customerBalance(cust.id), -50000, 'the KSh 500 stays on the customer\'s account');
  s.refundDeposit(owner, { customerId: cust.id, branchId: kam, amount: 500, method: 'cash', reason: 'Lay-by cancelled' });
  assert.equal(s.customerBalance(cust.id), 0);
  assert.ok(s.checkNumbers().ok);
});

test('random run: lay-bys, part payments, collections, cancellations and ordinary sales keep stock, money and accounts exact', async () => {
  const { s, owner, kam, cust } = await fresh();
  let seed = 11; const R = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  const custs = [cust.id].concat([1, 2, 3].map(i => s.saveCustomer(owner, { name: 'C' + i }).id));
  const m = { ROL: 5, ROD: 40, revenue: 0, open: [], held: Object.fromEntries(custs.map(c => [c, 0])) };
  const reserved = code => m.open.reduce((t, l) => t + (l.lines.find(x => x.code === code) || { qty: 0 }).qty, 0);
  for (let i = 0; i < 500; i++) {
    const k = R();
    if (k < 0.12) {
      const q = 5 + Math.floor(R() * 10);
      s.receiveGoods(owner, { branchId: kam, supplier: 'Doshi', lines: [{ code: 'ROL', qty: q, unitCost: 700 }, { code: 'ROD', qty: q, unitCost: 200 }] });
      m.ROL += q; m.ROD = Math.round((m.ROD + q) * 1000) / 1000;
    } else if (k < 0.32) {
      const c = custs[Math.floor(R() * custs.length)], lines = [{ code: 'ROL', qty: 1 + Math.floor(R() * 3) }, { code: 'ROD', qty: Math.round(R() * 50) / 10 + 0.5 }];
      const ok = lines.every(l => l.qty <= Math.round((m[l.code] - reserved(l.code)) * 1000) / 1000);
      let r;
      try { r = s.saveQuote(owner, { branchId: kam, layby: true, customerId: c, validDays: 30, lines }); } catch (e) { assert.ok(!ok, 'refused although free: ' + e.message); continue; }
      assert.ok(ok, 'allowed although not free');
      m.open.push({ id: r.id, c, total: r.total_cents, paid: 0, lines });
    } else if (k < 0.55 && m.open.length) {
      const o = m.open[Math.floor(R() * m.open.length)], left = o.total - o.paid;
      if (left <= 0) continue;
      const a = Math.max(1, Math.floor(R() * left));
      s.payLayby(owner, { quoteId: o.id, amount: a / 100, method: 'cash' });
      o.paid += a; m.held[o.c] += a;
    } else if (k < 0.7 && m.open.length) {
      const o = m.open.splice(Math.floor(R() * m.open.length), 1)[0];
      if (R() < 0.75) {
        const sale = s.collectLayby(owner, { quoteId: o.id, method: 'mpesa' });
        const fromAcc = Math.min(o.total, o.paid, m.held[o.c]);
        assert.equal(s.getSale(sale.id).total_cents, o.total);
        m.held[o.c] -= fromAcc; m.revenue += o.total;
        o.lines.forEach(l => { m[l.code] = Math.round((m[l.code] - l.qty) * 1000) / 1000; });
      } else s.cancelQuote(owner, o.id);
    } else {
      const code = R() < 0.5 ? 'ROL' : 'ROD', free = Math.round((m[code] - reserved(code)) * 1000) / 1000;
      const qty = code === 'ROL' ? 1 : 0.5;
      try { s.completeSale(owner, { branchId: kam, lines: [{ code, qty }], payment: 'cash' }); } catch (e) { assert.ok(qty > free, 'sale refused although free: ' + e.message); continue; }
      assert.ok(qty <= free + 0.0005, 'sold stock that was set aside');
      m[code] = Math.round((m[code] - qty) * 1000) / 1000; m.revenue += code === 'ROL' ? 120000 : Math.round(0.5 * 33333);
    }
    if (i % 25 === 0) {
      const p = s.listProducts({});
      ['ROL', 'ROD'].forEach(c => { const x = p.find(y => y.code === c); assert.equal(x.stock[kam] || 0, m[c], c + ' at ' + i); assert.equal(x.reserved[kam] || 0, Math.round(reserved(c) * 1000) / 1000, c + ' reserved at ' + i); });
      custs.forEach(c => assert.equal(0 - s.customerBalance(c) || 0, m.held[c], 'account at ' + i));
      assert.equal(s.profitAndLoss({}).revenueCents, m.revenue, 'revenue at ' + i);
      const chk = s.checkNumbers(); assert.ok(chk.ok, chk.problems.join('; '));
    }
  }
});
