/*
 * Made-up demo data for trying the reports before real sales are recorded.
 * Codes are real catalogue codes; every price, cost and quantity is invented.
 * It is only ever held in memory, never saved over real POS data.
 */
(function (root) {
  "use strict";
  function rng(seed) { return function () { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; }; }

  function make(today) {
    var rand = rng(42);
    var pick = function (a) { return a[Math.floor(rand() * a.length)]; };
    var products = [
      ["PGF-0003", "V Groove Gate Roller", "50mm", "Gate hardware", 180, 300, 10, 40, "Nairobi Steel Imports"],
      ["PGF-0006", "V Groove Gate Roller", "80mm", "Gate hardware", 320, 520, 8, 30, "Nairobi Steel Imports"],
      ["PGF-0009", "Gate Guider", "40x60 Complete", "Gate hardware", 450, 750, 6, 20, "Nairobi Steel Imports"],
      ["PGF-0019", "Caster Wheel with Brake", "4 inch", "Gate hardware", 380, 600, 5, 0, "Nairobi Steel Imports"],
      ["PGF-0030", "Traditional Bush", "1 inch", "Bushes and hinges", 60, 110, 30, 100, "Kariobangi Fabricators"],
      ["PGF-0083", "Imported Bush", "1 inch", "Bushes and hinges", 90, 160, 20, 0, "Nairobi Steel Imports"],
      ["PGF-0065", "Cutting Disc Winone", "9 inch", "Discs and welding", 95, 150, 50, 200, "Winone Distributors"],
      ["PGF-0067", "Cutting Disc Winone", "4.5 inch", "Discs and welding", 35, 60, 80, 300, "Winone Distributors"],
      ["PGF-0094", "Hero Welding Rods", "3.2mm pack", "Discs and welding", 520, 750, 15, 40, "Hero Kenya"],
      ["PGF-0038", "Curtain Rod", "Antique Gold", "Curtain fittings", 650, 1000, 8, 20, "Curtain World"],
      ["PGF-0013", "Trophy Head", "Gold", "Curtain fittings", 120, 220, 20, 0, "Curtain World"],
      ["PGF-0074", "Anchor Bolt", "M8 x 80mm", "Fixings", 25, 45, 100, 400, "Bolt Centre"],
      ["PGF-0044", "Nut", "M12", "Fixings", 5, 10, 200, 1000, "Bolt Centre"]
    ].map(function (r) {
      return { code: r[0], name: r[1], variant: r[2], category: r[3], cost: r[4], price: r[5], reorderLevel: r[6], reorderQty: r[7], supplier: r[8], unit: "pc", active: true };
    });
    var branches = ["Kamakis", "Kariobangi"];
    var start = new Date(today + "T00:00:00Z"); start.setUTCDate(start.getUTCDate() - 75);
    var iso = function (d) { return d.toISOString().slice(0, 10); };
    var openDate = iso(start);
    var openingStock = [], purchases = [], sales = [], adjustments = [], expenses = [];
    branches.forEach(function (b) {
      products.forEach(function (p) {
        openingStock.push({ code: p.code, qty: Math.round(p.reorderLevel * (1.5 + rand() * 2)), unitCost: p.cost, date: openDate, branch: b });
      });
    });
    var sid = 1, pid = 1, n = 0;
    var onHand = {};
    openingStock.forEach(function (o) { onHand[o.branch + o.code] = o.qty; });
    for (var t = new Date(start); iso(t) <= today; t.setUTCDate(t.getUTCDate() + 1)) {
      var d = iso(t);
      if (d.slice(8) === "01") {
        branches.forEach(function (b) { expenses.push({ date: d, branch: b, category: "Rent", amount: b === "Kamakis" ? 15000 : 10000 }); });
        expenses.push({ date: d, category: "Salaries", amount: 30000 });
      }
      if (t.getUTCDay() === 0) continue; // closed Sundays
      n++;
      branches.forEach(function (b, bi) {
        var count = 3 + Math.floor(rand() * (bi ? 5 : 8));
        for (var i = 0; i < count; i++) {
          var items = [], lines = 1 + Math.floor(rand() * 3);
          for (var j = 0; j < lines; j++) {
            var p = pick(products);
            var have = onHand[b + p.code];
            if (have <= 0) continue;
            var qty = Math.min(have, p.price < 100 ? 2 + Math.floor(rand() * 15) : 1 + Math.floor(rand() * 2));
            onHand[b + p.code] -= qty;
            items.push({ code: p.code, qty: qty, price: p.price, discount: rand() < 0.1 ? Math.round(qty * p.price * 0.05) : 0 });
          }
          if (!items.length) continue;
          var hh = String(8 + Math.floor(rand() * 10)).padStart(2, "0"), mm = String(Math.floor(rand() * 60)).padStart(2, "0");
          sales.push({ id: "S-" + String(sid++).padStart(6, "0"), date: d + "T" + hh + ":" + mm, branch: b, payment: pick(["cash", "mpesa", "mpesa", "mpesa", "credit"]), items: items, voided: rand() < 0.01 });
        }
        // Restock some of what ran low, so a few items are still low at the end.
        var low = products.filter(function (p) { return onHand[b + p.code] <= p.reorderLevel; });
        if (low.length && rand() < 0.25) {
          var sup = low[0].supplier;
          var items2 = low.filter(function (p) { return p.supplier === sup; }).map(function (p) {
            var q = Math.max(p.reorderQty, p.reorderLevel * 3);
            onHand[b + p.code] += q;
            return { code: p.code, qty: q, unitCost: Math.round(p.cost * (1 + rand() * 0.12)) };
          });
          purchases.push({ id: "GRN-" + pid, poId: "PO-" + pid++, date: d, supplier: sup, branch: b, items: items2 });
        }
      });
      if (rand() < 0.04) {
        var ab = pick(branches), ap = pick(products), aq = Math.min(onHand[ab + ap.code], 1 + Math.floor(rand() * 3));
        if (aq > 0) { onHand[ab + ap.code] -= aq; adjustments.push({ id: "ADJ-" + n, date: d, branch: ab, code: ap.code, qty: -aq, reason: pick(["damaged", "count difference", "sample given"]) }); }
      }
      if (rand() < 0.15) expenses.push({ date: d, branch: pick(branches), category: pick(["Transport", "Electricity", "M-Pesa charges", "Airtime"]), amount: 200 + Math.round(rand() * 2500) });
    }
    return {
      sample: true,
      settings: { currency: "KES", vatRate: 0.16, pricesIncludeVat: true, vatRegistered: false, branches: branches },
      products: products, openingStock: openingStock, purchases: purchases, sales: sales, adjustments: adjustments, expenses: expenses
    };
  }
  var api = { make: make };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.PGFSample = api;
})(this);
