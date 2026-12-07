// Run with: node --test pos/test/
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../reports.js");

function base() {
  return {
    settings: { currency: "KES" },
    products: [
      { code: "A", name: "Roller 50mm", category: "Gate hardware", cost: 100, price: 200, reorderLevel: 5, reorderQty: 20, supplier: "Sup1" },
      { code: "B", name: "Bush 1 inch", category: "Bushes", cost: 50, price: 80, reorderLevel: 10, supplier: "Sup2" }
    ],
    openingStock: [{ code: "A", qty: 10, unitCost: 100, date: "2026-11-01", branch: "Kamakis" }],
    purchases: [{ id: "P1", date: "2026-11-10", supplier: "Sup1", branch: "Kamakis", items: [{ code: "A", qty: 10, unitCost: 130 }, { code: "B", qty: 20, unitCost: 50 }] }],
    sales: [
      { id: "S1", date: "2026-11-05T10:00", branch: "Kamakis", payment: "cash", items: [{ code: "A", qty: 4, price: 200, discount: 0 }] },
      { id: "S2", date: "2026-11-12T11:00", branch: "Kamakis", payment: "mpesa", items: [{ code: "A", qty: 6, price: 200, discount: 100 }, { code: "B", qty: 5, price: 80 }] },
      { id: "S3", date: "2026-11-13T11:00", branch: "Kamakis", payment: "cash", voided: true, items: [{ code: "A", qty: 50, price: 200 }] }
    ],
    adjustments: [{ id: "J1", date: "2026-11-20", branch: "Kamakis", code: "B", qty: -2, reason: "damaged" }],
    expenses: [{ date: "2026-11-30", category: "Rent", amount: 500, branch: "Kamakis" }, { date: "2026-12-01", category: "Rent", amount: 999 }]
  };
}

test("weighted average cost re-averages on delivery", () => {
  const L = R.buildLedger(base(), "2026-11-30");
  // 6 left at 100, plus 10 at 130 => (600 + 1300) / 16 = 118.75, then 6 sold
  assert.equal(L.positions.A.qty, 10);
  assert.equal(Math.round(L.positions.A.avg * 100) / 100, 118.75);
});

test("profit and loss for November", () => {
  const p = R.profitAndLoss(base(), "2026-11-01", "2026-11-30");
  assert.equal(p.grossSales, 800 + 1200 + 400);
  assert.equal(p.discounts, 100);
  assert.equal(p.revenue, 2300);
  assert.equal(p.vat, 0);
  assert.equal(p.cogs, 400 + 6 * 118.75 + 5 * 50); // 1362.5
  assert.equal(p.grossProfit, 937.5);
  assert.equal(p.stockLosses, 100);
  assert.equal(p.totalExpenses, 500);
  assert.equal(p.netProfit, 337.5);
  assert.equal(p.transactions, 2);
  assert.deepEqual(p.byPayment, { cash: 800, mpesa: 1500 });
});

test("VAT-registered and VAT-inclusive prices split out VAT", () => {
  const d = base();
  d.settings.vatRegistered = true;
  const p = R.profitAndLoss(d, "2026-11-05", "2026-11-05");
  assert.equal(p.salesInclVat, 800);
  assert.equal(p.revenue, 689.66);
  assert.equal(p.vat, 110.34);
});

test("till cost on the sale line wins over the ledger average", () => {
  const d = base();
  d.sales[0].items[0].cost = 90;
  const p = R.profitAndLoss(d, "2026-11-05", "2026-11-05");
  assert.equal(p.cogs, 360);
});

test("stock valuation as at a date", () => {
  const v = R.stockValuation(base(), "2026-11-30");
  const a = v.rows.find(r => r.code === "A"), b = v.rows.find(r => r.code === "B");
  assert.equal(a.qty, 10); assert.equal(a.costValue, 1187.5); assert.equal(a.retailValue, 2000);
  assert.equal(b.qty, 13); assert.equal(b.costValue, 650);
  assert.equal(v.totalCost, 1837.5);
  const early = R.stockValuation(base(), "2026-11-05");
  assert.equal(early.rows.find(r => r.code === "A").qty, 6);
});

test("branch filter", () => {
  const p = R.profitAndLoss(base(), "2026-11-01", "2026-12-31", { branch: "Kariobangi" });
  assert.equal(p.revenue, 0); assert.equal(p.totalExpenses, 0);
  const all = R.profitAndLoss(base(), "2026-11-01", "2026-12-31");
  assert.equal(all.totalExpenses, 1499);
});

test("reorder list flags low stock and suggests quantities", () => {
  const d = base();
  d.adjustments.push({ id: "J2", date: "2026-11-25", branch: "Kamakis", code: "B", qty: -5, reason: "count" });
  const r = R.reorderList(d, "2026-11-30", { lookbackDays: 30 });
  const b = r.rows.find(x => x.code === "B");
  assert.equal(b.onHand, 8);
  assert.equal(b.status, "Low");
  // no reorderQty: level 10 + 5/30*30 days - 8 on hand = 7
  assert.equal(b.suggestQty, 7);
  assert.ok(!r.rows.find(x => x.code === "A")); // 10 on hand, level 5, slow seller
});

test("sales by product and by period", () => {
  const s = R.salesByProduct(base(), "2026-11-01", "2026-11-30");
  assert.equal(s.rows[0].code, "A");
  assert.equal(s.rows[0].qty, 10);
  assert.equal(s.rows[0].revenue, 1900);
  assert.equal(s.totalRevenue, 2300);
  const w = R.salesByPeriod(base(), "2026-11-01", "2026-11-30", "week");
  assert.deepEqual(w.rows.map(r => r.period), ["2026-11-02", "2026-11-09"]);
  const m = R.salesByPeriod(base(), "2026-11-01", "2026-11-30", "month");
  assert.equal(m.rows[0].transactions, 2);
});

test("CSV escapes commas, quotes and formula starts", () => {
  const csv = R.toCSV([{ a: 'Bolt, "M8"', b: "=SUM(A1)", c: -5 }], [["A", "a"], ["B", "b"], ["C", "c"]]);
  assert.equal(csv, 'A,B,C\r\n"Bolt, ""M8""",\'=SUM(A1),-5\r\n');
});
