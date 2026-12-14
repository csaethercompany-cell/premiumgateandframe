/* Liquid app shell: start-up, sign-in, navigation, guided tour, printing and imports. */
(function () {
  const A = window.A;
  const root = document.getElementById('root');
  A.state = { settings: null, user: null, branches: [], view: 'sell', pending: 0, device: { linked: false, branchId: null } };

  const NAV = [
    { id: 'sell', label: 'Sell', icon: 'sell', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'quotes', label: 'Quotations', icon: 'quote', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'customers', label: 'Customers', icon: 'users', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'stock', label: 'Stock', icon: 'stock', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'products', label: 'Products', icon: 'products', roles: ['owner', 'admin', 'accountant'] },
    { id: 'purchases', label: 'Deliveries', icon: 'purchases', roles: ['owner', 'admin', 'accountant'] },
    { id: 'transfers', label: 'Transfers', icon: 'transfers', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'approvals', label: 'Approvals', icon: 'approvals', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'expenses', label: 'Expenses', icon: 'wallet', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'reports', label: 'Reports', icon: 'reports', roles: ['owner', 'admin', 'accountant'] },
    { id: 'design', label: 'Design', icon: 'brush', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'settings', label: 'Settings', icon: 'settings', roles: ['owner', 'admin'] }
  ];
  const TITLES = { design: 'Design', sell: 'Sell', quotes: 'Quotations', customers: 'Customers', stock: 'Stock', products: 'Products', purchases: 'Deliveries and orders', transfers: 'Transfers between branches', approvals: 'Approvals', expenses: 'Expenses', reports: 'Reports', settings: 'Settings' };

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
    const words = String(s.company.name || 'Liquid').trim().split(/\s+/);
    root.innerHTML = '<div class="login"><div class="box">' +
      '<div class="login-hero plate-dark enter">' + (s.company.logo && !A.hasBrandMark(s) ? '<img class="co-logo" src="' + A.esc(s.company.logo) + '" alt="">' : '') +
        '<div class="float' + (A.hasBrandMark(s) ? ' co-float' : '') + '">' + (A.hasBrandMark(s) ? A.liquidCo(190, { onDark: true }) : A.liquid(170, { onDark: true })) + '</div>' +
        '<p class="eyebrow">Point of sale</p><h1><span class="big">' + A.esc(words[0]) + '</span>' + A.esc(words.slice(1).join(' ')) + '</h1>' +
        '<p class="tagline">' + A.esc(s.company.tagline || 'Powered by Liquid') + '</p></div>' +
      '<div class="who enter" style="animation-delay:120ms"><p class="eyebrow">Welcome</p><h2>Who is signing in?</h2><p class="muted" style="margin:0">Tap your name, then type your PIN.</p>' +
      '<div class="users">' + users.map((u, i) => '<button class="user-tile pop" style="animation-delay:' + (i * 50) + 'ms" data-user="' + u.id + '"><div class="avatar">' + A.esc(A.initials(u.name)) + '</div>' +
        '<div class="nm">' + A.esc(u.name) + '</div><div class="rl">' + A.esc(u.role) + '</div></button>').join('') + '</div>' +
      '<p style="margin:0"><button class="btn ghost" id="newAcct">' + A.icon('user', 18) + ' New here? Create my account</button></p>' +
      '<div class="powered-by">' + A.liquid(22) + ' Powered by <b>Liquid</b></div></div></div></div>';
    if (A.motion) setTimeout(() => A.motion.pour(), 350);
    A.$('#newAcct').onclick = createAccount;
    A.$$('[data-user]').forEach(b => b.onclick = async () => {
      const u = users.find(x => x.id === b.dataset.user);
      for (;;) {
        const pin = await A.pinPad('Hi ' + u.name, 'Enter your PIN');
        if (pin === null) return;
        const r = await A.try('login', { userId: u.id, pin });
        if (!r) return;
        if (r.ok) { A.state.user = r.user; if (A.motion) A.motion.success(); enterApp(); return; }
        A.toast(r.message, 'err');
      }
    });
  }

  /* A new member of staff asks for their own account. An owner or admin approves it and picks the role. */
  function createAccount() {
    const m = A.modal('<div class="mh"><h2>Create my account</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<p class="muted">Type your name and choose a PIN of 4 to 8 numbers. Your account opens once an owner or admin approves it.</p>' +
      '<label class="field"><span>Your name</span><input id="na-name" type="text" autofocus maxlength="60" placeholder="e.g. Achieng Otieno"></label>' +
      '<div class="cols-2"><label class="field"><span>Choose a PIN</span><input id="na-pin" type="password" inputmode="numeric" maxlength="8"></label>' +
      '<label class="field"><span>Type the PIN again</span><input id="na-pin2" type="password" inputmode="numeric" maxlength="8"></label></div>' +
      '<label class="field"><span>Email (optional)</span><input id="na-email" type="email"></label>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button><button class="btn primary" id="na-go">Send to my admin</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    m.querySelector('#na-go').onclick = async () => {
      const pin = A.$('#na-pin').value;
      if (pin !== A.$('#na-pin2').value) { A.toast('The two PINs are not the same.', 'err'); return; }
      const r = await A.try('requestAccount', { name: A.$('#na-name').value, pin, email: A.$('#na-email').value });
      if (r) { A.closeModal(); A.toast('Sent. You can sign in once an admin approves your account.', 'ok'); }
    };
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
    shellAsked = false;
    renderShell();
    if (A.motion) setTimeout(() => A.motion.pour(), 450);
    watchCloud();
    if (!A.state.user.tourDone) setTimeout(() => A.startTour(), 700);
  }

  let shellAsked = false;
  A.renderShell = () => renderShell();
  function renderShell() {
    const s = A.state.settings, u = A.state.user;
    // Expenses can be switched off by the business (Settings > Expenses).
    const items = NAV.filter(n => n.roles.indexOf(u.role) >= 0 && !(n.id === 'expenses' && s.expenses && s.expenses.on === false));
    root.innerHTML = '<div class="app"><nav class="side">' +
      '<div class="co plate-dark">' + (A.hasBrandMark(s) ? A.liquidCo(44, { onDark: true }) : s.company.logo ? '<img src="' + A.esc(s.company.logo) + '" alt="">' : '<span class="co-mark">' + A.esc(A.initials(s.company.name)) + '</span>') + '<div class="nm">' + A.esc(s.company.name) + '<span class="eb">Point of sale</span></div></div><div class="navs">' +
      items.map(n => '<button class="nav" data-nav="' + n.id + '">' + A.icon(n.icon) + '<span>' + (n.id === 'approvals' && !A.isApprover(u) ? 'My requests' : n.label) + '</span>' + (n.id === 'approvals' ? '<span class="badge hidden" id="pendingBadge"></span>' : '') + (n.id === 'expenses' ? '<span class="badge hidden" data-xbadge></span>' : '') + '</button>').join('') +
      '</div><div class="grow"></div><button class="brand plate-dark" id="brandBtn" data-tip="Liquid, your point of sale. Click for the guide.">' + A.liquid(44, { onDark: true }) + '<span><span class="wm">Liquid</span><span class="eb">Guide and help</span></span></button></nav>' +
      '<div class="main"><header class="topbar"><div class="ttl"><div class="title" id="title"></div><div class="subtitle" id="subtitle"></div></div><div class="sp"></div>' +
      '<button class="btn search-btn" id="searchBtn" data-tip="Search products, screens and actions from anywhere. Shortcut: Ctrl+K.">' + A.icon('search', 18) + '<span>Search</span><kbd>Ctrl K</kbd></button>' +
      '<button class="chip hidden" id="licChip"></button>' +
      '<button class="chip shift hidden" id="shiftChip" data-tip="Start your shift with the cash in the drawer; your sales are recorded under you. When someone takes over, they press your shift and you count the cash together. At closing, end the shift to print the Z report."></button>' +
      '<button class="chip cloud hidden" id="cloudChip" title="Sync with the cloud now"></button>' +
      (A.isApprover(u) && A.state.branches.length > 1 && !A.state.device.linked
        ? '<label class="chip">Branch <select id="branchSel" style="border:0;background:transparent;padding:0 4px;font-weight:700;width:auto">' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === A.branchId() ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>'
        : '<span class="chip">' + A.icon('box', 16) + A.esc(A.branchName()) + '</span>') +
      '<button class="btn guide-btn" id="guideBtn" data-tour="help">' + A.icon('help', 18) + ' Guide</button>' +
      '<button class="chip me" id="meBtn" data-tip="Your look, animations and sign out."><span class="avatar">' + A.esc(A.initials(u.name)) + '</span>' + A.esc(u.name) + '<span class="muted small" style="text-transform:capitalize">' + A.esc(u.role) + '</span></button>' +
      '<button class="icon-btn" title="Sign out" id="signout">' + A.icon('out', 22) + '</button></header>' +
      '<section class="view" id="view"></section></div>' + tabbar(items, u) + '</div>';
    A.$$('[data-nav]').forEach(b => b.onclick = () => A.go(b.dataset.nav));
    A.$('#moreBtn').onclick = () => moreSheet(items, u);
    A.$('#signout').onclick = A.logout;
    A.$('#meBtn').onclick = userMenu;
    A.$('#searchBtn').onclick = () => A.openSearch();
    A.$('#brandBtn').onclick = () => A.openGuide();
    A.$('#guideBtn').onclick = () => A.openGuide();
    A.licenceChip();
    if (A.shiftChip) A.shiftChip(!shellAsked);
    shellAsked = true;
    const chip = A.$('#cloudChip');
    chip.onclick = async () => { chip.classList.add('busy'); await A.try('syncNow'); chip.classList.remove('busy'); if (A.cloudTick) A.cloudTick(); };
    const bs = A.$('#branchSel');
    if (bs) bs.onchange = () => { localStorage.setItem('adaptable.branch', bs.value); if (A.motion) A.motion.navigate(1, true); A.go(A.state.view); };
    A.go(A.state.view);
  }

  /* ---------- your look: mode and animations, per person ---------- */
  const MODE_INFO = [
    ['professional', 'Professional', 'Calm and sharp. Nothing moves. For factories, offices and wholesalers.'],
    ['normal', 'Normal', 'Clean, with small quiet movement. For most shops.'],
    ['liquid', 'Liquid', 'Glass and light, and a logo that is alive. For clubs, lounges and fashion.']
  ];
  A.MODE_INFO = MODE_INFO;
  async function savePrefs(patch) {
    const p = await A.try('setMyPrefs', patch);
    if (!p) return;
    A.state.user.prefs = p;
    A.applyLook(A.state.settings.look, A.state.user);
    renderShell();
  }
  /* On a phone the side menu becomes a bar at the bottom: the four screens used most, and More for the rest. */
  function tabbar(items, u) {
    const want = ['sell', 'stock', 'reports', 'approvals'];
    const prim = want.map(id => items.find(n => n.id === id)).filter(Boolean);
    items.forEach(n => { if (prim.length < 4 && prim.indexOf(n) < 0) prim.push(n); });
    const label = n => n.id === 'approvals' && !A.isApprover(u) ? 'Requests' : n.label;
    return '<nav class="tabbar" aria-label="Main">' + prim.map(n => '<button class="tb" data-nav="' + n.id + '">' + A.icon(n.icon, 22) + '<span>' + label(n) + '</span>' +
      (n.id === 'approvals' ? '<i class="tb-badge hidden" id="pendingBadge2"></i>' : '') + '</button>').join('') +
      '<button class="tb" id="moreBtn">' + A.icon('more', 22) + '<span>More</span></button></nav>';
  }
  function moreSheet(items, u) {
    const m = A.modal('<div class="mh"><h2>Liquid</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="more-grid">' + items.map(n => '<button class="more-it' + (A.state.view === n.id ? ' on' : '') + '" data-go="' + n.id + '">' + A.icon(n.icon, 24) + '<span>' + (n.id === 'approvals' && !A.isApprover(u) ? 'My requests' : n.label) + '</span></button>').join('') + '</div>' +
      '<div class="more-chips" id="moreChips"></div>' +
      '<div class="row" style="margin-top:14px"><button class="btn" data-mm="search">' + A.icon('search', 18) + ' Search</button><button class="btn" data-mm="guide">' + A.icon('help', 18) + ' Guide</button><span class="grow"></span><button class="btn danger" data-mm="out">' + A.icon('out', 18) + ' Sign out</button></div>', { sheet: true });
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    // The chips from the top bar (branch, cloud, licence) live here on a phone.
    const chips = A.$('#moreChips', m);
    ['#branchSel', '#cloudChip', '#licChip'].forEach(sel => {
      const el = A.$(sel); if (!el) return;
      const host = sel === '#branchSel' ? el.closest('.chip') : el;
      if (host && !host.classList.contains('hidden')) { const c = host.cloneNode(true); c.removeAttribute('id'); const s2 = c.querySelector('select'); if (s2) { s2.removeAttribute('id'); s2.value = el.value; s2.onchange = () => { el.value = s2.value; el.dispatchEvent(new Event('change')); A.closeModal(); }; } else c.onclick = () => { A.closeModal(); host.click(); }; chips.appendChild(c); }
    });
    A.$$('[data-go]', m).forEach(b => b.onclick = () => { A.closeModal(); A.go(b.dataset.go); });
    A.$('[data-mm=search]', m).onclick = () => { A.closeModal(); A.openSearch(); };
    A.$('[data-mm=guide]', m).onclick = () => { A.closeModal(); A.$('#guideBtn').click(); };
    A.$('[data-mm=out]', m).onclick = () => { A.closeModal(); A.logout(); };
  }
  function userMenu() {
    const l = A.state.settings.look, u = A.state.user, eff = A.effectiveLook(l, u);
    const locked = l.lockMode && !A.isApprover(u);
    const m = A.modal('<div class="mh"><h2>' + A.icon('user', 22) + ' ' + A.esc(u.name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<h3>My look</h3>' + (locked ? '<p class="muted small">Your admin has set one look for everyone.</p>' : '') +
      '<div class="modes">' + MODE_INFO.map(x => '<button class="mode-card' + (eff.mode === x[0] ? ' on' : '') + '" data-mode="' + x[0] + '"' + (locked ? ' disabled' : '') + '>' +
        '<span class="mode-prev on-dark-' + (x[0] === 'liquid' ? 'yes' : 'no') + '" data-prev="' + x[0] + '"></span><b>' + x[1] + '</b><span class="small muted">' + x[2] + '</span></button>').join('') + '</div>' +
      (u.prefs && u.prefs.mode && !locked ? '<p class="small"><button class="btn ghost small" data-mode="">Use the company look (' + A.esc((MODE_INFO.find(x => x[0] === (l.mode || 'normal')) || MODE_INFO[1])[1]) + ')</button></p>' : '') +
      '<div class="g-pref" style="border-top:1px solid var(--line);margin-top:10px"><div><b>Animations</b><div class="small muted">Off freezes everything at once. Colours and looks stay.' + '</div></div>' +
      '<div class="seg" id="motSeg"><button data-v="1" class="' + (eff.motion ? 'on' : '') + '">On</button><button data-v="0" class="' + (eff.motion ? '' : 'on') + '">Off</button></div></div>' +
      '<div class="row end" style="margin-top:16px"><button class="btn" id="mmGuide">' + A.icon('help', 18) + ' Guide</button><button class="btn danger" id="mmOut">' + A.icon('out', 18) + ' Sign out</button></div>');
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    A.$$('[data-prev]', m).forEach(p => { p.innerHTML = miniLogo(p.dataset.prev); });
    A.$$('[data-mode]', m).forEach(b => b.onclick = async () => { await savePrefs({ mode: b.dataset.mode || null }); userMenu(); });
    A.$$('#motSeg button', m).forEach(b => b.onclick = async () => { await savePrefs({ motion: b.dataset.v === '1' }); userMenu(); });
    m.querySelector('#mmGuide').onclick = () => { A.closeModal(); A.openGuide(); };
    m.querySelector('#mmOut').onclick = A.logout;
  }
  /* A small preview of any mode's logo, whatever mode is showing now. */
  function miniLogo(mode) {
    const saved = A.lookState.mode; A.lookState.mode = mode;
    const h = A.liquid(44, { onDark: mode === 'liquid' }); A.lookState.mode = saved; return h;
  }
  A.miniLogo = miniLogo;
  A.userMenu = userMenu;
  A.savePrefs = savePrefs;

  /* ---------- search everything (Ctrl+K) ---------- */
  A.openSearch = async function () {
    if (!A.state.user || A.$('#palette')) return;
    const u = A.state.user;
    const screens = NAV.filter(n => n.roles.indexOf(u.role) >= 0).map(n => ({ kind: 'Screen', label: n.id === 'approvals' && !A.isApprover(u) ? 'My requests' : n.label, hint: (A.SCREEN_HINTS || {})[n.id] || '', icon: n.icon, run: () => A.go(n.id) }));
    const click = (view, sel) => async () => { await A.go(view); const b = A.$(sel); if (b) b.click(); };
    const actions = [
      { label: 'New sale', hint: 'Open the till', icon: 'sell', run: () => A.go('sell') },
      { label: 'Count stock', hint: 'Send a stock count', icon: 'check', run: click('stock', '#count') },
      A.isManager(u) && { label: 'Receive a delivery', hint: 'Goods from a supplier', icon: 'box', run: click('purchases', '#direct') },
      A.isManager(u) && { label: 'New product', hint: 'Add one product', icon: 'plus', run: click('products', '#addp') },
      { label: 'Open the guide', hint: 'Help for this screen (F1)', icon: 'help', run: () => A.openGuide() },
      { label: 'Design: colours, look, logo and animations', hint: 'Change how Liquid looks', icon: 'brush', run: () => A.go('design') },
      { label: 'My look and animations', hint: 'Professional, Normal or Liquid', icon: 'user', run: userMenu },
      { label: 'Sign out', hint: '', icon: 'out', run: A.logout }
    ].filter(Boolean).map(a => Object.assign({ kind: 'Action' }, a));
    let products = [];
    try { products = await A.call('listProducts', {}); } catch (e) { products = []; }
    const back = document.createElement('div'); back.className = 'overlay palette-back'; back.id = 'palette';
    back.innerHTML = '<div class="palette" role="dialog" aria-label="Search"><div class="search">' + A.icon('search') + '<input id="palQ" type="search" placeholder="Search products, screens and actions" autocomplete="off"></div><div class="pal-list" id="palList"></div>' +
      '<div class="pal-foot small muted">Up and down to move, Enter to open, Esc to close</div></div>';
    document.body.appendChild(back);
    const q = back.querySelector('#palQ'), list = back.querySelector('#palList');
    let items = [], at = 0;
    const close = () => { back.parentNode && back.parentNode.removeChild(back); document.removeEventListener('keydown', keys, true); };
    const draw = () => {
      const t = q.value.trim().toLowerCase(), words = t.split(/\s+/).filter(Boolean);
      const hit = s => words.every(w => s.indexOf(w) >= 0);
      const prods = (t ? products.filter(p => hit((p.name + ' ' + p.code + ' ' + (p.category || '')).toLowerCase())) : []).slice(0, 8).map(p => ({
        kind: 'Product', label: p.name, hint: p.code + ' · ' + A.money(p.priceCents) + ' · ' + A.qty((p.stock || {})[A.branchId()] || 0) + ' here', icon: 'products', run: () => A.sellSearch(p.code) }));
      items = prods.concat(screens.concat(actions).filter(x => !t || hit((x.label + ' ' + x.hint).toLowerCase())));
      at = Math.min(at, Math.max(0, items.length - 1));
      list.innerHTML = items.length ? items.map((x, i) => '<button class="pal-item' + (i === at ? ' on' : '') + '" data-i="' + i + '">' + A.icon(x.icon, 18) + '<span class="grow"><b>' + A.esc(x.label) + '</b><span class="small muted"> ' + A.esc(x.hint) + '</span></span><span class="pal-kind small">' + x.kind + '</span></button>').join('')
        : '<div class="empty small">Nothing matches "' + A.esc(q.value) + '". Try part of a name or a product code.</div>';
      A.$$('[data-i]', list).forEach(b => b.onclick = () => go(+b.dataset.i));
    };
    const go = i => { const x = items[i]; if (!x) return; close(); x.run(); };
    const keys = e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(items.length - 1, at + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); go(at); }
    };
    document.addEventListener('keydown', keys, true);
    back.addEventListener('mousedown', e => { if (e.target === back) close(); });
    q.oninput = () => { at = 0; draw(); };
    draw(); q.focus();
  };
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K') && A.state.user && A.$('#view')) { e.preventDefault(); A.openSearch(); }
  });

  A.go = async function (view) {
    const order = NAV.map(n => n.id), from = order.indexOf(A.state.view), to = order.indexOf(view);
    if (A.motion && from >= 0 && to >= 0 && from !== to) A.motion.navigate(to > from ? 1 : -1);
    A.state.view = view;
    A.$$('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === view));
    A.$('#title').textContent = TITLES[view] || '';
    A.$('#subtitle').textContent = (A.SCREEN_HINTS || {})[view] || '';
    if (A.guideViewChanged) A.guideViewChanged();
    const el = A.$('#view');
    const mainEl = A.$('.main'); if (mainEl) mainEl.scrollTop = 0;
    el.innerHTML = '';
    el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
    try { await A.views[view](el); if (A.state.view === view) A.reveal(el); } catch (e) { el.innerHTML = '<div class="card bad">' + A.esc(e.message) + '</div>'; if (/sign in/i.test(e.message)) A.logout(); }
    A.refreshBadge();
  };

  A.refreshBadge = async function () {
    const b = A.$('#pendingBadge'); if (!b) return;
    try {
      const pending = await A.call('listRequests', { status: 'pending' });
      const accounts = A.isApprover(A.state.user) ? (await A.call('listAccountRequests')).length : 0;
      const n = (A.isApprover(A.state.user) ? pending.length : pending.filter(r => r.requested_by === A.state.user.id).length) + accounts;
      const incoming = (await A.call('listTransfers', { status: 'in_transit' })).filter(t => t.to_branch === A.branchId()).length;
      b.textContent = n; b.classList.toggle('hidden', !n);
      const b2 = A.$('#pendingBadge2'); if (b2) { b2.textContent = n; b2.classList.toggle('hidden', !n); }
      const tb = A.$('[data-nav=transfers]');
      if (A.refreshExpenseBadge) A.refreshExpenseBadge();
      if (tb) { let x = tb.querySelector('.badge'); if (!x) { x = document.createElement('span'); x.className = 'badge'; tb.appendChild(x); } x.textContent = incoming; x.classList.toggle('hidden', !incoming); }
    } catch (e) { /* signed out */ }
  };

  /* ---------- printing ---------- */
  A.printReceipt = function (sale, settings, opts) { return A.printHtml(window.Receipt.render(sale, settings || A.state.settings, opts), settings); };
  /* Prints any receipt-sized page (receipts, Z reports, statements) on the receipt printer. */
  A.printHtml = async function (html, settings) {
    const s = settings || A.state.settings;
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
  A.receiptFrame = function (sale, settings, opts) {
    const s = settings || A.state.settings;
    const w = Number(s.receipt.width) === 58 ? 58 : 80;
    return '<div class="receipt-frame"><iframe style="width:' + Math.round(w * 3.78) + 'px;height:560px" srcdoc="' + A.esc(window.Receipt.render(sale, s, opts)) + '"></iframe></div>';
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
      ['[data-tour=pay]', 'How the customer pays', 'Pick cash, M-Pesa, card, bank or credit. For cash, type what they gave and Liquid works out the change.'],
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
    // Only what is on screen: on a phone the side menu is hidden and the bottom bar shows fewer screens.
    const vis = sel => A.$$(sel).find(el => el.getClientRects().length && el.getBoundingClientRect().width > 0);
    const steps = (TOURS[A.state.user.role] || TOURS.cashier).filter(s => vis(s[0]));
    let i = 0;
    const hole = document.createElement('div'); hole.className = 'tour-hole';
    const tip = document.createElement('div'); tip.className = 'tour-tip';
    document.body.append(hole, tip);
    const end = () => { hole.remove(); tip.remove(); document.removeEventListener('keydown', key); A.call('markTourDone'); A.state.user.tourDone = true; };
    const key = e => { if (e.key === 'Escape') end(); if (e.key === 'ArrowRight' || e.key === 'Enter') next(); };
    const next = () => { i++; if (i >= steps.length) end(); else show(); };
    function show() {
      const [sel, title, text] = steps[i];
      const r = vis(sel).getBoundingClientRect(), pad = 6;
      Object.assign(hole.style, { left: (r.left - pad) + 'px', top: (r.top - pad) + 'px', width: (r.width + pad * 2) + 'px', height: (r.height + pad * 2) + 'px' });
      tip.innerHTML = '<div class="n">' + (i + 1) + ' of ' + steps.length + '</div><h3>' + A.esc(title) + '</h3><p class="muted" style="margin:0 0 14px">' + A.esc(text) + '</p>' +
        '<div class="row"><button class="btn ghost" data-skip>Skip tour</button><span class="grow"></span><button class="btn primary" data-next>' + (i === steps.length - 1 ? 'Done' : 'Next') + '</button></div>';
      tip.style.animation = 'none'; void tip.offsetWidth; tip.style.animation = '';
      const w = Math.min(340, innerWidth - 20), h = tip.offsetHeight || 170;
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
  window.addEventListener('DOMContentLoaded', () => start().catch(e => { root.innerHTML = '<div class="empty">Liquid could not start: ' + A.esc(e.message) + '</div>'; }));
})();
