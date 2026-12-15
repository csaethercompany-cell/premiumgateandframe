/*
 * Premium Gate & Frame POS: report calculations.
 *
 * Pure functions with no page code, so they run in the browser and in Node
 * (for tests). Every report takes the same POS data object:
 *
 *   {
 *     settings:     { currency: "KES", vatRate: 0.16, pricesIncludeVat: true, vatRegistered: false, branches: [...] },
 *     products:     [{ code, name, category, unit, cost, price, reorderLevel, reorderQty, supplier, active }],
 *     openingStock: [{ code, qty, unitCost, date }],
 *     purchases:    [{ id, date, supplier, items: [{ code, qty, unitCost }] }],   // goods received
 *     sales:        [{ id, date, items: [{ code, qty, price, discount }], payment, customer, voided }],
 *     adjustments:  [{ id, date, code, qty, reason }],    // qty is + or -, e.g. -2 "damaged"
 *     expenses:     [{ id, date, category, amount, note }]
 *   }
 *
 * Movements and expenses can carry "branch" (Kamakis or Kariobangi). Pass
 * { branch: "Kamakis" } as opts to report on one shop; each shop then keeps its
 * own average cost. Sale lines may carry "cost" (the till's average cost at the
 * moment of sale), which is used for cost of goods sold when present.
 *
 * Dates are local date-time strings ("2026-12-07" or "2026-12-07T14:30").
 * Report periods are inclusive whole days: from "2026-12-01" to "2026-12-31".
 *
 * Cost of goods sold uses weighted average cost: each delivery re-averages the
 * cost of what is on the shelf, and each sale is costed at the average on the
 * day it happened.
 */
