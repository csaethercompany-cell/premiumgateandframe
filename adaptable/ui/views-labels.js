/* Barcode labels: pick products and how many of each, pick the sheet or roll, preview, print. */
(function () {
  const A = window.A;
  const pick = { rows: [], layout: localStorage.getItem('liquid.labels.layout') || 'a4-24', price: true, company: true, skip: 0 };

  /* opts.rows: [{ code, copies }] to start with (for example a delivery just received). */
  A.printLabels = async function (opts) {
    const products = (await A.call('listProducts', {})).filter(p => p.active !== false);
    const byCode = {}; products.forEach(p => { byCode[p.code] = p; });
    if (opts && opts.rows) pick.rows = opts.rows.filter(r => byCode[r.code]).map(r => ({ code: r.code, copies: Math.max(1, Math.round(r.copies || 1)) }));
    const L = window.Labels.LAYOUTS;
    const m = A.modal('<div class="mh"><h2>Barcode labels</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="cols-2"><div><div class="search">' + A.icon('search') + '<input id="lb-q" type="search" placeholder="Add a product: name, code or barcode" autofocus></div><div id="lb-hits" class="pal-list" style="max-height:22vh;margin-top:6px"></div>' +
        '<div id="lb-rows" style="margin-top:10px;max-height:34vh;overflow:auto"></div></div>' +
      '<div class="stack"><label class="field"><span>Paper</span><select id="lb-layout">' + Object.keys(L).map(k => '<option value="' + k + '"' + (k === pick.layout ? ' selected' : '') + '>' + L[k].name + '</option>').join('') + '</select></label>' +
        '<label class="field" id="lb-skipf"><span>Labels already used on the first sheet</span><input id="lb-skip" type="text" inputmode="numeric" value="' + pick.skip + '"></label>' +
        '<label class="switch"><input type="checkbox" id="lb-price"' + (pick.price ? ' checked' : '') + '><i></i> Show the price</label>' +
        '<label class="switch"><input type="checkbox" id="lb-co"' + (pick.company ? ' checked' : '') + '><i></i> Show the business name</label>' +
        '<div class="receipt-frame" style="max-height:34vh;padding:10px"><iframe id="lb-prev" aria-label="Preview" style="width:400px;height:300px;flex:none"></iframe></div></div></div>' +
      '<p class="small muted" id="lb-sum"></p>' +
      '<div class="row end"><button class="btn" data-close>Close</button><button class="btn primary" id="lb-go">' + A.icon('print', 18) + ' Print labels</button></div>', { wide: true });
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    const items = () => pick.rows.map(r => { const p = byCode[r.code]; return { code: p.code, name: p.name, barcode: p.barcode, priceCents: p.priceCents, copies: r.copies }; });
    const opt = () => ({ layout: pick.layout, showPrice: pick.price, company: pick.company ? A.state.settings.company.name : '', skip: pick.skip });
    let timer = null;
    const preview = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const f = A.$('#lb-prev'); if (!f) return;
        const lay = L[pick.layout];
        const n = pick.rows.reduce((t, r) => t + r.copies, 0);
        A.$('#lb-skipf').style.display = lay.roll ? 'none' : '';
        A.$('#lb-sum').textContent = n ? n + ' label' + (n === 1 ? '' : 's') + (lay.roll ? '' : ' on ' + Math.ceil((n + pick.skip) / (lay.cols * lay.rows)) + ' sheet' + (Math.ceil((n + pick.skip) / (lay.cols * lay.rows)) === 1 ? '' : 's')) + '.' : 'Add the products to label.';
        if (!n) { f.srcdoc = ''; return; }
        try {
          // Preview the first page only, scaled to fit.
          const first = lay.roll ? items().slice(0, 1).map(x => Object.assign({}, x, { copies: 1 })) : items();
          const html = window.Labels.render(first, opt());
          const w = lay.roll ? lay.w : 210, h = lay.roll ? lay.h : 297, k = Math.min(380 / (w * 3.78), 280 / (h * 3.78));
          f.srcdoc = html.replace('<body>', '<body style="zoom:' + k.toFixed(3) + '">');
        } catch (e) { A.$('#lb-sum').textContent = e.message; }
      }, 120);
    };
    const drawRows = () => {
      A.$('#lb-rows').innerHTML = pick.rows.length ? '<table class="t"><tr><th>Product</th><th>Barcode</th><th class="num">Labels</th><th></th></tr>' + pick.rows.map((r, i) => { const p = byCode[r.code];
        return '<tr><td><b>' + A.esc(p.name) + '</b></td><td class="small">' + A.esc(p.barcode || p.code) + (p.barcode ? '' : ' <span class="muted">(code)</span>') + '</td><td class="num"><input data-n="' + i + '" inputmode="numeric" style="width:70px;text-align:right" value="' + r.copies + '"></td><td><button class="icon-btn" data-x="' + i + '" aria-label="Remove">' + A.icon('close', 16) + '</button></td></tr>'; }).join('') + '</table>'
        : '<div class="empty small">No products yet. Search above to add them.</div>';
      A.$$('[data-n]', m).forEach(i => i.onchange = () => { const v = Math.floor(A.num(i.value)); if (v > 0) pick.rows[+i.dataset.n].copies = Math.min(v, 500); else pick.rows.splice(+i.dataset.n, 1); drawRows(); });
      A.$$('[data-x]', m).forEach(b => b.onclick = () => { pick.rows.splice(+b.dataset.x, 1); drawRows(); });
      preview();
    };
    const add = code => { const r = pick.rows.find(x => x.code === code); if (r) r.copies++; else pick.rows.push({ code, copies: 1 }); A.$('#lb-q').value = ''; hits(); drawRows(); };
    const hits = () => {
      const t = A.$('#lb-q').value.trim().toLowerCase();
      const list = t ? products.filter(p => (p.name + ' ' + p.code + ' ' + (p.barcode || '')).toLowerCase().indexOf(t) >= 0).slice(0, 12) : [];
      A.$('#lb-hits').innerHTML = list.map(p => '<button class="pal-item" data-add="' + A.esc(p.code) + '">' + A.icon('plus', 16) + '<span class="grow"><b>' + A.esc(p.name) + '</b> <span class="small muted">' + A.esc(p.code) + '</span></span></button>').join('');
      A.$$('[data-add]', m).forEach(b => b.onclick = () => add(b.dataset.add));
    };
    A.$('#lb-q').oninput = hits;
    A.$('#lb-q').onkeydown = e => { if (e.key !== 'Enter') return; const v = e.target.value.trim().toLowerCase(); const p = products.find(x => x.code.toLowerCase() === v || (x.barcode || '').toLowerCase() === v); if (p) add(p.code); else { const b = A.$('[data-add]', m); if (b) b.click(); } };
    A.$('#lb-layout').onchange = e => { pick.layout = e.target.value; localStorage.setItem('liquid.labels.layout', pick.layout); preview(); };
    A.$('#lb-skip').onchange = e => { pick.skip = Math.max(0, Math.floor(A.num(e.target.value)) || 0); preview(); };
    A.$('#lb-price').onchange = e => { pick.price = e.target.checked; preview(); };
    A.$('#lb-co').onchange = e => { pick.company = e.target.checked; preview(); };
    A.$('#lb-go').onclick = async () => {
      let html;
      try { html = window.Labels.render(items(), opt()); } catch (e) { A.toast(e.message, 'err'); return; }
      const lay = L[pick.layout];
      if (!window.adaptable) return A.printA4(html);
      const printer = lay.roll ? (A.state.settings.invoice || {}).labelPrinter : (A.state.settings.invoice || {}).printer;
      const o = lay.roll ? { pageMm: { w: lay.w, h: lay.h } } : { a4: true, exact: true };
      let r = await window.adaptable.print(html, Object.assign({ printer: printer || undefined }, o));
      if (!r.ok && r.reason !== 'cancelled') r = await window.adaptable.print(html, o);
      if (r.ok) A.toast('Labels sent to the printer.', 'ok');
      else if (r.reason !== 'cancelled') A.toast('Printing did not work: ' + r.reason, 'err');
    };
    drawRows();
  };
})();
