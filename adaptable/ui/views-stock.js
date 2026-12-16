/* Stock, products, deliveries, transfers and approvals. */
(function () {
  const A = window.A;
  const KIND = { opening: 'Opening stock', receive: 'Delivery', sale: 'Sale', void: 'Sale voided', adjust: 'Stock count', transfer_out: 'Sent to branch', transfer_in: 'Received from branch', transfer_return: 'Returned (missing in transfer)', import: 'Imported', return: 'Returned by customer', job_out: 'Sent to a job', job_back: 'Back from a job' };

  function pill(q, p) {
    if (q <= 0) return '<span class="pill out">' + A.qty(q) + '</span>';
    if (p.reorderLevel > 0 && q <= p.reorderLevel) return '<span class="pill low">' + A.qty(q) + '</span>';
    return '<span class="pill ok">' + A.qty(q) + '</span>';
  }

  /* A product picker used by counts, transfers, orders and deliveries: returns a small table the person fills in. */
  function lineEditor(products, cols, initial, opts) {
    const withPacks = !!(opts && opts.packs);
    const id = 'le' + Math.random().toString(36).slice(2, 7);
    const lines = (initial || []).slice();
    const html = '<div id="' + id + '"><div class="row"><input type="search" class="grow" data-find placeholder="Type a product name or code to add it"></div>' +
      '<div data-hits class="small" style="margin:6px 0"></div><table class="t" data-table></table></div>';
    function mount(root) {
      const el = root.querySelector('#' + id);
      const find = el.querySelector('[data-find]'), hits = el.querySelector('[data-hits]'), tb = el.querySelector('[data-table]');
      find.oninput = () => {
        const q = find.value.trim().toLowerCase();
        const list = q ? products.filter(p => (p.name + ' ' + p.code).toLowerCase().indexOf(q) >= 0).slice(0, 8) : [];
        hits.innerHTML = list.map(p => '<button class="btn small" style="margin:0 6px 6px 0;padding:5px 10px" data-pick="' + A.esc(p.code) + '">' + A.icon('plus', 14) + A.esc(p.name) + '</button>').join('');
        A.$$('[data-pick]', hits).forEach(b => b.onclick = () => { if (!lines.some(l => l.code === b.dataset.pick)) lines.push({ code: b.dataset.pick }); find.value = ''; hits.innerHTML = ''; draw(); find.focus(); });
      };
      function draw() {
        tb.innerHTML = lines.length ? '<tr><th>Product</th>' + (withPacks ? '<th>Counted in</th>' : '') + cols.map(c => '<th class="num">' + c.label + '</th>').join('') + '<th></th></tr>' + lines.map((l, i) => {
          const p = products.find(x => x.code === l.code) || { name: l.code, unit: '' };
          const packs = p.packs || [];
          const unitCell = !withPacks ? '' : '<td>' + (packs.length ? '<select data-pk="' + i + '" style="width:auto;padding:5px 8px"><option value="">' + A.esc(p.unit) + '</option>' +
            packs.map(k => '<option value="' + A.esc(k.name) + '"' + (k.name === l.pack ? ' selected' : '') + '>' + A.esc(k.name) + ' (' + A.qty(k.factor) + ' ' + A.esc(p.unit) + ')</option>').join('') + '</select>' : A.esc(p.unit)) + '</td>';
          return '<tr><td>' + A.esc(p.name) + '<div class="small muted">' + A.esc(p.code) + '</div></td>' + unitCell + cols.map(c => '<td class="num">' + (c.show ? c.show(p, l) : c.type === 'date' ? '<input type="date" data-i="' + i + '" data-k="' + c.key + '" value="' + A.esc(l[c.key] || '') + '" style="width:150px">' : '<input data-i="' + i + '" data-k="' + c.key + '" value="' + A.esc(l[c.key] == null ? '' : l[c.key]) + '" inputmode="decimal" style="width:110px;text-align:right">') + '</td>').join('') +
            '<td><button class="icon-btn" data-del="' + i + '">' + A.icon('trash', 18) + '</button></td></tr>';
        }).join('') : '<tr><td class="muted small">No products added yet.</td></tr>';
        A.$$('input[data-i]', tb).forEach(inp => inp.oninput = () => { lines[+inp.dataset.i][inp.dataset.k] = inp.value; });
        A.$$('[data-del]', tb).forEach(b => b.onclick = () => { lines.splice(+b.dataset.del, 1); draw(); });
        A.$$('select[data-pk]', tb).forEach(sel => sel.onchange = () => { lines[+sel.dataset.pk].pack = sel.value; });
      }
      draw();
    }
    return { html, mount, lines };
  }
  A.lineEditor = lineEditor;

  /* ================= STOCK ================= */
  let stockQ = '';
  A.views.stock = async function (el) {
    const [products, branches] = [await A.call('listProducts', {}), A.state.branches];
    const manager = A.isManager(A.state.user);
    el.innerHTML = '<div class="row" style="margin-bottom:14px"><div class="search grow">' + A.icon('search') + '<input id="stq" type="search" placeholder="Search products" value="' + A.esc(stockQ) + '"></div>' +
      A.previewButton('stockOnHand', 'Print stock') + A.previewButton('countSheet', 'Count sheet') +
      '<button class="btn primary" id="count">' + A.icon('check') + ' Count stock</button></div><div class="card" style="padding:6px 8px"><table class="t" id="stt"></table></div>';
    A.wirePreview(el);
    function draw() {
      const q = stockQ.trim().toLowerCase();
      const list = products.filter(p => !q || (p.name + ' ' + p.code + ' ' + (p.category || '')).toLowerCase().indexOf(q) >= 0);
      A.$('#stt').innerHTML = '<tr><th>Product</th><th>Category</th>' + branches.map(b => '<th class="num">' + A.esc(b.name) + '</th>').join('') + (branches.length > 1 ? '<th class="num">All</th>' : '') + '<th class="num">Batches here</th></tr>' +
        list.map(p => {
          const tot = branches.reduce((t, b) => t + (p.stock[b.id] || 0), 0);
          return '<tr class="click" data-p="' + A.esc(p.code) + '"><td><b>' + A.esc(p.name) + '</b><div class="small muted">' + A.esc(p.code) + '</div></td><td class="small">' + A.esc(p.category || '') + '</td>' +
            branches.map(b => '<td class="num">' + pill(p.stock[b.id] || 0, p) + '</td>').join('') + (branches.length > 1 ? '<td class="num"><b>' + A.qty(tot) + '</b></td>' : '') +
            '<td class="num">' + ((p.batches[A.branchId()] || 0) > 1 ? '<span class="pill info">' + p.batches[A.branchId()] + ' prices</span>' : (p.batches[A.branchId()] || 0)) + '</td></tr>';
        }).join('');
      A.$$('[data-p]').forEach(r => r.onclick = () => productDrawer(r.dataset.p, manager));
    }
    A.$('#stq').oninput = e => { stockQ = e.target.value; draw(); };
    A.$('#count').onclick = () => countStock(products);
    draw();
  };

  async function productDrawer(code, manager) {
    const d = await A.try('productDetail', { code }); if (!d) return;
    const p = d.product;
    A.drawer('<div class="row"><h2 class="grow" style="margin:0">' + A.esc(p.name) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      '<p class="muted">' + A.esc(p.code) + ' · ' + A.esc(p.category || '') + ' · sells at ' + A.money(p.priceCents) + ' / ' + A.esc(p.unit) + '</p>' +
      '<h3>Stock by delivery</h3><p class="small muted">Sales take the delivery that expires first, then the oldest. Expired stock is never sold.</p>' +
      (d.batches.length ? '<table class="t"><tr><th>Branch</th><th>Arrived</th><th class="num">Left</th>' + (manager ? '<th class="num">Buying price</th>' : '') + '<th>Expires</th><th>From</th></tr>' +
        d.batches.map(b => '<tr><td>' + A.esc(b.branch) + '</td><td>' + A.date(b.received_at) + '</td><td class="num">' + A.qty(b.remaining) + '</td>' + (manager ? '<td class="num">' + A.money(b.unit_cost_cents) + '</td>' : '') +
          '<td class="small">' + (b.expires_on ? A.esc(b.expires_on) + (b.expires_on < A.today() ? ' <span class="pill out">Expired</span>' : '') : '') + '</td>' +
          '<td class="small">' + A.esc(b.supplier || ({ opening: 'Opening stock', adjustment: 'Stock count', transfer: 'Transfer', receipt: 'Delivery', import: 'Import' })[b.source] || '') + '</td></tr>').join('') + '</table>' : '<p class="muted">No stock.</p>') +
      '<div class="row" style="margin-top:20px"><h3 class="grow" style="margin:0">History</h3><button class="btn small primary" data-fullhist>See the full history</button></div>' +
      '<p class="small muted">Every change to this product, newest first: who, when, and the count before and after.</p><div id="hist-mini"><div class="spinner"></div></div>');
    const dr = A.$('#drawer');
    dr.querySelector('[data-fullhist]').onclick = () => A.productHistory(code);
    const h = await A.try('productHistory', { code }); if (!h) return;
    const mini = dr.querySelector('#hist-mini'); if (!mini) return;
    mini.innerHTML = histTable(h.events.slice(0, 12), h.unit, true);
    if (A.reveal) A.reveal(mini);
  }
  void KIND;

  /* ---------- the full story of a product ---------- */
  function histTable(events, unit, compact) {
    if (!events.length) return '<p class="muted">Nothing has happened to this product yet.</p>';
    return '<table class="t small hist"><tr><th>When</th><th>What</th>' + (compact ? '' : '<th>Branch</th>') + '<th class="num">Change</th><th class="num">' + (compact ? 'After' : 'Before → after') + '</th><th>By</th>' + (compact ? '' : '<th>Shift</th><th>Record</th><th>Details</th>') + '</tr>' +
      events.map(e => e.kind === 'change'
        ? '<tr class="hist-change"><td>' + A.time(e.at) + '</td><td>' + A.esc(e.what) + '</td>' + (compact ? '<td colspan="2" class="small">' + A.esc(e.detail) + '</td>' : '<td></td><td></td><td></td>') + '<td>' + A.esc(e.user) + '</td>' + (compact ? '' : '<td></td><td></td><td>' + A.esc(e.detail) + '</td>') + '</tr>'
        : '<tr><td>' + A.time(e.at) + '</td><td>' + A.esc(e.what) + '</td>' + (compact ? '' : '<td>' + A.esc(e.branch) + '</td>') +
          '<td class="num ' + (e.change < 0 ? 'change-neg' : 'change-pos') + '">' + (e.change > 0 ? '+' : '') + A.qty(e.change) + '</td>' +
          '<td class="num">' + (compact ? '<b>' + A.qty(e.after) + '</b>' : A.qty(e.before) + ' → <b>' + A.qty(e.after) + '</b>') + '</td><td>' + A.esc(e.user) + '</td>' +
          (compact ? '' : '<td class="small">' + A.esc(e.shift || '') + '</td><td class="small">' + A.esc(e.ref || '') + '</td><td class="small">' + A.esc(e.detail || '') + '</td>') + '</tr>').join('') + '</table>';
  }
  A.productHistory = async function (code) {
    const h = await A.try('productHistory', { code }); if (!h) return;
    A.closeDrawer();
    let br = '';
    const m = A.modal('<div class="mh"><h2>' + A.esc(h.name) + ': full history</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="small muted">Every delivery, sale, return, count, transfer and change to this product, newest first, with the count before and after at that branch. Stock is only ever changed by one of these records; nothing changes on its own.</p>' +
      '<div class="row" style="margin-bottom:10px"><select id="hb" style="width:auto"><option value="">All branches</option>' + A.state.branches.map(b => '<option value="' + A.esc(b.name) + '">' + A.esc(b.name) + '</option>').join('') + '</select>' +
      '<span class="grow small muted">' + A.state.branches.map(b => A.esc(b.name) + ': <b>' + A.qty(h.onHand[b.id] || 0) + ' ' + A.esc(h.unit) + '</b>').join(' · ') + '</span>' +
      '<span id="hx"></span><button class="btn small ghost" id="hcsv">CSV</button></div><div id="hbody" style="max-height:62vh;overflow:auto"></div>', { wide: true });
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const rows = () => h.events.filter(e => !br || e.kind === 'change' || e.branch === br);
    const draw = () => { A.$('#hbody').innerHTML = histTable(rows(), h.unit, false); if (A.reveal) A.reveal(A.$('#hbody')); };
    A.$('#hb').onchange = e => { br = e.target.value; draw(); };
    const hx = A.$('#hx'); if (hx) { hx.innerHTML = A.exportButtons('productHistory'); A.wireExport(hx, () => ({ code: h.code, branchId: (A.state.branches.find(b => b.name === br) || {}).id || '', from: undefined, to: undefined, period: 'All time' })); }
    A.$('#hcsv').onclick = () => {
      const esc = c => { let v = String(c == null ? '' : c); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
      const text = [['Date and time', 'What', 'Branch', 'Change', 'Before', 'After', 'By', 'Shift', 'Record', 'Details']].concat(rows().slice().reverse().map(e =>
        [new Date(e.at).toLocaleString('en-KE'), e.what, e.branch || '', e.kind === 'change' ? '' : e.change, e.kind === 'change' ? '' : e.before, e.kind === 'change' ? '' : e.after, e.user, e.shift || '', e.ref || '', e.detail || ''])).map(r => r.map(esc).join(',')).join('\r\n');
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type: 'text/csv' })); a.download = h.code + '-history.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    draw();
  };

  function countStock(products) {
    const ed = lineEditor(products, [{ label: 'System says', show: p => A.qty(p.stock[A.branchId()] || 0) }, { label: 'Counted', key: 'counted' }]);
    const admin = A.isApprover(A.state.user);
    const m = A.modal('<div class="mh"><h2>Count stock at ' + A.esc(A.branchName()) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      '<p class="muted">Add the products you counted and type what is on the shelf. ' + (admin ? 'As an admin, your count applies at once.' : 'An admin will see exactly what changes and approve it before stock moves.') + '</p>' +
      ed.html + '<label class="field" style="margin-top:12px"><span>Reason</span><input id="why" type="text" placeholder="e.g. Monthly count, damaged, found in store"></label>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>' + (admin ? 'Apply count' : 'Send for approval') + '</button></div>', { wide: true });
    ed.mount(m);
    m.querySelector('[data-go]').onclick = async () => {
      const lines = ed.lines.filter(l => l.counted !== undefined && l.counted !== '').map(l => ({ code: l.code, counted: A.num(l.counted) }));
      if (!lines.length) return A.toast('Type a counted quantity for at least one product.', 'err');
      const r = await A.try('requestAdjustment', { branchId: A.branchId(), reason: A.$('#why').value, lines });
      if (!r) return;
      A.closeModal(); A.toast(r.status === 'approved' ? 'Stock updated.' : 'Sent to an admin. Request ' + r.number + '.', 'ok'); A.go('stock');
    };
  }

  /* ================= PRODUCTS ================= */
  let prodQ = '';
  A.views.products = async function (el) {
    const products = await A.call('listProducts', { includeInactive: true });
    const admin = A.isApprover(A.state.user);
    el.innerHTML = '<div class="row" style="margin-bottom:14px"><div class="search grow">' + A.icon('search') + '<input id="pq" type="search" placeholder="Search products" value="' + A.esc(prodQ) + '"></div>' +
      '<button class="btn" id="labelsBtn" data-tip="Print barcode labels for shelves and products. Scanning one on the till adds the product.">' + A.icon('print') + ' Labels</button><button class="btn" id="imp">' + A.icon('upload') + ' Import</button><button class="btn" id="expzip">Export catalogue</button>' + A.previewButton('priceList', 'Price list') +
      (admin ? '<button class="btn" id="opening">Opening stock</button>' : '') + '<button class="btn primary" id="addp">' + A.icon('plus') + ' New product</button></div>' +
      (admin ? '<label class="switch" style="margin:0 0 12px 4px" data-tip="Sizes or colours of one item (for example V Groove Gate Rollers 30mm, 40mm, 50mm) show as one tile on the till; a tap asks which size. Each size keeps its own stock and price."><input type="checkbox" id="pgroup"' +
        (A.state.settings.sales && A.state.settings.sales.groupSizes === false ? '' : ' checked') + '><i></i> On the till, show the sizes of one item as one tile</label>' : '') +
      '<div class="card" style="padding:6px 8px"><table class="t" id="pt"></table></div>';
    A.wirePreview(el);
    const pg = A.$('#pgroup');
    if (pg) pg.onchange = async () => {
      const r = await A.try('updateSettings', { sales: { groupSizes: pg.checked } });
      if (r) { A.state.settings = r; A.toast(pg.checked ? 'Sizes of one item now share a tile on the till.' : 'Every size now has its own tile on the till.', 'ok'); } else pg.checked = !pg.checked;
    };
    function draw() {
      const q = prodQ.trim().toLowerCase();
      const list = products.filter(p => !q || (p.name + ' ' + p.code + ' ' + (p.category || '')).toLowerCase().indexOf(q) >= 0);
      A.$('#pt').innerHTML = '<tr><th>Code</th><th>Name</th><th>Category</th><th>Unit</th><th class="num">Price</th><th>VAT</th><th class="num">Reorder at</th><th></th></tr>' +
        (list.map(p => '<tr class="click" data-e="' + A.esc(p.code) + '"><td class="small">' + A.esc(p.code) + '</td><td><b>' + A.esc(p.name) + '</b>' + (p.variant && !A.sizeSplit(p).joined ? ' <span class="small muted">' + A.esc(p.variant) + '</span>' : '') + '</td><td class="small">' + A.esc(p.category || '') + '</td><td>' + A.esc(p.unit) + '</td>' +
          '<td class="num">' + (p.priceCents ? A.money(p.priceCents) : '<span class="warn">Not set</span>') + '</td><td class="small">' + p.vatClass + '</td><td class="num">' + A.qty(p.reorderLevel) + '</td><td>' + (p.active ? '' : '<span class="pill">Off</span>') + '</td></tr>').join('') ||
          '<tr><td colspan="8" class="empty">No products yet. Add one or import a spreadsheet.</td></tr>');
      A.$$('[data-e]').forEach(r => r.onclick = () => editProduct(products.find(p => p.code === r.dataset.e), null, products));
    }
    A.$('#pq').oninput = e => { prodQ = e.target.value; draw(); };
    A.$('#addp').onclick = () => editProduct(null, null, products);

    A.$('#labelsBtn').onclick = () => A.printLabels();
    A.$('#imp').onclick = () => {
      const opt = (k, t, d) => '<button class="feat" data-k="' + k + '" style="width:100%;text-align:left;margin-bottom:8px"><div><b>' + t + '</b><div class="d">' + d + '</div></div></button>';
      const m = A.modal('<div class="mh"><h2>Import products</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
        opt('zip', 'Liquid catalogue (zip)', 'Exported from another Liquid shop or branch: products, prices, suppliers, and optionally its look.') +
        opt('csv', 'Spreadsheet (CSV)', 'Columns code, name, category, unit, price. Save from Excel as CSV.') +
        opt('json', 'Earlier PGF POS backup', 'The backup file from the first version. Brings products, prices and stock.'));
      A.$$('[data-k]', m).forEach(b => b.onclick = () => { A.closeModal(); A.importFlow(b.dataset.k, () => A.go('products')); });
    };
    A.$('#expzip').onclick = async () => { const r = await A.try('exportCatalogue'); if (r) A.saveFile(r.name, r.base64); };
    if (admin) A.$('#opening').onclick = () => openingStock(products);
    draw();
  };

  /* The next free code in the same series: PGF-0004 -> PGF-0187 when that is the highest PGF code. */
  function nextCode(code, all) {
    const m = /^(.*?)(\d+)$/.exec(code || ''); if (!m) return '';
    const max = all.reduce((t, x) => { const k = /^(.*?)(\d+)$/.exec(x.code); return k && k[1] === m[1] ? Math.max(t, +k[2]) : t; }, 0);
    return m[1] + String(max + 1).padStart(m[2].length, '0');
  }
  /* from: a product whose new size is being added (copies its name, category, unit, VAT, supplier and reorder level). */
  function editProduct(p, from, all) {
    const admin = A.isApprover(A.state.user);
    const v = p || (from ? { code: nextCode(from.code, all || []), name: A.sizeSplit(from).base, variant: '', category: from.category || '', unit: from.unit, price: '', vatClass: from.vatClass, reorderLevel: from.reorderLevel, reorderQty: from.reorderQty, barcode: '', supplier: from.supplier || '', active: true, packs: [] }
      : { code: '', name: '', variant: '', category: '', unit: 'pcs', price: '', vatClass: 'standard', reorderLevel: 0, reorderQty: 0, barcode: '', supplier: '', active: true });
    // Name and size are edited apart; a name that ends with its size is saved as name + size, as before.
    const sz = from ? { base: v.name, size: '', joined: true } : p ? A.sizeSplit(p) : { base: '', size: '', joined: true };
    const m = A.modal('<div class="mh"><h2>' + (p ? 'Edit product' : from ? 'New size of ' + A.esc(sz.base) : 'New product') + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      '<div class="cols-2"><label class="field"><span>Code</span><input id="f-code" type="text" value="' + A.esc(v.code) + '"' + (p ? ' disabled' : ' autofocus') + '></label>' +
      '<label class="field"><span>Barcode (optional)</span><input id="f-barcode" type="text" value="' + A.esc(v.barcode || '') + '"></label></div>' +
      '<div class="cols-2" style="grid-template-columns:2fr 1fr"><label class="field"><span>Name</span><input id="f-name" type="text" value="' + A.esc(sz.base) + '"' + (p ? ' autofocus' : '') + '><span class="small warn hidden" id="f-same" role="status"></span></label>' +
      '<label class="field"><span>Size or colour (optional)</span><input id="f-size" type="text" value="' + A.esc(sz.size) + '" placeholder="e.g. 30mm, 1 inch, Black"' + (from ? ' autofocus' : '') + '></label></div>' +
      '<div class="cols-3"><label class="field"><span>Category</span><input id="f-category" type="text" value="' + A.esc(v.category || '') + '"></label>' +
      '<label class="field"><span>Unit</span><input id="f-unit" type="text" value="' + A.esc(v.unit) + '" placeholder="pcs, m, kg"></label>' +
      '<label class="field"><span>Selling price KSh</span><input id="f-price" type="text" inputmode="decimal" value="' + A.esc(p ? v.price : '') + '"' + (p && !admin ? ' disabled title="Only an admin can change a price"' : '') + '></label></div>' +
      '<label class="field"><span>Wholesale price KSh (optional, for wholesale customers; type 0 to remove)</span><input id="f-wprice" type="text" inputmode="decimal" value="' + (p && v.wholesalePriceCents ? v.wholesalePriceCents / 100 : '') + '"' + (!admin ? ' disabled title="Only an admin can change a price"' : '') + '></label>' +
      '<div class="field"><span>Packs (optional)</span><div class="small muted" style="margin-bottom:6px">Sell or buy this in boxes, rolls or bundles as well. Stock always counts in the unit above. Leave a pack price empty to charge its units at the normal price.</div>' +
        '<div style="overflow-x:auto"><table class="t packs-t" id="f-packs"></table></div>' + (admin ? '<button class="btn small" id="f-addpack" type="button" style="margin-top:6px">' + A.icon('plus', 14) + ' Add a pack</button>' : '<div class="small muted">Only an admin can change packs, because packs carry prices.</div>') + '</div>' +
      '<div class="cols-3"><label class="field"><span>VAT</span><select id="f-vat">' + [['standard', 'Standard (16%)'], ['zero', 'Zero-rated'], ['exempt', 'Exempt']].map(o => '<option value="' + o[0] + '"' + (o[0] === v.vatClass ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
      '<label class="field"><span>Reorder when at</span><input id="f-rl" type="text" inputmode="decimal" value="' + A.esc(v.reorderLevel) + '"></label>' +
      '<label class="field"><span>Usual supplier</span><input id="f-sup" type="text" value="' + A.esc(v.supplier || '') + '"></label></div>' +
      '<label class="switch"><input type="checkbox" id="f-active"' + (v.active ? ' checked' : '') + '><i></i> Available for sale</label>' +
      '<div class="row end" style="margin-top:16px">' + (p ? '<button class="btn ghost" id="f-another" type="button" data-tip="A new product with the same name, category, unit and supplier. It gets its own code, price and stock.">' + A.icon('plus', 16) + ' Add another size</button><span class="grow"></span>' : '') +
      '<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>Save</button></div>', { wide: true });
    const another = A.$('#f-another'); if (another) another.onclick = () => editProduct(null, p, all);
    const packs = (v.packs || []).map(k => ({ name: k.name, factor: k.factor, price: k.priceCents ? k.priceCents / 100 : '', barcode: k.barcode || '' }));
    const drawPacks = () => {
      const unit = A.$('#f-unit').value.trim() || 'units';
      const dis = admin ? '' : ' disabled';
      A.$('#f-packs').innerHTML = packs.length ? '<tr><th>Pack name</th><th class="num">How many ' + A.esc(unit) + '</th><th class="num">Price KSh</th><th>Barcode</th><th></th></tr>' + packs.map((k, i) =>
        '<tr><td><input data-pf="name" data-pi="' + i + '" value="' + A.esc(k.name) + '" placeholder="e.g. Box of 12" style="width:100%;min-width:150px"' + dis + '></td>' +
        '<td class="num"><input data-pf="factor" data-pi="' + i + '" value="' + A.esc(k.factor) + '" inputmode="decimal" style="width:76px;text-align:right"' + dis + '></td>' +
        '<td class="num"><input data-pf="price" data-pi="' + i + '" value="' + A.esc(k.price) + '" inputmode="decimal" style="width:104px;text-align:right" placeholder="Units x price"' + dis + '></td>' +
        '<td><input data-pf="barcode" data-pi="' + i + '" value="' + A.esc(k.barcode) + '" style="width:110px" placeholder="Optional"' + dis + '></td>' +
        '<td>' + (admin ? '<button class="icon-btn" type="button" data-pdel="' + i + '" aria-label="Remove pack">' + A.icon('trash', 18) + '</button>' : '') + '</td></tr>').join('') : '<tr><td class="muted small">No packs. Sold only by the ' + A.esc(unit) + '.</td></tr>';
      A.$$('[data-pf]', m).forEach(inp => inp.oninput = () => { packs[+inp.dataset.pi][inp.dataset.pf] = inp.value; });
      A.$$('[data-pdel]', m).forEach(b => b.onclick = () => { packs.splice(+b.dataset.pdel, 1); drawPacks(); });
    };
    drawPacks();
    A.$('#f-unit').addEventListener('change', drawPacks);
    // The same item entered twice under slightly different names splits its stock in two (the old POS
    // needed a "name cleanup" report for this). Liquid points out look-alikes while the name is typed.
    if (!p && !from) {
      let all = null, timer = 0;
      const norm = x => String(x || '').toLowerCase().replace(/(\d)\s*(mm|cm|m|kg|in|inch|inches|["”])(?![a-z])/g, '$1 $2').replace(/["”]|\binch(es)?\b|\bin\b/g, ' inch').replace(/[^a-z0-9]+/g, ' ').trim();
      A.$('#f-name').addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const name = A.$('#f-name').value.trim(), out = A.$('#f-same');
          if (!out) return;
          if (name.length < 4) { out.classList.add('hidden'); return; }
          if (!all) all = await A.call('listProducts', { includeInactive: true }).catch(() => []);
          const n = norm(name);
          const same = all.filter(x => norm(x.name) === n || (A.matchScore(n, norm(x.name)) >= 0.9 && A.matchScore(norm(x.name), n) >= 0.9)).slice(0, 3);
          out.innerHTML = same.length ? A.icon('help', 14) + ' Already in Liquid: ' + same.map(x => '<b>' + A.esc(x.name) + '</b> (' + A.esc(x.code) + (x.active ? '' : ', switched off') + ')').join(', ') + '. If it is the same item, use that one so its stock stays in one place.' : '';
          out.classList.toggle('hidden', !same.length);
        }, 250);
      });
    }
    const ap = A.$('#f-addpack'); if (ap) ap.onclick = () => { packs.push({ name: '', factor: '', price: '', barcode: '' }); drawPacks(); const last = A.$$('[data-pf="name"]', m).pop(); if (last) last.focus(); };
    m.querySelector('[data-save]').onclick = async () => {
      const g = id => A.$('#f-' + id).value;
      const base = g('name').trim(), size = g('size').trim();
      // A new product must not take a code that is already used: saving would otherwise overwrite that product.
      const taken = !p && (all || []).find(x => x.code.toLowerCase() === g('code').trim().toLowerCase());
      if (taken) return A.toast('The code ' + taken.code + ' is already used by ' + taken.name + '. Choose another code.', 'err');
      // A size added twice would split its stock in two.
      const full = (sz.joined && size ? base + ' ' + size : base).toLowerCase();
      const twin = from && (all || []).find(x => x.name.toLowerCase() === full);
      if (twin) return A.toast(twin.name + ' is already in Liquid (' + twin.code + ').', 'err');
      const r = await A.try('upsertProduct', { code: p ? p.code : g('code').trim(), name: sz.joined && size ? base + ' ' + size : base, barcode: g('barcode'), category: g('category'), unit: g('unit'),
        price: A.$('#f-price').disabled ? v.price : g('price'), wholesalePrice: A.$('#f-wprice').disabled ? undefined : g('wprice'), vatClass: A.$('#f-vat').value, reorderLevel: A.num(g('rl')), reorderQty: v.reorderQty, supplier: g('sup'), img: v.img, variant: size, active: A.$('#f-active').checked,
        packs: admin ? packs.filter(k => String(k.name).trim() || String(k.factor).trim()).map(k => ({ name: k.name, factor: A.num(k.factor), price: k.price, barcode: k.barcode })) : undefined });
      if (r) { A.closeModal(); A.toast('Saved.', 'ok'); A.go('products'); }
    };
  }

  function openingStock(products) {
    const ed = lineEditor(products, [{ label: 'Quantity', key: 'qty' }, { label: 'Buying price KSh', key: 'unitCost' }, { label: 'Date arrived', key: 'date', type: 'date' }].concat(A.usesExpiry() ? [{ label: 'Expires', key: 'expiry', type: 'date' }] : []));
    const m = A.modal('<div class="mh"><h2>Opening stock at ' + A.esc(A.branchName()) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      '<p class="muted">Record what is already on the shelves when you start. If the same product came in at different prices, add it once per price. Date is optional (YYYY-MM-DD).</p>' + ed.html +
      '<div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Save opening stock</button></div>', { wide: true });
    ed.mount(m);
    m.querySelector('[data-go]').onclick = async () => {
      const lines = ed.lines.filter(l => A.num(l.qty) > 0).map(l => ({ code: l.code, qty: A.num(l.qty), unitCost: A.num(l.unitCost), date: l.date || undefined, expiry: l.expiry || undefined }));
      if (!lines.length) return A.toast('Type a quantity for at least one product.', 'err');
      if (await A.try('addOpeningStock', { branchId: A.branchId(), lines }) !== null) { A.closeModal(); A.toast('Opening stock saved.', 'ok'); }
    };
  }

  /* ================= DELIVERIES (purchase orders and goods received) ================= */
  function purTabs() {
    const t = (k, label) => '<button data-pt="' + k + '" class="' + (purTab === k ? 'on' : '') + '">' + label + '</button>';
    return '<div class="tabs" id="ptabs" style="margin-bottom:14px">' + t('orders', 'Orders') + t('received', 'Deliveries received') + t('toorder', 'What to order') + t('owed', 'Owed to suppliers') + '</div>';
  }

  /* What to order: from what this branch really sold and used, what it has and what is already on order.
   * Grouped by supplier; each group becomes one purchase order, or a message to send the supplier. */
  const toOrder = { branchId: null, days: 30, cover: 14, edits: {}, off: {} };
  A.openWhatToOrder = () => { purTab = 'toorder'; A.go('purchases'); };
  async function whatToOrder(el) {
    if (!toOrder.branchId || !A.state.branches.find(b => b.id === toOrder.branchId)) toOrder.branchId = A.branchId() || (A.state.branches[0] || {}).id;
    const w = await A.call('whatToOrder', { branchId: toOrder.branchId, days: toOrder.days, coverDays: toOrder.cover });
    const key = l => w.branchId + '|' + l.code;
    const qtyOf = l => (toOrder.edits[key(l)] !== undefined ? toOrder.edits[key(l)] : l.qty);
    const on = l => !toOrder.off[key(l)] && qtyOf(l) > 0;
    const groups = {};
    w.lines.forEach(l => { (groups[l.supplier || ''] = groups[l.supplier || ''] || []).push(l); });
    const names = Object.keys(groups).sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
    const seg = (id, val, opts) => '<div class="seg" id="' + id + '">' + opts.map(o => '<button data-v="' + o[0] + '" class="' + (o[0] === val ? 'on' : '') + '">' + o[1] + '</button>').join('') + '</div>';
    const out = w.lines.filter(l => l.urgency === 'out').length, soon = w.lines.filter(l => l.urgency === 'soon').length;
    const total = () => w.lines.filter(on).reduce((t, l) => t + Math.round(qtyOf(l) * l.unitCostCents), 0);
    const left = l => l.urgency === 'out' ? '<span class="pill bad">Out now</span>' : l.daysLeft === null ? '<span class="pill low">At reorder level</span>' :
      '<span class="pill ' + (l.urgency === 'soon' ? 'low' : '') + '">' + (l.daysLeft < 1 ? 'Under a day' : Math.floor(l.daysLeft) + (Math.floor(l.daysLeft) === 1 ? ' day' : ' days')) + '</span>';
    el.innerHTML = purTabs() +
      '<div class="row" style="gap:14px;flex-wrap:wrap;align-items:flex-end;margin-bottom:14px">' +
        '<label class="field" style="margin:0"><span>Branch</span><select id="tobr">' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === w.branchId ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>' +
        '<div><div class="small muted" style="margin-bottom:4px">Based on what sold in the last</div>' + seg('todays', toOrder.days, [[14, '2 weeks'], [30, 'Month'], [90, '3 months']]) + '</div>' +
        '<div><div class="small muted" style="margin-bottom:4px">Order enough for</div>' + seg('tocover', toOrder.cover, [[7, '1 week'], [14, '2 weeks'], [30, 'Month']]) + '</div></div>' +
      '<div class="kpis"><div class="kpi pop"><div class="l">Products to order</div><div class="v">' + w.lines.length + '</div></div>' +
        '<div class="kpi pop"><div class="l">Out of stock now</div><div class="v ' + (out ? 'bad' : '') + '">' + out + '</div></div>' +
        '<div class="kpi pop"><div class="l">Running low</div><div class="v ' + (soon ? 'warn' : '') + '">' + soon + '</div></div>' +
        '<div class="kpi pop"><div class="l">Cost at last buying prices</div><div class="v" id="tototal">' + A.money(total()) + '</div></div></div>' +
      '<p class="small muted">Worked out from what ' + A.esc(w.branch) + ' really sold (less voided sales) and sent to jobs, what it has now and what is already ordered but not delivered. Products with a reorder level never go below it. Change any amount, untick what you do not want, then make the order.</p>' +
      (w.lines.length ? names.map((n, gi) => '<div class="card" style="padding:6px 8px;margin-bottom:14px"><div class="row" style="padding:10px 10px 6px;gap:10px;flex-wrap:wrap"><h3 class="grow" style="margin:0">' + (n ? A.esc(n) : 'No supplier yet') + '</h3>' +
          '<button class="btn small" data-wa="' + gi + '">Copy for WhatsApp</button><button class="btn primary small" data-mk="' + gi + '">Make order</button></div>' +
          '<table class="t"><tr><th></th><th>Product</th><th class="num">Used a day</th><th class="num">On hand</th><th class="num">On order</th><th>Lasts</th><th class="num">Order</th><th class="num">Cost</th></tr>' +
          groups[n].map(l => '<tr><td class="sel"><input type="checkbox" data-on="' + A.esc(l.code) + '"' + (on(l) ? ' checked' : '') + '></td>' +
            '<td><b>' + A.esc(l.name) + '</b><div class="small muted">' + A.esc(l.code) + (l.reorderLevel ? ' · reorder at ' + l.reorderLevel : '') + '</div></td>' +
            '<td class="num">' + l.perDay + '</td><td class="num">' + l.onHand + '</td><td class="num">' + (l.onOrder || '') + '</td><td>' + left(l) + '</td>' +
            '<td class="num"><input type="text" inputmode="decimal" data-q="' + A.esc(l.code) + '" value="' + qtyOf(l) + '" style="width:80px;text-align:right"> <span class="small muted">' + A.esc(l.unit) + '</span>' +
              (l.pack ? '<div class="small muted">' + l.pack.count + ' x ' + A.esc(l.pack.name) + '</div>' : '') + '</td>' +
            '<td class="num" data-c="' + A.esc(l.code) + '">' + (l.unitCostCents ? A.money(Math.round(qtyOf(l) * l.unitCostCents)) : '<span class="muted">No price yet</span>') + '</td></tr>').join('') +
          '</table></div>').join('')
        : '<div class="card empty">Nothing to order for ' + A.esc(w.branch) + ' right now. Everything that sells has enough stock for the time you chose.</div>');
    wirePurTabs();
    A.$('#tobr').onchange = e => { toOrder.branchId = e.target.value; A.go('purchases'); };
    A.$$('#todays [data-v]').forEach(b => b.onclick = () => { toOrder.days = +b.dataset.v; toOrder.edits = {}; A.go('purchases'); });
    A.$$('#tocover [data-v]').forEach(b => b.onclick = () => { toOrder.cover = +b.dataset.v; toOrder.edits = {}; A.go('purchases'); });
    const find = code => w.lines.find(l => l.code === code);
    const refresh = l => { const c = el.querySelector('[data-c="' + CSS.escape(l.code) + '"]'); if (c && l.unitCostCents) c.textContent = A.money(Math.round(qtyOf(l) * l.unitCostCents)); A.$('#tototal').textContent = A.money(total()); };
    A.$$('[data-q]').forEach(i => i.oninput = () => { const l = find(i.dataset.q); toOrder.edits[key(l)] = Math.max(0, A.num(i.value)); refresh(l); });
    A.$$('[data-on]').forEach(i => i.onchange = () => { const l = find(i.dataset.on); toOrder.off[key(l)] = !i.checked; refresh(l); });
    const picked = gi => groups[names[gi]].filter(on);
    A.$$('[data-wa]').forEach(b => b.onclick = async () => {
      const ls = picked(+b.dataset.wa);
      if (!ls.length) { A.toast('Tick at least one product.', 'err'); return; }
      const co = (A.state.settings && A.state.settings.company && A.state.settings.company.name) || '';
      const text = 'Order from ' + co + ', ' + w.branch + ':\n' + ls.map(l => '- ' + qtyOf(l) + ' ' + l.unit + ' ' + l.name + (l.pack ? ' (' + Math.round(qtyOf(l) / l.pack.factor * 100) / 100 + ' x ' + l.pack.name + ')' : '')).join('\n') + '\nThank you.';
      try { await navigator.clipboard.writeText(text); A.toast('Copied. Paste it into WhatsApp to the supplier.', 'ok'); }
      catch (e) { A.toast('Could not copy on this device.', 'err'); }
    });
    A.$$('[data-mk]').forEach(b => b.onclick = async () => {
      const gi = +b.dataset.mk, ls = picked(gi);
      if (!ls.length) { A.toast('Tick at least one product.', 'err'); return; }
      b.disabled = true;
      const r = await A.try('createPO', { supplier: names[gi], branchId: w.branchId, note: 'From What to order', lines: ls.map(l => ({ code: l.code, qty: qtyOf(l), unitCost: l.unitCostCents / 100 })) });
      b.disabled = false;
      if (r) { toOrder.edits = {}; A.toast('Order ' + r.number + ' saved. It counts as on order now.', 'ok'); A.go('purchases'); }
    });
  }
  function wirePurTabs() { A.$$('#ptabs [data-pt]').forEach(b => b.onclick = () => { purTab = b.dataset.pt; A.go('purchases'); }); }

  /* Every delivery received (with or without an order), what is left on the shelf from each line, and sending
   * goods back to the supplier from the delivery they came in on. */
  let recvQ = '';
  async function received(el) {
    const list = await A.call('listReceipts', { q: recvQ.trim() || undefined });
    const admin = A.isApprover(A.state.user);
    el.innerHTML = purTabs() + '<div class="row" style="margin-bottom:14px"><div class="search grow">' + A.icon('search') + '<input id="rq" type="search" placeholder="Search by delivery number, supplier or invoice number" value="' + A.esc(recvQ) + '"></div></div>' +
      '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Delivery</th><th>Date</th><th>Supplier</th><th>Branch</th><th>Invoice</th><th class="num">Value</th><th>Paid</th><th class="num">Sent back</th><th></th></tr>' +
      (list.map(d => '<tr class="click" data-rv="' + d.id + '"><td><b>' + A.esc(d.number) + '</b></td><td>' + A.date(d.at) + '</td><td>' + A.esc(d.supplier || '') + '</td><td>' + A.esc(d.branch) + '</td>' +
        '<td class="small">' + A.esc(d.invoiceNo || '') + '</td><td class="num">' + A.money(d.totalCents || 0) + '</td><td>' + (d.onCredit ? '<span class="pill low">On credit</span>' : '<span class="pill ok">Paid</span>') + '</td>' +
        '<td class="num">' + (d.sentBackCents ? A.money(d.sentBackCents) : '') + '</td>' +
        '<td class="right">' + (admin && d.supplier && d.lines.some(l => l.left > 0) ? '<button class="btn small" data-back="' + d.id + '" data-tip="Send some of these goods back to ' + A.esc(d.supplier) + ' (damaged, wrong size, not ordered).">Send back</button>' : '') + '</td></tr>').join('') ||
        '<tr><td colspan="9" class="empty">' + (recvQ ? 'No delivery matches “' + A.esc(recvQ) + '”.' : 'No deliveries yet. Use Orders > Receive a delivery.') + '</td></tr>') + '</table></div>';
    wirePurTabs();
    const q = A.$('#rq'); let t = 0;
    q.oninput = () => { clearTimeout(t); t = setTimeout(async () => { recvQ = q.value; await received(el); const n = A.$('#rq'); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250); };
    A.$$('[data-rv]', el).forEach(r => r.onclick = e => { if (e.target.closest('[data-back]')) return; showDelivery(list.find(d => d.id === r.dataset.rv)); });
    A.$$('[data-back]', el).forEach(b => b.onclick = () => sendBack(list.find(d => d.id === b.dataset.back), () => received(el)));
  }
  const SETTLE_HOW = { cash: 'cash', mpesa: 'M-Pesa', bank: 'bank', cheque: 'cheque' };
  function showDelivery(d) {
    if (!d) return;
    const m = A.modal('<div class="mh"><h2>Delivery ' + A.esc(d.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted" style="margin-top:0">' + A.esc([d.supplier, d.branch, A.date(d.at), d.user ? 'received by ' + d.user : '', d.invoiceNo ? 'invoice ' + d.invoiceNo : ''].filter(Boolean).join(' · ')) + '</p>' +
      '<table class="t"><tr><th>Product</th><th class="num">Buying price</th><th class="num">Received</th><th class="num">Sent back</th><th class="num">Still here</th></tr>' +
      d.lines.map(l => '<tr><td><b>' + A.esc(l.name) + '</b> <span class="small muted">' + A.esc(l.code) + '</span></td><td class="num">' + A.money(l.unitCostCents) + '</td><td class="num">' + A.qty(l.received) + ' ' + A.esc(l.unit) + '</td>' +
        '<td class="num">' + (l.sentBack ? A.qty(l.sentBack) : '') + '</td><td class="num">' + A.qty(l.left) + '</td></tr>').join('') + '</table>' +
      (d.returns.length ? '<h3 style="margin:16px 0 6px">Sent back</h3><table class="t">' + d.returns.map(r => '<tr><td><b>' + A.esc(r.number) + '</b></td><td>' + A.date(r.at) + '</td><td>' + A.esc(r.reason) + '</td><td class="small">' +
        (r.settle === 'credit' ? 'Taken off the bill' : 'Paid back by ' + (SETTLE_HOW[r.method] || r.method) + (r.ref ? ' ' + A.esc(r.ref) : '')) + (r.user ? ' · ' + A.esc(r.user) : '') + '</td><td class="num">' + A.money(r.totalCents) + '</td></tr>').join('') + '</table>' : '') +
      '<p class="small muted" style="margin-bottom:0">"Still here" counts only what is still at ' + A.esc(d.branch) + ' from this delivery; goods already sold, moved or sent back are not counted.</p>', { wide: true });
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
  }
  function sendBack(d, done) {
    if (!d) return;
    const lines = d.lines.filter(l => l.left > 0), qty = {};
    let settle = 'credit', method = 'mpesa';
    const m = A.modal('<div class="mh"><h2>Send goods back to ' + A.esc(d.supplier) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted" style="margin-top:0">From delivery <b>' + A.esc(d.number) + '</b> at ' + A.esc(d.branch) + ', ' + A.date(d.at) + '. The goods leave at the price you bought them for, so your stock value and profit stay exact.</p>' +
      '<table class="t"><tr><th>Product</th><th class="num">Buying price</th><th class="num">Still here</th><th class="num">Send back</th></tr>' +
      lines.map(l => '<tr><td><b>' + A.esc(l.name) + '</b></td><td class="num">' + A.money(l.unitCostCents) + '</td><td class="num">' + A.qty(l.left) + ' ' + A.esc(l.unit) + '</td>' +
        '<td class="num"><input data-bq="' + A.esc(l.batchId) + '" inputmode="decimal" style="width:90px;text-align:right" placeholder="0"></td></tr>').join('') + '</table>' +
      '<label class="field" style="margin-top:12px"><span>Why are they going back?</span><input id="sb-why" type="text" placeholder="For example: damaged, wrong size, not what was ordered"></label>' +
      (d.onCredit ? '<p class="small" style="margin:4px 0 0">This delivery was taken on credit, so the value comes off what you owe ' + A.esc(d.supplier) + '.</p>'
        : '<div class="field"><span>How does ' + A.esc(d.supplier) + ' settle it?</span><div class="seg" id="sb-settle"><button data-v="credit" class="on">Keep it as credit with them</button><button data-v="refund">They pay the money back</button></div></div>' +
          '<div class="cols-2 hidden" id="sb-refund"><label class="field"><span>Paid back by</span><select id="sb-method">' + Object.keys(SETTLE_HOW).map(k => '<option value="' + k + '"' + (k === method ? ' selected' : '') + '>' + SETTLE_HOW[k].replace(/^./, c => c.toUpperCase()) + '</option>').join('') + '</select></label>' +
          '<label class="field"><span>M-Pesa code or reference (optional)</span><input id="sb-ref" type="text"></label></div>') +
      '<div class="row end" style="margin-top:14px"><span class="grow small" id="sb-total"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="sb-go" disabled>Send back</button></div>', { wide: true });
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const total = () => {
      let c = 0, bad = '';
      lines.forEach(l => { const q = A.num(qty[l.batchId] || 0); if (q > l.left + 0.0005) bad = 'Only ' + A.qty(l.left) + ' ' + l.unit + ' of ' + l.name + ' is still here.'; if (q > 0) c += Math.round(l.unitCostCents * q); });
      A.$('#sb-total').innerHTML = bad ? '<span class="bad">' + A.esc(bad) + '</span>' : c ? 'Value going back: <b>' + A.money(c) + '</b>' : '';
      A.$('#sb-go').disabled = !c || !!bad;
    };
    A.$$('[data-bq]', m).forEach(i => i.oninput = () => { qty[i.dataset.bq] = i.value; total(); });
    const seg = A.$('#sb-settle');
    if (seg) A.$$('button', seg).forEach(b => b.onclick = () => { settle = b.dataset.v; A.$$('button', seg).forEach(x => x.classList.toggle('on', x === b)); A.$('#sb-refund').classList.toggle('hidden', settle !== 'refund'); });
    A.$('#sb-go').onclick = async () => {
      const r = await A.try('returnToSupplier', { receiptId: d.id, reason: A.$('#sb-why').value, settle, method: A.$('#sb-method') ? A.$('#sb-method').value : undefined, ref: A.$('#sb-ref') ? A.$('#sb-ref').value : undefined,
        lines: lines.map(l => ({ batchId: l.batchId, qty: A.num(qty[l.batchId] || 0) })).filter(l => l.qty > 0) });
      if (r) { A.closeModal(); A.toast(r.number + ': ' + A.money(r.totalCents) + ' sent back to ' + d.supplier + (r.settle === 'credit' ? ', taken off the bill.' : ', paid back.'), 'ok'); if (done) done(); }
    };
  }

  /* What the business owes each supplier for deliveries taken on credit, and paying them. */
  async function owedToSuppliers(el) {
    const list = await A.call('supplierBalances');
    const owed = list.reduce((t, x) => t + Math.max(0, x.owedCents), 0);
    el.innerHTML = purTabs() + '<div class="kpis"><div class="kpi pop"><div class="l">Owed to suppliers</div><div class="v ' + (owed ? 'warn' : '') + '">' + A.money(owed) + '</div></div>' +
      '<div class="kpi pop"><div class="l">Suppliers owed</div><div class="v">' + list.filter(x => x.owedCents > 0).length + '</div></div>' +
      '<div class="kpi pop"><div class="l">Past their pay-by date</div><div class="v ' + (list.some(x => x.overdue) ? 'bad' : '') + '">' + list.filter(x => x.overdue).length + '</div></div></div>' +
      '<div class="row end" style="margin-top:12px">' + A.exportButtons('supplierBalances') + '</div>' +
      '<p class="small muted" style="margin:12px 0">A delivery marked "On credit" adds its value here. Payments settle the oldest delivery first. Nothing here changes stock or profit; it is what you still have to pay.</p>' +
      '<div class="card" style="padding:6px 8px"><table class="t" id="sowe"><tr><th>Supplier</th><th class="num">Owed</th><th>Oldest unpaid</th><th>Pay by</th><th>Last paid</th><th></th></tr>' +
      (list.map(x => '<tr class="click" data-sst="' + A.esc(x.name) + '"><td><b>' + A.esc(x.name) + '</b></td><td class="num ' + (x.owedCents > 0 ? 'warn' : '') + '">' + A.money(x.owedCents) + '</td>' +
        '<td class="small">' + (x.oldestNumber ? A.esc(x.oldestNumber) + ', ' + A.date(x.oldestAt) : '<span class="muted">All paid</span>') + '</td>' +
        '<td class="small">' + (x.dueOn ? A.esc(A.dayText(x.dueOn)) + (x.overdue ? ' <span class="pill out">Overdue</span>' : '') : '') + '</td><td class="small">' + (x.lastPaidAt ? A.date(x.lastPaidAt) : '') + '</td>' +
        '<td class="num">' + (x.owedCents > 0 ? '<button class="btn small primary" data-spay="' + A.esc(x.name) + '">Pay</button>' : '') + '</td></tr>').join('') ||
        '<tr><td colspan="6" class="empty">Nothing owed. When a delivery comes on credit, choose "On credit (pay later)" while receiving it.</td></tr>') + '</table></div>';
    wirePurTabs();
    A.$$('[data-spay]').forEach(b => b.onclick = e => { e.stopPropagation(); paySupplier(list.find(x => x.name === b.dataset.spay)); });
    A.$$('[data-sst]').forEach(r => r.onclick = () => supplierStatement(r.dataset.sst));
    A.wireExport(el);
  }
  function paySupplier(x) {
    const m = A.modal('<div class="mh"><h2>Pay ' + A.esc(x.name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">Owed now: <b>' + A.money(x.owedCents) + '</b></p>' +
      '<div class="cols-2"><label class="field"><span>Amount KSh</span><input id="spa" inputmode="decimal" value="' + (x.owedCents / 100) + '"></label>' +
      '<label class="field"><span>Paid by</span><select id="spm"><option value="bank">Bank</option><option value="mpesa">M-Pesa</option><option value="cash">Cash</option><option value="cheque">Cheque</option></select></label></div>' +
      '<div class="cols-2"><label class="field"><span>Reference (optional)</span><input id="spr" type="text" placeholder="e.g. EFT or cheque number"></label><label class="field"><span>Note (optional)</span><input id="spn" type="text"></label></div>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="spgo">' + A.icon('check', 18) + ' Record payment</button></div>');
    A.$('#spgo').onclick = async () => {
      const r = await A.try('paySupplier', { supplier: x.name, amount: A.$('#spa').value, method: A.$('#spm').value, ref: A.$('#spr').value, note: A.$('#spn').value, branchId: A.branchId() });
      if (!r) return;
      A.closeModal(); A.toast('Payment ' + r.number + ' recorded. Still owed: ' + A.money(r.owedCents) + '.', 'ok'); A.go('purchases');
    };
  }
  async function supplierStatement(name) {
    const st = await A.try('supplierStatement', { supplier: name }); if (!st) return;
    const m = A.modal('<div class="mh"><h2>' + A.esc(st.name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">Every delivery on credit and every payment, oldest first. Owed now: <b>' + A.money(st.owedCents) + '</b></p>' +
      '<div style="max-height:60vh;overflow:auto"><table class="t small"><tr><th>Date</th><th>What</th><th class="num">Amount</th><th class="num">Owed after</th></tr>' +
      '<div class="row end" id="ssx" style="margin:-4px 0 8px">' + A.exportButtons('supplierStatement') + '</div>' +
      st.rows.map(r => '<tr><td>' + A.date(r.at) + '</td><td>' + A.esc(r.what).replace(/due (\d{4}-\d{2}-\d{2})/, (x, d) => 'pay by ' + A.dayText(d)) + '</td><td class="num ' + (r.cents < 0 ? 'change-pos' : '') + '">' + A.money(r.cents) + '</td><td class="num"><b>' + A.money(r.balanceCents) + '</b></td></tr>').join('') + '</table></div>', { wide: true });
    A.wireExport(m, { supplier: st.name });
    A.reveal && A.reveal(m);
  }

  /* Paid now, or on credit with an optional pay-by date. */
  function payChoice(m) {
    let credit = false;
    A.$$('[data-pay-seg] button', m).forEach(b => b.onclick = () => {
      credit = b.dataset.pv === 'credit';
      A.$$('[data-pay-seg] button', m).forEach(x => x.classList.toggle('on', x === b));
      m.querySelector('[data-due]').style.display = credit ? '' : 'none';
    });
    return { credit: () => credit, due: () => credit ? (A.$('#due', m).value || undefined) : undefined };
  }

  let purTab = 'orders';
  A.views.purchases = async function (el) {
    if (purTab === 'owed') return owedToSuppliers(el);
    if (purTab === 'toorder') return whatToOrder(el);
    if (purTab === 'received') return received(el);
    const [pos, products, suppliers] = await Promise.all([A.call('listPOs'), A.call('listProducts', {}), A.call('listSuppliers')]);
    const ST = { open: ['info', 'Waiting'], partial: ['low', 'Part delivered'], received: ['ok', 'Delivered'], cancelled: ['', 'Cancelled'] };
    el.innerHTML = purTabs() + '<div class="row" style="margin-bottom:14px"><p class="muted grow" style="margin:0">Every delivery becomes its own batch with its date and buying price, so profit is always worked out from what you really paid.</p>' +
      A.previewButton('purchaseOrders', 'Print orders') + '<button class="btn" id="newpo">' + A.icon('plus') + ' New order</button><button class="btn primary" id="direct">' + A.icon('box') + ' Receive a delivery</button></div>' +
      '<div class="card" style="padding:6px 8px"><table class="t"><tr><th>Order</th><th>Date</th><th>Supplier</th><th>Branch</th><th>Status</th><th class="num">Lines</th><th></th></tr>' +
      (pos.map(po => '<tr><td><b>' + A.esc(po.number) + '</b></td><td>' + A.date(po.at) + '</td><td>' + A.esc(po.supplier || '') + '</td><td>' + A.esc(po.branch) + '</td>' +
        '<td><span class="pill ' + ST[po.status][0] + '">' + ST[po.status][1] + '</span></td><td class="num">' + po.lines.length + '</td>' +
        '<td class="right">' + (po.status === 'open' || po.status === 'partial' ? '<button class="btn small" data-recv="' + po.id + '">Receive</button>' : '') + (po.status === 'open' ? ' <button class="btn ghost small" data-cancel="' + po.id + '">Cancel</button>' : '') + '</td></tr>').join('') ||
        '<tr><td colspan="7" class="empty">No orders yet.</td></tr>') + '</table></div>';
    wirePurTabs();
    const supOpts = '<datalist id="sups">' + suppliers.map(s => '<option value="' + A.esc(s.name) + '">').join('') + '</datalist>';
    A.wirePreview(el);
    A.$('#newpo').onclick = () => {
      const ed = lineEditor(products, [{ label: 'Quantity', key: 'qty' }, { label: 'Buying price KSh, each', key: 'unitCost' }], null, { packs: true });
      const m = A.modal('<div class="mh"><h2>New purchase order</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' + supOpts +
        '<div class="cols-2"><label class="field"><span>Supplier</span><input id="sup" list="sups" type="text"></label><label class="field"><span>Deliver to</span><select id="br">' +
        A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === A.branchId() ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label></div>' + ed.html +
        '<div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Save order</button></div>', { wide: true });
      ed.mount(m);
      m.querySelector('[data-go]').onclick = async () => {
        const r = await A.try('createPO', { supplier: A.$('#sup').value, branchId: A.$('#br').value, lines: ed.lines.map(l => ({ code: l.code, qty: A.num(l.qty), pack: l.pack || undefined, unitCost: A.num(l.unitCost) })) });
        if (r) { A.closeModal(); A.toast('Order ' + r.number + ' saved.', 'ok'); A.go('purchases'); }
      };
    };
    A.$('#direct').onclick = () => {
      const ed = lineEditor(products, [{ label: 'Quantity', key: 'qty' }, { label: 'Buying price KSh, each', key: 'unitCost' }].concat(A.usesExpiry() ? [{ label: 'Expires', key: 'expiry', type: 'date' }] : []), null, { packs: true });
      const m = A.modal('<div class="mh"><h2>Receive a delivery at ' + A.esc(A.branchName()) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' + supOpts +
        '<div class="cols-2"><label class="field"><span>Supplier</span><input id="sup" list="sups" type="text"></label><label class="field"><span>Date it arrived</span><input id="dt" type="date" value="' + new Date().toISOString().slice(0, 10) + '"></label></div>' + ed.html +
        '<div class="cols-2"><label class="field"><span>Supplier invoice number (optional)</span><input id="invno" type="text"></label><label class="field"><span>Invoice total KSh (optional, checked against the lines)</span><input id="invtot" inputmode="decimal"></label></div>' +
        '<div class="cols-2 paybox"><div class="field pay"><span>Payment for this delivery</span><div class="seg" data-pay-seg><button data-pv="paid" class="on">Paid now</button><button data-pv="credit">On credit (pay later)</button></div></div>' +
        '<label class="field" data-due style="display:none"><span>Pay by (optional)</span><input id="due" type="date"></label></div>' +
        '<div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Add to stock</button></div>', { wide: true });
      ed.mount(m);
      const pay = payChoice(m);
      m.querySelector('[data-go]').onclick = async () => {
        const r = await A.try('receiveGoods', { branchId: A.branchId(), supplier: A.$('#sup').value, date: A.$('#dt').value, invoiceNo: A.$('#invno').value, invoiceTotal: A.$('#invtot').value, onCredit: pay.credit(), dueOn: pay.due(), lines: ed.lines.map(l => ({ code: l.code, qty: A.num(l.qty), pack: l.pack || undefined, unitCost: l.unitCost, expiry: l.expiry || undefined })) });
        if (r) { A.closeModal(); A.toast('Delivery ' + r.number + ' added to stock' + (r.onCredit ? '. ' + A.money(r.totalCents) + ' is now owed to the supplier.' : '.'), 'ok'); A.go('purchases'); }
      };
    };
    A.$$('[data-recv]').forEach(b => b.onclick = () => {
      const po = pos.find(x => x.id === b.dataset.recv);
      const m = A.modal('<div class="mh"><h2>Receive ' + A.esc(po.number) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div><p class="muted">' + A.esc(po.supplier || '') + ' to ' + A.esc(po.branch) + '. Type what actually arrived. If the price changed, type the new buying price.</p>' +
        '<table class="t"><tr><th>Product</th><th class="num">Ordered</th><th class="num">Still due</th><th class="num">Arrived now</th><th class="num">Buying price KSh</th>' + (A.usesExpiry() ? '<th>Expires</th>' : '') + '</tr>' +
        po.lines.map(l => { const due = Math.round((l.qty - l.received_qty) * 1000) / 1000; return '<tr><td>' + A.esc(l.name) + '</td><td class="num">' + A.qty(l.qty) + '</td><td class="num">' + A.qty(due) + '</td>' +
          '<td class="num"><input data-l="' + l.line_no + '" value="' + (due > 0 ? due : 0) + '" style="width:90px;text-align:right" inputmode="decimal"></td><td class="num"><input data-c="' + l.line_no + '" value="' + (l.unit_cost_cents / 100) + '" style="width:110px;text-align:right" inputmode="decimal"></td>' + (A.usesExpiry() ? '<td><input type="date" data-x="' + l.line_no + '" style="width:150px"></td>' : '') + '</tr>'; }).join('') + '</table>' +
        '<label class="field" style="margin-top:12px"><span>Date it arrived</span><input id="dt" type="date" value="' + new Date().toISOString().slice(0, 10) + '"></label>' +
        '<div class="cols-2"><label class="field"><span>Supplier invoice number (optional)</span><input id="invno" type="text"></label><label class="field"><span>Invoice total KSh (optional, checked against the lines)</span><input id="invtot" inputmode="decimal"></label></div>' +
        '<div class="cols-2 paybox"><div class="field pay"><span>Payment for this delivery</span><div class="seg" data-pay-seg><button data-pv="paid" class="on">Paid now</button><button data-pv="credit">On credit (pay later)</button></div></div>' +
        '<label class="field" data-due style="display:none"><span>Pay by (optional)</span><input id="due" type="date"></label></div>' +
        '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Add to stock</button></div>', { wide: true });
      const pay = payChoice(m);
      m.querySelector('[data-go]').onclick = async () => {
        const lines = A.$$('[data-l]', m).map(i => ({ lineNo: +i.dataset.l, qty: A.num(i.value), unitCost: A.$('[data-c="' + i.dataset.l + '"]', m).value, expiry: (A.$('[data-x="' + i.dataset.l + '"]', m) || {}).value || undefined })).filter(l => l.qty > 0);
        const r = await A.try('receiveGoods', { poId: po.id, date: A.$('#dt').value, invoiceNo: A.$('#invno').value, invoiceTotal: A.$('#invtot').value, onCredit: pay.credit(), dueOn: pay.due(), lines });
        if (r) { A.closeModal(); A.toast('Delivery ' + r.number + ' added to stock.', 'ok'); A.go('purchases'); }
      };
    });
    A.$$('[data-cancel]').forEach(b => b.onclick = async () => { if (await A.confirm('Cancel this order?', 'Nothing has been received on it.', 'Cancel order') && await A.try('cancelPO', { id: b.dataset.cancel }) !== null) A.go('purchases'); });
  };

  /* ================= TRANSFERS ================= */
  A.views.transfers = async function (el) {
    const [transfers, products] = await Promise.all([A.call('listTransfers', {}), A.call('listProducts', {})]);
    const here = A.branchId(), admin = A.isApprover(A.state.user);
    const incoming = transfers.filter(t => t.status === 'in_transit' && t.to_branch === here);
    const shortOpen = transfers.filter(t => t.lines.some(l => l.shortfall_status === 'open'));
    const STATUS = { in_transit: ['info', 'On the way'], received: ['ok', 'Received'], received_short: ['low', 'Received short'] };
    el.innerHTML = '<div class="row" style="margin-bottom:14px"><p class="muted grow" style="margin:0">Stock leaves a branch only after an admin approves, and arrives only when the receiving branch confirms what it counted.</p>' +
      A.previewButton('transfers', 'Print') + (A.state.branches.length > 1 ? '<button class="btn primary" id="newt">' + A.icon('transfers') + ' Move stock between branches</button>' : '') + '</div>' +
      (incoming.length ? '<h3>Arriving at ' + A.esc(A.branchName()) + '</h3>' + incoming.map(t => '<div class="req"><div class="top"><span class="pill info">On the way</span><b>' + A.esc(t.number) + '</b><span class="muted">from ' + A.esc(t.from_name) + ', sent ' + A.time(t.sent_at) + ' by ' + A.esc(t.sent_by_name || '') + '</span><span class="grow"></span><button class="btn primary" data-recv="' + t.id + '">Confirm what arrived</button></div>' +
        '<div class="small">' + t.lines.map(l => A.qty(l.qty_sent) + ' ' + A.esc(l.unit) + ' ' + A.esc(l.name)).join(' · ') + '</div></div>').join('') : '') +
      (shortOpen.length ? '<h3 style="margin-top:18px">Missing stock to sort out</h3>' + shortOpen.map(t => t.lines.filter(l => l.shortfall_status === 'open').map(l =>
        '<div class="req"><div class="top"><span class="pill low">Short</span><b>' + A.esc(t.number) + '</b><span>' + A.qty(l.qty_sent - l.qty_received) + ' ' + A.esc(l.unit) + ' ' + A.esc(l.name) + ' sent from ' + A.esc(t.from_name) + ' did not arrive at ' + A.esc(t.to_name) + '</span><span class="grow"></span>' +
        (admin && A.state.device.linked && t.from_branch !== here ? '<span class="muted small">Sort this out on the ' + A.esc(t.from_name) + ' computer</span>' : admin ? '<button class="btn" data-ret="' + t.id + ':' + l.line_no + '">Put back at ' + A.esc(t.from_name) + '</button><button class="btn danger" data-wo="' + t.id + ':' + l.line_no + '">Write off as lost</button>' : '<span class="muted small">Waiting for an admin</span>') + '</div></div>').join('')).join('') : '') +
      '<h3 style="margin-top:18px">All transfers</h3><div class="card" style="padding:6px 8px"><table class="t"><tr><th>Transfer</th><th>From</th><th>To</th><th>Sent</th><th>Status</th><th>Items</th></tr>' +
      (transfers.map(t => '<tr><td><b>' + A.esc(t.number) + '</b></td><td>' + A.esc(t.from_name) + '</td><td>' + A.esc(t.to_name) + '</td><td class="small">' + A.time(t.sent_at) + '</td><td><span class="pill ' + STATUS[t.status][0] + '">' + STATUS[t.status][1] + '</span></td>' +
        '<td class="small">' + t.lines.map(l => A.qty(l.qty_sent) + ' ' + A.esc(l.name) + (l.qty_received != null && l.qty_received !== l.qty_sent ? ' (got ' + A.qty(l.qty_received) + ')' : '')).join(', ') + '</td></tr>').join('') ||
        '<tr><td colspan="6" class="empty">No transfers yet.</td></tr>') + '</table></div>';
    A.wirePreview(el);
    const nb = A.$('#newt');
    const opt = (list, sel) => list.map(b => '<option value="' + b.id + '"' + (b.id === sel ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('');
    /* from: the branch the stock leaves. A branch can also ask another one to send stock to it. */
    const openNew = (from) => {
      const to = from === here ? (A.state.branches.find(b => b.id !== here) || {}).id : here;
      const ed = lineEditor(products, [{ label: 'At ' + A.branchName(from), show: p => A.qty(p.stock[from] || 0) }, { label: 'Send', key: 'qty' }]);
      const m = A.modal('<div class="mh"><h2>Move stock between branches</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
        '<div class="row"><label class="field grow"><span>From</span><select id="from">' + opt(A.state.branches, from) + '</select></label>' +
        '<label class="field grow"><span>To</span><select id="to">' + opt(A.state.branches.filter(b => b.id !== from), to) + '</select></label></div>' + ed.html +
        '<label class="field" style="margin-top:12px"><span>Note</span><input id="why" type="text" placeholder="e.g. Rollers for Kariobangi customer order"></label>' +
        '<p class="small muted">' + (admin ? 'As an admin, the stock leaves now and shows as on the way.' : 'An admin approves first. Then the stock shows as on the way.') + '</p>' +
        '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>' + (admin ? 'Send now' : 'Send for approval') + '</button></div>', { wide: true });
      ed.mount(m);
      m.querySelector('#from').onchange = e => { A.closeModal(); openNew(e.target.value); };
      m.querySelector('[data-go]').onclick = async () => {
        const r = await A.try('requestTransfer', { fromBranchId: m.querySelector('#from').value, toBranchId: m.querySelector('#to').value, reason: A.$('#why').value, lines: ed.lines.filter(l => A.num(l.qty) > 0).map(l => ({ code: l.code, qty: A.num(l.qty) })) });
        if (r) {
          A.closeModal();
          A.toast(r.status === 'pending' ? 'Sent to an admin. Request ' + r.number + '.' : r.applied_at ? 'Sent. It shows as on the way.' : 'Approved. The computer at ' + r.branch + ' sends it when it next syncs.', 'ok');
          A.go('transfers');
        }
      };
    };
    if (nb) nb.onclick = () => openNew(here);
    A.$$('[data-recv]').forEach(b => b.onclick = () => {
      const t = transfers.find(x => x.id === b.dataset.recv);
      const m = A.modal('<div class="mh"><h2>Confirm ' + A.esc(t.number) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
        '<p class="muted">Count what arrived from ' + A.esc(t.from_name) + '. If something is missing, type the number you counted. An admin decides what happens to the rest.</p>' +
        '<table class="t"><tr><th>Product</th><th>Delivery date</th><th class="num">Sent</th><th class="num">Counted</th></tr>' +
        t.lines.map(l => '<tr><td>' + A.esc(l.name) + '</td><td class="small">' + A.date(l.received_at) + '</td><td class="num">' + A.qty(l.qty_sent) + '</td><td class="num"><input data-l="' + l.line_no + '" value="' + l.qty_sent + '" style="width:90px;text-align:right" inputmode="decimal"></td></tr>').join('') + '</table>' +
        '<div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Confirm received</button></div>', { wide: true });
      m.querySelector('[data-go]').onclick = async () => {
        const r = await A.try('receiveTransfer', { transferId: t.id, lines: A.$$('[data-l]', m).map(i => ({ lineNo: +i.dataset.l, qtyReceived: A.num(i.value) })) });
        if (r) { A.closeModal(); A.toast(r.status === 'received' ? 'Received in full.' : 'Received. The missing items are flagged for an admin.', 'ok'); A.go('transfers'); }
      };
    });
    const resolve = (attr, action) => A.$$('[' + attr + ']').forEach(b => b.onclick = async () => {
      const [id, line] = b.getAttribute(attr).split(':');
      if (await A.try('resolveShortfall', { transferId: id, lineNo: +line, action }) !== null) { A.toast('Done.', 'ok'); A.go('transfers'); }
    });
    resolve('data-ret', 'return'); resolve('data-wo', 'write_off');
  };

  /* ================= JOBS =================
   * Work the business does itself: a gate fitted at a site, a production run, an event. Stock is sent to the
   * job and leftovers come back; what stays is the job's materials cost. Costs that name the job are added. */
  A.views.jobs = async function (el) {
    const jobs = await A.call('listJobs', {});
    const open = jobs.filter(j => j.status === 'open'), closed = jobs.filter(j => j.status !== 'open');
    const card = j => '<button class="job-card card" data-job="' + j.id + '"><div class="row"><b class="grow">' + A.esc(j.name) + '</b><span class="pill ' + (j.status === 'open' ? 'info' : '') + '">' + (j.status === 'open' ? 'Open' : 'Closed') + '</span></div>' +
      '<div class="small muted">' + A.esc(j.number) + ' · from ' + A.esc(j.branch) + ' · opened ' + A.date(j.openedAt) + '</div>' +
      '<div class="job-sum"><span><span class="small muted">Materials</span><b>' + A.money(j.materialsCents) + '</b></span><span><span class="small muted">Other costs</span><b>' + A.money(j.expensesCents) + '</b></span><span><span class="small muted">Job cost</span><b>' + A.money(j.totalCents) + '</b></span></div></button>';
    el.innerHTML = '<div class="row" style="margin-bottom:14px"><p class="muted grow" style="margin:0">A job is work you do yourselves, such as fitting a gate at a site. Send it stock, bring back what is left, and add its labour, food and transport. Liquid shows what the job really cost.</p>' +
      A.previewButton('jobs', 'Print') + '<button class="btn primary" id="newjob">' + A.icon('plus') + ' New job</button></div>' +
      (open.length ? '<div class="job-grid">' + open.map(card).join('') + '</div>' : '<div class="card empty">No open jobs. Press New job when work starts at a site.</div>') +
      (closed.length ? '<h3 style="margin-top:20px">Closed jobs</h3><div class="job-grid">' + closed.map(card).join('') + '</div>' : '');
    A.wirePreview(el);
    A.$('#newjob').onclick = () => {
      const m = A.modal('<div class="mh"><h2>New job</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
        '<label class="field"><span>Name of the job</span><input id="jname" type="text" placeholder="e.g. Mwihoko gate" autofocus></label>' +
        '<label class="field"><span>Stock comes from</span><select id="jbr">' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === A.branchId() ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>' +
        '<label class="field"><span>Note (optional)</span><input id="jnote" type="text" placeholder="e.g. Sliding gate for the Kamau house"></label>' +
        '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="jgo">Open job</button></div>');
      A.$$('[data-close]', m).forEach(x => x.onclick = A.closeModal);
      A.$('#jgo', m).onclick = async () => {
        const r = await A.try('openJob', { name: A.$('#jname', m).value, branchId: A.$('#jbr', m).value, note: A.$('#jnote', m).value });
        if (r) { A.closeModal(); A.toast('Job ' + r.number + ' opened.', 'ok'); jobPage(el, r.id); }
      };
    };
    A.$$('[data-job]').forEach(b => b.onclick = () => jobPage(el, b.dataset.job));
  };
  async function jobPage(el, id) {
    const [j, products] = await Promise.all([A.call('getJob', { id }), A.call('listProducts', {})]);
    const live = j.status === 'open';
    const KIND = { out: 'Sent to the job', back: 'Brought back' };
    el.innerHTML = '<div class="row" style="margin-bottom:12px"><button class="btn ghost" id="jback">' + A.icon('back', 18) + ' All jobs</button><div class="grow"></div>' +
      (live ? '<button class="btn" id="jcost">' + A.icon('wallet', 18) + ' Add a cost</button><button class="btn" id="jret">Bring back leftovers</button><button class="btn primary" id="jsend">' + A.icon('box', 18) + ' Send stock</button>' : '') + '</div>' +
      '<div class="card"><div class="row"><h2 class="grow" style="margin:0">' + A.esc(j.name) + '</h2><span class="pill ' + (live ? 'info' : '') + '">' + (live ? 'Open' : 'Closed ' + A.date(j.closedAt)) + '</span></div>' +
      '<p class="small muted" style="margin:4px 0 14px">' + A.esc(j.number) + ' · stock from ' + A.esc(j.branch) + ' · opened ' + A.date(j.openedAt) + (j.note ? ' · ' + A.esc(j.note) : '') + '</p>' +
      '<div class="kpis"><div class="kpi"><div class="l">Materials used</div><div class="v">' + A.money(j.materialsCents) + '</div></div><div class="kpi"><div class="l">Labour, food, transport</div><div class="v">' + A.money(j.expensesCents) + '</div></div>' +
      '<div class="kpi"><div class="l">Job cost so far</div><div class="v">' + A.money(j.totalCents) + '</div></div></div></div>' +
      '<div class="cols-2" style="margin-top:14px"><div class="card"><h3>Materials</h3><table class="t"><tr><th>Product</th><th class="num">Sent</th><th class="num">Back</th><th class="num">Used</th><th class="num">Cost</th></tr>' +
      (j.materials.map(x => '<tr><td>' + A.esc(x.name) + '</td><td class="num">' + A.qty(x.sent) + '</td><td class="num">' + A.qty(x.back) + '</td><td class="num"><b>' + A.qty(x.used) + '</b> ' + A.esc(x.unit) + '</td><td class="num">' + A.money(x.costCents) + '</td></tr>').join('') ||
        '<tr><td colspan="5" class="empty">Nothing sent yet.</td></tr>') + '</table><p class="small muted">Cost is the buying price of the deliveries the stock came from. Leftovers go back to the same deliveries.</p></div>' +
      '<div class="card"><h3>Other costs</h3><table class="t">' + (j.expenses.map(e => '<tr><td>' + A.esc(e.category) + (e.payee ? '<div class="small muted">' + A.esc(e.payee) + '</div>' : '') + '</td><td class="small">' + A.date(e.at) + (e.status === 'asked' ? ' <span class="pill low">Not paid yet</span>' : '') + '</td><td class="num">' + A.money(e.amount_cents) + '</td></tr>').join('') ||
        '<tr><td class="empty">No costs yet. Labour, food and fare paid for this job go here.</td></tr>') + '</table></div></div>' +
      '<div class="card" style="margin-top:14px"><h3>What moved</h3><table class="t"><tr><th>No.</th><th>When</th><th>What</th><th>By</th><th class="num">Value</th></tr>' +
      (j.moves.map(x => '<tr><td>' + A.esc(x.number) + '</td><td class="small">' + A.time(x.at) + '</td><td>' + KIND[x.kind] + ' <span class="small muted">(' + x.lines + ' product' + (x.lines === 1 ? '' : 's') + ')</span></td><td class="small">' + A.esc(x.user || '') + '</td><td class="num ' + (x.kind === 'back' ? 'change-pos' : '') + '">' + (x.kind === 'back' ? '-' : '') + A.money(x.cost_cents) + '</td></tr>').join('') ||
        '<tr><td colspan="5" class="empty">Nothing yet.</td></tr>') + '</table>' +
      (live ? '<div class="row end" style="margin-top:10px"><button class="btn danger" id="jclose">Close this job</button></div>' : '') + '</div>';
    A.$('#jback').onclick = () => A.go('jobs');
    if (!live) return;
    const again = () => jobPage(el, j.id);
    A.$('#jsend').onclick = () => {
      const ed = lineEditor(products, [{ label: 'At ' + A.esc(j.branch), show: p => A.qty(p.stock[j.branchId] || 0) }, { label: 'Send', key: 'qty' }]);
      const m = A.modal('<div class="mh"><h2>Send stock to ' + A.esc(j.name) + '</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' + ed.html +
        '<label class="field" style="margin-top:12px"><span>Note (optional)</span><input id="jn" type="text" placeholder="e.g. Picked up by Alex"></label>' +
        '<p class="small muted">The stock leaves ' + A.esc(j.branch) + ' now, oldest deliveries first, and counts as this job\'s cost until it comes back.</p>' +
        '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Send</button></div>', { wide: true });
      ed.mount(m);
      A.$$('[data-close]', m).forEach(x => x.onclick = A.closeModal);
      m.querySelector('[data-go]').onclick = async () => {
        const r = await A.try('sendToJob', { jobId: j.id, note: A.$('#jn', m).value, lines: ed.lines.filter(l => A.num(l.qty) > 0).map(l => ({ code: l.code, qty: A.num(l.qty) })) });
        if (r) { A.closeModal(); A.toast('Sent: ' + A.money(r.costCents) + ' of stock.', 'ok'); if (A.motion) A.motion.success(); again(); }
      };
    };
    A.$('#jret').onclick = () => {
      const left = j.materials.filter(x => x.used > 0);
      if (!left.length) { A.toast('Nothing from this job is waiting to come back.', 'info'); return; }
      const m = A.modal('<div class="mh"><h2>Bring back leftovers</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
        '<p class="muted">Type what came back to ' + A.esc(j.branch) + '. Leave the rest empty.</p><table class="t"><tr><th>Product</th><th class="num">At the job</th><th class="num">Came back</th></tr>' +
        left.map(x => '<tr><td>' + A.esc(x.name) + '</td><td class="num">' + A.qty(x.used) + ' ' + A.esc(x.unit) + '</td><td class="num"><input data-b="' + A.esc(x.code) + '" inputmode="decimal" style="width:90px;text-align:right" placeholder="0"></td></tr>').join('') + '</table>' +
        '<div class="row end" style="margin-top:12px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go>Put back on the shelf</button></div>', { wide: true });
      A.$$('[data-close]', m).forEach(x => x.onclick = A.closeModal);
      m.querySelector('[data-go]').onclick = async () => {
        const lines = A.$$('[data-b]', m).filter(i => A.num(i.value) > 0).map(i => ({ code: i.dataset.b, qty: A.num(i.value) }));
        if (!lines.length) { A.toast('Type how many came back.', 'err'); return; }
        const r = await A.try('bringBackFromJob', { jobId: j.id, lines });
        if (r) { A.closeModal(); A.toast('Back on the shelf: ' + A.money(r.costCents) + '.', 'ok'); again(); }
      };
    };
    A.$('#jcost').onclick = () => A.recordExpense ? A.recordExpense({ site: j.name, category: 'Casual labour', after: again }) : A.go('expenses');
    A.$('#jclose').onclick = async () => {
      if (!await A.confirm('Close ' + j.name + '?', 'Anything still at the job counts as used. Nothing more can be sent or brought back, and the job keeps its full history.', 'Close job')) { again(); return; }
      if (await A.try('closeJob', { jobId: j.id }) !== null) { A.toast('Job closed.', 'ok'); again(); }
    };
  }

  /* ================= APPROVALS ================= */
  A.describeRequest = function (r) {
    if (r.kind === 'adjust') return '<table class="t"><tr><th>Product</th><th class="num">System said</th><th class="num">Counted</th><th class="num">Change</th></tr>' +
      r.lines.map(l => '<tr><td>' + A.esc(l.name) + '</td><td class="num">' + A.qty(l.from) + ' ' + A.esc(l.unit) + '</td><td class="num">' + A.qty(l.to) + '</td><td class="num ' + (l.change < 0 ? 'change-neg' : 'change-pos') + '">' + (l.change > 0 ? '+' : '') + A.qty(l.change) + '</td></tr>').join('') + '</table>';
    if (r.kind === 'transfer') return '<p style="margin:4px 0 8px">From <b>' + A.esc(r.branch) + '</b> to <b>' + A.esc(r.to_branch) + '</b></p><table class="t"><tr><th>Product</th><th class="num">Send</th><th class="num">At ' + A.esc(r.branch) + ' when asked</th></tr>' +
      r.lines.map(l => '<tr><td>' + A.esc(l.name) + '</td><td class="num"><b>' + A.qty(l.qty) + '</b> ' + A.esc(l.unit) + '</td><td class="num">' + A.qty(l.available) + '</td></tr>').join('') + '</table>';
    if (r.kind === 'void') return '<p>Void sale <b>' + A.esc(r.lines[0].number) + '</b> of ' + A.money(r.lines[0].totalCents) + '. The stock goes back to its batches.</p>';
    return '';
  };
  const KINDS = { adjust: 'Stock count', transfer: 'Transfer', void: 'Void a sale' };
  const RS = { pending: ['low', 'Waiting'], approved: ['ok', 'Approved'], rejected: ['out', 'Rejected'], cancelled: ['', 'Cancelled'] };

  A.views.approvals = async function (el) {
    const me = A.state.user, admin = A.isApprover(me);
    const [all, accounts] = await Promise.all([A.call('listRequests', {}), admin ? A.call('listAccountRequests') : []]);
    const pending = all.filter(r => r.status === 'pending' && (admin || r.requested_by === me.id));
    const done = all.filter(r => r.status !== 'pending' && (admin || r.requested_by === me.id)).slice(0, 40);
    const ROLES = [['cashier', 'Cashier'], ['accountant', 'Accountant'], ['admin', 'Admin']].concat(me.role === 'owner' ? [['owner', 'Owner']] : []);
    const accountHtml = accounts.map(u => '<div class="req"><div class="top"><span class="pill low">New account</span><b>' + A.esc(u.name) + '</b><span class="muted">' + (u.email ? A.esc(u.email) + ' · ' : '') + 'asked at this computer</span></div>' +
      '<p style="margin:0 0 8px">' + A.esc(u.name) + ' wants to sign in to Liquid with their own PIN. Choose what they may do, then approve.</p>' +
      '<div class="row end"><label class="row small">Role <select data-role="' + u.id + '" style="width:auto">' + ROLES.map(r => '<option value="' + r[0] + '">' + r[1] + '</option>').join('') + '</select></label><span class="grow"></span>' +
      '<button class="btn danger" data-acc-no="' + u.id + '">Refuse</button><button class="btn primary" data-acc-yes="' + u.id + '">' + A.icon('check') + ' Approve account</button></div></div>').join('');
    el.innerHTML = accountHtml + '<p class="muted">' + (admin ? 'Nothing below changes stock until you approve it.' : 'Your requests wait here until an admin approves them. An admin standing next to you can approve with their PIN.') + '</p>' +
      (pending.length ? pending.map(r => '<div class="req"><div class="top"><span class="pill low">Waiting</span><b>' + KINDS[r.kind] + ' · ' + A.esc(r.number) + '</b><span class="muted">' + A.esc(r.branch) + ' · asked by ' + A.esc(r.requested_by_name) + ' · ' + A.time(r.at) + '</span></div>' +
        '<p style="margin:0 0 8px"><b>Reason:</b> ' + A.esc(r.reason) + '</p>' + A.describeRequest(r) +
        '<div class="row end" style="margin-top:12px">' + (admin
          ? '<button class="btn danger" data-no="' + r.id + '">Reject</button><button class="btn primary" data-yes="' + r.id + '">' + A.icon('check') + ' Approve</button>'
          : '<button class="btn ghost" data-cancel="' + r.id + '">Withdraw</button><button class="btn" data-pin="' + r.id + '">Admin approves here</button>') + '</div></div>').join('')
        : '<div class="card empty">' + A.icon('approvals', 40) + '<p>Nothing waiting.</p></div>') +
      (done.length ? '<h3 style="margin-top:20px">Decided</h3><div class="card" style="padding:6px 8px"><table class="t"><tr><th>Request</th><th>What</th><th>Branch</th><th>Asked by</th><th>Status</th><th>Decided by</th></tr>' +
        done.map(r => '<tr><td>' + A.esc(r.number) + '</td><td>' + KINDS[r.kind] + '</td><td>' + A.esc(r.branch) + '</td><td>' + A.esc(r.requested_by_name) + '</td><td>' + (r.status === 'approved' && !r.applied_at ? '<span class="pill info">Approved, waiting for the ' + A.esc(r.branch) + ' computer</span>' : '<span class="pill ' + RS[r.status][0] + '">' + RS[r.status][1] + '</span>') + '</td><td class="small">' + A.esc(r.decided_by_name || '') + (r.decision_note ? ' · ' + A.esc(r.decision_note) : '') + '</td></tr>').join('') + '</table></div>' : '');
    A.$$('[data-acc-yes]').forEach(b => b.onclick = async () => { const id = b.dataset.accYes; const r = await A.try('decideAccount', { id, approve: true, role: A.$('[data-role="' + id + '"]').value }); if (r) { A.toast(r.name + ' can now sign in as ' + r.role + '.', 'ok'); A.go('approvals'); } });
    A.$$('[data-acc-no]').forEach(b => b.onclick = async () => { if (!await A.confirm('Refuse this account?', 'They will not be able to sign in. You can switch the account on later in Settings, Staff.', 'Refuse')) return; const r = await A.try('decideAccount', { id: b.dataset.accNo, approve: false }); if (r) A.go('approvals'); });
    const approvedMsg = r => r.applied_at ? 'Approved.' : 'Approved. The computer at ' + r.branch + ' carries it out when it next syncs.';
    A.$$('[data-yes]').forEach(b => b.onclick = async () => { const r = await A.try('decide', { requestId: b.dataset.yes, approve: true }); if (r) { A.toast(approvedMsg(r), 'ok'); A.go('approvals'); } });
    A.$$('[data-no]').forEach(b => b.onclick = () => {
      const m = A.modal('<div class="mh"><h2>Reject this request?</h2></div><label class="field"><span>Note for the person who asked (optional)</span><input id="note" type="text" autofocus></label><div class="row end"><button class="btn" data-close>Back</button><button class="btn danger" data-go>Reject</button></div>');
      m.querySelector('[data-go]').onclick = async () => { if (await A.try('decide', { requestId: b.dataset.no, approve: false, note: A.$('#note').value }) !== null) { A.closeModal(); A.go('approvals'); } };
    });
    A.$$('[data-cancel]').forEach(b => b.onclick = async () => { if (await A.try('cancelRequest', { id: b.dataset.cancel }) !== null) A.go('approvals'); });
    A.$$('[data-pin]').forEach(b => b.onclick = async () => {
      const pin = await A.pinPad('Admin approval', 'An owner or admin types their PIN to approve');
      if (pin === null) return;
      const r = await A.try('approveWithPin', { requestId: b.dataset.pin, pin });
      if (r) { A.toast(approvedMsg(r), 'ok'); A.go('approvals'); }
    });
  };
})();