(function (root) {
  "use strict";

  var r2 = function (n) { return Math.round((n + Number.EPSILON) * 100) / 100; };
  var day = function (d) { return String(d || "").slice(0, 10); };
  var inRange = function (d, from, to) {
    var x = day(d);
    return (!from || x >= from) && (!to || x <= to);
  };
  var arr = function (a) { return Array.isArray(a) ? a : []; };

  function settingsOf(data) {
    var s = (data && data.settings) || {};
    return {
      currency: s.currency || "KES",
      vatRate: s.vatRate == null ? 0.16 : Number(s.vatRate),
      pricesIncludeVat: s.pricesIncludeVat !== false,
      vatRegistered: !!s.vatRegistered
    };
  }

  function productMap(data) {
    var m = {};
    arr(data.products).forEach(function (p) { m[p.code] = p; });
    return m;
  }

  /* Net line value after discount. discount is a shilling amount for the line. */
  function lineGross(it) {
    return Number(it.qty) * Number(it.price) - Number(it.discount || 0);
  }

  /* Split a gross amount into net-of-VAT and VAT, using the settings. */
  function splitVat(gross, st) {
    if (!st.vatRegistered) return { net: gross, vat: 0 };
    if (st.pricesIncludeVat) {
      var net = gross / (1 + st.vatRate);
      return { net: net, vat: gross - net };
    }
    return { net: gross, vat: gross * st.vatRate };
  }

  /*
   * Walk every stock movement in date order and keep a running quantity and
   * average cost for each product. Returns the costed movements plus a
   * snapshot function for "stock as at a date".
   *
   * Same-day order: opening stock, deliveries, adjustments, then sales, so a
   * sale on the day goods arrive is costed with those goods.
   */
  var ORDER = { open: 0, buy: 1, adj: 2, sale: 3 };

  function buildLedger(data, asOf, branch) {
    var pm = productMap(data);
    var ev = [];
    arr(data.openingStock).forEach(function (o) {
      ev.push({ kind: "open", date: o.date || "0000-00-00", code: o.code, qty: Number(o.qty), unitCost: Number(o.unitCost), branch: o.branch });
    });
    arr(data.purchases).forEach(function (p) {
      arr(p.items).forEach(function (it) {
        ev.push({ kind: "buy", date: p.date, code: it.code, qty: Number(it.qty), unitCost: Number(it.unitCost), ref: p.id, supplier: p.supplier, branch: p.branch });
      });
    });
    arr(data.adjustments).forEach(function (a) {
      ev.push({ kind: "adj", date: a.date, code: a.code, qty: Number(a.qty), reason: a.reason || "", ref: a.id, branch: a.branch });
    });
    arr(data.sales).forEach(function (s) {
      if (s.voided) return;
      arr(s.items).forEach(function (it) {
        ev.push({ kind: "sale", date: s.date, code: it.code, qty: Number(it.qty), price: Number(it.price), discount: Number(it.discount || 0), payment: s.payment || "cash", ref: s.id, branch: s.branch, posCost: it.cost });
      });
    });
    ev = ev.filter(function (e) { return (!asOf || day(e.date) <= asOf) && (!branch || e.branch === branch); });
    ev.sort(function (a, b) {
      var d = day(a.date).localeCompare(day(b.date));
      if (d) return d;
      var k = ORDER[a.kind] - ORDER[b.kind];
      return k || String(a.date).localeCompare(String(b.date));
    });

    var pos = {}; // code -> { qty, avg }
    var warnings = [];
    function cur(code) {
      if (!pos[code]) {
        var p = pm[code];
        // GUESS: before any delivery or opening stock is recorded, fall back
        // to the cost price on the product record.
        pos[code] = { qty: 0, avg: p && p.cost != null ? Number(p.cost) : 0 };
        if (!p) warnings.push("Unknown product code " + code);
      }
      return pos[code];
    }
    ev.forEach(function (e) {
      var c = cur(e.code);
      if (e.kind === "open" || e.kind === "buy") {
        var newQty = c.qty + e.qty;
        // If stock was negative (sold before it was received) the new
        // delivery cost becomes the average, rather than a distorted blend.
        c.avg = c.qty > 0 && newQty > 0 ? (c.qty * c.avg + e.qty * e.unitCost) / newQty : e.unitCost;
        c.qty = newQty;
        e.value = e.qty * e.unitCost;
      } else {
        // A sale keeps the unit cost the till recorded at the moment of sale,
        // when it has one, so the reports agree with the POS screens.
        e.unitCost = e.kind === "sale" && e.posCost != null && !isNaN(e.posCost) ? Number(e.posCost) : c.avg;
        e.value = e.qty * e.unitCost; // adj: signed, sale: positive cost
        c.qty += e.kind === "sale" ? -e.qty : e.qty;
        if (c.qty < 0 && e.kind === "sale") {
          warnings.push(day(e.date) + ": " + e.code + " sold below zero stock (" + c.qty + ")");
        }
      }
    });
    return { events: ev, positions: pos, warnings: warnings, products: pm };
  }

  /* ---------- Profit and loss ---------- */
  function profitAndLoss(data, from, to, opts) {
    var st = settingsOf(data);
    var L = buildLedger(data, to, (opts || {}).branch);
    var out = {
      period: { from: from, to: to }, currency: st.currency,
      grossSales: 0, discounts: 0, salesInclVat: 0, vat: 0, revenue: 0,
      cogs: 0, grossProfit: 0, grossMargin: 0,
      stockLosses: 0, stockGains: 0,
      expenses: [], totalExpenses: 0, netProfit: 0, netMargin: 0,
      byPayment: {}, transactions: 0, warnings: L.warnings
    };
    var saleIds = {};
    L.events.forEach(function (e) {
      if (!inRange(e.date, from, to)) return;
      if (e.kind === "sale") {
        var gross = e.qty * e.price;
        var after = gross - e.discount;
        var v = splitVat(after, st);
        out.grossSales += gross;
        out.discounts += e.discount;
        out.salesInclVat += v.net + v.vat;
        out.vat += v.vat;
        out.revenue += v.net;
        out.cogs += e.value;
        out.byPayment[e.payment] = (out.byPayment[e.payment] || 0) + v.net + v.vat;
        saleIds[e.ref] = 1;
      } else if (e.kind === "adj") {
        if (e.value < 0) out.stockLosses += -e.value; else out.stockGains += e.value;
      }
    });
    out.transactions = Object.keys(saleIds).length;
    var cats = {};
    arr(data.expenses).forEach(function (x) {
      if (!inRange(x.date, from, to)) return;
      // GUESS: an expense with no branch is shared and only counts in the all-shops view.
      if (opts && opts.branch && x.branch !== opts.branch) return;
      var k = x.category || "Other";
      cats[k] = (cats[k] || 0) + Number(x.amount);
    });
    out.expenses = Object.keys(cats).sort().map(function (k) { return { category: k, amount: r2(cats[k]) }; });
    out.totalExpenses = Object.keys(cats).reduce(function (s, k) { return s + cats[k]; }, 0);
    out.grossProfit = out.revenue - out.cogs;
    out.netProfit = out.grossProfit - out.stockLosses + out.stockGains - out.totalExpenses;
    out.grossMargin = out.revenue ? out.grossProfit / out.revenue : 0;
    out.netMargin = out.revenue ? out.netProfit / out.revenue : 0;
    ["grossSales", "discounts", "salesInclVat", "vat", "revenue", "cogs", "grossProfit", "stockLosses", "stockGains", "totalExpenses", "netProfit"].forEach(function (k) { out[k] = r2(out[k]); });
    out.grossMargin = Math.round(out.grossMargin * 1000) / 1000;
    out.netMargin = Math.round(out.netMargin * 1000) / 1000;
    Object.keys(out.byPayment).forEach(function (k) { out.byPayment[k] = r2(out.byPayment[k]); });
    return out;
  }

  /* ---------- Stock valuation ---------- */
  function stockValuation(data, asOf, opts) {
    var L = buildLedger(data, asOf, (opts || {}).branch);
    var rows = [];
    arr(data.products).forEach(function (p) {
      var c = L.positions[p.code] || { qty: 0, avg: Number(p.cost || 0) };
      rows.push({
        code: p.code, name: p.name, category: p.category || "", unit: p.unit || "pc",
        qty: c.qty, avgCost: r2(c.avg), costValue: r2(Math.max(c.qty, 0) * c.avg),
        price: Number(p.price || 0), retailValue: r2(Math.max(c.qty, 0) * Number(p.price || 0)),
        negative: c.qty < 0
      });
    });
    var cats = {};
    rows.forEach(function (r) {
      var k = r.category || "Uncategorised";
      cats[k] = cats[k] || { category: k, lines: 0, units: 0, costValue: 0, retailValue: 0 };
      cats[k].lines++; cats[k].units += Math.max(r.qty, 0);
      cats[k].costValue += r.costValue; cats[k].retailValue += r.retailValue;
    });
    var byCategory = Object.keys(cats).sort().map(function (k) {
      var c = cats[k]; c.costValue = r2(c.costValue); c.retailValue = r2(c.retailValue); return c;
    });
    return {
      asOf: asOf, rows: rows, byCategory: byCategory,
      totalCost: r2(rows.reduce(function (s, r) { return s + r.costValue; }, 0)),
      totalRetail: r2(rows.reduce(function (s, r) { return s + r.retailValue; }, 0)),
      negativeLines: rows.filter(function (r) { return r.negative; }).length,
      warnings: L.warnings
    };
  }

  /* ---------- Low stock and reorder ---------- */
  function addDays(d, n) {
    var t = new Date(d + "T00:00:00Z");
    t.setUTCDate(t.getUTCDate() + n);
    return t.toISOString().slice(0, 10);
  }

  /*
   * A product needs reordering when stock on hand is at or below its reorder
   * level, or when recent sales will empty it within warnDays. GUESS: the
   * suggested quantity is the larger of the product's reorderQty and enough to
   * cover coverDays of recent sales above the reorder level. Days left uses the
   * average daily sales over lookbackDays. In the all-shops view stock and
   * sales are combined across both branches.
   */
  function reorderList(data, asOf, opts) {
    opts = opts || {};
    var lookback = opts.lookbackDays || 30;
    var cover = opts.coverDays || 30;
    var since = addDays(asOf, -lookback + 1);
    var val = stockValuation(data, asOf, opts);
    var sold = {};
    arr(data.sales).forEach(function (s) {
      if (s.voided || !inRange(s.date, since, asOf) || (opts.branch && s.branch !== opts.branch)) return;
      arr(s.items).forEach(function (it) { sold[it.code] = (sold[it.code] || 0) + Number(it.qty); });
    });
    var pm = productMap(data);
    var rows = [];
    val.rows.forEach(function (r) {
      var p = pm[r.code];
      if (p.active === false) return;
      var level = Number(p.reorderLevel || 0);
      var perDay = (sold[r.code] || 0) / lookback;
      var daysLeft = perDay > 0 ? Math.max(r.qty, 0) / perDay : null;
      var low = r.qty <= level;
      var soon = !low && daysLeft != null && daysLeft <= (opts.warnDays || 7);
      if (!low && !soon) return;
      // Enough to get back above the reorder level with coverDays of sales in hand,
      // and never less than the product's usual order size.
      var suggest = Math.max(Number(p.reorderQty || 0), Math.ceil(level + perDay * cover - r.qty), 1);
      rows.push({
        code: r.code, name: r.name, supplier: p.supplier || "No supplier set",
        onHand: r.qty, reorderLevel: level, soldLastPeriod: sold[r.code] || 0,
        perDay: Math.round(perDay * 100) / 100,
        daysLeft: daysLeft == null ? null : Math.floor(daysLeft),
        status: r.qty <= 0 ? "Out of stock" : low ? "Low" : "Running out soon",
        suggestQty: suggest, unitCost: r.avgCost, orderValue: r2(suggest * r.avgCost)
      });
    });
    var rank = { "Out of stock": 0, "Low": 1, "Running out soon": 2 };
    rows.sort(function (a, b) {
      return a.supplier.localeCompare(b.supplier) || rank[a.status] - rank[b.status] || a.code.localeCompare(b.code);
    });
    return { asOf: asOf, lookbackDays: lookback, rows: rows, totalOrderValue: r2(rows.reduce(function (s, r) { return s + r.orderValue; }, 0)) };
  }

  /* ---------- Sales by product ---------- */
  function salesByProduct(data, from, to, opts) {
    var st = settingsOf(data);
    var L = buildLedger(data, to, (opts || {}).branch);
    var m = {};
    L.events.forEach(function (e) {
      if (e.kind !== "sale" || !inRange(e.date, from, to)) return;
      var p = L.products[e.code] || { name: e.code, category: "" };
      var row = m[e.code] = m[e.code] || { code: e.code, name: p.name, category: p.category || "", qty: 0, revenue: 0, cost: 0 };
      row.qty += e.qty;
      row.revenue += splitVat(e.qty * e.price - e.discount, st).net;
      row.cost += e.value;
    });
    var rows = Object.keys(m).map(function (k) {
      var r = m[k];
      r.revenue = r2(r.revenue); r.cost = r2(r.cost); r.profit = r2(r.revenue - r.cost);
      r.margin = r.revenue ? Math.round(r.profit / r.revenue * 1000) / 1000 : 0;
      return r;
    }).sort(function (a, b) { return b.revenue - a.revenue; });
    var total = rows.reduce(function (s, r) { return s + r.revenue; }, 0);
    rows.forEach(function (r) { r.share = total ? Math.round(r.revenue / total * 1000) / 1000 : 0; });
    return { period: { from: from, to: to }, rows: rows, totalRevenue: r2(total), totalProfit: r2(rows.reduce(function (s, r) { return s + r.profit; }, 0)) };
  }

  /* ---------- Sales by period ---------- */
  function periodKey(d, by) {
    var x = day(d);
    if (by === "month") return x.slice(0, 7);
    if (by === "week") { // ISO week starting Monday, labelled by its Monday
      var t = new Date(x + "T00:00:00Z");
      var dow = (t.getUTCDay() + 6) % 7;
      t.setUTCDate(t.getUTCDate() - dow);
      return t.toISOString().slice(0, 10);
    }
    return x;
  }

  function salesByPeriod(data, from, to, by, opts) {
    by = by || "day";
    var st = settingsOf(data);
    var L = buildLedger(data, to, (opts || {}).branch);
    var m = {};
    L.events.forEach(function (e) {
      if (e.kind !== "sale" || !inRange(e.date, from, to)) return;
      var k = periodKey(e.date, by);
      var r = m[k] = m[k] || { period: k, sales: {}, revenue: 0, cost: 0, units: 0 };
      r.sales[e.ref] = 1;
      r.revenue += splitVat(e.qty * e.price - e.discount, st).net;
      r.cost += e.value;
      r.units += e.qty;
    });
    var rows = Object.keys(m).sort().map(function (k) {
      var r = m[k];
      var n = Object.keys(r.sales).length;
      return { period: k, transactions: n, units: r.units, revenue: r2(r.revenue), cost: r2(r.cost), profit: r2(r.revenue - r.cost), avgSale: n ? r2(r.revenue / n) : 0 };
    });
    return { period: { from: from, to: to }, by: by, rows: rows };
  }

  /* ---------- Export ---------- */
  function csvCell(v) {
    if (v == null) return "";
    var s = String(v);
    // Stop spreadsheet formula injection from product names or notes.
    if (/^[=+\-@\t\r]/.test(s) && isNaN(Number(s))) s = "'" + s;
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  /* columns: [[header, key or function(row)]] */
  function toCSV(rows, columns) {
    var head = columns.map(function (c) { return csvCell(c[0]); }).join(",");
    var body = rows.map(function (r) {
      return columns.map(function (c) { return csvCell(typeof c[1] === "function" ? c[1](r) : r[c[1]]); }).join(",");
    });
    return [head].concat(body).join("\r\n") + "\r\n";
  }

  /* Profit and loss laid out as a two-column statement for the accountant. */
  function pnlRows(p) {
    var rows = [
      ["Gross sales (before discounts)", p.grossSales],
      ["Less discounts", -p.discounts]
    ];
    if (p.vat) rows.push(["Less VAT collected", -p.vat]);
    rows.push(["Net sales (revenue)", p.revenue]);
    rows.push(["Cost of goods sold", -p.cogs]);
    rows.push(["Gross profit", p.grossProfit]);
    if (p.stockLosses) rows.push(["Stock losses and write-offs", -p.stockLosses]);
    if (p.stockGains) rows.push(["Stock count gains", p.stockGains]);
    p.expenses.forEach(function (x) { rows.push(["Expense: " + x.category, -x.amount]); });
    rows.push(["Total expenses", -p.totalExpenses]);
    rows.push(["Net profit", p.netProfit]);
    return rows.map(function (r) { return { line: r[0], amount: r2(r[1]) }; });
  }

  /* One row per sale line, for the accountant to reconcile against M-Pesa and bank. */
  function salesJournal(data, from, to, opts) {
    var st = settingsOf(data);
    var L = buildLedger(data, to, (opts || {}).branch);
    return L.events.filter(function (e) { return e.kind === "sale" && inRange(e.date, from, to); }).map(function (e) {
      var v = splitVat(e.qty * e.price - e.discount, st);
      var p = L.products[e.code] || {};
      return { date: e.date, branch: e.branch || "", receipt: e.ref, code: e.code, name: p.name || "", qty: e.qty, price: e.price, discount: e.discount, net: r2(v.net), vat: r2(v.vat), total: r2(v.net + v.vat), cost: r2(e.value), payment: e.payment };
    });
  }

  var api = {
    buildLedger: buildLedger, profitAndLoss: profitAndLoss, stockValuation: stockValuation,
    reorderList: reorderList, salesByProduct: salesByProduct, salesByPeriod: salesByPeriod,
    salesJournal: salesJournal, pnlRows: pnlRows, toCSV: toCSV, addDays: addDays
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.PGFReports = api;
})(this);
