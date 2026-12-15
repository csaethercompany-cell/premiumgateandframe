'use strict';
/* The maths snapshot (Design Law, section on protecting the maths).
 * 20,000 seeded carts (10 shops of 2,000) go through the till's own totals (quote); every fifth one is also sold
 * through completeSale and must save exactly the total the till showed. Carts use with packs, discounts,
 * wholesale customers, every payment method, VAT on and off. Every money and stock number that comes out is
 * hashed. The hash must stay identical across any design change: a look may change how a number is shown,
 * never the number. If this test fails after a change to the screens only, the change touched the maths. */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

const GOLDEN = path.join(__dirname, 'maths-snapshot.json');
function rng(seed) { let x = seed >>> 0; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }

async function run(carts, seed) {
  const db = await openDb(null);
  const s = createService(db, {});
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const [A, B] = s.listBranches().map(b => b.id);
  const P = [['ROL', 'V groove roller', 1200, 1050, []], ['GUI', 'Gate guider', 950, 0, []], ['HNG', 'Hinge 4in', 180, 160, [{ name: 'Pair', factor: 2, price: 340 }]],
    ['SCR', 'Screw 1in', 5, 0, [{ name: 'Box of 100', factor: 100, price: 450 }, { name: 'Pack of 10', factor: 10 }]], ['TUB', 'Square tube (m)', 150.5, 0, []],
    ['ROD', 'Welding rods (kg)', 420, 395, []], ['LCK', 'Door lock set', 2399.99, 0, []], ['PIN', 'Pipe bush 1in', 0.35, 0, []]];
  P.forEach(p => s.upsertProduct(owner, { code: p[0], name: p[1], unit: 'pc', price: p[2], wholesalePrice: p[3] || undefined, vatClass: p[0] === 'PIN' ? 'exempt' : 'standard', packs: p[4] }));
  const codes = P.map(p => p[0]);
  const whole = s.saveCustomer(owner, { name: 'Juma Builders', phone: '0700000001', priceList: 'wholesale', creditLimit: 100000000 });
  const R = rng(seed);
  const pick = a => a[Math.floor(R() * a.length)];
  const h = crypto.createHash('sha256');
  const put = (...v) => h.update(JSON.stringify(v) + '\n');
  // Enough stock for every cart, delivered at a few prices so the batches and costs vary.
  for (const b of [A, B]) for (let k = 0; k < 4; k++) s.receiveGoods(owner, { branchId: b, supplier: 'Mabati', lines: codes.map((c, i) => ({ code: c, qty: 60000, unitCost: 1 + i * 37 + k * 3.33 })) });
  let sold = 0, refused = 0;
  for (let i = 0; i < carts; i++) {
    if (i === Math.floor(carts / 2)) s.updateSettings(owner, { tax: { vatRegistered: !s.getSettings().tax.vatRegistered } });
    const b = R() < 0.6 ? A : B;
    const n = 1 + Math.floor(R() * 5);
    const lines = [];
    for (let k = 0; k < n; k++) {
      const c = pick(codes);
      const packs = P.find(p => p[0] === c)[4].map(x => x.name);
      const pack = packs.length && R() < 0.35 ? pick(packs) : undefined;
      const qty = c === 'TUB' || c === 'ROD' ? Math.round((0.25 + R() * 12) * 1000) / 1000 : 1 + Math.floor(R() * 9);
      lines.push({ code: c, qty, pack, discount: R() < 0.12 ? Math.round(R() * 5000) / 100 : 0 });
    }
    const customerId = R() < 0.15 ? whole.id : undefined;
    let q;
    try { q = s.quote(lines, { customerId }); } catch (e) { if (!(e instanceof s.UserError)) throw e; refused++; put('refused-quote', i); continue; }
    put('q', q.subtotalCents, q.discountCents, q.vatCents, q.totalCents, q.priceList, q.lines.map(l => [l.code, l.qty, l.priceCents, l.discountCents, l.vatCents, l.totalCents]));
    if (i % 5) continue;
    const payment = customerId && R() < 0.4 ? 'credit' : pick(['cash', 'mpesa', 'card', 'bank']);
    try {
      const sale = s.completeSale(owner, { branchId: b, payment, customerId, lines, ref: payment === 'mpesa' ? 'QX' + i : undefined });
      const g = s.getSale(sale.id);
      put('s', g.total_cents, g.vat_cents, g.discount_cents, g.lines.map(l => [l.product_code, l.qty, l.price_cents, l.total_cents]));
      assert.equal(g.total_cents, q.totalCents, 'the till total and the saved total agree on cart ' + i);
      sold++;
    } catch (e) { if (!(e instanceof s.UserError)) throw e; refused++; put('refused-sale', i, e.message); }
  }
  for (const c of codes) put('stock', c, s.onHand(c, A), s.onHand(c, B));
  const pl = s.profitAndLoss({});
  put('pl', Object.keys(pl).sort().filter(k => typeof pl[k] === 'number').map(k => [k, pl[k]]));
  const chk = s.checkNumbers();
  assert.deepEqual(chk.problems, []);
  return { hash: h.digest('hex'), sold, refused };
}

test('maths snapshot: 20,000 carts give exactly the same numbers as before', { timeout: 600000 }, async () => {
  const shops = [];
  for (let k = 0; k < 10; k++) shops.push(await run(2000, 20261215 + k));
  const r = { hash: crypto.createHash('sha256').update(shops.map(x => x.hash).join()).digest('hex'), carts: 20000,
    sold: shops.reduce((a, x) => a + x.sold, 0), refused: shops.reduce((a, x) => a + x.refused, 0) };
  assert.ok(r.sold > 3500, 'most carts were sold (' + r.sold + ')');
  if (process.env.LIQUID_SNAPSHOT_WRITE === '1') { fs.writeFileSync(GOLDEN, JSON.stringify(r, null, 2) + '\n'); return; }
  const want = JSON.parse(fs.readFileSync(GOLDEN, 'utf8'));
  assert.deepEqual(r, want, 'the maths changed: every total, VAT, stock and profit figure must stay identical');
});
