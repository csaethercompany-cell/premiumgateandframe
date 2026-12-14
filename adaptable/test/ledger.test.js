'use strict';
/* The three-times check of every number.
 *
 * A separate, plain model of the business runs next to Liquid: its own batches (oldest first), its own
 * prices, packs, wholesale prices, discounts, VAT, refunds, customer and supplier balances and shift
 * takings. It shares no code with core/service.js. Many seeded runs of mixed trading are played on
 * both, and after the actions Liquid's figures must equal the model's to the cent and to the gram:
 *   - every product's count at every branch, and every batch's count and buying price,
 *   - sales, VAT, discounts, cost of goods, refunds, stock lost and found, net profit (profitAndLoss),
 *   - stock value at buying price (stockValuation) and goods on the way (inTransit),
 *   - every Z report (payments by method, refunds, customer payments, expected cash, variance),
 *   - every customer balance and statement, every supplier balance and statement,
 *   - the accountant's identity: stock at the start + bought + found - lost - cost of goods = stock now + on the way,
 *   - and the Number check finds nothing. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

function rng(seed) { let x = seed >>> 0 || 1; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
const r3 = n => Math.round(n * 1000) / 1000;
const E = 0.0005;
// Money rounding written out again here on purpose (half away from zero, after removing float dust).
const cents = v => { const c = Number(v.toFixed(6)); return c < 0 ? -Math.round(-c) : Math.round(c); };
const vatIn = (amount, rate) => rate ? cents(amount * rate / (100 + rate)) : 0;

const PRODUCTS = [
  // code, price, wholesale, vat class, packs [name, factor, price]
  ['ROL', 1200, 1050, 'standard', []],
  ['GUI', 950, 0, 'standard', []],
  ['HNG', 180, 160, 'standard', [['Pair', 2, 340]]],
  ['SCR', 5, 4, 'standard', [['Box of 100', 100, 450], ['Pack of 10', 10, 0]]],
  ['TUB', 150.5, 0, 'standard', []],
  ['ROD', 420, 395, 'zero', [['Carton', 12.5, 0]]],
  ['PNT', 333.33, 0, 'exempt', []]
];

async function run(seed, steps) {
  const R = rng(seed);
  const pick = a => a[Math.floor(R() * a.length)];
  let tick = Date.parse('2026-01-05T05:00:00Z');
  const clock = () => new Date(tick).toISOString();
  const db = await openDb(null);
  const s = createService(db, { now: clock });
  s.setup({ company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const cashier = s.userById(s.addUser(owner, { name: 'Duta', role: 'cashier', pin: '5555' }));
  const [A, B] = s.listBranches().map(b => b.id);
  const VAT = seed % 3 !== 0; // some runs not VAT registered
  s.updateSettings(owner, { tax: Object.assign({}, s.getSettings().tax, { vatRegistered: VAT, vatRate: 16 }) });
  const prod = {};
  PRODUCTS.forEach(([code, price, whole, vat, packs]) => {
    s.upsertProduct(owner, { code, name: code + ' item', unit: 'pc', price, wholesalePrice: whole || undefined, vatClass: vat, packs: packs.map(p => ({ name: p[0], factor: p[1], price: p[2] || undefined })) });
    prod[code] = { price: cents(price * 100), whole: cents(whole * 100), rate: VAT && vat === 'standard' ? 16 : 0, packs: Object.fromEntries(packs.map(p => [p[0], { f: p[1], price: cents(p[2] * 100) }])) };
  });
  const codes = Object.keys(prod);
  const custs = [
    { id: s.saveCustomer(owner, { name: 'Juma Builders', priceList: 'wholesale', creditLimit: 500000 }).id, whole: true, limit: 50000000 },
    { id: s.saveCustomer(owner, { name: 'Mama Wanjiku', priceList: 'retail' }).id, whole: false, limit: 0 }
  ];
  tick += 60000;

  /* ---------------- the model ---------------- */
  let bseq = 0, mseq = 0;
  const M = {
    batches: [],            // {k, code, br, recv, created, cost, qty}
    sales: {},              // id -> {br, at, voided, lines:[{code, qty, total, vat, disc, cost, retQty, retM, retV, retC}], pays:{method:cents}, cust, lines[].parts: [{b, out, seq}]}
    returns: [],            // {br, at, method, refund, vat, cost, cust}
    custPays: [],           // {cust, br, at, method, amount}
    supp: {},               // name -> [{at, cents}]
    expenses: [],
    lostFound: [],          // {br, at, lost, found}
    shifts: [],             // {br, open, close, float, counted}
    transfers: {},          // id -> {from, to, lines: [{batchK, code, sent, got, cost, recv}]}
    jobs: [],               // {id, br, closed, out: {code: Map(batchK -> {b, out, last})}}
    jobCost: [],            // {br, cents} materials sent (+) and brought back (-)
    startValue: 0, bought: 0
  };
  const key = b => [b.recv, b.created, b.k];
  const cmp = (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < 3; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; } return 0; };
  const open = (code, br) => M.batches.filter(b => b.code === code && b.br === br && b.qty > E).sort(cmp);
  const have = (code, br) => r3(M.batches.filter(b => b.code === code && b.br === br).reduce((t, b) => t + b.qty, 0));
  const newB = (code, br, cost, qty, recv) => { const b = { k: ++bseq, code, br, recv: recv || clock(), created: clock(), cost, qty: r3(qty) }; M.batches.push(b); return b; };
  const take = (code, br, qty) => {
    const parts = []; let left = qty;
    for (const b of open(code, br)) { if (left <= E) break; const q = r3(Math.min(left, b.qty)); parts.push({ b, q }); left = r3(left - q); }
    if (left > E) return null;
    parts.forEach(p => { p.b.qty = r3(p.b.qty - p.q); });
    return parts;
  };

  // Cost x quantity that is not a whole number of cents must be rounded; each such rounding may move the
  // stock reconciliation by at most half a cent. They are counted so the check can be exact otherwise.
  let roundings = 0;
  const stockC = v => { if (Math.abs(v - Math.round(v)) > 1e-6) roundings++; return cents(v); };
  const stats = { done: 0, refused: 0 };
  const attempt = (fn, apply) => {
    let res;
    try { res = fn(); } catch (e) { if (!e.userError && !(e instanceof s.UserError)) throw e; stats.refused++; return null; }
    stats.done++; apply(res); return res;
  };
  const shiftOpen = { [A]: null, [B]: null };

  // Opening stock and first deliveries.
  for (const br of [A, B]) {
    codes.forEach(c => {
      const cost = 100 + Math.floor(R() * 90000);
      attempt(() => s.addOpeningStock(owner, { branchId: br, lines: [{ code: c, qty: 400, unitCost: cost / 100 }] }), () => { newB(c, br, cost, 400); M.startValue += stockC(cost * 400); });
      tick += 1000;
    });
  }
  tick += 60000;

  for (let i = 0; i < steps; i++) {
    tick += 60000 + Math.floor(R() * 3600000);
    const roll = R(), br = R() < 0.6 ? A : B, other = br === A ? B : A;
    if (roll < 0.40) {
      // A sale: 1-3 lines, packs, discounts, wholesale customers, split payments, credit.
      const cu = R() < 0.3 ? pick(custs) : null;
      const lines = [], mLines = [];
      const n = 1 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        const c = pick(codes), P = prod[c];
        const packs = Object.keys(P.packs);
        const pack = packs.length && R() < 0.4 ? pick(packs) : '';
        const qty = R() < 0.03 ? 9999 : (c === 'TUB' || c === 'ROD') ? r3(0.25 + Math.floor(R() * 40) / 4) : 1 + Math.floor(R() * 6);
        const base = cu && cu.whole && P.whole > 0 ? P.whole : P.price;
        const unit = pack ? (P.packs[pack].price > 0 ? P.packs[pack].price : cents(base * P.packs[pack].f)) : base;
        const gross = cents(unit * qty);
        const disc = R() < 0.15 ? Math.min(gross, 100 * (1 + Math.floor(R() * 20))) : 0;
        lines.push({ code: c, qty, pack: pack || undefined, discount: disc / 100 });
        const total = gross - disc;
        mLines.push({ code: c, units: pack ? r3(qty * P.packs[pack].f) : qty, total, disc, vat: vatIn(total, P.rate) });
      }
      const total = mLines.reduce((t, l) => t + l.total, 0);
      let payments, pays = {};
      const kind = R();
      if (cu && kind < 0.5) { payments = [{ method: 'credit', amount: total / 100 }]; pays.credit = total; }
      else if (kind < 0.7 && total > 300) {
        const part = Math.floor(total / 3);
        const m2 = cu ? 'credit' : 'mpesa';
        payments = [{ method: 'cash', amount: part / 100 }, { method: m2, amount: (total - part) / 100 }];
        pays.cash = part; pays[m2] = total - part;
      } else { const m = pick(['cash', 'cash', 'mpesa', 'card', 'bank']); payments = [{ method: m, amount: total / 100 }]; if (total) pays[m] = total; }
      // Model refusals: not enough stock, or over the credit limit.
      const need = {}; mLines.forEach(l => { need[l.code] = r3((need[l.code] || 0) + l.units); });
      const short = Object.keys(need).some(c => have(c, br) < need[c] - E);
      const credOver = cu && pays.credit && cu.limit && custBal(cu.id) + pays.credit > cu.limit;
      const user = R() < 0.5 ? cashier : owner;
      const res = attempt(() => s.completeSale(user, { branchId: br, customerId: cu && cu.id, payments, lines }), sale => {
        assert.ok(!short && !credOver, 'Liquid took a sale the model refuses');
        assert.equal(sale.total_cents, total, 'sale total');
        const rec = { id: sale.id, br, at: clock(), voided: false, cust: cu && cu.id, pays, lines: [] };
        mLines.forEach((l, li) => {
          const parts = take(l.code, br, l.units);
          let cost = 0;
          const own = [];
          parts.forEach(p => { cost += stockC(p.b.cost * p.q); own.push({ b: p.b, out: p.q, seq: ++mseq }); });
          rec.lines.push(Object.assign({ no: li + 1, cost, retQty: 0, retM: 0, retV: 0, retC: 0, parts: own }, l));
          assert.equal(sale.lines[li].cost_cents, cost, 'cost of a sold line');
          assert.equal(sale.lines[li].vat_cents, l.vat, 'VAT of a sold line');
        });
        M.sales[sale.id] = rec;
      });
      if (!res) assert.ok(short || credOver || total === 0, 'Liquid refused a sale the model allows');
    } else if (roll < 0.50) {
      // A return of part of a line, refunded in cash, by M-Pesa or to the customer's account.
      const ids = Object.keys(M.sales).filter(id => !M.sales[id].voided);
      if (!ids.length) continue;
      const rec = M.sales[pick(ids)], l = pick(rec.lines);
      const left = r3(l.units - l.retQty);
      if (left <= E) continue;
      const qty = R() < 0.4 ? left : r3(Math.max(0.25, Math.min(left, Math.ceil(left / 2))));
      const method = rec.cust && R() < 0.5 ? 'credit' : pick(['cash', 'mpesa']);
      const all = r3(l.retQty + qty) >= l.units - E;
      const part = v => cents(v * qty / l.units);
      const refund = all ? l.total - l.retM : part(l.total), vat = all ? l.vat - l.retV : part(l.vat);
      // Back into the batches this very line took it from, newest first.
      const order = l.parts.filter(e => e.out > E).sort((a, b) => b.seq - a.seq);
      let need = qty, bc = 0; const back = [];
      for (const e of order) { if (need <= E) break; const q = r3(Math.min(need, e.out)); back.push({ e, q }); bc += stockC(e.b.cost * q); need = r3(need - q); }
      const cost = all ? l.cost - l.retC : bc;
      attempt(() => s.requestReturn(owner, { saleId: rec.id, lines: [{ lineNo: l.no, qty }], refundMethod: method, reason: 'Not needed' }), () => {
        back.forEach(({ e, q }) => { e.out = r3(e.out - q); e.b.qty = r3(e.b.qty + q); });
        l.retQty = r3(l.retQty + qty); l.retM += refund; l.retV += vat; l.retC += cost;
        rec.returned = true;
        M.returns.push({ br: rec.br, at: clock(), method, refund, vat, cost, cust: rec.cust });
      });
    } else if (roll < 0.54) {
      // Void a whole sale: refused once anything on it came back.
      const ids = Object.keys(M.sales).filter(id => !M.sales[id].voided);
      if (!ids.length) continue;
      const rec = M.sales[pick(ids)];
      const closedZ = M.shifts.some(sh => sh.br === rec.br && sh.open <= rec.at && sh.close > rec.at);
      const res = attempt(() => s.requestVoid(owner, { saleId: rec.id, reason: 'Wrong items' }), () => {
        assert.ok(!rec.returned, 'void after a return was let through');
        assert.ok(!closedZ, 'void of a sale in a closed shift was let through');
        rec.lines.forEach(l => l.parts.forEach(e => { e.b.qty = r3(e.b.qty + e.out); e.out = 0; }));
        rec.voided = true; rec.voidedAt = clock();
      });
      if (!res) assert.ok(rec.returned || closedZ, 'Liquid refused a void the model allows');
    } else if (roll < 0.62) {
      // Stock count (adjustment), approved at once.
      const c = pick(codes), cur = have(c, br);
      const counted = Math.max(0, Math.round(cur + (R() * 16 - 9)));
      const change = r3(counted - cur);
      if (Math.abs(change) < E) continue;
      attempt(() => s.requestAdjustment(owner, { branchId: br, reason: 'Count', lines: [{ code: c, counted }] }), () => {
        if (change < 0) {
          const parts = take(c, br, -change);
          M.lostFound.push({ br, at: clock(), lost: parts.reduce((t, p) => t + stockC(p.b.cost * p.q), 0), found: 0 });
        } else {
          const all = M.batches.filter(b => b.code === c && b.br === br).sort(cmp);
          const any = M.batches.filter(b => b.code === c).sort(cmp);
          const last = all.length ? all[all.length - 1] : any[any.length - 1];
          const b = newB(c, br, last ? last.cost : 0, change);
          M.lostFound.push({ br, at: clock(), lost: 0, found: stockC(b.cost * change) });
        }
      });
    } else if (roll < 0.70) {
      // Transfer out, received in full or short; the missing part is put back or written off.
      const c = pick(codes), qty = 1 + Math.floor(R() * 25);
      const enough = have(c, br) >= qty - E;
      let tid = null, parts = null;
      attempt(() => s.requestTransfer(owner, { fromBranchId: br, toBranchId: other, lines: [{ code: c, qty }] }), req => {
        assert.ok(enough, 'transfer let through without stock');
        tid = s.getRequest(req.id).result_ref;
        parts = take(c, br, qty);
        M.transfers[tid] = { from: br, to: other, lines: parts.map(p => ({ b: p.b, code: c, sent: p.q, got: null, cost: p.b.cost, recv: p.b.recv })) };
      });
      if (!tid) continue;
      if (R() < 0.15) continue; // still on the way
      tick += 60000;
      const T = M.transfers[tid];
      const dbT = s.getTransfer(tid);
      const shortI = R() < 0.3 ? 0 : -1;
      attempt(() => s.receiveTransfer(owner, { transferId: tid, lines: shortI === 0 ? [{ lineNo: dbT.lines[0].line_no, qtyReceived: r3(Math.max(0, dbT.lines[0].qty_sent - 1)) }] : [] }), () => {
        T.lines.forEach((l, i) => {
          l.got = i === shortI ? r3(Math.max(0, l.sent - 1)) : l.sent;
          if (l.got > E) newB(l.code, other, l.cost, l.got, l.recv);
        });
        T.received = true;
      });
      if (shortI === 0 && T.lines[0].sent - T.lines[0].got > E) {
        tick += 60000;
        const action = R() < 0.5 ? 'return' : 'write_off';
        const l = T.lines[0], miss = r3(l.sent - l.got);
        attempt(() => s.resolveShortfall(owner, { transferId: tid, lineNo: dbT.lines[0].line_no, action }), () => {
          if (action === 'return') l.b.qty = r3(l.b.qty + miss);
          else M.lostFound.push({ br: T.from, at: clock(), lost: stockC(l.cost * miss), found: 0 });
          l.resolved = action;
        });
      }
    } else if (roll < 0.80) {
      // A delivery, sometimes in packs, sometimes on credit.
      const c = pick(codes), P = prod[c], packs = Object.keys(P.packs);
      const pack = packs.length && R() < 0.5 ? pick(packs) : '';
      const qty = 1 + Math.floor(R() * 30);
      const typed = 1 + Math.floor(R() * 90000); // cents, per unit or per pack
      const credit = R() < 0.4;
      const sup = pick(['Mabati Steel', 'Kenhard']);
      attempt(() => s.receiveGoods(owner, { branchId: br, supplier: sup, onCredit: credit, lines: [{ code: c, qty, pack: pack || undefined, unitCost: typed / 100 }] }), res => {
        const units = pack ? r3(qty * P.packs[pack].f) : qty;
        const unitCost = pack ? Math.round(typed / P.packs[pack].f * 10000) / 10000 : typed;
        const value = stockC(unitCost * units);
        newB(c, br, unitCost, units);
        M.bought += value;
        // What the supplier is owed is exactly what they charged: packs x price per pack.
        assert.equal(res.totalCents, pack ? cents(typed * qty) : cents(typed * qty), 'delivery total');
        if (credit) (M.supp[sup] = M.supp[sup] || []).push({ at: clock(), cents: res.totalCents });
      });
    } else if (roll < 0.84) {
      // Pay a supplier part or all of what is owed (or try to overpay: refused).
      const sup = pick(['Mabati Steel', 'Kenhard']);
      const owed = (M.supp[sup] || []).reduce((t, x) => t + x.cents, 0);
      const amt = R() < 0.1 ? owed + 100 : Math.max(1, Math.floor(owed * (R() < 0.5 ? 1 : R())));
      const ok = owed > 0 && amt <= owed;
      const res = attempt(() => s.paySupplier(owner, { supplier: sup, amount: amt / 100, method: pick(['bank', 'mpesa', 'cash', 'cheque']), branchId: br }), r => {
        assert.ok(ok, 'supplier overpayment let through'); (M.supp[sup] = M.supp[sup] || []).push({ at: clock(), cents: -amt });
        assert.equal(r.owedCents, owed - amt);
      });
      if (!res) assert.ok(!ok, 'supplier payment refused wrongly');
    } else if (roll < 0.88) {
      // A customer pays toward their account.
      const cu = pick(custs), owed = custBal(cu.id);
      const amt = Math.max(1, Math.floor(owed * (R() < 0.5 ? 1 : R())));
      const ok = owed > 0 && amt <= owed;
      const method = pick(['cash', 'mpesa', 'bank']);
      const res = attempt(() => s.receiveCustomerPayment(owner, { customerId: cu.id, branchId: br, amount: amt / 100, method }), () => {
        assert.ok(ok); M.custPays.push({ cust: cu.id, br, at: clock(), method, amount: amt });
      });
      if (!res) assert.ok(!ok, 'customer payment refused wrongly');
    } else if (roll < 0.92) {
      // Shifts open and close with a count.
      if (!shiftOpen[br]) {
        const float = 100 * Math.floor(R() * 5000);
        attempt(() => s.openShift(owner, { branchId: br, float: float / 100 }), sh => { shiftOpen[br] = { id: sh.id, br, open: clock(), float }; });
      } else {
        const sh = shiftOpen[br];
        const counted = 100 * Math.floor(R() * 100000);
        attempt(() => s.closeShift(owner, { shiftId: sh.id, counted: counted / 100 }), rep => {
          sh.close = clock(); sh.counted = counted; sh.report = rep; M.shifts.push(sh); shiftOpen[br] = null;
        });
      }
    } else if (roll < 0.95) {
      const live = M.expenses.filter(x => !x.cancelled);
      if (live.length && R() < 0.2) {
        // Cancel a wrong one. Drawer cash in a closed shift must be refused.
        const x = pick(live);
        const closedZ = x.method === 'till_cash' && M.shifts.some(sh => sh.br === x.br && sh.open <= x.at && sh.close > x.at);
        const ok = attempt(() => s.cancelExpense(owner, { id: x.id, reason: 'Typed wrong' }), () => { x.cancelled = true; });
        assert.equal(ok === null, closedZ, 'cancel of a drawer expense in a closed shift');
      } else {
        const amt = 100 * (1 + Math.floor(R() * 2000));
        const method = pick(['cash', 'till_cash', 'mpesa', 'bank']);
        attempt(() => s.addExpense(owner, { amount: amt / 100, category: 'Transport', branchId: br, method }), id => M.expenses.push({ id, br, at: clock(), amount: amt, method }));
      }
    } else if (roll < 0.98) {
      // Job sites: open a job, send stock to it, bring leftovers back (newest sent first), close it.
      const mine = M.jobs.filter(j => j.br === br && !j.closed);
      const k = R();
      if (!mine.length || k < 0.08) {
        attempt(() => s.openJob(owner, { name: 'Job ' + (M.jobs.length + 1), branchId: br }), j => M.jobs.push({ id: j.id, br, closed: false, out: {} }));
      } else if (k < 0.15) {
        const j = pick(M.jobs.filter(x => x.br === br));
        const ok = attempt(() => s.closeJob(owner, { jobId: j.id }), () => {});
        assert.equal(!!ok, !j.closed, 'closing a job');
        j.closed = true;
      } else if (k < 0.65) {
        const j = R() < 0.1 ? pick(M.jobs) : pick(mine);
        const c = pick(codes), qty = (c === 'TUB' || c === 'ROD') ? r3(0.25 + Math.floor(R() * 40) / 4) : 1 + Math.floor(R() * 8);
        const can = !j.closed && have(c, j.br) >= qty - E;
        const res = attempt(() => s.sendToJob(owner, { jobId: j.id, lines: [{ code: c, qty }] }), r => {
          assert.ok(can, 'Liquid sent stock to a job the model refuses');
          const parts = take(c, j.br, qty);
          let cost = 0;
          const m = j.out[c] = j.out[c] || new Map();
          parts.forEach(pt => { cost += stockC(pt.b.cost * pt.q); const e = m.get(pt.b.k) || { b: pt.b, out: 0, last: 0 }; e.out = r3(e.out + pt.q); e.last = ++mseq; m.set(pt.b.k, e); });
          assert.equal(r.costCents, cost, 'cost of stock sent to a job');
          M.jobCost.push({ br: j.br, cents: cost });
        });
        if (!res) assert.ok(!can, 'Liquid refused to send stock to a job the model allows');
      } else {
        const j = pick(mine), withOut = Object.keys(j.out).filter(c => [...j.out[c].values()].some(e => e.out > E));
        if (!withOut.length) continue;
        const c = pick(withOut), m = j.out[c];
        const atJob = r3([...m.values()].reduce((a, e) => a + e.out, 0));
        const qty = R() < 0.1 ? r3(atJob + 1) : R() < 0.4 ? atJob : r3(Math.max(0.25, Math.floor(atJob / 2 * 4) / 4));
        const can = qty <= atJob + E;
        const res = attempt(() => s.bringBackFromJob(owner, { jobId: j.id, lines: [{ code: c, qty }] }), r => {
          assert.ok(can, 'Liquid took back more than went to the job');
          let need = qty, cost = 0;
          for (const e of [...m.values()].filter(e => e.out > E).sort((a, b) => b.last - a.last)) {
            if (need <= E) break;
            const q = r3(Math.min(need, e.out));
            e.out = r3(e.out - q); e.b.qty = r3(e.b.qty + q); cost += stockC(e.b.cost * q); need = r3(need - q);
          }
          assert.equal(r.costCents, cost, 'cost of stock brought back from a job');
          M.jobCost.push({ br: j.br, cents: -cost });
        });
        if (!res) assert.ok(!can, 'Liquid refused leftovers the model allows');
      }
    } else {
      // A quotation moves nothing.
      const c = pick(codes);
      attempt(() => s.saveQuote(owner, { branchId: br, customer: 'Juma', validDays: 7, lines: [{ code: c, qty: 1 + Math.floor(R() * 4) }] }), () => {});
    }
  }
  tick += 60000;

  function custBal(id) {
    let b = 0;
    Object.values(M.sales).forEach(x => { if (x.cust === id && !x.voided) b += x.pays.credit || 0; });
    M.returns.forEach(r => { if (r.cust === id && r.method === 'credit') b -= r.refund; });
    M.custPays.forEach(p => { if (p.cust === id) b -= p.amount; });
    return b;
  }

  /* ---------------- compare ---------------- */
  // 1. Counts, product by product, and batch by batch (buying price and quantity), in FIFO order.
  for (const c of codes) for (const br of [A, B]) {
    assert.ok(Math.abs(s.onHand(c, br) - have(c, br)) < E, 'count of ' + c + ': ' + s.onHand(c, br) + ' vs ' + have(c, br));
    // Batches with the same date and buying price (copies of one delivery moved between branches) are
    // interchangeable, so they are added together before comparing.
    const merge = list => list.reduce((out, x) => { const l = out[out.length - 1]; if (l && l[0] === x[0] && l[2] === x[2]) l[1] = r3(l[1] + x[1]); else out.push(x.slice()); return out; }, []);
    const got = merge(s.openBatches(c, br).map(b => [b.received_at, r3(b.remaining), b.unit_cost_cents]));
    const want = merge(open(c, br).map(b => [b.recv, b.qty, b.cost]));
    assert.deepEqual(got, want, 'batches of ' + c);
  }
  // 2. Profit and loss, whole business and per branch, against the model's own sums.
  for (const brF of [null, A, B]) {
    const inB = x => !brF || x.br === brF;
    let revenue = 0, vat = 0, disc = 0, cost = 0, n = 0;
    Object.values(M.sales).filter(x => !x.voided && inB(x)).forEach(x => { n++; x.lines.forEach(l => { revenue += l.total; vat += l.vat; disc += l.disc; cost += l.cost; }); });
    const rets = M.returns.filter(inB);
    revenue -= rets.reduce((t, r) => t + r.refund, 0); vat -= rets.reduce((t, r) => t + r.vat, 0); cost -= rets.reduce((t, r) => t + r.cost, 0);
    const lost = M.lostFound.filter(inB).reduce((t, x) => t + x.lost, 0), found = M.lostFound.filter(inB).reduce((t, x) => t + x.found, 0);
    const exp = M.expenses.filter(x => inB(x) && !x.cancelled).reduce((t, x) => t + x.amount, 0);
    const jobs = M.jobCost.filter(inB).reduce((t, x) => t + x.cents, 0);
    const pl = s.profitAndLoss(brF ? { branchId: brF } : {});
    assert.deepEqual({ n: pl.sales, revenue: pl.revenueCents, vat: pl.vatCents, disc: pl.discountCents, cost: pl.costCents, lost: pl.stockLostCents, found: pl.stockFoundCents, exp: pl.expensesCents, jobs: pl.jobMaterialsCents, net: pl.netProfitCents },
      { n, revenue, vat, disc, cost, lost, found, exp, jobs, net: revenue - vat - cost - exp - lost + found - jobs }, 'profit and loss' + (brF ? ' for one branch' : ''));
  }
  // 2b. The sales book the accountant downloads adds up to the same figures, line by line.
  for (const brF of [null, A, B]) {
    const bk = s.salesBook(brF ? { branchId: brF } : {}, { showCost: true });
    const pl = s.profitAndLoss(brF ? { branchId: brF } : {});
    assert.deepEqual({ t: bk.totals.totalCents, v: bk.totals.vatCents, n: bk.totals.netCents, c: bk.totals.costCents, d: bk.totals.discountCents },
      { t: pl.revenueCents, v: pl.vatCents, n: pl.netSalesCents, c: pl.costCents, d: pl.discountCents }, 'sales book totals');
    const counted = bk.rows.filter(r => r.status !== 'voided');
    assert.equal(counted.reduce((t, r) => t + Object.values(r.byMethod).reduce((a, b) => a + b, 0), 0), pl.revenueCents, 'sales book payments add up');
  }
  // 3. Stock value and goods on the way.
  const val = s.stockValuation();
  for (const c of codes) for (const br of [A, B]) {
    const row = val.find(v => v.code === c && v.branch_id === br);
    const want = Math.round(M.batches.filter(b => b.code === c && b.br === br).reduce((t, b) => t + b.qty * b.cost, 0));
    assert.ok(Math.abs((row ? row.value_cents : 0) - want) <= 1, 'stock value of ' + c);
  }
  const transit = s.inTransit();
  const wantTransit = Object.values(M.transfers).filter(t => !t.received).reduce((t, x) => t + x.lines.length, 0);
  assert.equal(transit.length, wantTransit, 'lines on the way');
  // 4. The accountant's identity. Every cent of stock is accounted for (fractional quantities may leave
  //    less than a cent per movement of rounding, so allow a few cents over thousands of movements).
  const pl = s.profitAndLoss({});
  const stockNow = val.reduce((t, v) => t + v.value_cents, 0);
  const onWay = transit.reduce((t, l) => t + l.qty_sent * l.unit_cost_cents, 0);
  const lhs = M.startValue + M.bought + pl.stockFoundCents - pl.stockLostCents - pl.costCents - pl.jobMaterialsCents;
  const rhs = stockNow + onWay;
  const moves = db.get('SELECT COUNT(*) AS n FROM movements').n;
  const allowed = Math.ceil((roundings + val.length) / 2);
  assert.ok(Math.abs(lhs - rhs) <= allowed, 'stock reconciliation: ' + lhs + ' vs ' + rhs + ' (' + roundings + ' roundings)');
  // 5. Every Z report.
  for (const sh of M.shifts) {
    const inW = x => x.br === sh.br && x.at >= sh.open && x.at < sh.close;
    const by = { cash: 0, mpesa: 0, card: 0, bank: 0, credit: 0 };
    Object.values(M.sales).filter(x => inW(x) && !x.voided).forEach(x => Object.keys(x.pays).forEach(m => { by[m] += x.pays[m]; }));
    const refunds = { cash: 0, mpesa: 0, card: 0, bank: 0, credit: 0 };
    M.returns.filter(inW).forEach(r => { refunds[r.method] += r.refund; });
    const collected = { cash: 0, mpesa: 0, card: 0, bank: 0 };
    M.custPays.filter(inW).forEach(p => { collected[p.method] += p.amount; });
    const paidOut = M.expenses.filter(x => inW(x) && x.method === 'till_cash' && !x.cancelled).reduce((t, x) => t + x.amount, 0);
    const expected = sh.float + by.cash + collected.cash - refunds.cash - paidOut;
    const z = sh.report;
    assert.deepEqual({ by: z.byMethod, refunds: z.refunds, collected: z.collected, expected: z.expectedCashCents, variance: z.varianceCents, total: z.totalCents },
      { by, refunds, collected, expected, variance: sh.counted - expected, total: Object.values(by).reduce((a, b) => a + b, 0) }, 'Z report');
  }
  // 6. Customer balances and statements.
  for (const cu of custs) {
    assert.equal(s.customerBalance(cu.id), custBal(cu.id), 'customer balance');
    const st = s.customerStatement(cu.id);
    assert.equal(st.rows.length ? st.rows[st.rows.length - 1].balanceCents : 0, custBal(cu.id), 'customer statement ends on the balance');
  }
  // 7. Supplier balances and statements.
  const sb = s.supplierBalances();
  for (const sup of Object.keys(M.supp)) {
    const owed = M.supp[sup].reduce((t, x) => t + x.cents, 0);
    assert.equal((sb.find(x => x.name === sup) || { owedCents: 0 }).owedCents, owed, 'supplier balance');
    const st = s.supplierStatement(sup);
    assert.equal(st.owedCents, owed);
  }
  // 8. The built-in Number check agrees nothing is wrong.
  const chk = s.checkNumbers();
  assert.ok(chk.ok, chk.problems.join('\n'));
  return { stats, sales: Object.keys(M.sales).length, returns: M.returns.length, shifts: M.shifts.length, moves, gap: lhs - rhs, roundings };
}

test('three-times check: many seeded runs, every figure equals a separate model to the cent', async () => {
  const seeds = Number(process.env.LEDGER_SEEDS || 12), steps = Number(process.env.LEDGER_STEPS || 300);
  let total = { done: 0, refused: 0, sales: 0, returns: 0, shifts: 0, moves: 0, maxGap: 0 };
  for (let seed = 1; seed <= seeds; seed++) {
    let r;
    try { r = await run(seed * 7919, steps); } catch (e) { e.message = 'seed ' + seed * 7919 + ': ' + e.message; throw e; }
    total.done += r.stats.done; total.refused += r.stats.refused; total.sales += r.sales; total.returns += r.returns; total.shifts += r.shifts; total.moves += r.moves;
    total.maxGap = Math.max(total.maxGap, Math.abs(r.gap));
  }
  if (process.env.LEDGER_REPORT) require('fs').writeFileSync(process.env.LEDGER_REPORT, JSON.stringify(total));
  assert.ok(total.done > seeds * steps * 0.6);
});
