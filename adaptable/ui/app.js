/* Adaptable app shell: start-up, sign-in, navigation, guided tour, printing and imports. */
(function () {
  const A = window.A;
  const root = document.getElementById('root');
  A.state = { settings: null, user: null, branches: [], view: 'sell', pending: 0, device: { linked: false, branchId: null } };

  const NAV = [
    { id: 'sell', label: 'Sell', icon: 'sell', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'stock', label: 'Stock', icon: 'stock', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'products', label: 'Products', icon: 'products', roles: ['owner', 'admin', 'accountant'] },
    { id: 'purchases', label: 'Deliveries', icon: 'purchases', roles: ['owner', 'admin', 'accountant'] },
    { id: 'transfers', label: 'Transfers', icon: 'transfers', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'approvals', label: 'Approvals', icon: 'approvals', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'reports', label: 'Reports', icon: 'reports', roles: ['owner', 'admin', 'accountant'] },
    { id: 'settings', label: 'Settings', icon: 'settings', roles: ['owner', 'admin'] }
  ];
  const TITLES = { sell: 'Sell', stock: 'Stock', products: 'Products', purchases: 'Deliveries and orders', transfers: 'Transfers between branches', approvals: 'Approvals', reports: 'Reports', settings: 'Settings' };

  /* This computer's branch. Kept on the computer, since each shop has its own computer. */
  A.branchId = function () {
    // A computer linked to the cloud always serves its own branch.
    if (A.state.device.linked && A.state.branches.some(b => b.id === A.state.device.branchId)) return A.state.device.branchId;
    let id = localStorage.getItem('adaptable.branch');
    if (!A.state.branches.some(b => b.id === id)) { id = A.state.branches[0] && A.state.branches[0].id; if (id) localStorage.setItem('adaptable.branch', id); }
    return id;
  };
  A.branchName = id => (A.state.branches.find(b => b.id === (id || A.branchId())) || {}).name || '';

  async function start() {
    A.state.settings = await A.call('publicSettings');
    A.state.device = await A.call('deviceInfo');
    A.applyLook(A.state.settings.look);
    if (!A.state.settings.setUp) { A.startSetup(A.state.settings, afterSetup); return; }
    showLogin();
  }
  A.restart = start;
  async function afterSetup() {
    A.state.settings = await A.call('publicSettings');
    A.state.user = await A.call('me');
    enterApp();
  }

  /* ---------- sign-in ---------- */
  async function showLogin() {
    const s = A.state.settings, users = await A.call('listUsersForLogin');
    A.applyLook(s.look);
    root.innerHTML = '<div class="login"><div class="box enter">' +
      (s.company.logo ? '<img class="logo" src="' + A.esc(s.company.logo) + '" alt="">' : '<div>' + A.liquid(84) + '</div>') +
      '<h1 style="margin-top:16px">' + A.esc(s.company.name) + '</h1><p class="muted">Who is signing in?</p>' +
      '<div class="users">' + users.map((u, i) => '<button class="user-tile pop" style="animation-delay:' + (i * 50) + 'ms" data-user="' + u.id + '"><div class="avatar">' + A.esc(A.initials(u.name)) + '</div>' +
        '<div class="nm">' + A.esc(u.name) + '</div><div class="rl">' + A.esc(u.role) + '</div></button>').join('') + '</div>' +
      '<div class="powered-by">' + A.liquid(18) + ' Powered by <b>Adaptable</b></div></div></div>';
    A.$$('[data-user]').forEach(b => b.onclick = async () => {
      const u = users.find(x => x.id === b.dataset.user);
      for (;;) {
        const pin = await A.pinPad('Hi ' + u.name, 'Enter your PIN');
        if (pin === null) return;
        const r = await A.try('login', { userId: u.id, pin });
        if (!r) return;
        if (r.ok) { A.state.user = r.user; enterApp(); return; }
        A.toast(r.message, 'err');
      }
    });
  }

  /* ---------- news from the cloud ---------- */
  let cloudTimer = null;
  function watchCloud() {
    clearInterval(cloudTimer);
    const tick = async () => {
      if (!A.state.user) { clearInterval(cloudTimer); return; }
      const chip = A.$('#cloudChip');
      try {
        const st = await A.call('syncStatus');
        A.state.cloud = st;
        if (chip) {
          chip.classList.toggle('hidden', !st.linked);
          const bad = !!st.lastError;
          chip.innerHTML = '<span class="dot ' + (bad ? 'off' : 'on') + '"></span>' + (bad ? 'Offline' : st.lastSyncAt ? 'Synced ' + new Date(st.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Connecting');
          chip.title = bad ? st.lastError + ' Your work is saved here and goes up when the connection is back.' : 'Linked to the cloud as ' + (st.branchName || '') + '. Tap to sync now.';
        }
        const news = await A.call('takeEvents');
        if (news.length) {
          news.slice(0, 3).forEach(e => A.toast(e.title + ': ' + e.body, /could not/.test(e.title) ? 'err' : 'ok'));
          A.refreshBadge();
          if (['transfers', 'approvals', 'stock'].indexOf(A.state.view) >= 0 && !A.modalOpen()) A.go(A.state.view);
        }
      } catch (e) { /* signed out */ }
    };
    A.cloudTick = tick;
    tick();
    cloudTimer = setInterval(tick, 5000);
  }
  /* Called after this computer is linked: the branch is now fixed, so the top bar changes. */
  A.relinked = async function () { A.state.device = await A.call('deviceInfo'); renderShell(); watchCloud(); };

  /* A quiet reminder for owners and admins when the trial or licence is ending. Never blocks anything. */
  A.licenceChip = function () {
    const c = A.$('#licChip'), l = A.state.settings && A.state.settings.licence;
    if (!c || !l) return;
    const text = l.state === 'trial' && l.daysLeft <= 10 ? 'Trial: ' + l.daysLeft + ' days left' : l.state === 'trial_over' ? 'Trial ended' : l.state === 'expiring' ? 'Licence: ' + l.daysLeft + ' days left' : l.state === 'expired' ? 'Licence ended' : '';
    c.classList.toggle('hidden', !text || !A.isApprover(A.state.user));
    c.textContent = text;
    c.style.color = l.state === 'trial_over' || l.state === 'expired' ? 'var(--bad, #b42318)' : '';
    c.onclick = () => { A.go('settings'); };
  };

  A.logout = async function () { await A.call('logout'); A.state.user = null; A.closeModal(); A.closeDrawer(); showLogin(); };

  /* ---------- the app ---------- */
  async function enterApp() {
    A.state.branches = await A.call('listBranches');
    A.state.device = await A.call('deviceInfo');
    A.applyLook(A.state.settings.look);
    A.state.view = 'sell';
    renderShell();
    watchCloud();
    if (!A.state.user.tourDone) setTimeout(() => A.startTour(), 700);
  }

  function renderShell() {
    const s = A.state.settings, u = A.state.user;
    const items = NAV.filter(n => n.roles.indexOf(u.role) >= 0);
    root.innerHTML = '<div class="app"><nav class="side">' +
      '<div class="co">' + (s.company.logo ? '<img src="' + A.esc(s.company.logo) + '" alt="">' : A.liquid(36)) + '<div class="nm">' + A.esc(s.company.name) + '</div></div>' +
      items.map(n => '<button class="nav" data-nav="' + n.id + '">' + A.icon(n.icon) + '<span>' + (n.id === 'approvals' && !A.isApprover(u) ? 'My requests' : n.label) + '</span>' + (n.id === 'approvals' ? '<span class="badge hidden" id="pendingBadge"></span>' : '') + '</button>').join('') +
      '<div class="grow"></div><div class="powered">' + A.liquid(16) + ' Adaptable</div></nav>' +
      '<div class="main"><header class="topbar"><div class="ttl"><div class="title" id="title"></div><div class="subtitle" id="subtitle"></div></div><div class="sp"></div>' +
      '<button class="chip hidden" id="licChip"></button>' +
      '<button class="chip cloud hidden" id="cloudChip" title="Sync with the cloud now"></button>' +
      (A.isApprover(u) && A.state.branches.length > 1 && !A.state.device.linked
        ? '<label class="chip">Branch <select id="branchSel" style="border:0;background:transparent;padding:0 4px;font-weight:700;width:auto">' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === A.branchId() ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>'
        : '<span class="chip">' + A.icon('box', 16) + A.esc(A.branchName()) + '</span>') +
      '<button class="btn guide-btn" id="guideBtn" data-tour="help">' + A.icon('help', 18) + ' Guide</button>' +
      '<span class="chip"><span class="avatar">' + A.esc(A.initials(u.name)) + '</span>' + A.esc(u.name) + '<span class="muted small" style="text-transform:capitalize">' + A.esc(u.role) + '</span></span>' +
      '<button class="icon-btn" title="Sign out" id="signout">' + A.icon('out', 22) + '</button></header>' +
      '<section class="view" id="view"></section></div></div>';
    A.$$('[data-nav]').forEach(b => b.onclick = () => A.go(b.dataset.nav));
    A.$('#signout').onclick = A.logout;
    A.$('#guideBtn').onclick = () => A.openGuide();
    A.licenceChip();
    const chip = A.$('#cloudChip');
    chip.onclick = async () => { chip.classList.add('busy'); await A.try('syncNow'); chip.classList.remove('busy'); if (A.cloudTick) A.cloudTick(); };
    const bs = A.$('#branchSel');
    if (bs) bs.onchange = () => { localStorage.setItem('adaptable.branch', bs.value); A.go(A.state.view); };
    A.go(A.state.view);
  }

  A.go = async function (view) {
    A.state.view = view;
    A.$$('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === view));
    A.$('#title').textContent = TITLES[view] || '';
    A.$('#subtitle').textContent = (A.SCREEN_HINTS || {})[view] || '';
    if (A.guideViewChanged) A.guideViewChanged();
    const el = A.$('#view');
    el.innerHTML = '';
    el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
    try { await A.views[view](el); } catch (e) { el.innerHTML = '<div class="card bad">' + A.esc(e.message) + '</div>'; if (/sign in/i.test(e.message)) A.logout(); }
    A.refreshBadge();
  };

  A.refreshBadge = async function () {
    const b = A.$('#pendingBadge'); if (!b) return;
    try {
      const pending = await A.call('listRequests', { status: 'pending' });
      const n = A.isApprover(A.state.user) ? pending.length : pending.filter(r => r.requested_by === A.state.user.id).length;
      const incoming = (await A.call('listTransfers', { status: 'in_transit' })).filter(t => t.to_branch === A.branchId()).length;
      b.textContent = n; b.classList.toggle('hidden', !n);
      const tb = A.$('[data-nav=transfers]');
      if (tb) { let x = tb.querySelector('.badge'); if (!x) { x = document.createElement('span'); x.className = 'badge'; tb.appendChild(x); } x.textContent = incoming; x.classList.toggle('hidden', !incoming); }
    } catch (e) { /* signed out */ }
  };

  /* ---------- printing ---------- */
  A.printReceipt = async function (sale, settings, opts) {
    const s = settings || A.state.settings;
    const html = window.Receipt.render(sale, s, opts);
    if (window.adaptable) {
      const r = await window.adaptable.print(html, { printer: s.receipt.printer, widthMm: s.receipt.width });
      if (!r.ok && r.reason && r.reason !== 'cancelled') A.toast('Printing failed: ' + r.reason, 'err');
      return;
    }
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0';
    document.body.appendChild(f);
    f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
    setTimeout(() => { f.contentWindow.print(); setTimeout(() => f.remove(), 1000); }, 250);
  };
  A.receiptFrame = function (sale, settings) {
    const s = settings || A.state.settings;
    const w = Number(s.receipt.width) === 58 ? 58 : 80;
    return '<div class="receipt-frame"><iframe style="width:' + Math.round(w * 3.78) + 'px;height:560px" srcdoc="' + A.esc(window.Receipt.render(sale, s)) + '"></iframe></div>';
  };

  /* Saves a file made by the app: a save dialog on the desktop, a download in a browser. */
  A.saveFile = async function (name, base64) {
    if (window.adaptable && window.adaptable.saveFile) { const r = await window.adaptable.saveFile(name, base64); if (r && r.ok) A.toast('Saved to ' + r.path, 'ok'); return; }
    const a = document.createElement('a'); a.href = 'data:application/zip;base64,' + base64; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  };

  /* ---------- importing products ---------- */
  async function readFile(kind) {
    if (window.adaptable) { const f = await window.adaptable.openFile(kind); if (f && f.error) { A.toast(f.error, 'err'); return null; } return f; }
    return new Promise(resolve => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = kind === 'csv' ? '.csv,text/csv' : kind === 'zip' ? '.zip,application/zip' : '.json,application/json';
      i.onchange = () => {
        const f = i.files[0]; if (!f) return resolve(null);
        const r = new FileReader();
        if (kind === 'zip') { r.onload = () => resolve({ name: f.name, base64: String(r.result).split(',')[1] || '' }); r.readAsDataURL(f); }
        else { r.onload = () => resolve({ name: f.name, text: r.result }); r.readAsText(f); }
      };
      i.click();
    });
  }
  A.importFlow = async function (kind, onDone) {
    const f = await readFile(kind); if (!f) return;
    let preview, args;
    if (kind === 'csv') { args = { text: f.text }; preview = await A.try('previewCsv', args); }
    else if (kind === 'zip') { args = { base64: f.base64 }; preview = await A.try('previewCatalogue', args); }
    else {
      let data; try { data = JSON.parse(f.text); } catch (e) { return A.toast('That file is not a valid backup.', 'err'); }
      args = { data }; preview = await A.try('previewLegacy', args);
    }
    if (!preview) return;
    const m = A.modal('<div class="mh"><h2>Check before importing</h2><button class="icon-btn" data-close>' + A.icon('close') + '</button></div>' +
      '<p><b>' + A.esc(f.name) + '</b> has ' + preview.total + ' products: <b>' + preview.added + '</b> new and <b>' + preview.updated + '</b> already here (these will be updated).</p>' +
      (preview.stockLines !== undefined ? (preview.stockBlocked && preview.stockLines
        ? '<p class="warn">This computer already has stock recorded, so the ' + preview.stockLines + ' stock lines in this file cannot be brought in. Nothing will be imported.</p>'
        : '<p>Stock on hand will come in for <b>' + preview.stockLines + '</b> product lines' + (preview.branches.length ? ' at ' + preview.branches.map(A.esc).join(', ') : '') + ', as one batch each at the old average buying price.</p>') : '') +
      (kind === 'zip' ? '<p class="small muted">From ' + A.esc(preview.from) + (preview.exportedAt ? ', ' + A.date(preview.exportedAt) : '') + '. Suppliers: ' + preview.suppliers + '.</p>' +
        (preview.hasLook ? '<label class="switch" style="margin-bottom:10px"><input type="checkbox" id="imp-look"><i></i> Also use its colours, logo and receipt design</label>' : '') : '') +
      '<table class="t small"><tr><th>Code</th><th>Name</th><th>Category</th><th class="num">Price</th></tr>' +
      preview.sample.map(p => '<tr><td>' + A.esc(p.code) + '</td><td>' + A.esc(p.name) + '</td><td>' + A.esc(p.category) + '</td><td class="num">' + A.esc(p.price) + '</td></tr>').join('') + '</table>' +
      '<div class="row end" style="margin-top:14px"><button class="btn" data-close>Cancel</button><button class="btn primary" data-go' + (preview.stockBlocked && preview.stockLines ? ' disabled' : '') + '>Import</button></div>', { wide: true });
    m.querySelector('[data-go]').onclick = async () => {
      if (kind === 'zip') args.look = !!(A.$('#imp-look') && A.$('#imp-look').checked);
      const res = await A.try(kind === 'csv' ? 'importCsv' : kind === 'zip' ? 'importCatalogue' : 'importLegacy', args);
      if (!res) return;
      if (res.look) { A.state.settings = await A.call('publicSettings'); A.applyLook(A.state.settings.look); }
      A.closeModal(); A.toast('Imported.', 'ok'); onDone && onDone(res);
    };
  };

  /* ---------- guided tour ---------- */
  const TOURS = {
    cashier: [
      ['[data-tour=search]', 'Find a product', 'Type part of a name or code, or scan a barcode. Press Enter to add an exact code.'],
      ['[data-tour=tiles]', 'Tap to add', 'Each tap adds one to the sale. Faded products have no stock at this branch.'],
      ['[data-tour=cart]', 'The sale', 'Change quantities here. The note under each item shows which delivery the stock comes from.'],
      ['[data-tour=pay]', 'How the customer pays', 'Pick cash, M-Pesa, card, bank or credit. For cash, type what they gave and Adaptable works out the change.'],
      ['[data-tour=complete]', 'Finish and print', 'Completes the sale and opens the receipt so you can print it.'],
      ['[data-nav=stock]', 'Stock and counts', 'See what is in stock. If a count is different, send it from here. An admin approves before anything changes.'],
      ['[data-nav=transfers]', 'Transfers', 'When stock arrives from another branch, count it and confirm here.'],
      ['[data-tour=help]', 'Help is always here', 'Press Guide (or F1) on any screen for step-by-step help, to replay this tour, or to change how much help you get. Resting the pointer on any button also explains it.']
    ],
    accountant: [
      ['[data-nav=sell]', 'Selling', 'The till. Everything sold here updates stock and reports at once.'],
      ['[data-nav=purchases]', 'Deliveries', 'Record what suppliers deliver. Each delivery becomes its own batch at its own buying price.'],
      ['[data-nav=products]', 'Products', 'Add products or bring a whole list in from a spreadsheet.'],
      ['[data-nav=transfers]', 'Transfers', 'Ask to send stock to another branch. An admin approves it, then the other branch confirms what arrived.'],
      ['[data-nav=reports]', 'Reports', 'Sales, profit from real buying prices, stock value and expenses.'],
      ['[data-tour=help]', 'Help is always here', 'Press Guide (or F1) on any screen for step-by-step help, to replay this tour, or to change how much help you get. Resting the pointer on any button also explains it.']
    ],
    admin: [
      ['[data-nav=sell]', 'Selling', 'The till. As an admin you can also choose which batch to sell from.'],
      ['[data-nav=products]', 'Products', 'Prices, categories and VAT for each product. Bring in a whole list from a spreadsheet.'],
      ['[data-nav=purchases]', 'Deliveries', 'Each delivery becomes its own batch with its own date and buying price.'],
      ['[data-nav=approvals]', 'Approvals', 'Stock counts, transfers and voids from your staff wait here. Nothing changes until you approve.'],
      ['[data-nav=transfers]', 'Transfers', 'Stock sent between branches, what is on the road and anything that went missing.'],
      ['[data-nav=reports]', 'Reports', 'Profit from real buying prices, stock value, and a version without profit to share.'],
      ['[data-nav=settings]', 'Settings', 'Your colours, logo, receipt design, staff, branches, VAT and backups.'],
      ['[data-tour=help]', 'Help is always here', 'Press Guide (or F1) on any screen for step-by-step help, to replay this tour, or to change how much help you get. Resting the pointer on any button also explains it.']
    ]
  };
  TOURS.owner = TOURS.admin;

  A.startTour = async function (force) {
    if (A.state.view !== 'sell') await A.go('sell');
    const steps = (TOURS[A.state.user.role] || TOURS.cashier).filter(s => A.$(s[0]));
    let i = 0;
    const hole = document.createElement('div'); hole.className = 'tour-hole';
    const tip = document.createElement('div'); tip.className = 'tour-tip';
    document.body.append(hole, tip);
    const end = () => { hole.remove(); tip.remove(); document.removeEventListener('keydown', key); A.call('markTourDone'); A.state.user.tourDone = true; };
    const key = e => { if (e.key === 'Escape') end(); if (e.key === 'ArrowRight' || e.key === 'Enter') next(); };
    const next = () => { i++; if (i >= steps.length) end(); else show(); };
    function show() {
      const [sel, title, text] = steps[i];
      const r = A.$(sel).getBoundingClientRect(), pad = 6;
      Object.assign(hole.style, { left: (r.left - pad) + 'px', top: (r.top - pad) + 'px', width: (r.width + pad * 2) + 'px', height: (r.height + pad * 2) + 'px' });
      tip.innerHTML = '<div class="n">' + (i + 1) + ' of ' + steps.length + '</div><h3>' + A.esc(title) + '</h3><p class="muted" style="margin:0 0 14px">' + A.esc(text) + '</p>' +
        '<div class="row"><button class="btn ghost" data-skip>Skip tour</button><span class="grow"></span><button class="btn primary" data-next>' + (i === steps.length - 1 ? 'Done' : 'Next') + '</button></div>';
      tip.style.animation = 'none'; void tip.offsetWidth; tip.style.animation = '';
      const w = 340, h = tip.offsetHeight || 170;
      let left = r.right + 16, top = r.top;
      if (left + w > innerWidth - 10) { left = Math.max(10, Math.min(r.left, innerWidth - w - 10)); top = r.bottom + 16; }
      if (top + h > innerHeight - 10) top = Math.max(10, r.top - h - 16);
      Object.assign(tip.style, { left: left + 'px', top: top + 'px' });
      tip.querySelector('[data-next]').onclick = next;
      tip.querySelector('[data-skip]').onclick = end;
    }
    document.addEventListener('keydown', key);
    if (steps.length) show(); else end();
    void force;
  };

  A.views = {};
  window.addEventListener('DOMContentLoaded', () => start().catch(e => { root.innerHTML = '<div class="empty">Adaptable could not start: ' + A.esc(e.message) + '</div>'; }));
})();
