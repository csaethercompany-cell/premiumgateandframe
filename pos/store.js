/* PGF POS data store.
 * All data lives in this browser's localStorage under one key, as one JSON object.
 * Stock on hand is never stored: it is derived from the movements below.
 *
 * Shape (shared with reports.js):
 * {
 *   version: 1,
 *   settings: { branches: ["Kamakis","Kariobangi"], currentBranch, allowNegativeStock },
 *   seq: { sale, po, grn, adj },                       // id counters
 *   suppliers: [{ name, phone, note }],
 *   products: [{ code, name, variant, category, unit, cost, price, reorderLevel, reorderQty, supplier, img, active }],
 *   purchaseOrders: [{ id, date, supplier, branch, status: "open|partial|received|cancelled",
 *                      items: [{ code, qty, unitCost, received }], note }],
 *   purchases: [{ id, date, poId, supplier, branch, items: [{ code, qty, unitCost }] }],   // goods received
 *   sales: [{ id, date, branch, items: [{ code, qty, price, discount, cost }], payment: "cash|mpesa|card|credit",
 *             customer, total, voided }],
 *   adjustments: [{ id, date, branch, code, qty, reason }],   // qty is + or -
 *   expenses: [{ date, category, amount, note }],
 *   openingStock: [{ code, qty, unitCost, date, branch }]
 * }
 * products[].cost is the weighted average unit cost, updated on every goods receipt.
 */
(function () {
  var KEY = "pgf-pos-v1";

  function empty() {
    return {
      version: 1,
      settings: { branches: ["Kamakis", "Kariobangi"], currentBranch: "Kamakis", allowNegativeStock: false },
      seq: { sale: 0, po: 0, grn: 0, adj: 0 },
      suppliers: [], products: [], purchaseOrders: [], purchases: [], sales: [],
      adjustments: [], expenses: [], openingStock: []
    };
  }

  function seedFromCatalogue(data) {
    (window.PGF_CATALOGUE || []).forEach(function (c) {
      data.products.push({
        code: c.code, name: c.name, variant: c.variant, category: c.category, unit: "pcs",
        cost: 0, price: 0, reorderLevel: 0, reorderQty: 0, supplier: "", img: c.img, active: true
      });
    });
    return data;
  }

  function load() {
    var raw = localStorage.getItem(KEY);
    if (!raw) return seedFromCatalogue(empty());
    var d = JSON.parse(raw), base = empty();
    Object.keys(base).forEach(function (k) { if (d[k] === undefined) d[k] = base[k]; });
    Object.keys(base.settings).forEach(function (k) { if (d.settings[k] === undefined) d.settings[k] = base.settings[k]; });
    Object.keys(base.seq).forEach(function (k) { if (d.seq[k] === undefined) d.seq[k] = 0; });
    return d;
  }

  function save(data) { localStorage.setItem(KEY, JSON.stringify(data)); }

  function nextId(data, kind, prefix) {
    data.seq[kind] = (data.seq[kind] || 0) + 1;
    return prefix + "-" + String(data.seq[kind]).padStart(6, "0");
  }

  function inBranch(rec, branch) { return !branch || rec.branch === branch; }

  /* Stock on hand for one product. branch omitted = all branches. */
  function stockOnHand(data, code, branch) {
    var q = 0;
    data.openingStock.forEach(function (o) { if (o.code === code && inBranch(o, branch)) q += +o.qty; });
    data.purchases.forEach(function (p) {
      if (!inBranch(p, branch)) return;
      p.items.forEach(function (i) { if (i.code === code) q += +i.qty; });
    });
    data.sales.forEach(function (s) {
      if (s.voided || !inBranch(s, branch)) return;
      s.items.forEach(function (i) { if (i.code === code) q -= +i.qty; });
    });
    data.adjustments.forEach(function (a) { if (a.code === code && inBranch(a, branch)) q += +a.qty; });
    return q;
  }

  /* Map of code -> { branchName: qty, ..., total } in one pass (for big tables). */
  function stockTable(data) {
    var t = {};
    function add(code, branch, qty) {
      var r = t[code] || (t[code] = { total: 0 });
      r[branch] = (r[branch] || 0) + qty; r.total += qty;
    }
    data.openingStock.forEach(function (o) { add(o.code, o.branch, +o.qty); });
    data.purchases.forEach(function (p) { p.items.forEach(function (i) { add(i.code, p.branch, +i.qty); }); });
    data.sales.forEach(function (s) { if (!s.voided) s.items.forEach(function (i) { add(i.code, s.branch, -i.qty); }); });
    data.adjustments.forEach(function (a) { add(a.code, a.branch, +a.qty); });
    return t;
  }

  /* Weighted average cost after receiving qty at unitCost (cost is shared across branches). */
  function newAverageCost(onHandAll, oldCost, qty, unitCost) {
    if (onHandAll <= 0 || !(oldCost > 0)) return unitCost;
    return (onHandAll * oldCost + qty * unitCost) / (onHandAll + qty);
  }

  window.PGFStore = {
    KEY: KEY, empty: empty, load: load, save: save, nextId: nextId,
    stockOnHand: stockOnHand, stockTable: stockTable, newAverageCost: newAverageCost,
    seedFromCatalogue: seedFromCatalogue
  };
})();
