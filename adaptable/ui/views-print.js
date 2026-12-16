/* Printing and exporting reports: every report as an A4 paper (print or save as PDF) or an Excel workbook,
 * from one list on the Reports screen or from the screen the report belongs to.
 * The papers are drawn by report.js from the descriptions in report-list.js. */
(function () {
  const A = window.A;

  // A few styles of its own, so this screen needs nothing from the shared style sheet.
  const css = document.createElement('style');
  css.textContent =
    '.rx-group{margin:18px 0 8px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted,#6b7280)}' +
    '.rx-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:10px}' +
    '.rx-item{display:flex;gap:12px;align-items:center;padding:12px 14px}' +
    '.rx-item .rx-t{flex:1;min-width:0;cursor:pointer}.rx-item .rx-t b{display:block}.rx-item .rx-t span{display:block;margin-top:2px}' +
    '.rx-item .rx-a{display:flex;gap:6px;flex:none}.rx-item .rx-a .btn{padding:6px 10px}' +
    '.rx-prev{height:min(62vh,700px);overflow:auto;border-radius:12px;background:#e9eaed;padding:14px;display:flex;justify-content:center}' +
    '.rx-prev .rx-sheet{background:#fff;box-shadow:0 2px 14px rgba(0,0,0,.14);transform-origin:top left;flex:none}' +
    '.rx-prev iframe{border:0;display:block;background:#fff}' +
    '.rx-opts{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:0 0 12px}.rx-opts select,.rx-opts input[type=date]{width:auto}' +
    '.rx-err{padding:28px;text-align:center}.rx-pack{display:flex;gap:14px;align-items:center;padding:14px 16px;margin-bottom:6px}';
  document.head.appendChild(css);

  /* ---------- the period and branch the Reports screen is showing ---------- */
  const longDay = d => d.toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' });
  const shortDay = d => d.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
  const monthName = d => d.toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
  function periodOf(p, fromDay, toDay) {
    const d = new Date(), day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const out = (from, to, label) => ({ from: from && from.toISOString(), to: to && to.toISOString(), period: label });
    if (p === 'today') return out(day, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1), longDay(day));
    if (p === 'week') { const f = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6); return out(f, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1), shortDay(f) + ' to ' + shortDay(day)); }
    if (p === 'month') { const f = new Date(d.getFullYear(), d.getMonth(), 1); return out(f, new Date(d.getFullYear(), d.getMonth() + 1, 1), monthName(f)); }
    if (p === 'lastmonth') { const f = new Date(d.getFullYear(), d.getMonth() - 1, 1); return out(f, new Date(d.getFullYear(), d.getMonth(), 1), monthName(f)); }
    if (p === 'year') { const f = new Date(d.getFullYear(), 0, 1); return out(f, new Date(d.getFullYear() + 1, 0, 1), String(d.getFullYear())); }
    const ymd = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
    const f = ymd(fromDay), t = ymd(toDay);
    const to = t ? new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1) : null;
    return out(f, to, f && t ? shortDay(f) + ' to ' + shortDay(t) : f ? 'From ' + shortDay(f) : t ? 'Up to ' + shortDay(t) : 'All time');
  }
  A.reportPeriod = periodOf;
  /* A month as chosen on the Commission and Expenses screens ("2026-12"), for their print buttons. */
  A.monthOver = function (m, branchId) {
    const x = /^(\d{4})-(\d{2})$/.exec(m || ''); if (!x) return { branchId: branchId || '' };
    const f = new Date(+x[1], +x[2] - 1, 1), t = new Date(+x[1], +x[2], 1);
    return { from: f.toISOString(), to: t.toISOString(), period: monthName(f), periodKey: 'custom', fromDay: m + '-01', toDay: new Date(t.getTime() - 864e5).toISOString().slice(0, 10), branchId: branchId || '' };
  };
  /* What every report needs to know: the period, branch and profit switch (the Reports screen's, when it has them). */
  function filters(over) {
    const st = A.reportState || { period: 'month', branch: '', showProfit: true, from: '', to: '' };
    const p = periodOf(st.period, st.from, st.to);
    const f = Object.assign({ from: p.from, to: p.to, period: p.period, periodKey: st.period, fromDay: st.from, toDay: st.to, branchId: st.branch || '', showProfit: st.showProfit !== false && A.isManager(A.state.user) }, over || {});
    f.branch = f.branchId ? A.branchName(f.branchId) : (A.state.branches.length > 1 ? 'All branches' : (A.state.branches[0] || {}).name || '');
    return f;
  }
  function ctx() { return { settings: A.state.settings, branches: A.state.branches, user: A.state.user }; }
  const allowed = def => def.roles.indexOf((A.state.user || {}).role) >= 0 && (!def.when || def.when(A.state.settings)) && (!def.multi || A.state.branches.length > 1);
  A.canReport = id => { const d = window.Reports.find(id); return !!d && allowed(d); };

  /* ---------- making the files ---------- */
  async function make(id, f) {
    const spec = await window.Reports.build(id, A.call, f, ctx());
    return { spec, html: window.Report.html(spec, A.state.settings, { by: (A.state.user || {}).name }) };
  }
  function landscape(html) { return /size: A4 landscape/.test(html); }
  function b64(bytes) { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); }
  /* Saves an Excel workbook: a save window on the computer (then opens it), a download on a phone or browser. */
  A.saveExcel = async function (name, bytes) {
    if (window.adaptable && window.adaptable.saveFile) {
      const r = await window.adaptable.saveFile(name, b64(bytes), { open: true });
      if (r && r.ok) A.toast('Saved and opened: ' + r.path, 'ok');
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  };
  async function doPdf(spec, html) {
    const name = window.Report.fileName(spec, A.state.settings, 'pdf');
    if (window.adaptable && window.adaptable.savePdf) {
      const r = await window.adaptable.savePdf(html, name, { report: true, landscape: landscape(html) });
      if (r && r.ok) A.toast('Saved: ' + r.path, 'ok');
      else if (r && r.reason !== 'cancelled') A.toast('Could not save the PDF: ' + r.reason, 'err');
      return;
    }
    A.toast('Choose "Save as PDF" as the printer.', 'ok');
    return printHtml(html);
  }
  async function doExcel(spec) {
    const bytes = await window.Report.xlsx(spec, A.state.settings, { by: (A.state.user || {}).name });
    return A.saveExcel(window.Report.fileName(spec, A.state.settings, 'xlsx'), bytes);
  }
  function printHtml(html) {
    if (window.adaptable) {
      const inv = A.state.settings.invoice || {};
      return window.adaptable.print(html, { printer: inv.printer || undefined, a4: true, landscape: landscape(html) }).then(async r => {
        if (r.ok || r.reason === 'cancelled') return r;
        // The chosen A4 printer is missing: Windows asks which printer to use.
        A.toast(r.reason === 'not-found' ? 'The A4 printer ' + inv.printer + ' is not connected. Choose another printer.' : 'Printing did not work: ' + (r.reason || 'unknown problem') + '. Choose another printer.', 'err');
        const r2 = await window.adaptable.print(html, { a4: true, landscape: landscape(html) });
        if (!r2.ok && r2.reason !== 'cancelled') A.toast('Printing did not work: ' + r2.reason, 'err');
        return r2;
      });
    }
    const fr = document.createElement('iframe'); fr.style.cssText = 'position:fixed;width:0;height:0;border:0';
    document.body.appendChild(fr);
    fr.contentDocument.open(); fr.contentDocument.write(html); fr.contentDocument.close();
    setTimeout(() => { fr.contentWindow.print(); setTimeout(() => fr.remove(), 1000); }, 300);
  }
  /* Straight from a button: make the report and print it, save it as a PDF or open it in Excel. */
  A.runReport = async function (id, how, over) {
    const def = window.Reports.find(id);
    // A statement needs its customer or supplier, and the day sheet its day: without them, ask first.
    if ((def.pick && !(over && (over.customerId || over.supplier))) || (def.date && !(over && over.date))) return A.exportReport(id, over);
    A.toast(def.title + ': preparing…', 'ok');
    let r;
    try { r = await make(id, filters(over)); } catch (e) { A.toast(e.message, 'err'); return; }
    if (how === 'xlsx') return doExcel(r.spec);
    if (how === 'pdf') return doPdf(r.spec, r.html);
    return printHtml(r.html);
  };

  /* ---------- the preview window: choose, look, then print, PDF or Excel ---------- */
  const PERIODS = [['today', 'Today'], ['week', 'Last 7 days'], ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year'], ['custom', 'Dates']];
  A.exportReport = async function (id, over) {
    const def = window.Reports.find(id);
    if (!def || !allowed(def)) return A.toast('You cannot open this report.', 'err');
    const f = filters(over);
    (def.options || []).forEach(o => { if (f[o.key] === undefined) f[o.key] = !!o.on; });
    if (def.needBranch && !f.branchId) f.branchId = A.branchId() || (A.state.branches[0] || {}).id;
    if (def.date && !f.date) f.date = A.today();
    const manager = A.isManager(A.state.user);
    let pick = [];
    if (def.pick === 'customer') pick = (await A.try('listCustomers', {})) || [];
    if (def.pick === 'supplier') pick = ((await A.try('listSuppliers')) || []).map(s => ({ id: s.name, name: s.name }));
    if (def.pick && !f[def.pick === 'customer' ? 'customerId' : 'supplier'] && pick[0]) f[def.pick === 'customer' ? 'customerId' : 'supplier'] = pick[0].id;
    const m = A.modal('<div class="mh"><h2>' + A.esc(def.title) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="small muted" style="margin-top:-4px">' + A.esc(def.desc) + '</p><div class="rx-opts" id="rxo"></div>' +
      '<div class="rx-prev" id="rxp"><div class="spinner"></div></div>' +
      '<div class="row end" style="margin-top:14px"><span class="small muted grow" id="rxs"></span><button class="btn" data-close>Close</button>' +
      '<button class="btn" id="rxx" data-tip="Opens in Excel with real numbers, totals that add themselves up, and the company name on top.">' + A.icon('down', 18) + ' Excel</button>' +
      '<button class="btn" id="rxd">' + A.icon('down', 18) + ' Save as PDF</button><button class="btn primary" id="rxpr">' + A.icon('print', 18) + ' Print</button></div>', { wide: true });
    m.style.maxWidth = 'min(1180px, 96vw)';
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    let cur = null, n = 0;
    function opts() {
      const o = [];
      if (def.period) {
        o.push('<div class="seg" id="rxper">' + PERIODS.map(p => '<button data-v="' + p[0] + '" class="' + (p[0] === f.periodKey ? 'on' : '') + '">' + p[1] + '</button>').join('') + '</div>');
        if (f.periodKey === 'custom') o.push('<input type="date" id="rxf" value="' + A.esc(f.fromDay || '') + '"><span>to</span><input type="date" id="rxt" value="' + A.esc(f.toDay || '') + '">');
      }
      if (def.date) o.push('<label class="field inline"><span>Day</span><input type="date" id="rxdy" value="' + A.esc(f.date) + '" max="' + A.today() + '"></label>');
      if (def.branch && A.state.branches.length > 1) o.push('<select id="rxb">' + (def.needBranch ? '' : '<option value="">All branches</option>') + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === f.branchId ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select>');
      if (def.pick) o.push('<select id="rxpk" style="max-width:320px">' + pick.map(x => '<option value="' + A.esc(x.id) + '"' + (x.id === (def.pick === 'customer' ? f.customerId : f.supplier) ? ' selected' : '') + '>' + A.esc(x.name) + '</option>').join('') + '</select>');
      if (def.profit && manager) o.push('<label class="switch"><input type="checkbox" id="rxsp"' + (f.showProfit ? ' checked' : '') + '><i></i> Show profit and buying prices</label>');
      (def.options || []).forEach(x => o.push('<label class="switch"><input type="checkbox" data-opt="' + x.key + '"' + (f[x.key] ? ' checked' : '') + '><i></i> ' + A.esc(x.label) + '</label>'));
      A.$('#rxo').innerHTML = o.join('');
      A.$$('#rxper button').forEach(b => b.onclick = () => { f.periodKey = b.dataset.v; Object.assign(f, periodOf(f.periodKey, f.fromDay, f.toDay)); opts(); draw(); });
      const rf = A.$('#rxf'), rt = A.$('#rxt');
      if (rf) { rf.onchange = () => { f.fromDay = rf.value; Object.assign(f, periodOf('custom', f.fromDay, f.toDay)); draw(); }; rt.onchange = () => { f.toDay = rt.value; Object.assign(f, periodOf('custom', f.fromDay, f.toDay)); draw(); }; }
      const dy = A.$('#rxdy'); if (dy) dy.onchange = () => { f.date = dy.value || A.today(); draw(); };
      const rb = A.$('#rxb'); if (rb) rb.onchange = () => { f.branchId = rb.value; f.branch = f.branchId ? A.branchName(f.branchId) : 'All branches'; draw(); };
      const pk = A.$('#rxpk'); if (pk) pk.onchange = () => { f[def.pick === 'customer' ? 'customerId' : 'supplier'] = pk.value; draw(); };
      const sp = A.$('#rxsp'); if (sp) sp.onchange = () => { f.showProfit = sp.checked; draw(); };
      A.$$('[data-opt]').forEach(c => c.onchange = () => { f[c.dataset.opt] = c.checked; draw(); });
    }
    async function draw() {
      const mine = ++n, box = A.$('#rxp');
      if (!box) return;
      ['#rxx', '#rxd', '#rxpr'].forEach(s => { A.$(s).disabled = true; });
      try {
        f.branch = f.branchId ? A.branchName(f.branchId) : (A.state.branches.length > 1 ? 'All branches' : (A.state.branches[0] || {}).name || '');
        const r = await A.droplet.wait(box, 'reports-loading', make(id, f), 'Building the report');
        if (mine !== n || !box.isConnected) return;
        cur = r;
        const wide = landscape(r.html), W = wide ? 1123 : 794;
        box.innerHTML = '<div class="rx-sheet"><iframe aria-label="' + A.esc(def.title) + '" style="pointer-events:none;"width:' + W + 'px;height:600px" srcdoc="' + A.esc(r.html.replace('</style>', '@media screen{body{padding:14mm 13mm}}</style>')) + '"></iframe></div>';
        const fr = box.querySelector('iframe'), sheet = box.querySelector('.rx-sheet');
        fr.onload = () => {
          const h = fr.contentDocument ? fr.contentDocument.documentElement.scrollHeight : 1123;
          const k = Math.min(1, (box.clientWidth - 28) / W);
          fr.style.height = h + 'px';
          sheet.style.width = W * k + 'px'; sheet.style.height = h * k + 'px';
          fr.style.transform = 'scale(' + k + ')'; fr.style.transformOrigin = 'top left';
        };
        const rows = (r.spec.blocks || []).filter(b => b.type === 'table').reduce((t, b) => t + b.rows.length, 0);
        A.$('#rxs').textContent = (wide ? 'A4 across' : 'A4 upright') + (rows >= 10 ? ' · ' + rows.toLocaleString('en-KE') + ' lines' : '') + ' · totals checked against the records';
        ['#rxx', '#rxd', '#rxpr'].forEach(s => { A.$(s).disabled = false; });
      } catch (e) {
        if (mine !== n || !box.isConnected) return;
        cur = null;
        box.innerHTML = '<div class="rx-err"><b>This report could not be made.</b><p class="muted">' + A.esc(e.message) + '</p></div>';
        A.$('#rxs').textContent = '';
      }
    }
    A.$('#rxpr').onclick = () => cur && printHtml(cur.html);
    A.$('#rxd').onclick = () => cur && doPdf(cur.spec, cur.html);
    A.$('#rxx').onclick = () => cur && doExcel(cur.spec);
    opts(); draw();
  };

  /* ---------- buttons for any screen ---------- */
  /* Three small buttons: Print, PDF and Excel. over() gives the filters at the moment of the press. */
  A.exportButtons = function (id) {
    if (!A.canReport(id)) return '';
    return '<span class="row" style="gap:6px;flex:none" data-rx="' + id + '"><button class="btn small" data-rxh="print" data-tip="Prints this report on A4 paper with your company name, logo and page numbers.">' + A.icon('print', 16) + ' Print</button>' +
      '<button class="btn small" data-rxh="pdf" data-tip="Saves this report as a PDF, ready to send by WhatsApp or email.">' + A.icon('down', 16) + ' PDF</button><button class="btn small" data-rxh="xlsx" data-tip="Opens this report in Excel: real numbers, totals that add themselves up, your company name on top.">' + A.icon('down', 16) + ' Excel</button></span>';
  };
  A.wireExport = function (root, over) {
    A.$$('[data-rx]', root || document).forEach(g => A.$$('[data-rxh]', g).forEach(b => b.onclick = e => { e.stopPropagation(); A.runReport(g.dataset.rx, b.dataset.rxh, typeof over === 'function' ? over(g.dataset.rx) : over); }));
  };
  /* One button that opens the preview with its choices. */
  A.previewButton = (id, label) => A.canReport(id) ? '<button class="btn small" data-rxp="' + id + '" data-tip="Choose the period and branch, see the paper, then print it, save it as a PDF or open it in Excel.">' + A.icon('print', 16) + ' ' + A.esc(label || 'Print or export') + '</button>' : '';
  A.wirePreview = function (root, over) { A.$$('[data-rxp]', root || document).forEach(b => b.onclick = () => A.exportReport(b.dataset.rxp, typeof over === 'function' ? over(b.dataset.rxp) : over)); };

  /* ---------- the "All reports" tab on the Reports screen ---------- */
  A.allReports = function (el) {
    const list = window.Reports.LIST.filter(d => !d.hidden && allowed(d));
    const groups = ['Money', 'Stock', 'People', 'Checks'];
    const f = filters();
    const pack = A.isManager(A.state.user);
    el.innerHTML = '<p class="small muted">Every report as a paper to print, a PDF to send, or an Excel file. Papers carry ' + A.esc(A.state.settings.company.name || 'your company') + '’s name and logo and use the period and branch chosen at the top of this screen (now: <b>' + A.esc(f.period) + '</b>, <b>' + A.esc(f.branch || 'All branches') + '</b>). Press a report’s name to change those first.</p>' +
      (pack ? '<div class="card rx-pack"><div class="grow"><b>Everything for the accountant</b><div class="small muted">One Excel workbook for ' + A.esc(f.period) + ': profit and loss, sales book, expenses, stock value, suppliers, customers, shifts, commission and staff. One sheet each.</div></div><button class="btn primary" id="rxpack">' + A.icon('down', 18) + ' Excel workbook</button></div>' : '') +
      groups.map(g => { const items = list.filter(d => d.group === g); return items.length ? '<div class="rx-group">' + g + '</div><div class="rx-list">' + items.map(d =>
        '<div class="card rx-item"><div class="rx-t" data-rxp="' + d.id + '" data-tip="Press to choose the period and branch and see the paper first."><b>' + A.esc(d.title) + '</b><span class="small muted">' + A.esc(d.desc) + '</span></div>' +
        '<div class="rx-a" data-rx="' + d.id + '"><button class="btn" data-rxh="print" data-tip="Prints this report on A4 paper with your company name, logo and page numbers." aria-label="Print ' + A.esc(d.title) + '">' + A.icon('print', 17) + '</button><button class="btn" data-rxh="pdf" data-tip="Saves this report as a PDF, ready to send by WhatsApp or email.">PDF</button><button class="btn" data-rxh="xlsx" data-tip="Opens this report in Excel: real numbers, totals that add themselves up, your company name on top.">Excel</button></div></div>').join('') + '</div>' : ''; }).join('');
    A.wireExport(el); A.wirePreview(el);
    const pk = A.$('#rxpack'); if (pk) pk.onclick = () => A.accountantPack();
  };

  A.accountantPack = async function () {
    const f = filters(), specs = [], skipped = [];
    A.toast('Making the workbook for ' + f.period + '…', 'ok');
    for (const id of window.Reports.PACK) {
      const d = window.Reports.find(id);
      if (!allowed(d)) continue;
      try { specs.push(await window.Reports.build(id, A.call, Object.assign({}, f, { owingOnly: true }), ctx())); } catch (e) { skipped.push(d.title + ': ' + e.message); }
    }
    if (!specs.length) return A.toast(skipped[0] || 'Nothing to put in the workbook.', 'err');
    try {
      const bytes = await window.Report.xlsx(specs, A.state.settings, { by: (A.state.user || {}).name });
      await A.saveExcel(window.Report.fileName({ title: 'Accountant workbook', period: f.period }, A.state.settings, 'xlsx'), bytes);
    } catch (e) { A.toast(e.message, 'err'); }
    if (skipped.length) A.toast('Left out: ' + skipped.join('; '), 'err');
  };
})();
