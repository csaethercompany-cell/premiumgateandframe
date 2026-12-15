/* PGF POS app: sell, stock, products, purchase orders, data backup. Plain JS, no build step. */
(function () {
  var S = window.PGFStore;
  var data = S.load();
  S.save(data);

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  var view = $("#view");
  var state = { tab: "sell", cart: [], payment: "cash", customer: "", sellQ: "", prodQ: "", stockQ: "", lowOnly: false };

  /* ---------- helpers ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function money(n) { return "KSh " + (Math.round((+n || 0) * 100) / 100).toLocaleString("en-KE", { minimumFractionDigits: 0, maximumFractionDigits: 2 }); }
  function num(v) { var n = parseFloat(v); return isNaN(n) ? 0 : n; }
  function today() { return new Date().toISOString(); }
  function day(iso) { return (iso || "").slice(0, 10); }
  function branch() { return data.settings.currentBranch; }
  function product(code) { return data.products.find(function (p) { return p.code === code; }); }
  function persist() {
    // The reports page writes data.expenses into the same key, maybe from another tab: keep its latest copy.
    try { var cur = JSON.parse(localStorage.getItem(S.KEY) || "null"); if (cur && Array.isArray(cur.expenses)) data.expenses = cur.expenses; } catch (e) {}
    S.save(data);
  }
  function toast(msg) { var t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(function () { t.hidden = true; }, 2600); }
  function match(p, q) { q = q.trim().toLowerCase(); if (!q) return true; return (p.name + " " + p.code + " " + p.category + " " + (p.supplier || "")).toLowerCase().indexOf(q) >= 0; }
  function openModal(html) { $("#sheet").innerHTML = html; $("#modal").hidden = false; }
  function closeModal() { $("#modal").hidden = true; $("#sheet").innerHTML = ""; }
  $("#modal").addEventListener("click", function (e) { if (e.target.id === "modal") closeModal(); });
  function stockPill(qty, p) {
    if (qty <= 0) return '<span class="pill out">' + qty + '</span>';
    if (p.reorderLevel > 0 && qty <= p.reorderLevel) return '<span class="pill low">' + qty + '</span>';
    return '<span class="pill ok">' + qty + '</span>';
  }

  /* ---------- header ---------- */
  function renderBranches() {
    $("#branch").innerHTML = data.settings.branches.map(function (b) { return "<option" + (b === branch() ? " selected" : "") + ">" + esc(b) + "</option>"; }).join("");
  }
  $("#branch").addEventListener("change", function (e) { data.settings.currentBranch = e.target.value; persist(); render(); });
  $("#tabs").addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (!b) return;
    state.tab = b.dataset.tab; $$("#tabs button").forEach(function (x) { x.classList.toggle("on", x === b); }); render();
  });

  function render() {
    renderBranches();
    ({ sell: renderSell, stock: renderStock, products: renderProducts, purchases: renderPurchases, settings: renderSettings })[state.tab]();
  }

  /* ================= SELL ================= */
  function cartTotal() { return state.cart.reduce(function (t, l) { return t + l.qty * l.price - l.discount; }, 0); }

  function renderSell() {
    var st = S.stockTable(data), b = branch();
    var list = data.products.filter(function (p) { return p.active && match(p, state.sellQ); }).slice(0, 120);
    view.innerHTML =
      '<div class="sell"><div>' +
      '<div class="row"><input id="sq" class="grow" placeholder="Search product, code or category" value="' + esc(state.sellQ) + '" autofocus></div>' +
      '<div class="grid">' + list.map(function (p) {
        var q = (st[p.code] || {})[b] || 0;
        return '<button class="tile' + (q <= 0 ? " dim" : "") + '" data-add="' + esc(p.code) + '">' +
          '<img src="' + esc(p.img || "") + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' +
          '<span class="nm">' + esc(p.name) + '</span>' +
          '<span class="pr">' + (p.price > 0 ? money(p.price) : '<span class="warn">No price</span>') + '</span>' +
          '<span class="code">' + esc(p.code) + ' · in stock ' + q + '</span></button>';
      }).join("") + '</div></div>' +
      '<div class="cart card"><h2>Sale · ' + esc(b) + '</h2>' + cartHtml(st) + '</div></div>' +
      recentSalesHtml();
    var sq = $("#sq");
    sq.addEventListener("input", function () { state.sellQ = sq.value; var pos = sq.selectionStart; renderSell(); var n = $("#sq"); n.focus(); n.setSelectionRange(pos, pos); });
    sq.addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      var exact = data.products.find(function (p) { return p.active && p.code.toLowerCase() === sq.value.trim().toLowerCase(); });
      if (exact) { addToCart(exact.code); state.sellQ = ""; renderSell(); }
    });
    $$("[data-add]").forEach(function (el) { el.addEventListener("click", function () { addToCart(el.dataset.add); renderSell(); }); });
    bindCart();
    $$("[data-void]").forEach(function (el) { el.addEventListener("click", function () { voidSale(el.dataset.void); }); });
    $$("[data-receipt]").forEach(function (el) { el.addEventListener("click", function () { showReceipt(el.dataset.receipt); }); });
  }

  function addToCart(code) {
    var p = product(code); if (!p) return;
    var l = state.cart.find(function (x) { return x.code === code; });
    if (l) l.qty += 1; else state.cart.push({ code: code, qty: 1, price: p.price, discount: 0 });
  }

  function cartHtml(st) {
    if (!state.cart.length) return '<p class="muted">Tap a product to add it.</p>';
    var b = branch();
    var rows = state.cart.map(function (l, i) {
      var p = product(l.code), have = (st[l.code] || {})[b] || 0;
      return '<tr><td><div>' + esc(p.name) + '</div><div class="code">' + esc(l.code) + (l.qty > have ? ' · <span class="bad">only ' + have + ' in stock</span>' : '') + '</div></td>' +
        '<td><input type="number" min="1" step="1" data-ci="' + i + '" data-f="qty" value="' + l.qty + '"></td>' +
        '<td><input type="number" min="0" step="1" data-ci="' + i + '" data-f="price" value="' + l.price + '" title="Unit price"></td>' +
        '<td class="n">' + money(l.qty * l.price - l.discount) + '</td>' +
        '<td><button class="link" data-rm="' + i + '">×</button></td></tr>';
    }).join("");
    var short = state.cart.some(function (l) { return l.qty > ((st[l.code] || {})[b] || 0); });
    var noPrice = state.cart.some(function (l) { return !(l.price > 0); });
    var blocked = (short && !data.settings.allowNegativeStock) || noPrice;
    return '<table><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th class="n">Total</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="row" style="margin-top:8px"><label class="muted">Discount on sale</label><input type="number" min="0" id="disc" value="' + (state.saleDiscount || 0) + '"></div>' +
      '<div class="totals">' + money(cartTotal() - (state.saleDiscount || 0)) + '</div>' +
      '<div class="pay">' + ["cash", "mpesa", "card", "credit"].map(function (m) { return '<button data-pay="' + m + '" class="' + (state.payment === m ? "on" : "") + '">' + { cash: "Cash", mpesa: "M-Pesa", card: "Card", credit: "Credit" }[m] + '</button>'; }).join("") + '</div>' +
      '<input id="cust" style="width:100%;margin-bottom:8px" placeholder="Customer name or phone (needed for credit)" value="' + esc(state.customer) + '">' +
      (short && !data.settings.allowNegativeStock ? '<p class="bad">Not enough stock in ' + esc(b) + ' for one or more items. Receive the goods first, or allow selling below zero under Data.</p>' : '') +
      (noPrice ? '<p class="bad">Set a price for every item before selling.</p>' : '') +
      '<button class="btn big" id="checkout"' + (blocked ? " disabled" : "") + '>Complete sale</button>' +
      '<div style="margin-top:8px;text-align:right"><button class="link" id="clear">Clear sale</button></div>';
  }

  function bindCart() {
    $$("[data-ci]").forEach(function (el) {
      el.addEventListener("change", function () {
        var l = state.cart[+el.dataset.ci]; l[el.dataset.f] = Math.max(el.dataset.f === "qty" ? 1 : 0, num(el.value)); renderSell();
      });
    });
    $$("[data-rm]").forEach(function (el) { el.addEventListener("click", function () { state.cart.splice(+el.dataset.rm, 1); renderSell(); }); });
    $$("[data-pay]").forEach(function (el) { el.addEventListener("click", function () { state.payment = el.dataset.pay; renderSell(); }); });
    var d = $("#disc"); if (d) d.addEventListener("change", function () { state.saleDiscount = Math.max(0, num(d.value)); renderSell(); });
    var c = $("#cust"); if (c) c.addEventListener("input", function () { state.customer = c.value; });
    var co = $("#checkout"); if (co) co.addEventListener("click", checkout);
    var cl = $("#clear"); if (cl) cl.addEventListener("click", function () { state.cart = []; state.saleDiscount = 0; state.customer = ""; renderSell(); });
  }

  function checkout() {
    if (state.payment === "credit" && !state.customer.trim()) { toast("Add the customer's name for a credit sale"); return; }
    // Spread the sale-level discount over lines in proportion to their value, so per-line figures add up.
    var gross = state.cart.reduce(function (t, l) { return t + l.qty * l.price - l.discount; }, 0);
    var saleDisc = Math.min(state.saleDiscount || 0, gross), left = saleDisc;
    var items = state.cart.map(function (l, i) {
      var lineVal = l.qty * l.price - l.discount;
      var share = i === state.cart.length - 1 ? left : Math.round(saleDisc * (gross ? lineVal / gross : 0) * 100) / 100;
      left -= share;
      return { code: l.code, qty: l.qty, price: l.price, discount: Math.round((l.discount + share) * 100) / 100, cost: product(l.code).cost || 0 };
    });
    var sale = {
      id: S.nextId(data, "sale", "S"), date: today(), branch: branch(), items: items, payment: state.payment,
      customer: state.customer.trim(), total: Math.round((gross - saleDisc) * 100) / 100, voided: false
    };
    data.sales.push(sale); persist();
    state.cart = []; state.saleDiscount = 0; state.customer = ""; state.payment = "cash";
    renderSell(); showReceipt(sale.id);
  }

  function recentSalesHtml() {
    var b = branch(), d = day(today());
    var list = data.sales.filter(function (s) { return s.branch === b && day(s.date) === d; }).slice().reverse();
    var tot = list.filter(function (s) { return !s.voided; }).reduce(function (t, s) { return t + s.total; }, 0);
    var byPay = {};
    list.forEach(function (s) { if (!s.voided) byPay[s.payment] = (byPay[s.payment] || 0) + s.total; });
    return '<h3>Today at ' + esc(b) + ': ' + money(tot) + ' <span class="muted" style="font-weight:400">' +
      Object.keys(byPay).map(function (k) { return k + " " + money(byPay[k]); }).join(" · ") + '</span></h3>' +
      (list.length ? '<table><thead><tr><th>Sale</th><th>Time</th><th>Items</th><th>Payment</th><th>Customer</th><th class="n">Total</th><th></th></tr></thead><tbody>' +
        list.map(function (s) {
          return '<tr' + (s.voided ? ' class="muted"' : '') + '><td class="code">' + s.id + '</td><td>' + new Date(s.date).toLocaleTimeString("en-KE", { hour: "2-digit", minute: "2-digit" }) + '</td>' +
            '<td>' + s.items.map(function (i) { return i.qty + " × " + esc((product(i.code) || {}).name || i.code); }).join(", ") + '</td>' +
            '<td>' + s.payment + '</td><td>' + esc(s.customer) + '</td><td class="n">' + (s.voided ? "<s>" + money(s.total) + "</s> void" : money(s.total)) + '</td>' +
            '<td><button class="link" data-receipt="' + s.id + '">Receipt</button>' + (s.voided ? '' : ' · <button class="link" data-void="' + s.id + '">Void</button>') + '</td></tr>';
        }).join("") + '</tbody></table>' : '<p class="muted">No sales yet today.</p>');
  }

  function voidSale(id) {
    var s = data.sales.find(function (x) { return x.id === id; });
    openModal('<h2>Void sale ' + id + '?</h2><p>The items go back into stock at ' + esc(s.branch) + '. The sale stays in the records, marked void.</p>' +
      '<input id="vr" style="width:100%" placeholder="Reason (required)"><div class="actions"><button class="btn ghost" id="vc">Cancel</button><button class="btn danger" id="vo">Void sale</button></div>');
    $("#vc").onclick = closeModal;
    $("#vo").onclick = function () {
      var r = $("#vr").value.trim(); if (!r) { toast("Give a reason"); return; }
      s.voided = true; s.voidReason = r; s.voidedAt = today(); persist(); closeModal(); render(); toast("Sale " + id + " voided");
    };
  }

  function showReceipt(id) {
    var s = data.sales.find(function (x) { return x.id === id; });
    openModal('<div class="receipt"><div style="text-align:center"><b>PREMIUM GATE &amp; FRAME</b><br>' + esc(s.branch) + '<br>' + new Date(s.date).toLocaleString("en-KE") + '<br>Receipt ' + s.id + (s.voided ? '<br><b>VOID</b>' : '') + '</div><hr>' +
      '<table>' + s.items.map(function (i) {
        var p = product(i.code) || {};
        return '<tr><td colspan="2">' + esc(p.name || i.code) + '</td></tr><tr><td>' + i.qty + ' × ' + money(i.price) + (i.discount ? ' − ' + money(i.discount) : '') + '</td><td style="text-align:right">' + money(i.qty * i.price - i.discount) + '</td></tr>';
      }).join("") + '</table><hr><table><tr><td><b>TOTAL</b></td><td style="text-align:right"><b>' + money(s.total) + '</b></td></tr><tr><td>Paid by</td><td style="text-align:right">' + s.payment + '</td></tr>' +
      (s.customer ? '<tr><td>Customer</td><td style="text-align:right">' + esc(s.customer) + '</td></tr>' : '') + '</table><hr><div style="text-align:center">Thank you</div></div>' +
      '<div class="actions"><button class="btn ghost" id="rc">Close</button><button class="btn" id="rp">Print</button></div>');
    $("#rc").onclick = closeModal; $("#rp").onclick = function () { window.print(); };
  }

  /* ================= STOCK ================= */
  function renderStock() {
    var st = S.stockTable(data), brs = data.settings.branches;
    var list = data.products.filter(function (p) { return p.active && match(p, state.stockQ); });
    if (state.lowOnly) list = list.filter(function (p) { var q = (st[p.code] || {}).total || 0; return q <= 0 || (p.reorderLevel > 0 && q <= p.reorderLevel); });
    var value = 0;
    data.products.forEach(function (p) { value += Math.max(0, (st[p.code] || {}).total || 0) * (p.cost || 0); });
    view.innerHTML = '<h2>Stock on hand</h2>' +
      '<div class="row"><input id="stq" class="grow" placeholder="Search" value="' + esc(state.stockQ) + '">' +
      '<label><input type="checkbox" id="low"' + (state.lowOnly ? " checked" : "") + '> Only low or out of stock</label>' +
      '<button class="btn ghost" id="opening">Enter opening stock</button><button class="btn ghost" id="csv">Download CSV</button>' +
      '<span class="muted">Stock value at average cost: <b>' + money(value) + '</b></span></div><br>' +
      '<table><thead><tr><th>Code</th><th>Product</th>' + brs.map(function (b) { return '<th class="n">' + esc(b) + '</th>'; }).join("") +
      '<th class="n">Total</th><th class="n">Reorder at</th><th class="n">Avg cost</th><th class="n">Value</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        var r = st[p.code] || {}, t = r.total || 0;
        return '<tr><td class="code">' + esc(p.code) + '</td><td>' + esc(p.name) + '</td>' + brs.map(function (b) { return '<td class="n">' + (r[b] || 0) + '</td>'; }).join("") +
          '<td class="n">' + stockPill(t, p) + '</td><td class="n">' + (p.reorderLevel || "") + '</td><td class="n">' + (p.cost ? money(p.cost) : '<span class="muted">–</span>') + '</td>' +
          '<td class="n">' + money(Math.max(0, t) * (p.cost || 0)) + '</td><td><button class="link" data-adj="' + esc(p.code) + '">Adjust</button> · <button class="link" data-hist="' + esc(p.code) + '">History</button></td></tr>';
      }).join("") + '</tbody></table>';
    var q = $("#stq");
    q.addEventListener("input", function () { state.stockQ = q.value; var pos = q.selectionStart; renderStock(); var n = $("#stq"); n.focus(); n.setSelectionRange(pos, pos); });
    $("#low").addEventListener("change", function (e) { state.lowOnly = e.target.checked; renderStock(); });
    $("#opening").addEventListener("click", openingStockForm);
    $("#csv").addEventListener("click", function () { stockCsv(st); });
    $$("[data-adj]").forEach(function (el) { el.addEventListener("click", function () { adjustForm(el.dataset.adj); }); });
    $$("[data-hist]").forEach(function (el) { el.addEventListener("click", function () { historyView(el.dataset.hist); }); });
  }

  function adjustForm(code) {
    var p = product(code), have = S.stockOnHand(data, code, branch());
    openModal('<h2>Adjust stock</h2><p>' + esc(p.name) + ' <span class="code">' + esc(code) + '</span><br>System count at <b>' + esc(branch()) + '</b>: ' + have + '</p>' +
      '<div class="form"><label>Counted quantity</label><input type="number" id="cnt" value="' + have + '">' +
      '<label>Reason</label><select id="why"><option>Stock count</option><option>Damaged</option><option>Lost or stolen</option><option>Used in workshop</option><option>Returned by customer</option><option>Returned to supplier</option><option>Transfer in</option><option>Transfer out</option><option>Other</option></select>' +
      '<label>Note</label><input id="nt"></div>' +
      '<div class="actions"><button class="btn ghost" id="ac">Cancel</button><button class="btn" id="ao">Save</button></div>');
    $("#ac").onclick = closeModal;
    $("#ao").onclick = function () {
      var diff = num($("#cnt").value) - have;
      if (!diff) { closeModal(); return; }
      data.adjustments.push({ id: S.nextId(data, "adj", "ADJ"), date: today(), branch: branch(), code: code, qty: diff, reason: $("#why").value + ($("#nt").value.trim() ? ": " + $("#nt").value.trim() : "") });
      persist(); closeModal(); render(); toast("Stock adjusted by " + (diff > 0 ? "+" : "") + diff);
    };
  }

  function openingStockForm() {
    var b = branch(), done = {};
    data.openingStock.forEach(function (o) { if (o.branch === b) done[o.code] = true; });
    var list = data.products.filter(function (p) { return p.active && !done[p.code]; });
    openModal('<h2>Opening stock at ' + esc(b) + '</h2><p class="muted">Enter what is on the shelf today and what each unit cost you. Leave a row blank to skip it. Products that already have opening stock here are not listed; use Adjust for those.</p>' +
      '<input id="oq" placeholder="Filter" style="width:100%;margin-bottom:8px"><div style="max-height:55vh;overflow:auto"><table><thead><tr><th>Product</th><th>Qty</th><th>Unit cost</th></tr></thead><tbody>' +
      list.map(function (p) { return '<tr data-row="' + esc(p.code) + '" data-s="' + esc((p.name + " " + p.code).toLowerCase()) + '"><td>' + esc(p.name) + ' <span class="code">' + esc(p.code) + '</span></td><td><input type="number" min="0" data-oq></td><td><input type="number" min="0" data-oc value="' + (p.cost || "") + '"></td></tr>'; }).join("") +
      '</tbody></table></div><div class="actions"><button class="btn ghost" id="oc">Cancel</button><button class="btn" id="oo">Save opening stock</button></div>');
    $("#oq").addEventListener("input", function (e) { var q = e.target.value.toLowerCase(); $$("[data-row]").forEach(function (r) { r.hidden = r.dataset.s.indexOf(q) < 0; }); });
    $("#oc").onclick = closeModal;
    $("#oo").onclick = function () {
      var n = 0;
      $$("[data-row]").forEach(function (r) {
        var q = num($("[data-oq]", r).value), c = num($("[data-oc]", r).value);
        if (q <= 0) return;
        var p = product(r.dataset.row), all = S.stockOnHand(data, p.code);
        if (c > 0) p.cost = Math.round(S.newAverageCost(all, p.cost, q, c) * 100) / 100;
        data.openingStock.push({ code: p.code, qty: q, unitCost: c, date: today(), branch: b }); n++;
      });
      persist(); closeModal(); render(); toast("Opening stock saved for " + n + " products");
    };
  }

  function historyView(code) {
    var p = product(code), rows = [];
    data.openingStock.forEach(function (o) { if (o.code === code) rows.push([o.date, o.branch, "Opening stock", +o.qty]); });
    data.purchases.forEach(function (g) { g.items.forEach(function (i) { if (i.code === code) rows.push([g.date, g.branch, "Received " + g.id + (g.poId ? " (" + g.poId + ")" : "") + " from " + g.supplier, +i.qty]); }); });
    data.sales.forEach(function (s) { if (!s.voided) s.items.forEach(function (i) { if (i.code === code) rows.push([s.date, s.branch, "Sale " + s.id, -i.qty]); }); });
    data.adjustments.forEach(function (a) { if (a.code === code) rows.push([a.date, a.branch, "Adjustment: " + a.reason, +a.qty]); });
    rows.sort(function (a, b) { return a[0] < b[0] ? 1 : -1; });
    openModal('<h2>' + esc(p.name) + '</h2><p class="code">' + esc(code) + '</p><table><thead><tr><th>Date</th><th>Branch</th><th>What</th><th class="n">Qty</th></tr></thead><tbody>' +
      (rows.map(function (r) { return '<tr><td>' + new Date(r[0]).toLocaleString("en-KE") + '</td><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td><td class="n">' + (r[3] > 0 ? "+" : "") + r[3] + '</td></tr>'; }).join("") || '<tr><td colspan="4" class="muted">No movements yet</td></tr>') +
      '</tbody></table><div class="actions"><button class="btn" id="hc">Close</button></div>');
    $("#hc").onclick = closeModal;
  }

  function download(name, text, type) {
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: type })); a.download = name; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function csvCell(v) { v = String(v == null ? "" : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function stockCsv(st) {
    var brs = data.settings.branches;
    var lines = [["Code", "Product", "Category"].concat(brs, ["Total", "Reorder level", "Avg cost", "Value"]).map(csvCell).join(",")];
    data.products.forEach(function (p) {
      var r = st[p.code] || {}, t = r.total || 0;
      lines.push([p.code, p.name, p.category].concat(brs.map(function (b) { return r[b] || 0; }), [t, p.reorderLevel, p.cost, Math.max(0, t) * (p.cost || 0)]).map(csvCell).join(","));
    });
    download("pgf-stock-" + day(today()) + ".csv", lines.join("\n"), "text/csv");
  }

  /* ================= PRODUCTS ================= */
  function renderProducts() {
    var list = data.products.filter(function (p) { return match(p, state.prodQ); });
    var noPrice = data.products.filter(function (p) { return p.active && !(p.price > 0); }).length;
    view.innerHTML = '<h2>Products</h2><div class="row"><input id="pq" class="grow" placeholder="Search" value="' + esc(state.prodQ) + '"><button class="btn" id="newp">New product</button></div>' +
      (noPrice ? '<p class="warn">' + noPrice + ' products have no selling price yet. Click Edit to set cost, price, supplier and reorder level.</p>' : '') +
      '<table><thead><tr><th>Code</th><th>Product</th><th>Category</th><th>Supplier</th><th>Unit</th><th class="n">Avg cost</th><th class="n">Price</th><th class="n">Margin</th><th class="n">Reorder at</th><th></th></tr></thead><tbody>' +
      list.map(function (p) {
        var m = p.price > 0 && p.cost > 0 ? Math.round((p.price - p.cost) / p.price * 100) + "%" : "";
        return '<tr' + (p.active ? '' : ' class="muted"') + '><td class="code">' + esc(p.code) + '</td><td>' + esc(p.name) + (p.active ? '' : ' (hidden)') + '</td><td>' + esc(p.category) + '</td><td>' + esc(p.supplier) + '</td><td>' + esc(p.unit) + '</td>' +
          '<td class="n">' + (p.cost ? money(p.cost) : '') + '</td><td class="n">' + (p.price ? money(p.price) : '<span class="warn">–</span>') + '</td><td class="n">' + m + '</td><td class="n">' + (p.reorderLevel || '') + '</td>' +
          '<td><button class="link" data-edit="' + esc(p.code) + '">Edit</button></td></tr>';
      }).join("") + '</tbody></table>';
    var q = $("#pq");
    q.addEventListener("input", function () { state.prodQ = q.value; var pos = q.selectionStart; renderProducts(); var n = $("#pq"); n.focus(); n.setSelectionRange(pos, pos); });
    $("#newp").addEventListener("click", function () { productForm(null); });
    $$("[data-edit]").forEach(function (el) { el.addEventListener("click", function () { productForm(el.dataset.edit); }); });
  }

  function categories() { var c = {}; data.products.forEach(function (p) { c[p.category] = 1; }); return Object.keys(c).sort(); }

  function productForm(code) {
    var p = code ? product(code) : { code: "", name: "", variant: "", category: "", unit: "pcs", cost: 0, price: 0, reorderLevel: 0, reorderQty: 0, supplier: "", img: "", active: true };
    openModal('<h2>' + (code ? "Edit product" : "New product") + '</h2><div class="form">' +
      '<label>Code (SKU)</label><input id="f-code" value="' + esc(p.code) + '"' + (code ? " disabled" : "") + '>' +
      '<label>Name</label><input id="f-name" value="' + esc(p.name) + '">' +
      '<label>Category</label><input id="f-category" list="cats" value="' + esc(p.category) + '"><datalist id="cats">' + categories().map(function (c) { return '<option value="' + esc(c) + '">'; }).join("") + '</datalist>' +
      '<label>Unit</label><input id="f-unit" value="' + esc(p.unit) + '" placeholder="pcs, pair, metre, box">' +
      '<label>Supplier</label><input id="f-supplier" list="sups" value="' + esc(p.supplier) + '"><datalist id="sups">' + data.suppliers.map(function (s) { return '<option value="' + esc(s.name) + '">'; }).join("") + '</datalist>' +
      '<label>Average cost</label><input type="number" min="0" id="f-cost" value="' + (p.cost || 0) + '">' +
      '<label>Selling price</label><input type="number" min="0" id="f-price" value="' + (p.price || 0) + '">' +
      '<label>Reorder level</label><input type="number" min="0" id="f-reorderLevel" value="' + (p.reorderLevel || 0) + '">' +
      '<label>Reorder quantity</label><input type="number" min="0" id="f-reorderQty" value="' + (p.reorderQty || 0) + '">' +
      '<label>Show in POS</label><label><input type="checkbox" id="f-active"' + (p.active ? " checked" : "") + '> Active</label>' +
      '</div><p class="muted">Average cost updates by itself every time goods are received. Change it here only to correct it.</p>' +
      '<div class="actions"><button class="btn ghost" id="pc">Cancel</button><button class="btn" id="po">Save</button></div>');
    $("#pc").onclick = closeModal;
    $("#po").onclick = function () {
      var c = (code || $("#f-code").value).trim();
      if (!c || !$("#f-name").value.trim()) { toast("Code and name are needed"); return; }
      if (!code && product(c)) { toast("That code is already used"); return; }
      if (!code) data.products.push(p);
      p.code = c; p.name = $("#f-name").value.trim(); p.category = $("#f-category").value.trim(); p.unit = $("#f-unit").value.trim() || "pcs";
      p.supplier = $("#f-supplier").value.trim(); p.cost = num($("#f-cost").value); p.price = num($("#f-price").value);
      p.reorderLevel = num($("#f-reorderLevel").value); p.reorderQty = num($("#f-reorderQty").value); p.active = $("#f-active").checked;
      if (p.supplier && !data.suppliers.some(function (s) { return s.name.toLowerCase() === p.supplier.toLowerCase(); })) data.suppliers.push({ name: p.supplier, phone: "", note: "" });
      persist(); closeModal(); render(); toast("Saved");
    };
  }

  /* ================= PURCHASES ================= */
  function renderPurchases() {
    var pos = data.purchaseOrders.slice().reverse();
    var st = S.stockTable(data);
    var reorder = data.products.filter(function (p) { var t = (st[p.code] || {}).total || 0; return p.active && p.reorderLevel > 0 && t <= p.reorderLevel; });
    view.innerHTML = '<h2>Purchase orders</h2><div class="row"><button class="btn" id="newpo">New purchase order</button>' +
      (reorder.length ? '<button class="btn ghost" id="fromlow">Draft orders for ' + reorder.length + ' low items</button>' : '') +
      '<button class="btn ghost" id="sups">Suppliers (' + data.suppliers.length + ')</button></div><br>' +
      (pos.length ? '<table><thead><tr><th>PO</th><th>Date</th><th>Supplier</th><th>Deliver to</th><th>Lines</th><th class="n">Value</th><th>Status</th><th></th></tr></thead><tbody>' +
        pos.map(function (o) {
          var v = o.items.reduce(function (t, i) { return t + i.qty * i.unitCost; }, 0);
          var rec = o.items.reduce(function (t, i) { return t + i.received; }, 0), ord = o.items.reduce(function (t, i) { return t + i.qty; }, 0);
          return '<tr><td class="code">' + o.id + '</td><td>' + day(o.date) + '</td><td>' + esc(o.supplier) + '</td><td>' + esc(o.branch) + '</td><td>' + o.items.length + '</td><td class="n">' + money(v) + '</td>' +
            '<td><span class="pill ' + ({ received: "ok", partial: "low", cancelled: "" }[o.status] || "") + '">' + o.status + (o.status === "partial" ? " " + rec + "/" + ord : "") + '</span></td>' +
            '<td><button class="link" data-po="' + o.id + '">Open</button></td></tr>';
        }).join("") + '</tbody></table>' : '<p class="muted">No purchase orders yet.</p>') +
      '<h3>Goods received</h3>' + (data.purchases.length ? '<table><thead><tr><th>GRN</th><th>Date</th><th>PO</th><th>Supplier</th><th>Branch</th><th>Items</th><th class="n">Value</th></tr></thead><tbody>' +
        data.purchases.slice().reverse().slice(0, 50).map(function (g) {
          return '<tr><td class="code">' + g.id + '</td><td>' + day(g.date) + '</td><td class="code">' + (g.poId || "") + '</td><td>' + esc(g.supplier) + '</td><td>' + esc(g.branch) + '</td><td>' + g.items.map(function (i) { return i.qty + " × " + esc((product(i.code) || {}).name || i.code); }).join(", ") + '</td><td class="n">' + money(g.items.reduce(function (t, i) { return t + i.qty * i.unitCost; }, 0)) + '</td></tr>';
        }).join("") + '</tbody></table>' : '<p class="muted">Nothing received yet.</p>');
    $("#newpo").addEventListener("click", function () { poForm(null, []); });
    var fl = $("#fromlow"); if (fl) fl.addEventListener("click", function () { draftFromLow(reorder, st); });
    $("#sups").addEventListener("click", suppliersView);
    $$("[data-po]").forEach(function (el) { el.addEventListener("click", function () { poView(el.dataset.po); }); });
  }

  function draftFromLow(reorder, st) {
    // One draft PO per supplier; products without a supplier go on one "Unassigned" PO.
    var groups = {};
    reorder.forEach(function (p) {
      var s = p.supplier || "Unassigned", t = (st[p.code] || {}).total || 0;
      var q = p.reorderQty > 0 ? p.reorderQty : Math.max(1, p.reorderLevel * 2 - t);
      (groups[s] = groups[s] || []).push({ code: p.code, qty: q, unitCost: p.cost || 0, received: 0 });
    });
    Object.keys(groups).forEach(function (s) {
      data.purchaseOrders.push({ id: S.nextId(data, "po", "PO"), date: today(), supplier: s, branch: branch(), status: "open", items: groups[s], note: "Drafted from reorder list" });
    });
    persist(); render(); toast(Object.keys(groups).length + " purchase orders drafted. Check quantities and costs before sending.");
  }

  function productOptions() {
    return data.products.filter(function (p) { return p.active; }).map(function (p) { return '<option value="' + esc(p.code) + '">' + esc(p.name) + '</option>'; }).join("");
  }

  function poForm(id, items) {
    var orig = id ? data.purchaseOrders.find(function (x) { return x.id === id; }) : null;
    var o = orig ? { id: orig.id, supplier: orig.supplier, branch: orig.branch, note: orig.note, items: orig.items, status: orig.status } : { supplier: "", branch: branch(), note: "", items: items };
    var lines = o.items.map(function (i) { return { code: i.code, qty: i.qty, unitCost: i.unitCost, received: i.received || 0 }; });
    function draw() {
      openModal('<h2>' + (id ? "Edit " + id : "New purchase order") + '</h2><div class="form">' +
        '<label>Supplier</label><input id="o-sup" list="sups" value="' + esc(o.supplier) + '"><datalist id="sups">' + data.suppliers.map(function (s) { return '<option value="' + esc(s.name) + '">'; }).join("") + '</datalist>' +
        '<label>Deliver to</label><select id="o-br">' + data.settings.branches.map(function (b) { return '<option' + (b === o.branch ? " selected" : "") + '>' + esc(b) + '</option>'; }).join("") + '</select>' +
        '<label>Note</label><input id="o-note" value="' + esc(o.note) + '"></div><h3>Lines</h3>' +
        '<table><thead><tr><th>Product</th><th>Qty</th><th>Unit cost</th><th class="n">Line</th><th></th></tr></thead><tbody>' +
        lines.map(function (l, i) { var p = product(l.code) || {}; return '<tr><td>' + esc(p.name) + ' <span class="code">' + esc(l.code) + '</span></td><td><input type="number" min="' + Math.max(1, l.received) + '" data-li="' + i + '" data-f="qty" value="' + l.qty + '"></td><td><input type="number" min="0" data-li="' + i + '" data-f="unitCost" value="' + l.unitCost + '"></td><td class="n">' + money(l.qty * l.unitCost) + '</td><td>' + (l.received ? '' : '<button class="link" data-lr="' + i + '">×</button>') + '</td></tr>'; }).join("") +
        '</tbody></table><div class="row" style="margin-top:8px"><input id="o-add" list="prods" class="grow" placeholder="Type to add a product by code"><datalist id="prods">' + productOptions() + '</datalist><button class="btn ghost" id="o-addb">Add line</button></div>' +
        '<div class="totals">' + money(lines.reduce(function (t, l) { return t + l.qty * l.unitCost; }, 0)) + '</div>' +
        '<div class="actions"><button class="btn ghost" id="o-c">Cancel</button><button class="btn" id="o-s">Save purchase order</button></div>');
      function keep() { o.supplier = $("#o-sup").value; o.branch = $("#o-br").value; o.note = $("#o-note").value; }
      $$("[data-li]").forEach(function (el) { el.addEventListener("change", function () { keep(); var l = lines[+el.dataset.li]; l[el.dataset.f] = Math.max(el.dataset.f === "qty" ? Math.max(1, l.received) : 0, num(el.value)); draw(); }); });
      $$("[data-lr]").forEach(function (el) { el.addEventListener("click", function () { keep(); lines.splice(+el.dataset.lr, 1); draw(); }); });
      $("#o-addb").onclick = function () {
        keep(); var v = $("#o-add").value.trim(), p = product(v) || data.products.find(function (x) { return x.name.toLowerCase() === v.toLowerCase(); });
        if (!p) { toast("Pick a product from the list"); return; }
        if (!lines.some(function (l) { return l.code === p.code; })) lines.push({ code: p.code, qty: p.reorderQty || 1, unitCost: p.cost || 0, received: 0 });
        draw(); $("#o-add").focus();
      };
      $("#o-c").onclick = closeModal;
      $("#o-s").onclick = function () {
        keep();
        if (!o.supplier.trim() || !lines.length) { toast("Add a supplier and at least one line"); return; }
        o.supplier = o.supplier.trim(); o.items = lines;
        if (!data.suppliers.some(function (s) { return s.name.toLowerCase() === o.supplier.toLowerCase(); })) data.suppliers.push({ name: o.supplier, phone: "", note: "" });
        if (!id) { o.id = S.nextId(data, "po", "PO"); o.date = today(); o.status = "open"; data.purchaseOrders.push(o); }
        else { orig.supplier = o.supplier; orig.branch = o.branch; orig.note = o.note; orig.items = lines; orig.status = poStatus(orig); }
        persist(); closeModal(); render(); toast("Purchase order " + o.id + " saved");
      };
    }
    draw();
  }

  function poStatus(o) {
    if (o.status === "cancelled") return "cancelled";
    var rec = o.items.reduce(function (t, i) { return t + i.received; }, 0);
    if (!rec) return "open";
    return o.items.every(function (i) { return i.received >= i.qty; }) ? "received" : "partial";
  }

  function poView(id) {
    var o = data.purchaseOrders.find(function (x) { return x.id === id; });
    var canReceive = o.status === "open" || o.status === "partial";
    var grns = data.purchases.filter(function (g) { return g.poId === id; });
    openModal('<h2>' + o.id + ' · ' + esc(o.supplier) + '</h2><p class="muted">' + day(o.date) + ' · deliver to ' + esc(o.branch) + ' · ' + o.status + (o.note ? ' · ' + esc(o.note) : '') + '</p>' +
      '<table><thead><tr><th>Product</th><th class="n">Ordered</th><th class="n">Received</th><th class="n">Unit cost</th>' + (canReceive ? '<th>Receive now</th><th>Actual cost</th>' : '') + '</tr></thead><tbody>' +
      o.items.map(function (i, k) {
        var p = product(i.code) || {}, left = Math.max(0, i.qty - i.received);
        return '<tr><td>' + esc(p.name) + ' <span class="code">' + esc(i.code) + '</span></td><td class="n">' + i.qty + '</td><td class="n">' + i.received + '</td><td class="n">' + money(i.unitCost) + '</td>' +
          (canReceive ? '<td><input type="number" min="0" data-rq="' + k + '" value="' + left + '"></td><td><input type="number" min="0" data-rc="' + k + '" value="' + i.unitCost + '"></td>' : '') + '</tr>';
      }).join("") + '</tbody></table>' +
      (grns.length ? '<p class="muted">Deliveries: ' + grns.map(function (g) { return g.id + " on " + day(g.date); }).join(", ") + '</p>' : '') +
      '<div class="actions"><button class="btn ghost" id="pv-x">Close</button>' +
      (canReceive ? '<button class="btn ghost" id="pv-print">Print</button>' + (o.status === "open" ? '<button class="btn ghost" id="pv-e">Edit</button><button class="btn ghost" id="pv-cancel">Cancel PO</button>' : '<button class="btn ghost" id="pv-close">Close short</button>') + '<button class="btn" id="pv-r">Receive goods</button>' : '') + '</div>');
    $("#pv-x").onclick = closeModal;
    var e = $("#pv-e"); if (e) e.onclick = function () { poForm(id); };
    var c = $("#pv-cancel"); if (c) c.onclick = function () { o.status = "cancelled"; persist(); closeModal(); render(); toast(id + " cancelled"); };
    var cs = $("#pv-close"); if (cs) cs.onclick = function () { o.items.forEach(function (i) { i.qty = i.received; }); o.status = "received"; o.note = (o.note ? o.note + "; " : "") + "Closed short " + day(today()); persist(); closeModal(); render(); toast(id + " closed with what arrived"); };
    var pr = $("#pv-print"); if (pr) pr.onclick = function () { printPo(o); };
    var r = $("#pv-r"); if (r) r.onclick = function () { receive(o); };
  }

  function receive(o) {
    var items = [];
    o.items.forEach(function (i, k) {
      var q = num($("[data-rq='" + k + "']").value), c = num($("[data-rc='" + k + "']").value);
      if (q > 0) items.push({ i: i, qty: q, unitCost: c });
    });
    if (!items.length) { toast("Enter a quantity to receive"); return; }
    var grn = { id: S.nextId(data, "grn", "GRN"), date: today(), poId: o.id, supplier: o.supplier, branch: o.branch, items: [] };
    items.forEach(function (x) {
      var p = product(x.i.code), all = S.stockOnHand(data, p.code);
      p.cost = Math.round(S.newAverageCost(all, p.cost, x.qty, x.unitCost) * 100) / 100;
      x.i.received += x.qty;
      grn.items.push({ code: p.code, qty: x.qty, unitCost: x.unitCost });
    });
    data.purchases.push(grn);
    o.status = poStatus(o);
    persist(); closeModal(); render(); toast(grn.id + " received into " + o.branch + ". " + o.id + " is " + o.status + ".");
  }

  function printPo(o) {
    var w = window.open("", "_blank");
    var total = o.items.reduce(function (t, i) { return t + i.qty * i.unitCost; }, 0);
    w.document.write('<title>' + o.id + '</title><body style="font-family:Arial;padding:24px"><h2>Premium Gate &amp; Frame</h2><h3>Purchase order ' + o.id + '</h3><p>Date: ' + day(o.date) + '<br>Supplier: ' + esc(o.supplier) + '<br>Deliver to: ' + esc(o.branch) + '</p>' +
      '<table border="1" cellpadding="6" style="border-collapse:collapse;width:100%"><tr><th>Code</th><th>Item</th><th>Qty</th><th>Unit cost</th><th>Total</th></tr>' +
      o.items.map(function (i) { var p = product(i.code) || {}; return '<tr><td>' + esc(i.code) + '</td><td>' + esc(p.name) + '</td><td>' + i.qty + '</td><td>' + money(i.unitCost) + '</td><td>' + money(i.qty * i.unitCost) + '</td></tr>'; }).join("") +
      '<tr><td colspan="4"><b>Total</b></td><td><b>' + money(total) + '</b></td></tr></table>' + (o.note ? '<p>' + esc(o.note) + '</p>' : '') + '</body>');
    w.document.close(); w.print();
  }

  function suppliersView() {
    openModal('<h2>Suppliers</h2><table><thead><tr><th>Name</th><th>Phone</th><th>Note</th><th class="n">Products</th></tr></thead><tbody>' +
      data.suppliers.map(function (s, i) {
        var n = data.products.filter(function (p) { return p.supplier === s.name; }).length;
        return '<tr><td>' + esc(s.name) + '</td><td><input data-sp="' + i + '" value="' + esc(s.phone) + '"></td><td><input data-sn="' + i + '" value="' + esc(s.note) + '"></td><td class="n">' + n + '</td></tr>';
      }).join("") + '</tbody></table><div class="row" style="margin-top:10px"><input id="sn" class="grow" placeholder="New supplier name"><input id="sp" placeholder="Phone"><button class="btn ghost" id="sa">Add</button></div>' +
      '<div class="actions"><button class="btn" id="sx">Done</button></div>');
    $$("[data-sp]").forEach(function (el) { el.onchange = function () { data.suppliers[+el.dataset.sp].phone = el.value; persist(); }; });
    $$("[data-sn]").forEach(function (el) { el.onchange = function () { data.suppliers[+el.dataset.sn].note = el.value; persist(); }; });
    $("#sa").onclick = function () { var n = $("#sn").value.trim(); if (!n) return; data.suppliers.push({ name: n, phone: $("#sp").value.trim(), note: "" }); persist(); suppliersView(); };
    $("#sx").onclick = function () { closeModal(); render(); };
  }

  /* ================= DATA / SETTINGS ================= */
  function renderSettings() {
    var bytes = (localStorage.getItem(S.KEY) || "").length;
    view.innerHTML = '<h2>Data and backup</h2><div class="card"><p><b>Everything is saved in this browser on this computer only.</b> Another computer or phone will not see these sales or stock. Download a backup at the end of every day and keep it somewhere safe, such as Google Drive.</p>' +
      '<p class="muted">' + data.products.length + ' products · ' + data.sales.length + ' sales · ' + data.purchaseOrders.length + ' purchase orders · ' + data.purchases.length + ' deliveries · ' + Math.round(bytes / 1024) + ' KB</p>' +
      '<div class="row"><button class="btn" id="bk">Download backup</button><label class="btn ghost">Restore from backup<input type="file" id="rs" accept=".json,application/json" hidden></label></div></div><br>' +
      '<div class="card"><h3>Settings</h3><label><input type="checkbox" id="neg"' + (data.settings.allowNegativeStock ? " checked" : "") + '> Allow selling more than the stock count shows</label>' +
      '<p class="muted">Leave this off once opening stock is entered, so the counts stay honest.</p>' +
      '<h3>Catalogue</h3><p class="muted">Adds any catalogue products that are missing here. Prices and stock are not touched.</p><button class="btn ghost" id="sync">Add new catalogue products</button></div>';
    $("#bk").onclick = function () { download("pgf-pos-backup-" + day(today()) + ".json", JSON.stringify(data, null, 1), "application/json"); };
    $("#rs").onchange = function (e) {
      var f = e.target.files[0]; if (!f) return;
      f.text().then(function (t) {
        var d; try { d = JSON.parse(t); } catch (x) { toast("That file is not a PGF backup"); return; }
        if (!d || d.version !== 1 || !Array.isArray(d.products)) { toast("That file is not a PGF backup"); return; }
        openModal('<h2>Replace all data?</h2><p>This replaces everything in this browser with the backup (' + d.products.length + ' products, ' + (d.sales || []).length + ' sales). Download a backup of the current data first if you might need it.</p><div class="actions"><button class="btn ghost" id="rn">Cancel</button><button class="btn danger" id="ry">Replace</button></div>');
        $("#rn").onclick = closeModal;
        $("#ry").onclick = function () { localStorage.setItem(S.KEY, JSON.stringify(d)); data = S.load(); closeModal(); render(); toast("Backup restored"); };
      });
    };
    $("#neg").onchange = function (e) { data.settings.allowNegativeStock = e.target.checked; persist(); };
    $("#sync").onclick = function () {
      var n = 0;
      (window.PGF_CATALOGUE || []).forEach(function (c) {
        if (product(c.code)) return;
        data.products.push({ code: c.code, name: c.name, variant: c.variant, category: c.category, unit: "pcs", cost: 0, price: 0, reorderLevel: 0, reorderQty: 0, supplier: "", img: c.img, active: true }); n++;
      });
      persist(); render(); toast(n ? n + " products added" : "Already up to date");
    };
  }

  render();
})();
