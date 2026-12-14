'use strict';
/* Numbers must be exact. Months of mixed trading are simulated with a seeded random mix of every
 * action that moves stock, next to a separate simple model of what every count should be.
 * After every single action, every product at every branch is compared with the model, so an action
 * on one product that disturbed another product's count would be caught on the spot. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

function rng(seed) { let x = seed >>> 0; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
const r3 = n => Math.round(n * 1000) / 1000;

async function shop() {
  const db = await openDb(null);
  const s = createService(db, {});
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const [A, B] = s.listBranches().map(b => b.id);
  const P = [['ROL', 'V groove roller', 1200, []], ['GUI', 'Gate guider', 950, []], ['HNG', 'Hinge 4in', 180, [{ name: 'Pair', factor: 2, price: 340 }]],
    ['SCR', 'Screw 1in', 5, [{ name: 'Box of 100', factor: 100, price: 450 }, { name: 'Pack of 10', factor: 10 }]], ['TUB', 'Square tube (m)', 150.5, []], ['ROD', 'Welding rods (kg)', 420, []]];
  P.forEach(p => s.upsertProduct(owner, { code: p[0], name: p[1], unit: 'pc', price: p[2], vatClass: 'standard', packs: p[3] }));
  const factor = { HNG: { Pair: 2 }, SCR: { 'Box of 100': 100, 'Pack of 10': 10 } };
  return { db, s, owner, A, B, codes: P.map(p => p[0]), factor };
}

test('months of mixed trading: every count matches a separate model after every action, and the number check stays clean', async () => {
  const { db, s, owner, A, B, codes, factor } = await shop();
  const R = rng(20261214);
  const pick = a => a[Math.floor(R() * a.length)];
  const model = {}; codes.forEach(c => { model[c] = { [A]: 0, [B]: 0 }; });
  const sales = [];
  let refused = 0, done = 0;
  const check = (label) => {
    for (const c of codes) for (const b of [A, B]) {
      const got = s.onHand(c, b);
      if (Math.abs(got - model[c][b]) > 0.0005) assert.fail('After ' + label + ': ' + c + ' at ' + (b === A ? 'Kamakis' : 'Kariobangi') + ' is ' + got + ', expected ' + model[c][b]);
    }
  };
  const attempt = (label, fn, apply) => {
    try { const res = fn(); apply(res); done++; }
    catch (e) { if (!e.userError && !(e instanceof s.UserError)) throw e; refused++; }
    check(label);
  };
  // Opening deliveries at both branches.
  for (const b of [A, B]) attempt('opening delivery', () => s.receiveGoods(owner, { branchId: b, supplier: 'Mabati', lines: codes.map(c => ({ code: c, qty: 500, unitCost: 3 })) }), () => codes.forEach(c => { model[c][b] = r3(model[c][b] + 500); }));

  for (let i = 0; i < 2500; i++) {
    const roll = R(), b = R() < 0.6 ? A : B, other = b === A ? B : A;
    if (roll < 0.45) {
      // A sale of 1 to 3 lines; sometimes in packs; sometimes more than is in stock (must be refused, nothing moves).
      const lines = [];
      const n = 1 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        const c = pick(codes);
        const packs = factor[c] ? Object.keys(factor[c]) : [];
        const pack = packs.length && R() < 0.4 ? pick(packs) : '';
        const qty = R() < 0.03 ? 999 : (c === 'TUB' || c === 'ROD') ? r3(0.5 + Math.floor(R() * 40) / 4) : 1 + Math.floor(R() * 6);
        lines.push({ code: c, qty, pack: pack || undefined, discount: R() < 0.1 ? 1 : 0 });
      }
      attempt('sale', () => s.completeSale(owner, { branchId: b, payment: pick(['cash', 'mpesa', 'card']), lines }), sale => {
        lines.forEach(l => { model[l.code][b] = r3(model[l.code][b] - (l.pack ? l.qty * factor[l.code][l.pack] : l.qty)); });
        sales.push(sale.id);
      });
    } else if (roll < 0.55 && sales.length) {
      // A customer brings part of one line back.
      const sale = s.getSale(pick(sales));
      const sl = pick(sale.lines);
      const left = r3(sl.qty - (sale.returned[sl.line_no] || 0));
      const qty = R() < 0.1 ? left + 1 : Math.max(0.5, Math.min(left, Math.ceil(left / 2)));
      attempt('return', () => s.requestReturn(owner, { saleId: sale.id, lines: [{ lineNo: sl.line_no, qty }], refundMethod: 'cash', reason: 'Not needed' }),
        () => { model[sl.product_code][sale.branch_id] = r3(model[sl.product_code][sale.branch_id] + qty); });
    } else if (roll < 0.6 && sales.length) {
      // Void a whole sale (refused when items on it were already returned).
      const sale = s.getSale(pick(sales));
      attempt('void', () => s.requestVoid(owner, { saleId: sale.id, reason: 'Wrong items' }),
        () => sale.lines.forEach(l => { model[l.product_code][sale.branch_id] = r3(model[l.product_code][sale.branch_id] + l.qty); }));
    } else if (roll < 0.7) {
      const c = pick(codes), counted = Math.max(0, Math.round(model[c][b] + (R() * 20 - 10)));
      attempt('stock count', () => s.requestAdjustment(owner, { branchId: b, reason: 'Monthly count', lines: [{ code: c, counted }] }), () => { model[c][b] = counted; });
    } else if (roll < 0.8) {
      // Send stock to the other branch; it arrives in full or one short, and the missing one is put back.
      const c = pick(codes), qty = 1 + Math.floor(R() * 15);
      let tid = null;
      attempt('transfer out', () => s.requestTransfer(owner, { fromBranchId: b, toBranchId: other, lines: [{ code: c, qty }] }), req => {
        model[c][b] = r3(model[c][b] - qty);
        tid = s.getRequest(req.id).result_ref;
      });
      if (tid) {
        const t = s.getTransfer(tid);
        const short = R() < 0.3 ? t.lines[0] : null;
        attempt('transfer in', () => s.receiveTransfer(owner, { transferId: tid, lines: short ? [{ lineNo: short.line_no, qtyReceived: r3(short.qty_sent - 1) }] : [] }),
          () => { model[c][other] = r3(model[c][other] + qty - (short ? 1 : 0)); });
        if (short) attempt('shortfall back', () => s.resolveShortfall(owner, { transferId: tid, lineNo: short.line_no, action: 'return' }), () => { model[c][b] = r3(model[c][b] + 1); });
      }
    } else if (roll < 0.9) {
      const c = pick(codes), packs = factor[c] ? Object.keys(factor[c]) : [];
      const pack = packs.length && R() < 0.5 ? pick(packs) : '';
      const qty = 1 + Math.floor(R() * 30);
      attempt('delivery', () => s.receiveGoods(owner, { branchId: b, supplier: 'Mabati', lines: [{ code: c, qty, pack: pack || undefined, unitCost: 2 + Math.floor(R() * 900) }] }),
        () => { model[c][b] = r3(model[c][b] + (pack ? qty * factor[c][pack] : qty)); });
    } else {
      // A quotation moves nothing; sometimes it is sold.
      const c = pick(codes), qty = 1 + Math.floor(R() * 4);
      let q = null;
      attempt('quotation', () => s.saveQuote(owner, { branchId: b, customer: 'Juma', validDays: 7, lines: [{ code: c, qty }] }), x => { q = x; });
      if (q && R() < 0.5) attempt('sell quotation', () => s.completeSale(owner, { branchId: b, payment: 'cash', quoteId: q.id, lines: [{ code: c, qty }] }), sale => { model[c][b] = r3(model[c][b] - qty); sales.push(sale.id); });
    }
  }
  assert.ok(done > 2000, 'most actions went through (' + done + ')');
  assert.ok(refused > 20, 'some impossible actions were refused (' + refused + ')');
  const chk = s.checkNumbers();
  assert.deepEqual(chk.problems, []);
  assert.equal(chk.ok, true);
  // The product history ends on the same count as the shelf, branch by branch.
  for (const c of codes) {
    const h = s.productHistory(c);
    for (const b of [A, B]) assert.equal(h.onHand[b] || 0, model[c][b], 'history balance for ' + c);
  }
  void db;
});

test('the database itself refuses to edit or delete a stock movement or a sold line, or to mix products', async () => {
  const { db, s, owner, A } = await shop();
  s.receiveGoods(owner, { branchId: A, lines: [{ code: 'ROL', qty: 10, unitCost: 800 }, { code: 'GUI', qty: 10, unitCost: 600 }] });
  const sale = s.completeSale(owner, { branchId: A, payment: 'cash', lines: [{ code: 'ROL', qty: 2 }] });
  assert.throws(() => db.run("UPDATE movements SET qty=qty+1 WHERE product_code='ROL'"), /never be changed/);
  assert.throws(() => db.run("DELETE FROM movements WHERE product_code='GUI'"), /never be deleted/);
  assert.throws(() => db.run("UPDATE sale_lines SET qty=5 WHERE sale_id=?", [sale.id]), /never be changed/);
  assert.throws(() => db.run("DELETE FROM sale_lines WHERE sale_id=?", [sale.id]), /never be deleted/);
  const rolBatch = s.openBatches('ROL', A)[0].id;
  assert.throws(() => db.run("INSERT INTO movements(id, at, branch_id, product_code, batch_id, qty, kind) VALUES ('x', '2026-01-01', ?, 'GUI', ?, -1, 'sale')", [A, rolBatch]), /must match its batch/);
  assert.throws(() => db.run("UPDATE batches SET product_code='GUI' WHERE id=?", [rolBatch]), /keeps its product/);
  // Writing the same values again (what the cloud copy does) is fine.
  db.run('UPDATE movements SET qty=qty');
  assert.equal(s.onHand('ROL', A), 8); assert.equal(s.onHand('GUI', A), 10);
  assert.equal(s.checkNumbers().ok, true);
});

test('a sale with returned items cannot also be voided (that would put stock back twice)', async () => {
  const { s, owner, A } = await shop();
  s.receiveGoods(owner, { branchId: A, lines: [{ code: 'ROL', qty: 10, unitCost: 800 }] });
  const sale = s.completeSale(owner, { branchId: A, payment: 'cash', lines: [{ code: 'ROL', qty: 4 }] });
  s.requestReturn(owner, { saleId: sale.id, lines: [{ lineNo: 1, qty: 1 }], refundMethod: 'cash', reason: 'Broken' });
  assert.throws(() => s.requestVoid(owner, { saleId: sale.id, reason: 'oops' }), /already returned/);
  assert.equal(s.onHand('ROL', A), 7);
  assert.equal(s.checkNumbers().ok, true);
});

test('product history: who did what, when, before and after, on which shift, and product changes', async () => {
  const { s, owner, A } = await shop();
  const cashier = s.userById(s.addUser(owner, { name: 'Duta', role: 'cashier', pin: '5555' }));
  s.receiveGoods(owner, { branchId: A, supplier: 'Mabati', lines: [{ code: 'ROL', qty: 20, unitCost: 800 }] });
  s.openShift(cashier, { branchId: A, float: 1000 });
  s.completeSale(cashier, { branchId: A, payment: 'cash', lines: [{ code: 'ROL', qty: 3 }, { code: 'GUI', qty: 0 + 1 }].slice(0, 1) });
  s.upsertProduct(owner, { code: 'ROL', name: 'V groove roller', unit: 'pc', price: 1300, vatClass: 'standard' });
  s.requestAdjustment(owner, { branchId: A, reason: 'Found two in store', lines: [{ code: 'ROL', counted: 19 }] });
  const h = s.productHistory('ROL');
  const ev = h.events.slice().reverse();
  assert.deepEqual(ev.filter(e => e.kind !== 'change').map(e => [e.what, e.change, e.before, e.after, e.user]),
    [['Delivery received', 20, 0, 20, 'Charles'], ['Sold', -3, 20, 17, 'Duta'], ['Stock count', 2, 17, 19, 'Charles']]);
  const sold = ev.find(e => e.kind === 'sale');
  assert.match(sold.shift, /SHIFT-000001 \(Duta\)/);
  assert.match(sold.detail, /3 pc for KSh 3,600/);
  assert.match(ev.find(e => e.kind === 'adjust').detail, /Counted 19 when the system said 17\. Reason: Found two in store/);
  assert.match(ev.find(e => e.kind === 'change' && /Price/.test(e.detail)).detail, /Price: KSh 1,200(\.00)? to KSh 1,300/);
  assert.equal(h.onHand[A], 19);
});
