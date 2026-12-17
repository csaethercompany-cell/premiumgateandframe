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
    { id: 'jobs', label: 'Jobs', icon: 'wrench', roles: ['owner', 'admin', 'accountant'] },
    { id: 'expenses', label: 'Expenses', icon: 'wallet', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'commission', label: 'Commission', icon: 'percent', roles: ['owner', 'admin', 'accountant'] },
    { id: 'reports', label: 'Reports', icon: 'reports', roles: ['owner', 'admin', 'accountant'] },
    { id: 'design', label: 'Design', icon: 'brush', roles: ['owner', 'admin', 'accountant', 'cashier'] },
    { id: 'settings', label: 'Settings', icon: 'settings', roles: ['owner', 'admin'] }
  ];
  const TITLES = { design: 'Design', sell: 'Sell', quotes: 'Quotations', customers: 'Customers', stock: 'Stock', products: 'Products', purchases: 'Deliveries', transfers: 'Transfers', jobs: 'Jobs', approvals: 'Approvals', expenses: 'Expenses', commission: 'Commission', reports: 'Reports', settings: 'Settings', about: 'About Liquid' };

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
    const tun = window.lqTunnel;
    // Liquid HQ on a phone: the phone only reloaded the page or came back to it (in use under 3 minutes ago), so
    // whoever was signed in stays signed in and Liquid opens straight on their screen, without the intro.
    // Opened afresh, the intro plays and everyone signs in again with their PIN, as at the computer.
    const recent = tun && tun.recent();
    const ask = () => Promise.all([A.call('publicSettings'), A.call('deviceInfo'), recent ? A.call('me').catch(() => null) : null]);
    const read = tun ? [] : null;
    let me;
    if (tun) read.push.apply(read, await tun.page(async () => { [A.state.settings, A.state.device, me] = await ask(); }));
    else [A.state.settings, A.state.device, me] = await ask();
    if (read && read.length) tun.fresh(read).catch(() => {}); // kept answers are checked for next time
    A.applyLook(A.state.settings.look);
    if (!A.state.settings.setUp) { A.startSetup(A.state.settings, afterSetup); return; }
    if (tun && me) { A.state.user = me; enterApp(); return; }
    if (tun && !recent) A.call('logout').catch(() => {});
    const opening = A.entrance ? A.entrance(A.state.settings) : null;
    await showLogin();
    if (opening) await opening;
  }
  A.restart = start;
  async function afterSetup() {
    A.state.settings = await A.call('publicSettings');
    A.state.user = await A.call('me');
    enterApp();
  }

  /* ---------- sign-in ---------- */
  async function showLogin() {
    const s = A.state.settings, tun = window.lqTunnel, staffPhone = !!(tun && tun.staff);
    let users;
    // On a phone through HQ the names show at once (kept on the phone); a new person appears as soon as the shop answers.
    if (tun) {
      const read = await tun.page(async () => { users = await A.call('listUsersForLogin'); });
      tun.fresh(read).then(changed => { if (changed && !A.state.user && A.$('.login') && !A.modalOpen()) showLogin(); }).catch(() => {});
    } else users = await A.call('listUsersForLogin');
    A.applyLook(s.look);
    const words = String(s.company.name || 'Liquid').trim().split(/\s+/);
    // The dark sign-in stage belongs to the dark looks and to Aesthetic (a boutique at night).
    const depth = ['liquid', 'flow', 'executive', 'aesthetic'].indexOf(A.lookState.mode) >= 0;
    root.innerHTML = '<div class="login' + (depth ? ' depth' : '') + '">' + (depth ? '<div class="stage-light" aria-hidden="true"></div>' : '') + '<div class="box">' +
      '<div class="login-hero plate-dark enter">' + (s.company.logo && !A.hasBrandMark(s) ? '<img class="co-logo" src="' + A.esc(s.company.logo) + '" alt="">' : '') +
        '<div class="float' + (A.hasBrandMark(s) || (depth && !s.company.logo) ? ' co-float' : '') + '">' + (A.hasBrandMark(s) ? A.liquidCo(190, { onDark: true }) : depth && !s.company.logo ? A.liquidCo(190, { onDark: true, monogram: true }) : A.liquid(170, { onDark: true })) + '</div>' +
        '<p class="eyebrow">Point of sale</p><h1><span class="big" style="--wl:' + Math.max(6, words[0].length) + '">' + A.esc(words[0]) + '</span>' + A.esc(words.slice(1).join(' ')) + '</h1>' +
        '<p class="tagline">' + A.esc(s.company.tagline || 'Powered by Liquid') + '</p></div>' +
      '<div class="who enter" style="animation-delay:120ms"><p class="eyebrow">Welcome</p><h2>Who is signing in?</h2><p class="muted" style="margin:0">Tap your name, then type your PIN.</p>' +
      '<div class="users">' + users.map((u, i) => '<button class="user-tile pop" style="animation-delay:' + (i * 50) + 'ms" data-user="' + u.id + '"><div class="avatar">' + A.esc(A.initials(u.name)) + '</div>' +
        '<div class="nm">' + A.esc(u.name) + '</div><div class="rl">' + A.esc(u.role) + '</div></button>').join('') + '</div>' +
      (staffPhone ? '' : '<p style="margin:0"><button class="btn ghost" id="newAcct">' + A.icon('user', 18) + ' New here? Create my account</button></p>') +
      '<div class="powered-by">' + A.liquid(22) + ' Powered by <b>Liquid</b></div></div></div></div>';
    if (A.motion) setTimeout(() => A.motion.pour(), 350);
    if (A.$('#newAcct')) A.$('#newAcct').onclick = createAccount;
    A.$$('[data-user]').forEach(b => b.onclick = async () => {
      const u = users.find(x => x.id === b.dataset.user);
      // The PIN is tried while the keypad stays up: a wrong one shakes the dots, it does not close and reopen.
      let user = null;
      const pin = await A.pinPad('Hi ' + u.name, 'Enter your PIN', { check: async p => {
        let r; try { r = await A.call('login', { userId: u.id, pin: p }); } catch (e) { return e.message; }
        if (r.ok) { user = r.user; return true; }
        return r.message || 'That PIN is not right.';
      } });
      if (pin === null || !user) return;
      A.state.user = user; if (A.motion) A.motion.success(); enterApp();
    });
    // An employee's own phone has one person: their PIN pad opens straight away.
    if (staffPhone && users.length === 1) setTimeout(() => { const b = A.$('[data-user]'); if (b && !A.$('.modal')) b.click(); }, 700);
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
        const [st, news] = await Promise.all([A.call('syncStatus'), A.call('takeEvents')]);
        A.state.cloud = st;
        if (chip) {
          chip.classList.toggle('hidden', !st.linked);
          const bad = !!st.lastError;
          chip.innerHTML = '<span class="dot ' + (bad ? 'off' : 'on') + '"></span>' + (bad ? 'Offline' : st.lastSyncAt ? 'Synced ' + new Date(st.lastSyncAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Connecting');
          chip.title = bad ? st.lastError + ' Your work is saved here and goes up when the connection is back.' : 'Linked to the cloud as ' + (st.branchName || '') + '. Tap to sync now.';
        }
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
    const both = () => Promise.all([A.call('listBranches'), A.call('deviceInfo')]);
    if (window.lqTunnel) { const read = await window.lqTunnel.page(async () => { [A.state.branches, A.state.device] = await both(); }); window.lqTunnel.fresh(read).catch(() => {}); }
    else [A.state.branches, A.state.device] = await both();
    A.applyLook(A.state.settings.look);
    A.state.view = 'sell';
    shellAsked = false;
    renderShell();
    // On a phone, signing in opens Liquid like unlocking an iPhone: the app settles in from slightly larger.
    if (A.phone && A.phone()) { const ap = A.$('.app'); if (ap) ap.classList.add('unlock'); }
    if (A.motion) setTimeout(() => A.motion.pour(), 450);
    watchCloud();
    if (!A.state.user.tourDone) setTimeout(() => A.startTour(), 700);
  }

  // A long single word (a name like "premiumgateandframe") is set smaller so it is never broken mid-word.
  const nameFit = n => { const w = Math.max.apply(null, String(n || '').split(/\s+/).map(x => x.length)); return w > 11 ? ' style="font-size:' + Math.max(10.5, Math.min(15, 128 / (w * 0.6))).toFixed(1) + 'px"' : ''; };
  let shellAsked = false;
  A.renderShell = () => renderShell();
  // On a phone the side menu (and the company box with its water) is hidden, so the top bar carries a small
  // Hairline: the sign-in pour and the paid-sale water play there. Glass Effect keeps its phone bar as it was.
  function topMark() {
    const de = document.documentElement, mode = A.lookState && A.lookState.mode;
    if (!mode || mode === 'liquid') return '';
    const dark = mode === 'functional' ? /^#?fff/i.test(getComputedStyle(de).getPropertyValue('--k-on-sig').trim()) : de.dataset.theme === 'dark';
    return '<span class="tb-mark" aria-hidden="true">' + A.liquid(26, { onDark: dark }) + '</span>';
  }
  function renderShell() {
    const s = A.state.settings, u = A.state.user;
    // Expenses can be switched off by the business (Settings > Expenses).
    const items = NAV.filter(n => n.roles.indexOf(u.role) >= 0 && !(n.id === 'expenses' && s.expenses && s.expenses.on === false));
    // One brand: the company at the top (its logo in the Liquid box, or its first word filled with liquid),
    // and at the bottom only a Help button and a quiet "runs on Liquid" line.
    const darkSide = ['dark', 'brand'].indexOf(document.documentElement.dataset.side) >= 0 || document.documentElement.dataset.theme === 'dark';
    const head = '<div class="co" data-tip="' + A.esc(s.company.name) + '. The water in the box lifts with each sale.">' + (A.hasBrandMark(s) ? A.liquidCo(42, { onDark: darkSide }) : s.company.logo ? '<img src="' + A.esc(s.company.logo) + '" alt="">' : A.liquidCo(42, { onDark: darkSide, monogram: true })) + '<div class="nm"><span class="nmt"' + nameFit(s.company.name) + '>' + A.esc(s.company.name) + '</span><span class="eb">' + A.esc(A.branchName()) + '</span></div></div>';
    root.innerHTML = '<div class="app"><nav class="side">' + head + '<div class="navs">' +
      items.map(n => '<button class="nav" data-nav="' + n.id + '" title="' + A.esc(n.id === 'approvals' && !A.isApprover(u) ? 'My requests' : n.label) + '">' + A.icon(n.icon) + '<span>' + (n.id === 'approvals' && !A.isApprover(u) ? 'My requests' : n.label) + '</span>' + (n.id === 'approvals' ? '<span class="badge hidden" id="pendingBadge"></span>' : '') + (n.id === 'expenses' ? '<span class="badge hidden" data-xbadge></span>' : '') + '</button>').join('') +
      '</div><div class="grow"></div><div class="side-foot"><button class="side-help" id="brandBtn" data-tour="help" data-tip="Step-by-step help for this screen, the tour, and how to reach support. Shortcut: F1.">' + A.icon('help', 18) + '<span>Help</span></button>' +
      '<span class="runs" aria-label="Runs on Liquid">' + '<i class="lv" aria-hidden="true"></i><span>runs on <b>Liquid</b></span></span></div></nav>' +
      '<div class="main"><header class="topbar"><div class="levelbar" aria-hidden="true"></div>' + topMark() + '<div class="ttl"><div class="title" id="title"></div><div class="subtitle" id="subtitle"></div></div><div class="sp"></div>' +
      '<button class="btn search-btn" id="searchBtn" data-tip="Search products, screens and actions from anywhere. Shortcut: Ctrl+K.">' + A.icon('search', 18) + '<span>Search</span><kbd>Ctrl K</kbd></button>' +
      '<button class="chip hidden" id="licChip"></button>' +
      '<button class="chip shift hidden" id="shiftChip" data-tip="Start your shift with the cash in the drawer; your sales are recorded under you. When someone takes over, they press your shift and you count the cash together. At closing, end the shift to print the Z report."></button>' +
      '<button class="chip cloud hidden" id="cloudChip" title="Sync with the cloud now"></button>' +
      (A.isApprover(u) && A.state.branches.length > 1 && !A.state.device.linked
        ? '<label class="chip">Branch <select id="branchSel" style="border:0;background:transparent;padding:0 4px;font-weight:700;width:auto">' + A.state.branches.map(b => '<option value="' + b.id + '"' + (b.id === A.branchId() ? ' selected' : '') + '>' + A.esc(b.name) + '</option>').join('') + '</select></label>'
        : '<span class="chip">' + A.icon('box', 16) + A.esc(A.branchName()) + '</span>') +
      '<button class="btn guide-btn" id="guideBtn" data-tour="help" aria-label="Guide">' + A.icon('help', 18) + '<span>Guide</span></button>' +
      '<button class="chip me" id="meBtn" data-tip="Your look, animations and sign out."><span class="avatar">' + A.esc(A.initials(u.name)) + '</span><span class="me-nm">' + A.esc(u.name) + '</span><span class="muted small me-role" style="text-transform:capitalize">' + A.esc(u.role) + '</span></button>' +
      '<button class="icon-btn" title="Sign out" id="signout">' + A.icon('out', 22) + '</button>' +
      '<button class="menu-btn" id="menuBtn" aria-label="Menu" aria-expanded="false"><i></i><i></i><i></i></button></header>' +
      '<section class="view" id="view"></section></div>' + tabbar(items, u) + '</div>';
    A.$$('[data-nav]').forEach(b => b.onclick = () => A.go(b.dataset.nav));
    A.$('#moreBtn').onclick = () => moreSheet(items, u);
    A.$('#signout').onclick = A.logout;
    // Executive: the menu is a full screen of giant thin words, opened from the three lines at the top.
    const mb = A.$('#menuBtn'), app = A.$('.app');
    const menu = open => { app.classList.toggle('menu-open', open); mb.setAttribute('aria-expanded', open ? 'true' : 'false'); };
    mb.onclick = () => menu(!app.classList.contains('menu-open'));
    A.$$('.side [data-nav]').forEach(b => b.addEventListener('click', () => menu(false)));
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
    if (bs) bs.onchange = () => { localStorage.setItem('adaptable.branch', bs.value); const eb = A.$('.side .co .eb'); if (eb) eb.textContent = A.branchName(); if (A.motion) A.motion.navigate(1, true); A.go(A.state.view); };
    A.go(A.state.view);
  }

  /* ---------- your look: mode and animations, per person ---------- */
  // The seven looks of the Design Law. 'liquid' is Glass Effect (the look up to 0.30, kept as it was); 'flow' is the new Liquid.
  const MODE_INFO = [
    ['flow', 'Liquid', 'The full show: glass, light and a wave that reacts, in your company colours. Moves only when something happens.'],
    ['normal', 'Normal', 'Friendly and clear: cream paper, rounded cards, one warm colour. For shops, hardware and pharmacies.'],
    ['executive', 'Executive', 'Black, hairlines and one very large number. For banks, boardrooms, industry and large companies.'],
    ['professional', 'Professional', 'Accountant grade: a dense table, the receipt and keypad on screen. Numbers change instantly.'],
    ['functional', 'Functional', 'Twelve huge buttons and nothing small. For busy counters, a tired cashier and a dim screen.'],
    ['aesthetic', 'Aesthetic', 'A menu in a good restaurant: a fine serif and dotted leaders. For cafes, fashion and salons.'],
    ['liquid', 'Glass Effect', 'The glass box look from before, kept exactly as it was. For clubs, lounges and fashion.']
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
      (window.lqTunnel && !window.lqTunnel.staff ? '<button class="btn wide more-hq" data-mm="hq">' + A.icon('reports', 18) + ' All shops, live<span class="muted small">Every branch now, alerts, this phone</span></button>' : '') +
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
    const hqb = A.$('[data-mm=hq]', m); if (hqb) hqb.onclick = () => window.lqTunnel.toHq();
    A.$('[data-mm=guide]', m).onclick = () => { A.closeModal(); A.$('#guideBtn').click(); };
    A.$('[data-mm=out]', m).onclick = () => { A.closeModal(); A.logout(); };
  }
  function userMenu() {
    const l = A.state.settings.look, u = A.state.user, eff = A.effectiveLook(l, u);
    const locked = l.lockMode && !A.isApprover(u);
    const m = A.modal('<div class="mh"><h2>' + A.icon('user', 22) + ' ' + A.esc(u.name) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<h3>My look</h3>' + (locked ? '<p class="muted small">Your admin has set one look for everyone.</p>' : '') +
      '<div class="modes">' + MODE_INFO.map(x => '<button class="mode-card' + (eff.mode === x[0] ? ' on' : '') + '" data-mode="' + x[0] + '"' + (locked ? ' disabled' : '') + '>' +
        '<span class="mode-prev on-dark-' + (['liquid', 'flow', 'executive'].indexOf(x[0]) >= 0 ? 'yes' : 'no') + '" data-prev="' + x[0] + '"></span><b>' + x[1] + '</b><span class="small muted">' + x[2] + '</span></button>').join('') + '</div>' +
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
    const h = A.liquid(44, { onDark: ['liquid', 'flow', 'executive'].indexOf(mode) >= 0 }); A.lookState.mode = saved; return h;
  }
  A.miniLogo = miniLogo;
  A.userMenu = userMenu;
  A.savePrefs = savePrefs;

  /* ---------- search everything (Ctrl+K) ----------
   * One box for anything: products, customers, screens, settings, actions and help. Words that mean the
   * same thing find the same place ("rent" finds expenses, "logo" finds Design), and a typing mistake
   * still finds the closest match ("hinj" finds Hinge). */
  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, k) => k);
    for (let x = 1; x <= m; x++) {
      const cur = [x];
      for (let y = 1; y <= n; y++) cur[y] = Math.min(prev[y] + 1, cur[y - 1] + 1, prev[y - 1] + (a[x - 1] === b[y - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }
  /* How well the typed words match a text: 1 is perfect, 0 is nothing. Exported for tests. */
  function matchScore(query, text) {
    const qs = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    if (!qs.length) return 0;
    const ws = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const whole = text.toLowerCase();
    let total = 0;
    for (const q of qs) {
      let best = 0;
      for (const w of ws) {
        let sc = 0;
        if (w === q) sc = 1;
        else if (w.indexOf(q) === 0) sc = 0.95;
        else if (q.length >= 3 && w.indexOf(q) > 0) sc = 0.8;
        else if (q.length >= 3) {
          // A typing mistake: compare with the start of the word, of the same length.
          const d = Math.min(lev(q, w.slice(0, q.length)), lev(q, w));
          const allowed = q.length <= 4 ? 1 : q.length <= 7 ? 2 : 3;
          if (d <= allowed) sc = 0.7 - d * 0.08;
        }
        if (sc > best) best = sc;
      }
      if (!best && /^\d+$/.test(q) && whole.indexOf(q) >= 0) best = 0.9;
      if (!best) return 0;          // every word typed must find something
      total += best;
    }
    return total / qs.length;
  }
  A.matchScore = matchScore;
  A.openSearch = async function (initial) {
    if (!A.state.user || A.$('#palette')) return;
    const u = A.state.user, mgr = A.isManager(u), adm = A.isApprover(u);
    const expOn = !(A.state.settings.expenses && A.state.settings.expenses.on === false);
    const screens = NAV.filter(n => n.roles.indexOf(u.role) >= 0 && !(n.id === 'expenses' && !expOn)).map(n => ({ kind: 'Screen', label: n.id === 'approvals' && !A.isApprover(u) ? 'My requests' : n.label, hint: (A.SCREEN_HINTS || {})[n.id] || '', kw: (A.SEARCH_WORDS || {})[n.id] || '', icon: n.icon, run: () => A.go(n.id) }));
    const click = (view, sel) => async () => { await A.go(view); const b = A.$(sel); if (b) b.click(); };
    const setTab = (t) => async () => { await A.go('settings'); const b = A.$('[data-st=' + t + ']'); if (b) b.click(); };
    const repTab = (t) => async () => { await A.go('reports'); const b = A.$('#rtabs [data-t=' + t + ']'); if (b) b.click(); };
    const actions = [
      { label: 'New sale', hint: 'Open the till', kw: 'sell till checkout customer buy', icon: 'sell', run: () => A.go('sell') },
      { label: 'Count stock', hint: 'Send a stock count', kw: 'stock take stocktake count shelf wrong missing adjust', icon: 'check', run: click('stock', '#count') },
      { label: 'Return or refund a sale', hint: 'Open recent sales and pick the sale', kw: 'refund return give back money customer returned', icon: 'sell', run: click('sell', '#recent') },
      { label: 'Cancel (void) a sale', hint: 'Open recent sales and pick the sale', kw: 'void cancel wrong sale mistake delete sale', icon: 'close', run: click('sell', '#recent') },
      { label: 'Hold this sale', hint: 'Park it and serve the next customer', kw: 'park wait pause', icon: 'sell', run: click('sell', '#holdBtn') },
      { label: 'Make a quotation', hint: 'Prices for a customer, no stock moves', kw: 'quote quotation estimate proforma invoice price list', icon: 'quote', run: () => A.go('quotes') },
      { label: 'Start or end my shift', hint: 'Cash in the drawer, Z report', kw: 'shift z report close day end of day cash drawer float open', icon: 'cash', run: () => { const c = A.$('#shiftChip'); if (c) c.click(); } },
      { label: 'Move stock to another branch', hint: 'Transfers', kw: 'transfer send branch move kamakis kariobangi', icon: 'transfers', run: () => A.go('transfers') },
      mgr && { label: 'Receive a delivery', hint: 'Goods from a supplier', kw: 'goods arrived supplier delivery grn receive purchase invoice', icon: 'box', run: click('purchases', '#direct') },
      mgr && { label: 'New purchase order', hint: 'Order from a supplier', kw: 'order lpo po buy supplier', icon: 'purchases', run: click('purchases', '#newpo') },
      mgr && { label: 'What to order', hint: 'What is running out, worked out from sales', kw: 'reorder restock running out low stock buy order list suggest what to order', icon: 'purchases', run: () => A.openWhatToOrder() },
      mgr && { label: 'What we owe suppliers', hint: 'Deliveries on credit and payments', kw: 'owe supplier debt creditors payables pay supplier balance', icon: 'bank', run: () => A.go('purchases') },
      mgr && { label: 'New product', hint: 'Add one product', kw: 'add item create product price', icon: 'plus', run: click('products', '#addp') },
      mgr && { label: 'Change a price', hint: 'Products, then click the product', kw: 'price edit selling price wholesale cost', icon: 'products', run: () => A.go('products') },
      expOn && { label: 'Ask to be paid for an expense', hint: 'Lunch, fare, transport', kw: 'expense ask pay lunch fare bus transport money', icon: 'wallet', run: click('expenses', '#x-ask') },
      expOn && mgr && { label: 'Record an expense', hint: 'Rent, fuel, salaries, commission', kw: 'expense rent fuel salary wages commission bills electricity water pay paid mpesa', icon: 'wallet', run: click('expenses', '#x-add') },
      mgr && { label: 'Day sheet', hint: 'Each branch’s day, ready for WhatsApp', kw: 'daily report end of day whatsapp paybill cash deposit summary today', icon: 'reports', run: repTab('day') },
      mgr && { label: 'Profit and loss', hint: 'Reports', kw: 'profit loss p&l income money made margin', icon: 'reports', run: () => A.go('reports') },
      mgr && { label: 'Download the sales book', hint: 'For the accountant', kw: 'csv excel export accountant download sales', icon: 'down', run: () => A.go('reports') },
      mgr && { label: 'Print or export a report', hint: 'A4 paper, PDF or Excel', kw: 'pdf excel print report export stock count sheet price list statement accountant workbook paper', icon: 'print', run: repTab('all') },
      mgr && { label: 'Number check', hint: 'Checks every count and total', kw: 'check numbers accuracy wrong stock audit verify', icon: 'check', run: repTab('check') },
      { label: 'Customers and who owes money', hint: 'Credit, statements', kw: 'debt debtors owes credit unpaid balance statement customer', icon: 'users', run: () => A.go('customers') },
      { label: 'Open the guide', hint: 'Help for this screen (F1)', kw: 'help how manual explain lost', icon: 'help', run: () => A.openGuide() },
      { label: 'About Liquid', hint: 'Version and who made it', kw: 'about version liquid made', icon: 'help', run: () => A.go('about') },
      { label: 'Get help or report a problem', hint: 'Contact Liquid support', kw: 'problem issue bug error broken support contact help call email whatsapp not working', icon: 'help', run: () => A.openHelpDesk() },
      { label: 'Design: themes, colours, look and logo', hint: 'Change how Liquid looks', kw: 'design colour color theme logo dark light font look style appearance executive functional', icon: 'brush', run: () => A.go('design') },
      { label: 'My look and animations', hint: 'Liquid, Executive, Aesthetic, Functional, Professional or Normal', kw: 'my look animation motion still', icon: 'user', run: userMenu },
      adm && { label: 'Receipt design and printer', hint: 'Settings, Receipt', kw: 'receipt printer print paper logo qr footer etr kra thermal', icon: 'print', run: setTab('receipt') },
      adm && { label: 'VAT', hint: 'Settings, VAT', kw: 'vat tax kra 16', icon: 'settings', run: setTab('tax') },
      adm && { label: 'Staff and PINs', hint: 'Settings, Staff', kw: 'staff user employee cashier pin password reset role permission', icon: 'users', run: setTab('users') },
      adm && { label: 'Branches', hint: 'Settings, Branches', kw: 'branch shop store add branch', icon: 'box', run: setTab('branches') },
      adm && { label: 'Backup', hint: 'Settings, Backup', kw: 'backup restore copy save data', icon: 'upload', run: setTab('backup') },
      adm && { label: 'Use Liquid on a phone', hint: 'Settings, Phone', kw: 'phone iphone mobile android wifi qr', icon: 'phone', run: setTab('phone') },
      adm && { label: 'M-Pesa payments', hint: 'Settings, Payments', kw: 'mpesa m-pesa stk paybill till daraja payment', icon: 'cash', run: setTab('pay') },
      adm && expOn && { label: 'Expense categories', hint: 'Settings, Expenses', kw: 'expense category categories switch off', icon: 'wallet', run: setTab('expenses') },
      { label: 'Sign out', hint: '', kw: 'logout log out exit leave', icon: 'out', run: A.logout }
    ].filter(Boolean).map(a => Object.assign({ kind: 'Action' }, a));
    let products = [], customers = [];
    try { products = await A.call('listProducts', {}); } catch (e) { products = []; }
    try { customers = await A.call('listCustomers', {}); } catch (e) { customers = []; }
    const back = document.createElement('div'); back.className = 'overlay palette-back'; back.id = 'palette';
    back.innerHTML = '<div class="palette" role="dialog" aria-label="Search"><div class="search">' + A.icon('search') + '<input id="palQ" type="search" placeholder="Search for anything: a product, a customer, a screen, or what you want to do" autocomplete="off"></div><div class="pal-list" id="palList"></div>' +
      '<div class="pal-foot small muted">Lost? Type what you want to do, like “pay rent”, “refund” or “change logo”. Up and down to move, Enter to open, Esc to close.</div></div>';
    document.body.appendChild(back);
    const q = back.querySelector('#palQ'), list = back.querySelector('#palList');
    if (initial) q.value = initial;
    let items = [], at = 0;
    const close = () => { back.parentNode && back.parentNode.removeChild(back); document.removeEventListener('keydown', keys, true); };
    const others = screens.concat(actions);
    const draw = () => {
      const t = q.value.trim();
      if (!t) {
        items = actions.slice(0, 6).concat(screens);
      } else {
        const scored = [];
        products.forEach(p => { const sc = matchScore(t, p.name + ' ' + p.code + ' ' + (p.category || '') + ' ' + (p.barcode || '')); if (sc) scored.push({ sc: sc + 0.02, x: { kind: 'Product', label: p.name, hint: p.code + ' · ' + A.money(p.priceCents) + ' · ' + A.qty((p.stock || {})[A.branchId()] || 0) + ' here', icon: 'products', run: () => A.sellSearch(p.code) } }); });
        customers.forEach(c => { const sc = matchScore(t, c.name + ' ' + (c.phone || '')); if (sc) scored.push({ sc, x: { kind: 'Customer', label: c.name, hint: (c.phone || '') + (c.balanceCents > 0 ? ' · owes ' + A.money(c.balanceCents) : ''), icon: 'user', run: () => A.go('customers') } }); });
        others.forEach(x => { const sc = matchScore(t, x.label + ' ' + x.hint + ' ' + (x.kw || '')); if (sc) scored.push({ sc: sc + (x.kind === 'Action' ? 0.03 : 0.01), x }); });
        scored.sort((a, b) => b.sc - a.sc);
        items = scored.slice(0, 14).map(r => r.x);
        items.close = scored.length && scored[0].sc < 0.8;
      }
      at = Math.min(at, Math.max(0, items.length - 1));
      list.innerHTML = (items.close ? '<div class="pal-note small muted">No exact match. Closest matches:</div>' : '') + (items.length ? items.map((x, i) => '<button class="pal-item' + (i === at ? ' on' : '') + '" data-i="' + i + '">' + A.icon(x.icon, 18) + '<span class="grow"><b>' + A.esc(x.label) + '</b><span class="small muted"> ' + A.esc(x.hint) + '</span></span><span class="pal-kind small">' + x.kind + '</span></button>').join('')
        : '<div class="empty small">Nothing found for “' + A.esc(q.value) + '”. Try another word, or <button class="btn small" data-help>ask for help</button>.</div>');
      A.$$('[data-i]', list).forEach(b => b.onclick = () => go(+b.dataset.i));
      const hb = list.querySelector('[data-help]'); if (hb) hb.onclick = () => { close(); A.openHelpDesk(q.value); };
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
    // Leaving Design puts back the saved look: a colour or look tried there and not saved does not follow the person around.
    if (A.state.view === 'design' && view !== 'design' && A.state.settings) A.applyLook(A.state.settings.look);
    const order = NAV.map(n => n.id), from = order.indexOf(A.state.view), to = order.indexOf(view);
    if (A.motion && from >= 0 && to >= 0 && from !== to) A.motion.navigate(to > from ? 1 : -1);
    A.state.view = view;
    A.$$('[data-nav]').forEach(b => b.classList.toggle('on', b.dataset.nav === view));
    // Normal greets the person on the till ("Good afternoon, Charles"); every other screen keeps its name.
    const hr = new Date().getHours(), first = String((A.state.user && A.state.user.name) || '').split(/\s+/)[0];
    A.$('#title').textContent = view === 'sell' && A.lookState.mode === 'normal' && first ? (hr < 12 ? 'Good morning, ' : hr < 17 ? 'Good afternoon, ' : 'Good evening, ') + first : (TITLES[view] || '');
    if (A.depthNavigate && from !== to) A.depthNavigate();
    A.$('#subtitle').textContent = (A.SCREEN_HINTS || {})[view] || '';
    if (A.guideViewChanged) A.guideViewChanged();
    // Each visit draws into a fresh page. A slower earlier page (two taps in a row) then finishes into a page that
    // is no longer on screen, instead of over the one just chosen.
    const phone = A.phone && A.phone();
    // A page still being drawn from an earlier tap is let go; the one on screen stays until the new one is ready.
    if (phone) A.$$('.view.pending').forEach(v => v.remove());
    const old = A.$('#view'), el = old.cloneNode(false);
    el.classList.remove('enter', 'pending');
    const token = ++goToken, mainEl = A.$('.main');
    let shown = false;
    // On a phone the old page stays on screen while the new one is drawn (hidden, in front of it, so the page's own
    // look-ups find the new one), then the new one takes its place in one step: never a blank screen in between,
    // like switching tabs on an iPhone. Elsewhere the new page replaces the old one at once, as before.
    const show = () => {
      if (shown || token !== goToken) return; shown = true;
      if (phone) { el.classList.remove('pending'); if (old.isConnected) old.remove(); }
      if (mainEl) mainEl.scrollTop = 0;
      void el.offsetWidth; el.classList.add('enter');
    };
    if (phone) { el.classList.add('pending'); old.before(el); } else { old.replaceWith(el); show(); }
    const tun = window.lqTunnel;
    // On a phone through HQ: the page is drawn at once from the answers kept on the phone, then checked with the
    // shop computer and drawn again quietly if anything changed. With nothing kept yet, a calm placeholder shows.
    const sk = (tun || phone) ? setTimeout(() => { if (token === goToken && !el.childElementCount) el.innerHTML = SKELETON; show(); }, 90) : null;
    let read = null;
    try {
      if (tun) read = await tun.page(() => A.views[view](el)); else await A.views[view](el);
      show();
      if (A.state.view === view && token === goToken) A.reveal(el);
    } catch (e) { if (token === goToken) el.innerHTML = '<div class="card bad">' + A.esc(e.message) + '</div>'; show(); if (/sign in/i.test(e.message)) A.logout(); }
    clearTimeout(sk);
    const left = el.querySelector(':scope > .skel'); if (left) left.remove();
    A.refreshBadge();
    if (read && read.length) checkPage(view, token, read);
  };
  let goToken = 0, touchedAt = 0;
  /* Liquid HQ on a phone: the shop computer went off (the phone now works on its own copy) or came back. The page
     on screen is drawn again from the right place; back online, a phone whose sign-in the computer no longer has
     signs in again. Never while someone is typing or a dialog is open. */
  if (window.lqTunnel && window.lqTunnel.onMode) window.lqTunnel.onMode(async m => {
    if (!A.state.user) return;
    if (m === 'remote') { try { const me = await A.call('me'); if (!me || me.id !== A.state.user.id) return A.logout(); } catch (e) { if (/sign in/i.test(e.message)) return A.logout(); } }
    const a = document.activeElement;
    if (!A.state.view || A.modalOpen() || (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName))) return;
    A.go(A.state.view);
  });
  const SKELETON = '<div class="skel" aria-hidden="true"><i></i><i></i><i></i><i></i></div>';
  document.addEventListener('pointerdown', () => { touchedAt = Date.now(); }, true);
  /* The page was drawn from kept answers: ask again, and if anything changed draw it again in place, without moving
     and without its entrance, unless the person has started using it (a tap, a box being typed in, a dialog). */
  async function checkPage(view, token, read) {
    const since = Date.now();
    let changed = false;
    try { changed = await window.lqTunnel.fresh(read); } catch (e) { return; }
    if (!changed || token !== goToken || A.state.view !== view || touchedAt > since || A.modalOpen()) return;
    const a = document.activeElement; if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return;
    const old = A.$('#view'), el = old.cloneNode(false), mainEl = A.$('.main'), y = mainEl ? mainEl.scrollTop : 0;
    el.classList.remove('enter');
    // Drawn hidden in front of the old page (so the page's own look-ups find the new one), then swapped in.
    el.style.cssText = 'position:absolute;visibility:hidden;left:0;right:0;top:0;';
    old.before(el);
    try { await window.lqTunnel.page(() => A.views[view](el)); } catch (e) { el.remove(); return; }
    if (token !== goToken || touchedAt > since) { el.remove(); return; }
    el.style.cssText = ''; old.remove();
    if (mainEl) mainEl.scrollTop = y;
  }

  A.refreshBadge = async function () {
    const b = A.$('#pendingBadge'); if (!b) return;
    if (A.refreshExpenseBadge) A.refreshExpenseBadge(); // asked at the same moment as the rest
    try {
      const [pending, accountList, moving] = await Promise.all([A.call('listRequests', { status: 'pending' }), A.isApprover(A.state.user) ? A.call('listAccountRequests') : [], A.call('listTransfers', { status: 'in_transit' })]);
      const accounts = accountList.length;
      const n = (A.isApprover(A.state.user) ? pending.length : pending.filter(r => r.requested_by === A.state.user.id).length) + accounts;
      const incoming = moving.filter(t => t.to_branch === A.branchId()).length;
      b.textContent = n; b.classList.toggle('hidden', !n);
      const b2 = A.$('#pendingBadge2'); if (b2) { b2.textContent = n; b2.classList.toggle('hidden', !n); }
      const tb = A.$('[data-nav=transfers]');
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
      if (r.ok || r.reason === 'cancelled') return r;
      // The chosen printer is missing or failed: say so plainly and offer any other printer.
      const missing = r.reason === 'not-found';
      const m = A.modal('<div class="mh"><h2>' + (missing ? 'Printer not found' : 'Printing did not work') + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
        '<p>' + (missing ? 'The receipt printer <b>' + A.esc(s.receipt.printer) + '</b> is not connected to this computer. Check that it is switched on and its cable (or Wi-Fi) is connected, then try again.'
          : 'The printer said: ' + A.esc(r.reason || 'unknown problem') + '. Check that it is switched on, has paper and is connected.') + '</p>' +
        '<p class="small muted">Nothing was lost: the sale is saved. You can print it again from Recent sales.</p>' +
        '<div class="row end"><button class="btn" data-close>Close</button><button class="btn" id="prAgain">Try again</button><button class="btn primary" id="prOther">' + A.icon('print', 18) + ' Choose another printer</button></div>');
      m.querySelector('#prAgain').onclick = () => { A.closeModal(); A.printHtml(html, settings); };
      m.querySelector('#prOther').onclick = async () => { A.closeModal(); const r2 = await window.adaptable.print(html, { widthMm: s.receipt.width }); if (!r2.ok && r2.reason !== 'cancelled') A.toast('Printing did not work: ' + r2.reason, 'err'); };
      return r;
    }
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0';
    document.body.appendChild(f);
    f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
    setTimeout(() => { f.contentWindow.print(); setTimeout(() => f.remove(), 1000); }, 250);
  };
  /* Shop computer: a sale made on a phone through Liquid HQ arrives here to print (main.js shopPrint). Printed
     automatically only when this computer's switch is on (Settings, Receipt) and the sale is for this computer's shop;
     asked from the phone by hand ("Print at the shop"), it prints whatever the switch. Never opens a dialog here:
     nobody may be at the computer, so the result goes back to the phone instead. */
  if (window.adaptable && window.adaptable.onPhonePrint) window.adaptable.onPhonePrint(async job => {
    const done = r => window.adaptable.phonePrintDone(job.saleId, r);
    try {
      if (job.auto && localStorage.getItem('adaptable.phonePrint') !== '1') return done({ skipped: 'off' });
      const s = A.state.settings || await A.call('publicSettings');
      const dev = A.state.device && A.state.device.linked ? A.state.device.branchId : null;
      if (job.auto && dev && job.sale.branch_id !== dev) return done({ skipped: 'other', branch: job.sale.branch });
      if (!s.receipt.printer) return done({ ok: false, reason: 'No receipt printer is chosen on the shop computer (Settings, Receipt, Printer).' });
      const r = await window.adaptable.print(window.Receipt.render(job.sale, s, job.copy ? { copy: true } : null), { printer: s.receipt.printer, widthMm: s.receipt.width });
      done(r.ok ? { ok: true } : { ok: false, reason: r.reason === 'not-found' ? 'The receipt printer ' + s.receipt.printer + ' is not connected to the shop computer.' : 'The printer said: ' + (r.reason || 'unknown problem') + '.' });
    } catch (e) { done({ ok: false, reason: e.message }); }
  });

  /* The receipt as a short message, for WhatsApp or SMS to the customer. */
  A.receiptText = function (sale, settings) {
    const s = settings || A.state.settings, M = c => A.money(c);
    const lines = (sale.lines || []).map(l => A.qty(l.qty) + ' x ' + l.name + (l.pack ? ' (' + l.pack + ')' : '') + '  ' + M(l.total_cents));
    const paid = (sale.payments || []).map(p => ({ cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'On account' }[p.method] || p.method) + ' ' + M(p.amount_cents) + (p.ref ? ' (' + p.ref + ')' : ''));
    return [s.company.name + (sale.branch ? ', ' + sale.branch : ''), 'Receipt ' + sale.number + ' · ' + new Date(sale.at).toLocaleString('en-KE', { dateStyle: 'medium', timeStyle: 'short' }), '']
      .concat(lines, ['', 'Total ' + M(sale.total_cents)], paid.length ? ['Paid: ' + paid.join(', ')] : [], sale.change_cents ? ['Change ' + M(sale.change_cents)] : [],
        s.receipt && s.receipt.footer ? ['', s.receipt.footer] : []).join('\n');
  };
  /* Kenyan numbers as WhatsApp wants them: 0712 345678 -> 254712345678. */
  A.intlPhone = function (p) {
    let d = String(p || '').replace(/[^0-9+]/g, '').replace(/^\+/, '');
    if (/^0[17]\d{8}$/.test(d)) d = '254' + d.slice(1);
    else if (/^[17]\d{8}$/.test(d)) d = '254' + d;
    return /^\d{9,15}$/.test(d) ? d : '';
  };
  /* Send the receipt to the customer: WhatsApp (anywhere) or SMS (on a phone). */
  A.sendReceipt = function (sale) {
    const ph = (sale.customer_info && sale.customer_info.phone) || sale.phone || '';
    const m = A.modal('<div class="mh"><h2>Send receipt ' + A.esc(sale.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<label class="field"><span>Customer\'s phone number</span><input id="sr-ph" type="tel" inputmode="tel" value="' + A.esc(ph) + '" placeholder="e.g. 0712 345678"></label>' +
      '<p class="small muted" id="sr-bad"></p>' +
      '<div class="row end"><button class="btn" data-close>Cancel</button>' + (A.touch ? '<button class="btn" id="sr-sms">SMS</button>' : '') + '<button class="btn primary" id="sr-wa">WhatsApp</button></div>');
    const text = A.receiptText(sale);
    const num = () => { const n = A.intlPhone(A.$('#sr-ph', m).value); A.$('#sr-bad', m).textContent = n ? '' : 'Type the customer\'s phone number, for example 0712 345678.'; return n; };
    A.$('#sr-wa', m).onclick = () => { const n = num(); if (!n) return; window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(text), '_blank'); A.closeModal(); };
    const sms = A.$('#sr-sms', m); if (sms) sms.onclick = () => { const n = num(); if (!n) return; location.href = 'sms:+' + n + '?&body=' + encodeURIComponent(text); A.closeModal(); };
  };
  A.receiptFrame = function (sale, settings, opts) {
    const s = settings || A.state.settings;
    const w = Number(s.receipt.width) === 58 ? 58 : 80;
    return '<div class="receipt-frame"><iframe style="width:' + Math.round(w * 3.78) + 'px;height:560px" srcdoc="' + A.esc(window.Receipt.render(sale, s, opts)) + '"></iframe></div>';
  };

  /* ---------- A4 papers: invoice, quotation, delivery note ---------- */
  /* Prints on the A4 printer chosen in Settings > Invoices, or Windows asks which printer. */
  A.printA4 = async function (html) {
    const inv = A.state.settings.invoice || {};
    if (window.adaptable) {
      let r = await window.adaptable.print(html, { printer: inv.printer || undefined, a4: true });
      if (r.ok || r.reason === 'cancelled') return r;
      // The chosen printer is missing or failed: let Windows ask for another one.
      A.toast(r.reason === 'not-found' ? 'The A4 printer ' + inv.printer + ' is not connected. Choose another printer.' : 'Printing did not work: ' + (r.reason || 'unknown problem') + '. Choose another printer.', 'err');
      r = await window.adaptable.print(html, { a4: true });
      if (!r.ok && r.reason !== 'cancelled') A.toast('Printing did not work: ' + r.reason, 'err');
      return r;
    }
    const f = document.createElement('iframe'); f.style.cssText = 'position:fixed;width:0;height:0;border:0';
    document.body.appendChild(f);
    f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
    setTimeout(() => { f.contentWindow.print(); setTimeout(() => f.remove(), 1000); }, 250);
  };
  /* Saves the paper as a PDF to send by WhatsApp or email. Off the desktop app, the print window offers "Save as PDF". */
  A.savePdf = async function (html, name) {
    if (!(window.adaptable && window.adaptable.savePdf)) { A.toast('Choose "Save as PDF" as the printer.', 'ok'); return A.printA4(html); }
    const r = await window.adaptable.savePdf(html, name);
    if (r && r.ok) A.toast('Saved: ' + r.path, 'ok');
    else if (r && r.reason !== 'cancelled') A.toast('Could not save the PDF: ' + r.reason, 'err');
  };
  /* Shows an A4 paper with Print and Save as PDF. kind: invoice, delivery or quote. */
  A.showPaper = function (doc, kind) {
    const html = window.Invoice.render(doc, A.state.settings, kind);
    const name = { invoice: (A.state.settings.tax.vatRegistered ? 'Tax invoice' : 'Invoice'), delivery: 'Delivery note', quote: doc.layby ? 'Lay-by' : 'Quotation' }[kind] || 'Paper';
    const m = A.modal('<div class="mh"><h2>' + A.esc(name) + ' ' + A.esc(doc.number) + '</h2><button class="icon-btn" data-close aria-label="Close">' + A.icon('close') + '</button></div>' +
      '<div class="receipt-frame"><div class="a4-fit" style="width:794px;height:1123px;flex:none"><iframe aria-label="' + A.esc(name) + '" style="width:794px;height:1123px;transform-origin:0 0" srcdoc="' + A.esc(html) + '"></iframe></div></div>' +
      (kind !== 'delivery' && !(A.state.settings.invoice || {}).payDetails && A.isApprover(A.state.user) ? '<p class="small muted" style="margin:8px 0 0">Add your paybill or bank details in Settings, Invoices, so they print at the bottom.</p>' : '') +
      '<div class="row end" style="margin-top:14px"><button class="btn" data-close>Close</button><button class="btn" data-pdf>' + A.icon('upload', 18) + ' Save as PDF</button><button class="btn primary" data-a4>' + A.icon('print', 18) + ' Print A4</button></div>', { wide: true });
    // The A4 sheet is 794 px wide. On a phone or narrow window it is shrunk to fit, so the whole page shows.
    const fr = m.querySelector('.receipt-frame'), fit = m.querySelector('.a4-fit');
    const sizeA4 = () => { const cs = getComputedStyle(fr); const room = fr.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); const k = Math.min(1, room / 794);
      fit.style.width = Math.floor(794 * k) + 'px'; fit.style.height = Math.floor(1123 * k) + 'px'; fit.firstChild.style.transform = k < 1 ? 'scale(' + k + ')' : ''; };
    sizeA4(); requestAnimationFrame(sizeA4);
    A.$$('[data-close]', m).forEach(b => b.onclick = A.closeModal);
    m.querySelector('[data-a4]').onclick = () => A.printA4(html);
    m.querySelector('[data-pdf]').onclick = () => A.savePdf(html, name + ' ' + doc.number + (doc.customer ? ' ' + doc.customer : '') + '.pdf');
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
