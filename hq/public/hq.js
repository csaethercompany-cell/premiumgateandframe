/* Liquid HQ phone app (iPhone and Android, installed from the browser to the home screen).
 *
 * The link from Liquid on the computer (Settings, HQ) carries, after the #, the company's id, its key and
 * the phone token. The part after # is never sent to any server. Everything that arrives is sealed with
 * that key and opened here; everything this phone sends (orders, alert choices) is sealed here first.
 *
 * Live: one WebSocket to the company's relay. A sale on any till shows here within a second. An order made
 * here (sell, M-Pesa prompt, quotation, move stock, approve, pay an expense) goes straight to the shop
 * computer that holds that branch, which carries it out with all of Liquid's rules and answers back.
 * Without the socket the app reads the same over plain requests every few seconds. */
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const app = $('#app');
  document.addEventListener('touchstart', () => {}, { passive: true }); // iPhone shows a press (:active) only with this
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = d => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  const I = {
    live: svg('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
    feed: svg('<path d="M4 6h16M4 12h10M4 18h13"/>'),
    sell: svg('<path d="M5 8h14l-1.2 11.1a2 2 0 0 1-2 1.9H8.2a2 2 0 0 1-2-1.9L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'),
    stock: svg('<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>'),
    more: svg('<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>'),
    ok: svg('<path d="M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6l8-3z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>'),
    back: svg('<path d="M15 5l-7 7 7 7"/>'),
    search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    minus: svg('<path d="M5 12h14"/>'),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    bell: svg('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16z"/><path d="M10 20a2 2 0 0 0 4 0"/>'),
    lock: svg('<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    share: svg('<path d="M12 15V3"/><path d="M7.5 7.5L12 3l4.5 4.5"/><path d="M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'),
    check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
    send: svg('<path d="M4 12l16-8-6 16-2.5-6.5L4 12z"/>'),
    doc: svg('<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>'),
    swap: svg('<path d="M4 8h13l-3-3M20 16H7l3 3"/>'),
    cash: svg('<rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.5"/>'),
    phone: svg('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>'),
    chev: svg('<path d="M9 5l7 7-7 7"/>'),
    pc: svg('<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'),
    home: svg('<path d="M4 11l8-7 8 7v9H4z"/><path d="M10 20v-5h4v5"/>'),
    user: svg('<circle cx="12" cy="8" r="3.5"/><path d="M5 20c1.2-3.6 4-5 7-5s5.8 1.4 7 5"/>'),
    money: svg('<path d="M12 3v18M16.5 7.5C15.6 6 14 5.5 12 5.5c-2.5 0-4.2 1.2-4.2 3S9.5 11 12 11.6s4.5 1.3 4.5 3.3-1.9 3.4-4.5 3.4c-2.1 0-3.8-.7-4.7-2.3"/>')
  };

  /* ---------- the link ---------- */
  function b64uBytes(s) {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '==='.slice((t.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesB64u(b) { let s = ''; b.forEach(x => { s += String.fromCharCode(x); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  const rid = () => bytesB64u(crypto.getRandomValues(new Uint8Array(9)));
  /* Inside the App Store app (Capacitor) the files are on the phone, so the relay's address comes from the
   * link itself (https://<relay>/#p=... or liquidhq://open?h=<relay>#p=...) and is kept with it as link.o.
   * In a browser and in the Google Play app the page is served by the relay, so it is location.origin. */
  const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  function parseLink(url) {
    const m = /[#&]p=([A-Za-z0-9_-]+)/.exec(String(url || ''));
    if (!m) return null;
    try {
      const p = JSON.parse(new TextDecoder().decode(b64uBytes(m[1])));
      if (!(/^[a-f0-9]{32}$/.test(p.c) && p.k && p.t)) return null;
      if (NATIVE) {
        const u = new URL(String(url).split('#')[0]);
        const host = u.protocol === 'https:' ? u.host : u.protocol === 'liquidhq:' ? (u.searchParams.get('h') || '') : '';
        if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return null;
        p.o = 'https://' + host.toLowerCase();
      }
      return p;
    } catch (e) { return null; }
  }
  function keepLink(p) {
    const old = JSON.parse(localStorage.getItem('lqhq') || 'null');
    if (old && old.c !== p.c) ['lqhq-cache2', 'lqhq-orders', 'lqhq-alerts'].forEach(k => localStorage.removeItem(k));
    // From the owner's link to an employee's (or back, or another employee's): nothing of the last one stays.
    if (old && (old.c !== p.c || (old.s || '') !== (p.s || ''))) {
      ['lqhq-cache2', 'lqhq-orders', 'lqhq-alerts', 'lqhq-copy', 'lqhq-rc', 'lqhq-q', 'lqhq-app', 'lqhq-pin', 'lqhq-me', 'lqhq-cart'].forEach(k => localStorage.removeItem(k));
      try { indexedDB.deleteDatabase('lq-copy'); } catch (e) { /* none */ }
    }
    localStorage.setItem('lqhq', JSON.stringify(p));
  }
  function readLink() {
    const p = NATIVE ? null : parseLink(location.hash);
    if (p) {
      keepLink(p);
      history.replaceState(null, '', location.pathname); // the key does not stay in the address bar
      return p;
    }
    try { const q = JSON.parse(localStorage.getItem('lqhq') || 'null'); if (q && q.c && q.k && q.t && (!NATIVE || q.o)) return q; } catch (e) { /* none */ }
    return null;
  }
  const link = readLink();
  const BASE = NATIVE ? (link ? link.o : '') : location.origin;
  // A link handed to the App Store app (scanned, tapped or pasted): keep it and start again with it.
  function takeLink(url) {
    const p = parseLink(url);
    if (!p) return false;
    // A link for another relay (a browser or the Play app): open it there.
    if (!NATIVE) { try { const u = new URL(String(url)); if (u.origin !== location.origin) { location.href = u.href; return true; } } catch (e) { return false; } }
    if (link && link.c === p.c && link.t === p.t && link.o === p.o) return true;
    keepLink(p); location.reload(); return true;
  }
  if (NATIVE && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
    const A = window.Capacitor.Plugins.App;
    A.addListener('appUrlOpen', e => { takeLink(e && e.url); });
    if (A.getLaunchUrl) A.getLaunchUrl().then(r => { if (r && r.url) takeLink(r.url); }).catch(() => {});
  }
  // The alert helper (sw.js) cannot read localStorage, so the link is also kept in this phone's IndexedDB.
  function idb(fn) {
    return new Promise((res, rej) => {
      const r = indexedDB.open('lqhq', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => rej(r.error);
      r.onsuccess = () => { const db = r.result; const tx = db.transaction('kv', 'readwrite'); const out = fn(tx.objectStore('kv')); tx.oncomplete = () => { db.close(); res(out && out.result); }; tx.onerror = () => rej(tx.error); };
    });
  }
  if (link) idb(st => st.put({ c: link.c, k: link.k }, 'link')).catch(() => {});

  /* ---------- sealed text ---------- */
  const enc = new TextEncoder();
  let key = null;
  async function getKey() {
    if (!key) key = await crypto.subtle.importKey('raw', b64uBytes(link.k), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return key;
  }
  async function unseal(aad, text) {
    const b = b64uBytes(text);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(aad) }, await getKey(), b.slice(12));
    return JSON.parse(new TextDecoder().decode(plain));
  }
  async function seal(aad, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, await getKey(), enc.encode(JSON.stringify(value))));
    const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
    return bytesB64u(all);
  }
  const AAD = {
    snap: d => 'lq-hq1|' + link.c + '|snap|' + d, cat: d => 'lq-hq1|' + link.c + '|cat|' + d, feed: d => 'lq-hq1|' + link.c + '|feed|' + d,
    msg: d => 'lq-hq1|' + link.c + '|msg|' + d, prefs: () => 'lq-hq1|' + link.c + '|prefs'
  };
  async function api(method, path, body) {
    const r = await fetch(BASE + '/api/c/' + link.c + path, { method, headers: { Authorization: 'Bearer ' + link.t }, body: body || undefined, cache: 'no-store' });
    if (r.status === 401) { const e = new Error('replaced'); e.code = 401; throw e; }
    if (!r.ok) { const e = new Error('HQ answered ' + r.status); e.code = r.status; throw e; }
    return r.json();
  }

  /* ---------- state ---------- */
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full: kept in memory */ } };
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const S = {
    tab: 'live', stack: [], snaps: {}, cats: {}, raw: { snaps: {}, cats: {}, feed: [] }, feed: [], feedTop: 0, online: null, conn: 'connecting', clockGap: 0,
    orders: load('lqhq-orders', {}), alerts: load('lqhq-alerts', { on: false, id: null, prefs: { cats: {}, minSaleCents: 0, quiet: null } }), vapid: null,
    feedFilter: 'all', stockBranch: null, stockQ: '', stockFilter: 'all', fresh: {}, notes: {},
    cart: load('lqhq-cart', null), q: '', move: null, me: load('lqhq-me', { name: '' }), older: false
  };
  const saveOrders = () => { const ids = Object.keys(S.orders).sort((a, b) => S.orders[b].at - S.orders[a].at); ids.slice(80).forEach(k => delete S.orders[k]); store('lqhq-orders', S.orders); };
  const saveCart = () => store('lqhq-cart', S.cart);

  /* ---------- reading what arrived ---------- */
  async function takeSnap(s) {
    try { const u = await unseal(AAD.snap(s.device), s.body); u._received = s.at; S.snaps[s.device] = u; S.raw.snaps[s.device] = s; return true; }
    catch (e) { return false; } // not ours or damaged: skipped
  }
  async function takeCat(c) {
    try { const x = await unseal(AAD.cat(c.device), c.body); x._at = c.at; (x.products || []).forEach(p => { p.n = oneSize(p.n); }); S.cats[c.device] = x; S.raw.cats[c.device] = c; return true; } catch (e) { return false; }
  }
  async function takeFeed(items, isNew) {
    const have = {}; S.feed.forEach(f => { have[f._seq] = 1; });
    for (const it of items) {
      if (have[it.seq]) continue;
      let x; try { x = await unseal(AAD.feed(it.device), it.body); } catch (e) { continue; }
      x._seq = it.seq; x._device = it.device; x._kind = it.kind;
      if (it.kind === 'res') { onResult(x, isNew); }
      else { S.feed.push(x); if (isNew) S.fresh[it.seq] = Date.now(); }
      S.raw.feed.push(it);
      if (it.seq > S.feedTop) S.feedTop = it.seq;
    }
    S.feed.sort((a, b) => b._seq - a._seq);
    if (S.feed.length > 1500) S.feed.length = 1500;
    if (S.raw.feed.length > 400) S.raw.feed = S.raw.feed.slice(-400);
  }
  function onResult(x, isNew) {
    const o = S.orders[x.re];
    if (!o) return;
    if (o.result && o.result.at === x.at) return;
    o.result = x; o.status = x.stage === 'waiting' ? 'waiting' : x.ok ? 'done' : 'failed';
    saveOrders();
    if (isNew) {
      const top = S.stack[S.stack.length - 1];
      if (!(top && top.view === 'order' && top.v === x.re) && !S.locked) toast(x.text, x.ok ? 'good' : 'bad'); // the order screen already says it
      if (x.ok && x.stage !== 'waiting') buzz();
    }
  }
  let saveT = null;
  function saveCache() {
    clearTimeout(saveT);
    saveT = setTimeout(() => store('lqhq-cache2', { snaps: Object.values(S.raw.snaps), cats: Object.values(S.raw.cats), feed: S.raw.feed, feedTop: S.feedTop }), 800);
  }
  async function fromCache() {
    const c = load('lqhq-cache2', null);
    if (!c) return;
    for (const s of c.snaps || []) await takeSnap(s);
    for (const x of c.cats || []) await takeCat(x);
    await takeFeed(c.feed || [], false);
  }

  /* ---------- the live connection ---------- */
  let ws = null, wsTries = 0, retryT = null, pollT = null, pingT = null;
  const wsOpen = () => ws && ws.readyState === 1 && S.conn === 'live';
  function connect() {
    if (!link || ws || S.conn === 'replaced') return;
    let s;
    try { s = new WebSocket(BASE.replace(/^http/, 'ws') + '/api/c/' + link.c + '/ws?as=phone'); } catch (e) { return fallback(); }
    ws = s;
    s.onopen = () => {
      const catAt = {}; Object.keys(S.raw.cats).forEach(d => { catAt[d] = S.raw.cats[d].at; });
      s.send(JSON.stringify({ t: 'hi', token: link.t, since: S.feedTop, catAt }));
    };
    s.onmessage = ev => onSocket(ev.data);
    s.onclose = () => {
      if (ws !== s) return;
      ws = null; clearInterval(pingT); pingT = null;
      if (S.conn === 'replaced') return;
      S.conn = navigator.onLine === false ? 'offline' : 'connecting'; paintTop();
      wsTries++;
      if (wsTries >= 2) fallback();
      clearTimeout(retryT);
      if (document.visibilityState === 'visible') retryT = setTimeout(connect, Math.min(30000, 800 * Math.pow(2, wsTries)));
    };
  }
  async function onSocket(text) {
    if (text === 'pong') return;
    let x; try { x = JSON.parse(text); } catch (e) { return; }
    if (x.t === 'hi') {
      wsTries = 0; S.conn = 'live'; S.clockGap = Date.now() - x.now; S.vapid = x.vapid || null; S.online = new Set(x.online || []);
      stopPoll();
      S.snaps = {}; S.raw.snaps = {};
      for (const s of x.snaps || []) await takeSnap(s);
      for (const c of x.cats || []) await takeCat(c);
      await takeFeed(x.feed || [], false);
      clearInterval(pingT); pingT = setInterval(() => { try { ws && ws.send('ping'); } catch (e) { /* closed */ } }, 25000);
      saveCache();
      if (!decided) { if (decideStart(true)) return; showHq(); } else render();
      syncAlerts();
    } else if (x.t === 'snap') { if (await takeSnap(x)) { pulse(); saveCache(); soon(); } }
    else if (x.t === 'cat') { if (await takeCat(x)) { saveCache(); soon(); } }
    else if (x.t === 'feed') { await takeFeed(x.items || [], true); saveCache(); soon(); }
    else if (x.t === 'older') { S.older = false; if (!(x.items || []).length) S.feedEnd = true; await takeFeed(x.items || [], false); soon(); }
    else if (x.t === 'online') { S.online = new Set(x.devices || []); soon(); }
    else if (x.t === 'gone') { delete S.snaps[x.device]; delete S.raw.snaps[x.device]; saveCache(); soon(); }
    else if (x.t === 'queued') {
      const o = S.orders[x.ref]; if (!o) return;
      if (x.error) { o.status = 'failed'; o.result = { ok: false, text: x.error }; }
      else if (o.status === 'sending') o.status = x.live ? 'sent' : 'queued';
      saveOrders(); soon();
    } else if (x.t === 'sub' || x.t === 'unsub') onSubAnswer(x);
    else if (x.t === 'error' && x.code === 401) replaced();
  }
  function replaced() { S.conn = 'replaced'; try { ws && ws.close(); } catch (e) { /* */ } ws = null; stopPoll(); render(); }
  /* Without a socket (an older relay, a strict network): the same things every few seconds. */
  function fallback() { if (!pollT) { poll(); pollT = setInterval(() => { if (document.visibilityState === 'visible') poll(); }, 6000); } }
  function stopPoll() { clearInterval(pollT); pollT = null; }
  async function poll() {
    try {
      let x;
      try { x = await api('GET', '/live?since=' + S.feedTop); }
      catch (e) { if (e.code !== 404) throw e; x = await api('GET', '/snaps'); } // a relay from before live
      S.clockGap = Date.now() - x.now;
      if (x.online) S.online = new Set(x.online);
      for (const s of x.snaps || []) await takeSnap(s);
      for (const c of x.cats || []) await takeCat(c);
      await takeFeed(x.feed || [], S.loaded);
      if (!wsOpen()) S.conn = 'poll';
      saveCache();
    } catch (e) { if (e.code === 401) return replaced(); if (!wsOpen()) S.conn = 'offline'; }
    S.loaded = true; soon();
  }

  /* ---------- what to show ---------- */
  const now = () => Date.now() - S.clockGap;
  const updates = () => Object.keys(S.snaps).map(d => S.snaps[d]);
  const ageMin = u => (now() - u._received) / 60000;
  const isOnline = u => u && (S.online ? S.online.has(u.device) : ageMin(u) < 3);
  function liveClass(u) { if (!u) return 'off'; return isOnline(u) ? 'on' : ageMin(u) < 15 ? 'late' : 'off'; }
  function ago(ms) {
    const m = Math.max(0, Math.round((now() - ms) / 60000));
    if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60); if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
    const d = Math.round(h / 24); return d + (d === 1 ? ' day ago' : ' days ago');
  }
  /* One computer per branch: the one with its newest sale there (then the freshest). */
  function branches() {
    const by = {};
    updates().forEach(u => (u.branches || []).forEach(b => {
      const cur = by[b.name];
      const score = [b.lastSaleAt || '', u._received];
      if (!cur || score[0] > cur.score[0] || (score[0] === cur.score[0] && score[1] > cur.score[1])) by[b.name] = { name: b.name, id: b.id, u, score };
    }));
    return Object.values(by).sort((a, b) => a.name.localeCompare(b.name)).map(x => Object.assign(x, { day: ((x.u.today || {}).branches || []).find(d => d.branch === x.name) || null }));
  }
  /* The computer that sells for a branch: it moves that branch's stock. Online first, then the freshest. */
  function seller(branchId) {
    const list = updates().filter(u => (u.branches || []).some(b => b.id === branchId && b.sell) && u.can);
    list.sort((a, b) => (isOnline(b) - isOnline(a)) || (b._received - a._received));
    return list[0] || null;
  }
  function sellBranches() {
    const seen = {}, out = [];
    updates().forEach(u => (u.branches || []).forEach(b => { if (b.sell && u.can && !seen[b.id]) { seen[b.id] = 1; out.push({ id: b.id, name: b.name }); } }));
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }
  // The shop sends "name + size". When the size is already the end of the name ("Bush 1 inch" + "1 inch"),
  // it would show twice: keep it once.
  function oneSize(n) {
    const w = String(n || '').split(' ');
    for (let k = Math.floor(w.length / 2); k >= 1; k--) if (w.slice(-k).join(' ') === w.slice(-2 * k, -k).join(' ')) return w.slice(0, -k).join(' ');
    return n;
  }
  function catalogue(device) { return (device && S.cats[device]) || Object.values(S.cats).sort((a, b) => b._at - a._at)[0] || { products: [], customers: [] }; }
  function stockAt(branchId, code) { const u = seller(branchId); return u && u.stock && u.stock[branchId] ? (u.stock[branchId][code] || 0) : null; }
  function requests() {
    const seen = {}, out = [];
    updates().sort((a, b) => b._received - a._received).forEach(u => (u.requests || []).forEach(r => { if (!seen[r.id]) { seen[r.id] = 1; out.push(Object.assign({ _u: u }, r)); } }));
    return out.filter(r => !pendingDecision(r.id)).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  function pendingDecision(requestId) { return Object.values(S.orders).some(o => o.t === 'decide' && o.requestId === requestId && o.status !== 'failed'); }
  function expensesAsked() {
    const seen = {}, out = [];
    updates().forEach(u => (u.expensesAsked || []).forEach(e => { const k = e.id || e.number + '|' + e.branch; if (!seen[k] && !Object.values(S.orders).some(o => o.expenseId && o.expenseId === e.id && o.status !== 'failed')) { seen[k] = 1; out.push(Object.assign({ _u: u }, e)); } }));
    return out;
  }
  function quotes() {
    const seen = {}, out = [];
    updates().forEach(u => (u.quotes || []).forEach(q => { if (!seen[q.id]) { seen[q.id] = 1; out.push(Object.assign({ _u: u }, q)); } }));
    return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }
  function cur() { const u = updates()[0]; return (u && u.currency) || 'KSh'; }
  function money(c) {
    const n = (c || 0) / 100, neg = n < 0, a = Math.abs(n);
    const s = a.toLocaleString('en-KE', { minimumFractionDigits: a % 1 ? 2 : 0, maximumFractionDigits: 2 });
    return (neg ? '-' : '') + cur() + ' ' + s;
  }
  const qty = q => (Math.round(q * 1000) / 1000).toLocaleString('en-KE');
  const time = iso => { try { return new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };
  const dayName = iso => {
    const d = new Date(iso), t = new Date(now()); const y = new Date(t); y.setDate(t.getDate() - 1);
    if (d.toDateString() === t.toDateString()) return 'Today'; if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'short' });
  };
  const METHOD = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'On account', split: 'Split', cheque: 'Cheque', other: 'Other', till_cash: 'Cash from the drawer' };
  const KIND = { adjust: 'Stock count', transfer: 'Transfer', void: 'Void a sale', 'return': 'Return' };
  const CATS = [['sale', 'Every sale', 'Each sale at every branch, as it happens'], ['refund', 'Voids and returns', 'Money going back to customers'], ['ask', 'Waiting for you', 'Requests, payments to approve, new staff'],
    ['stock', 'Stock moves', 'Counts, transfers, deliveries, jobs'], ['price', 'Prices and products', 'A price or product changed'], ['money', 'Money paid and received', 'Expenses, suppliers, debts paid, commission'],
    ['shift', 'Shifts', 'Opened and closed, cash short or over'], ['quote', 'Quotations', 'Made, sold or cancelled'], ['people', 'Staff and security', 'Wrong PINs, new staff, settings changed']];
  const FILTERS = [['all', 'All'], ['sale', 'Sales'], ['ask', 'For you'], ['stock', 'Stock'], ['money', 'Money'], ['refund', 'Refunds'], ['price', 'Prices'], ['shift', 'Shifts'], ['people', 'Staff']];

  /* ---------- pieces ---------- */
  function paintTop() { const el = $('.top .live'); if (el) el.innerHTML = liveText(); }
  function liveText() {
    const us = updates();
    if (S.conn === 'replaced') return '<span class="dot off"></span>This phone link was replaced';
    if (!us.length) return '<span class="dot off"></span>' + (S.loaded ? 'Waiting for a shop computer' : 'Opening');
    const on = us.filter(isOnline).length;
    if (S.conn === 'live') return '<span class="dot on"></span>Live · ' + on + ' of ' + us.length + (us.length === 1 ? ' computer' : ' computers') + ' online';
    if (S.conn === 'poll') return '<span class="dot late"></span>Updating every few seconds';
    return '<span class="dot off"></span>' + (navigator.onLine === false ? 'No internet. Showing the last update' : 'Connecting');
  }
  function top() {
    const name = (updates()[0] && updates()[0].company) || link.n || 'Liquid HQ';
    const back = S.stack.length ? '<button class="ib" data-act="back" aria-label="Back">' + I.back + '</button>' : '<div class="mark">' + esc(name.trim().charAt(0).toUpperCase() || 'L') + '</div>';
    return '<header class="top">' + back + '<div class="t"><div class="co">' + esc(name) + '</div><div class="live">' + liveText() + '</div></div>' +
      '<button class="ib" data-act="lock" aria-label="Lock">' + I.lock + '</button></header>';
  }
  function tabs() {
    const n = requests().length + expensesAsked().length;
    const t = (k, label, icon) => '<button data-tab="' + k + '" class="' + (S.tab === k ? 'on' : '') + (k === 'sell' ? ' sellb' : '') + '"><span class="ti">' + icon + '</span>' + label + (k === 'more' && n ? '<span class="badge">' + n + '</span>' : '') + '</button>';
    return '<nav class="tabs">' + t('live', 'Live', I.live) + t('feed', 'Activity', I.feed) + t('sell', 'Sell', I.sell) + t('stock', 'Stock', I.stock) + t('more', 'More', I.more) + '</nav>';
  }
  function bars(cents, days) {
    const max = Math.max.apply(null, cents.concat([1]));
    return '<div class="bars">' + cents.map((c, i) => '<i class="' + (c ? (i === cents.length - 1 ? 't' : '') : 'z') + '" style="height:' + Math.max(3, Math.round(c / max * 100)) + '%"></i>').join('') + '</div>' +
      '<div class="bar-l"><span>' + esc((days[0] || '').slice(5)) + '</span><span>Today</span></div>';
  }
  function evRow(e) {
    const fresh = S.fresh[e._seq] && Date.now() - S.fresh[e._seq] < 6000;
    return '<li class="ev ' + esc(e.tone || '') + (fresh ? ' new' : '') + '"><i class="bar"></i><div class="m"><b>' + esc(e.title) + '</b><span>' + esc(String(e.body || '').split('\n')[0]) + '</span>' +
      (String(e.body || '').indexOf('\n') > 0 ? '<span class="faint">' + esc(String(e.body).split('\n').slice(1).join(' ')) + '</span>' : '') + '</div><div class="r small muted">' + esc(time(e.at)) + '</div></li>';
  }
  const empty = (icon, text) => '<div class="card empty">' + icon + '<div>' + text + '</div></div>';
  function waitingEmpty() {
    return empty(I.pc, S.loaded || S.conn === 'live' ? 'No shop computer has sent an update yet. In Liquid on a computer, open <b>Settings</b>, <b>HQ</b>, and link it.' : 'Opening');
  }

  /* ---------- Live ---------- */
  function viewLive() {
    const bs = branches();
    if (!bs.length) return waitingEmpty();
    const tot = bs.reduce((t, b) => { const d = b.day; if (d) { t.cents += d.totalCents; t.sales += d.sales; t.profit += (d.split && d.split.profitCents) || 0; t.exp += d.expensesCents || 0; } return t; }, { cents: 0, sales: 0, profit: 0, exp: 0 });
    let h = fullCard() + '<section class="card hero"><div class="eyebrow">Today, all branches</div><div class="big num" data-count="' + tot.cents + '">' + esc(money(tot.cents)) + '</div>' +
      '<div class="muted small">' + tot.sales + (tot.sales === 1 ? ' sale' : ' sales') + '</div>' +
      '<div class="grid2"><div class="stat"><div class="k">Profit before expenses</div><div class="v num good">' + esc(money(tot.profit)) + '</div></div>' +
      '<div class="stat"><div class="k">Expenses paid</div><div class="v num">' + esc(money(tot.exp)) + '</div></div></div></section>';
    const reqs = requests().length, asked = expensesAsked().length;
    if (reqs || asked) h += '<button class="card row sp br warnc" data-go="approvals"><div><h3>Waiting for you</h3><div class="small muted">' +
      [reqs ? reqs + (reqs === 1 ? ' request' : ' requests') : '', asked ? asked + (asked === 1 ? ' payment' : ' payments') + ' to approve' : ''].filter(Boolean).join(' and ') + '</div></div><span class="go">' + I.chev + '</span></button>';
    h += '<div class="qa"><button data-tab="sell">' + I.sell + 'Sell</button><button data-go="move">' + I.swap + 'Move stock</button><button data-go="quotes">' + I.doc + 'Quotes</button></div>';
    h += '<h2>Branches</h2>';
    bs.forEach(b => {
      const d = b.day || { totalCents: 0, sales: 0, byMethod: {} };
      const daily = (b.u.daily || []).find(x => x.branch === b.name);
      const shift = (b.u.shifts || []).find(z => z.branch === b.name);
      const last = (b.u.sales || []).filter(s => s.branch === b.name)[0];
      h += '<button class="card br" data-go="branch" data-v="' + esc(b.name) + '"><div class="row sp"><div><div class="nm">' + esc(b.name) + '</div>' +
        '<div class="seen"><span class="dot ' + liveClass(b.u) + '"></span>' + (isOnline(b.u) ? 'Online' : 'Last seen ' + esc(ago(b.u._received))) + (shift ? ' · ' + esc(shift.by || '?') + ' on shift' : '') + '</div></div>' +
        '<div class="ra"><div class="amt num">' + esc(money(d.totalCents)) + '</div><div class="small muted">' + d.sales + (d.sales === 1 ? ' sale' : ' sales') + (last ? ', last ' + esc(time(last.at)) : '') + '</div></div></div>' +
        (daily ? bars(daily.cents, b.u.days || []) : '') + '</button>';
    });
    const ev = S.feed.slice(0, 8);
    h += '<div class="row sp"><h2>Happening now</h2><button class="link" data-tab="feed">See all</button></div>';
    h += ev.length ? '<div class="card"><ul class="list feed">' + ev.map(evRow).join('') + '</ul></div>' : empty(I.feed, 'Sales and changes show here the moment they happen.');
    return h;
  }
  function viewBranch(name) {
    const b = branches().find(x => x.name === name);
    if (!b) return empty(I.pc, 'That branch is not in any update now.');
    const d = b.day || { totalCents: 0, sales: 0, byMethod: {}, expenses: [], credit: [], split: {} };
    const sales = (b.u.sales || []).filter(s => s.branch === name);
    const low = (b.u.low || []).filter(l => l.branch === name);
    const sp = d.split || {};
    const canSell = !!seller(b.id);
    let h = '<section class="card hero"><div class="eyebrow">' + esc(name) + ' today</div><div class="big num">' + esc(money(d.totalCents)) + '</div>' +
      '<div class="small muted"><span class="dot ' + liveClass(b.u) + ' il"></span>' + esc(b.u.deviceName || 'Computer') + ', updated ' + esc(ago(b.u._received)) + '</div>' +
      '<div class="grid2"><div class="stat"><div class="k">Cost of goods sold</div><div class="v num">' + esc(money(sp.goodsCents)) + '</div></div>' +
      '<div class="stat"><div class="k">Profit before expenses</div><div class="v num good">' + esc(money(sp.profitCents)) + '</div></div>' +
      (b.u.vat ? '<div class="stat"><div class="k">VAT</div><div class="v num">' + esc(money(sp.vatCents)) + '</div></div>' : '') +
      '<div class="stat"><div class="k">Cash to bank</div><div class="v num">' + esc(money(d.cashToBankCents)) + '</div></div>' +
      '<div class="stat"><div class="k">Stock value</div><div class="v num">' + esc(money((b.u.stockValueCents || {})[name])) + '</div></div></div></section>';
    if (canSell) h += '<div class="qa"><button data-act="sellAt" data-v="' + esc(b.id) + '">' + I.sell + 'Sell here</button><button data-act="moveFrom" data-v="' + esc(b.id) + '">' + I.swap + 'Move stock</button></div>';
    const meth = Object.keys(d.byMethod || {}).filter(k => d.byMethod[k]);
    if (meth.length) h += '<div class="card"><h3>How customers paid</h3><ul class="list">' + meth.map(k => '<li><div class="m"><b>' + esc(METHOD[k] || k) + '</b></div><div class="r num">' + esc(money(d.byMethod[k])) + '</div></li>').join('') + '</ul></div>';
    if ((d.credit || []).length) h += '<div class="card"><h3>Not paid yet (on account)</h3><ul class="list">' + d.credit.map(c => '<li><div class="m"><b>' + esc(c.who) + '</b></div><div class="r num">' + esc(money(c.cents)) + '</div></li>').join('') + '</ul></div>';
    if ((d.expenses || []).length) h += '<div class="card"><h3>Expenses paid today</h3><ul class="list">' + d.expenses.map(e => '<li><div class="m"><b>' + esc(e.category) + (e.payee ? ', ' + esc(e.payee) : '') + '</b><span>' + esc(METHOD[e.method] || e.method || '') + (e.site ? ' · ' + esc(e.site) : '') + '</span></div><div class="r num">' + esc(money(e.amount_cents)) + '</div></li>').join('') + '</ul></div>';
    const ev = S.feed.filter(e => e.branch === name).slice(0, 12);
    if (ev.length) h += '<div class="card"><h3>Activity</h3><ul class="list feed">' + ev.map(evRow).join('') + '</ul></div>';
    h += '<div class="card"><h3>Sales today</h3>' + (sales.length ? '<ul class="list">' + sales.slice(0, 60).map(saleRow).join('') + '</ul>' : '<p class="muted small">No sales yet today.</p>') + '</div>';
    h += '<div class="card"><h3>Low or out of stock</h3>' + (low.length ? '<ul class="list">' + low.slice(0, 40).map(lowRow).join('') + '</ul>' : '<p class="muted small">Nothing is low.</p>') + '</div>';
    return h;
  }
  const saleRow = s => '<li><div class="m"><b>' + esc(s.number) + '</b><span>' + esc(time(s.at)) + ' · ' + esc(s.cashier || '') + ' · ' + esc(METHOD[s.payment] || s.payment) + '</span></div>' +
    (s.status === 'complete' ? '<div class="r num">' + esc(money(s.cents)) + '</div>' : '<span class="tag out">' + esc(s.status === 'voided' ? 'Voided' : s.status) + '</span>') + '</li>';
  const lowRow = l => '<li><div class="m"><b>' + esc(l.name) + '</b><span>' + esc(l.code) + (l.level ? ' · reorder at ' + esc(qty(l.level)) : '') + '</span></div><span class="tag ' + (l.qty <= 0 ? 'out' : 'low') + '">' + (l.qty <= 0 ? 'Out' : esc(qty(l.qty)) + ' ' + esc(l.unit || '')) + '</span></li>';

  /* ---------- Activity ---------- */
  function viewFeed() {
    let h = '<h2>Activity</h2><div class="chips scroll">' + FILTERS.map(f => '<button class="chip ' + (S.feedFilter === f[0] ? 'on' : '') + '" data-act="filter" data-v="' + f[0] + '">' + f[1] + '</button>').join('') + '</div>';
    const list = S.feed.filter(e => S.feedFilter === 'all' || e.cat === S.feedFilter);
    if (!list.length) return h + empty(I.feed, S.feed.length ? 'Nothing of this kind yet.' : 'Every sale and every change at every branch shows here the moment it happens.');
    let day = '';
    h += '<div class="card"><ul class="list feed">';
    list.slice(0, 400).forEach(e => { const d = dayName(e.at); if (d !== day) { h += (day ? '</ul></div><div class="card"><ul class="list feed">' : '') + '<li class="day">' + esc(d) + '</li>'; day = d; } h += evRow(e); });
    h += '</ul></div>';
    if (wsOpen() && !S.feedEnd) h += '<button class="btn ghost wide" data-act="older"' + (S.older ? ' disabled' : '') + '>' + (S.older ? 'Loading' : 'Show older') + '</button>';
    return h;
  }

  /* ---------- Sell ---------- */
  function cartTotal(c) {
    const cat = catalogue(c && seller(c.branchId) ? seller(c.branchId).device : null);
    const cust = c.customerId && cat.customers.find(x => x.id === c.customerId);
    let t = 0;
    c.lines.forEach(l => {
      const p = cat.products.find(x => x.c === l.code); if (!p) return;
      const base = cust && cust.w && p.w > 0 ? p.w : p.p;
      const pk = l.pack ? p.k.find(k => k[0] === l.pack) : null;
      const unit = pk ? (pk[2] > 0 ? pk[2] : Math.round(base * pk[1])) : base;
      t += Math.round(unit * l.qty);
    });
    return t;
  }
  function newCart(branchId) { S.cart = { branchId, lines: [], customerId: null, customer: '', payment: 'mpesaPrompt', mpesaPhone: '', paymentRef: '', quoteId: null }; saveCart(); }
  function viewSell() {
    const sb = sellBranches();
    if (!sb.length) return updates().length ? empty(I.sell, 'No shop computer here can sell yet. Update Liquid on the shop computer to the newest version.') : waitingEmpty();
    if (!S.cart || !sb.find(b => b.id === S.cart.branchId)) newCart(sb[0].id);
    const c = S.cart, u = seller(c.branchId);
    let h = '<h2>Sell</h2>';
    if (sb.length > 1) h += '<div class="seg">' + sb.map(b => '<button data-act="cartBranch" data-v="' + esc(b.id) + '" class="' + (c.branchId === b.id ? 'on' : '') + '">' + esc(b.name) + '</button>').join('') + '</div>';
    if (u && !isOnline(u)) h += '<div class="note">' + esc(u.deviceName || 'The shop computer') + ' is offline. A sale sent now is done when it is back, within 15 minutes, or not at all.</div>';
    if (c.quoteId) { const q = quotes().find(x => x.id === c.quoteId); h += '<div class="card row sp"><div><h3>Selling quotation ' + esc(q ? q.number : '') + '</h3><div class="small muted">' + esc(q ? q.customer : '') + ', at the quoted prices</div></div><button class="ib" data-act="dropQuote" aria-label="Clear">' + I.x + '</button></div>'; }
    else h += '<label class="search">' + I.search + '<input id="q" type="search" inputmode="search" autocomplete="off" placeholder="Search products, code or barcode" value="' + esc(S.q) + '"></label><div id="results">' + results() + '</div>';
    if (c.lines.length || c.quoteId) h += cartCard();
    return h;
  }
  function results() {
    const c = S.cart, u = seller(c.branchId);
    const cat = catalogue(u && u.device);
    const q = S.q.trim().toLowerCase();
    if (!cat.products.length) return '<p class="muted small pd">The price list has not arrived yet.</p>';
    const words = q.split(/\s+/).filter(Boolean);
    const list = (words.length ? cat.products.filter(p => { const t = (p.n + ' ' + p.c + ' ' + p.b + ' ' + p.g).toLowerCase(); return words.every(w => t.indexOf(w) >= 0); }) : cat.products.slice().sort((a, b) => (stockAt(c.branchId, b.c) || 0) - (stockAt(c.branchId, a.c) || 0))).slice(0, 40);
    if (!list.length) return '<p class="muted small pd">Nothing matches "' + esc(S.q) + '".</p>';
    return '<ul class="list prods">' + list.map(p => {
      const have = stockAt(c.branchId, p.c), inCart = c.lines.filter(l => l.code === p.c).reduce((t, l) => t + (l.pack ? (p.k.find(k => k[0] === l.pack) || [0, 1])[1] : 1) * l.qty, 0);
      return '<li><button class="pr" data-act="add" data-v="' + esc(p.c) + '"><div class="m"><b>' + esc(p.n) + '</b><span>' + esc(p.c) + ' · ' + (have == null ? '' : '<span class="' + (have <= 0 ? 'bad' : '') + '">' + esc(qty(have)) + ' ' + esc(p.u) + ' here</span>') + '</span></div>' +
        '<div class="r"><div class="num">' + esc(money(p.p)) + '</div>' + (inCart ? '<span class="tag in">' + esc(qty(inCart)) + ' in sale</span>' : '<span class="add">' + I.plus + '</span>') + '</div></button></li>';
    }).join('') + '</ul>';
  }
  function cartCard() {
    const c = S.cart, u = seller(c.branchId), cat = catalogue(u && u.device);
    const total = c.quoteId ? (quotes().find(x => x.id === c.quoteId) || {}).cents || 0 : cartTotal(c);
    let h = '<section class="card cart"><div class="row sp"><h3>This sale</h3>' + (c.lines.length ? '<button class="link" data-act="clearCart">Clear</button>' : '') + '</div><ul class="list">';
    c.lines.forEach((l, i) => {
      const p = cat.products.find(x => x.c === l.code) || { n: l.code, k: [], u: '' };
      const packs = p.k.length ? '<select data-act="pack" data-i="' + i + '"><option value="">' + esc(p.u || 'each') + '</option>' + p.k.map(k => '<option value="' + esc(k[0]) + '"' + (l.pack === k[0] ? ' selected' : '') + '>' + esc(k[0]) + ' (' + esc(qty(k[1])) + ')</option>').join('') + '</select>' : '';
      h += '<li class="cl"><div class="m"><b>' + esc(p.n) + '</b>' + packs + '</div><div class="step"><button data-act="dec" data-i="' + i + '" aria-label="Less">' + I.minus + '</button><input data-act="qty" data-i="' + i + '" inputmode="decimal" value="' + esc(l.qty) + '"><button data-act="inc" data-i="' + i + '" aria-label="More">' + I.plus + '</button></div></li>';
    });
    h += '</ul>';
    const cust = c.customerId && cat.customers.find(x => x.id === c.customerId);
    h += '<div class="field"><label>Customer</label><div class="row"><input id="cust" list="custs" autocomplete="off" placeholder="Walk-in customer" value="' + esc(cust ? cust.n : c.customer) + '"></div><datalist id="custs">' + cat.customers.slice(0, 300).map(x => '<option value="' + esc(x.n) + '">').join('') + '</datalist></div>';
    const mp = u && u.can && u.can.mpesa;
    const pays = [['mpesaPrompt', 'M-Pesa prompt', mp], ['mpesa', 'M-Pesa code', true], ['cash', 'Cash', true], ['credit', 'On account', true], ['bank', 'Bank', true], ['card', 'Card', true]].filter(x => x[2]);
    if (!pays.find(x => x[0] === c.payment)) c.payment = pays[0][0];
    h += '<div class="field"><label>Payment</label><div class="chips">' + pays.map(x => '<button class="chip ' + (c.payment === x[0] ? 'on' : '') + '" data-act="pay" data-v="' + x[0] + '">' + x[1] + '</button>').join('') + '</div></div>';
    if (c.payment === 'mpesaPrompt') h += '<div class="field"><label>Customer\'s M-Pesa number</label><input id="mpphone" type="tel" inputmode="tel" placeholder="07XX XXX XXX" value="' + esc(c.mpesaPhone || (cust && cust.ph) || '') + '"></div>';
    if (c.payment === 'mpesa' || c.payment === 'bank') h += '<div class="field"><label>' + (c.payment === 'mpesa' ? 'M-Pesa code' : 'Reference') + '</label><input id="payref" autocapitalize="characters" autocomplete="off" value="' + esc(c.paymentRef) + '"></div>';
    h += '<div class="total"><span>Total</span><b class="num">' + esc(money(total)) + '</b></div><p class="small faint">' + (c.quoteId ? 'At the quoted prices.' : 'The shop computer works out the exact total, with the customer\'s prices and VAT.') + '</p>';
    const label = c.payment === 'mpesaPrompt' ? 'Send M-Pesa prompt' : 'Sell';
    h += '<button class="btn primary wide" data-act="sell"' + (!c.lines.length && !c.quoteId ? ' disabled' : '') + '>' + (c.payment === 'mpesaPrompt' ? I.phone : I.check) + label + '</button>';
    if (!c.quoteId) h += '<button class="btn ghost wide" data-act="saveQuote"' + (!c.lines.length ? ' disabled' : '') + '>' + I.doc + 'Save as quotation</button>';
    return h + '</section>';
  }
  function readCartFields() {
    const c = S.cart; if (!c) return;
    const u = seller(c.branchId), cat = catalogue(u && u.device);
    const ci = $('#cust'); if (ci) { const v = ci.value.trim(); const m = cat.customers.find(x => x.n.toLowerCase() === v.toLowerCase()); c.customerId = m ? m.id : null; c.customer = m ? '' : v; }
    const ph = $('#mpphone'); if (ph) c.mpesaPhone = ph.value.trim();
    const pr = $('#payref'); if (pr) c.paymentRef = pr.value.trim().toUpperCase();
    document.querySelectorAll('[data-act="qty"]').forEach(inp => { const n = parseFloat(inp.value); const l = c.lines[+inp.dataset.i]; if (l && n > 0) l.qty = Math.round(n * 1000) / 1000; });
    saveCart();
  }

  /* ---------- orders ---------- */
  async function send(device, msg, label) {
    msg.id = rid(); msg.by = S.me.name || 'phone';
    const o = Object.assign({ status: 'sending', at: Date.now(), label, device }, msg);
    S.orders[msg.id] = o; saveOrders();
    try {
      const body = await seal(AAD.msg(device), msg);
      if (wsOpen()) ws.send(JSON.stringify({ t: 'cmd', device, body, ref: msg.id }));
      else { const r = await api('POST', '/inbox/' + device, body); o.status = r.live ? 'sent' : 'queued'; saveOrders(); }
    } catch (e) { o.status = 'failed'; o.result = { ok: false, text: e.code === 401 ? 'This phone link was replaced.' : 'Not sent: no connection. Try again.' }; saveOrders(); }
    return o;
  }
  async function sell(asQuote) {
    readCartFields();
    const c = S.cart, u = seller(c.branchId);
    if (!u) return toast('No computer sells for this branch.', 'bad');
    const msg = { t: asQuote ? 'quote' : 'sale', branchId: c.branchId, lines: c.lines.map(l => ({ code: l.code, qty: l.qty, pack: l.pack || undefined })), customerId: c.customerId || undefined, customer: c.customer || undefined };
    if (asQuote) {
      if (!c.customerId && !c.customer) return toast('Type the customer\'s name for the quotation.', 'bad');
      Object.assign(msg, { validDays: 14, phone: c.mpesaPhone || undefined });
    } else {
      if (c.quoteId) { msg.quoteId = c.quoteId; msg.lines = []; }
      if (c.payment === 'mpesaPrompt') {
        const d = c.mpesaPhone.replace(/\D/g, '');
        if (!/^(0[17]\d{8}|254[17]\d{8}|[17]\d{8})$/.test(d)) return toast('Type the customer\'s M-Pesa number, like 0712 345 678.', 'bad');
        msg.mpesaPhone = d; msg.payment = 'mpesa';
      } else {
        msg.payment = c.payment;
        if (c.payment === 'mpesa' && !/^[A-Z0-9]{8,12}$/.test(c.paymentRef)) return toast('Type the M-Pesa code from the customer\'s message.', 'bad');
        if (c.payment === 'credit' && !c.customerId && !c.customer) return toast('A sale on account needs the customer.', 'bad');
        if (c.paymentRef) msg.paymentRef = c.paymentRef;
      }
    }
    const o = await send(u.device, msg, asQuote ? 'Quotation' : 'Sale');
    o.branch = (sellBranches().find(b => b.id === c.branchId) || {}).name; o.estimate = c.quoteId ? null : cartTotal(c); saveOrders();
    S.cart = null; saveCart(); S.q = '';
    go('order', o.id);
  }
  function viewOrder(id) {
    const o = S.orders[id];
    if (!o) return empty(I.doc, 'This order is no longer on this phone.');
    const r = o.result || {};
    const st = o.status;
    const steps = { sending: 'Sending to the shop computer', sent: 'The shop computer is on it', queued: 'The shop computer is offline. It is done when it is back, within 15 minutes, or not at all.', waiting: r.text || 'Waiting for the customer', done: r.text, failed: r.text || 'Not done' };
    let h = '<section class="card order ' + st + '"><div class="ring">' + (st === 'done' ? I.check : st === 'failed' ? I.x : '<span class="spin"></span>') + '</div>' +
      '<h3 class="ot">' + esc(o.label || 'Order') + (o.branch ? ' at ' + esc(o.branch) : '') + '</h3><p class="os">' + esc(steps[st] || '') + '</p>';
    const d = r.data;
    if (d && d.lines) {
      h += '<ul class="list rc">' + d.lines.map(l => '<li><div class="m"><b>' + esc(l.name) + '</b><span>' + esc(qty(l.qty)) + (l.pack ? ' ' + esc(l.pack) : '') + '</span></div><div class="r num">' + esc(money(l.totalCents)) + '</div></li>').join('') + '</ul>' +
        '<div class="total"><span>' + esc(d.number || '') + '</span><b class="num">' + esc(money(d.totalCents)) + '</b></div>';
      h += '<button class="btn ghost wide" data-act="shareOrder" data-v="' + esc(id) + '">' + I.share + 'Share</button>';
    } else if (o.estimate) h += '<div class="total"><span>About</span><b class="num">' + esc(money(o.estimate)) + '</b></div>';
    h += '</section><button class="btn primary wide" data-act="newSale">' + I.sell + 'New sale</button>';
    return h;
  }
  function orderText(o) {
    const d = (o.result || {}).data || {}, co = (updates()[0] || {}).company || '';
    const lines = (d.lines || []).map(l => l.name + ' ' + qty(l.qty) + (l.pack ? ' ' + l.pack : '') + '  ' + money(l.totalCents)).join('\n');
    return [co + (o.branch ? ', ' + o.branch : ''), (o.t === 'quote' ? 'Quotation ' : 'Receipt ') + (d.number || ''), lines, 'Total ' + money(d.totalCents), d.until ? 'Valid until ' + d.until : ''].filter(Boolean).join('\n');
  }

  /* ---------- Stock and moving stock ---------- */
  function viewStock() {
    const bs = branches();
    if (!bs.length) return waitingEmpty();
    if (!S.stockBranch || !bs.find(b => b.name === S.stockBranch)) S.stockBranch = bs[0].name;
    const b = bs.find(x => x.name === S.stockBranch);
    const low = (b.u.low || []).filter(l => l.branch === b.name);
    let h = '<h2>Stock</h2><div class="seg">' + bs.map(x => '<button data-act="stockBranch" data-v="' + esc(x.name) + '" class="' + (S.stockBranch === x.name ? 'on' : '') + '">' + esc(x.name) + '</button>').join('') + '</div>';
    h += '<section class="card hero"><div class="eyebrow">Stock value at buying price</div><div class="big num">' + esc(money((b.u.stockValueCents || {})[b.name])) + '</div>' +
      '<div class="small muted">' + low.filter(l => l.qty <= 0).length + ' out, ' + low.filter(l => l.qty > 0).length + ' low, of ' + (b.u.productCount || 0) + ' products</div></section>';
    if (seller(b.id)) h += '<div class="qa"><button data-act="moveFrom" data-v="' + esc(b.id) + '">' + I.swap + 'Move stock from ' + esc(b.name) + '</button></div>';
    h += '<label class="search">' + I.search + '<input id="sq" type="search" autocomplete="off" placeholder="Find a product" value="' + esc(S.stockQ) + '"></label>';
    h += '<div class="chips"><button class="chip ' + (S.stockFilter === 'all' ? 'on' : '') + '" data-act="sfilter" data-v="all">Everything</button><button class="chip ' + (S.stockFilter === 'low' ? 'on' : '') + '" data-act="sfilter" data-v="low">Low or out</button></div>';
    h += '<div id="sres">' + stockResults() + '</div>';
    return h;
  }
  function stockResults() {
    const bs = branches(), b = bs.find(x => x.name === S.stockBranch);
    if (!b) return '';
    if (S.stockFilter === 'low') { const low = (b.u.low || []).filter(l => l.branch === b.name); return '<div class="card">' + (low.length ? '<ul class="list">' + low.map(lowRow).join('') + '</ul>' : '<p class="muted small">Nothing is low or out.</p>') + '</div>'; }
    const cat = catalogue(b.u.device), q = S.stockQ.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const hereStock = (b.u.stock || {})[b.id];
    if (!hereStock) return '<div class="card"><p class="muted small">Update Liquid on ' + esc(b.u.deviceName || 'the computer') + ' to see every product\'s stock here.</p></div>';
    const list = cat.products.filter(p => !q.length || q.every(w => (p.n + ' ' + p.c + ' ' + p.b).toLowerCase().indexOf(w) >= 0)).slice(0, 80);
    return '<div class="card"><ul class="list">' + list.map(p => {
      const here = hereStock[p.c] || 0;
      const other = bs.filter(x => x.name !== b.name).map(x => { const s = (x.u.stock || {})[x.id]; return s ? esc(x.name) + ' ' + esc(qty(s[p.c] || 0)) : ''; }).filter(Boolean).join(' · ');
      return '<li><div class="m"><b>' + esc(p.n) + '</b><span>' + esc(p.c) + (other ? ' · ' + other : '') + '</span></div><span class="tag ' + (here <= 0 ? 'out' : '') + '">' + esc(qty(here)) + ' ' + esc(p.u) + '</span></li>';
    }).join('') + '</ul>' + (list.length === 80 ? '<p class="small faint">Type to find more.</p>' : '') + '</div>';
  }
  function viewMove() {
    const sb = sellBranches(), all = branches();
    if (!sb.length || all.length < 2) return empty(I.swap, all.length < 2 ? 'Moving stock needs two branches.' : 'No shop computer here can move stock yet.');
    if (!S.move || !sb.find(b => b.id === S.move.from)) S.move = { from: sb[0].id, to: (all.find(b => b.id !== sb[0].id) || {}).id, lines: [], q: '', reason: '' };
    const m = S.move;
    if (m.to === m.from) m.to = (all.find(b => b.id !== m.from) || {}).id;
    const u = seller(m.from), cat = catalogue(u && u.device);
    let h = '<h2>Move stock</h2><div class="field"><label>From</label><div class="seg">' + sb.map(b => '<button data-act="mvFrom" data-v="' + esc(b.id) + '" class="' + (m.from === b.id ? 'on' : '') + '">' + esc(b.name) + '</button>').join('') + '</div></div>' +
      '<div class="field"><label>To</label><div class="seg">' + all.filter(b => b.id !== m.from).map(b => '<button data-act="mvTo" data-v="' + esc(b.id) + '" class="' + (m.to === b.id ? 'on' : '') + '">' + esc(b.name) + '</button>').join('') + '</div></div>';
    h += '<label class="search">' + I.search + '<input id="mq" type="search" autocomplete="off" placeholder="Add a product" value="' + esc(m.q) + '"></label><div id="mres">' + moveResults() + '</div>';
    if (m.lines.length) {
      h += '<section class="card cart"><h3>Sending</h3><ul class="list">' + m.lines.map((l, i) => {
        const p = cat.products.find(x => x.c === l.code) || { n: l.code, u: '' };
        return '<li class="cl"><div class="m"><b>' + esc(p.n) + '</b><span>' + esc(qty(stockAt(m.from, l.code) || 0)) + ' ' + esc(p.u) + ' there</span></div><div class="step"><button data-act="mdec" data-i="' + i + '">' + I.minus + '</button><input data-act="mqty" data-i="' + i + '" inputmode="decimal" value="' + esc(l.qty) + '"><button data-act="minc" data-i="' + i + '">' + I.plus + '</button></div></li>';
      }).join('') + '</ul><div class="field"><label>Why (optional)</label><input id="mreason" value="' + esc(m.reason) + '" placeholder="For a customer order"></div>' +
        '<button class="btn primary wide" data-act="moveSend">' + I.send + 'Send now</button><p class="small faint">The stock leaves at once. The other branch confirms it when it arrives.</p></section>';
    }
    return h;
  }
  function moveResults() {
    const m = S.move, u = seller(m.from), cat = catalogue(u && u.device);
    const q = m.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!q.length) return '';
    const list = cat.products.filter(p => q.every(w => (p.n + ' ' + p.c + ' ' + p.b).toLowerCase().indexOf(w) >= 0)).slice(0, 20);
    return '<ul class="list prods">' + list.map(p => '<li><button class="pr" data-act="madd" data-v="' + esc(p.c) + '"><div class="m"><b>' + esc(p.n) + '</b><span>' + esc(qty(stockAt(m.from, p.c) || 0)) + ' ' + esc(p.u) + ' at this branch</span></div><span class="add">' + I.plus + '</span></button></li>').join('') + '</ul>';
  }

  /* ---------- More ---------- */
  function viewMore() {
    const n = requests().length, e = expensesAsked().length, q = quotes().length;
    const row = (go, icon, title, sub, badge) => '<button class="mrow" data-go="' + go + '"><span class="mi">' + icon + '</span><span class="m"><b>' + title + '</b><span>' + sub + '</span></span>' + (badge ? '<span class="badge">' + badge + '</span>' : '') + I.chev + '</button>';
    let h = '<h2>More</h2>' + fullCard() + '<div class="card list0">' +
      row('approvals', I.ok, 'Approvals', n || e ? (n + e) + ' waiting for you' : 'Nothing waiting', n + e) +
      row('quotes', I.doc, 'Quotations', q ? q + ' open' : 'None open', 0) +
      row('move', I.swap, 'Move stock', 'Between branches, at once', 0) + '</div>';
    h += '<div class="card list0">' +
      row('alerts', I.bell, 'Alerts', S.alerts.on ? 'On for this phone' : 'Off. Turn on to hear every sale', 0) +
      row('security', I.lock, 'Lock and this phone', (S.me.name || 'This phone') + ', PIN lock on', 0) +
      row('computers', I.pc, 'Shop computers', updates().length + ' linked', 0) +
      row('install', I.home, 'Put on the home screen', 'iPhone and Android', 0) + '</div>';
    h += '<p class="brandline">Powered by Liquid<br>Made by C\'saether Vision</p>';
    return h;
  }
  function reqLines(r) {
    const ls = (r.lines || []).map(l => {
      if (r.kind === 'adjust') return '<div><span>' + esc(l.name) + '</span><span class="num">' + esc(qty(l.from)) + ' to <b>' + esc(qty(l.to)) + '</b></span></div>';
      if (r.kind === 'transfer') return '<div><span>' + esc(l.name) + '</span><span class="num"><b>' + esc(qty(l.qty)) + '</b> ' + esc(l.unit) + '</span></div>';
      if (r.kind === 'void') return '<div><span>Sale ' + esc(l.name) + '</span><span class="num"><b>' + esc(money(l.totalCents)) + '</b></span></div>';
      return '<div><span>' + esc(l.name) + ' x' + esc(qty(l.qty)) + '</span><span class="num">' + esc(money(l.refundCents)) + ' back</span></div>';
    }).join('');
    return '<div class="lines">' + ls + (r.more ? '<div class="faint">and ' + r.more + ' more</div>' : '') + '</div>';
  }
  function viewApprovals() {
    const rs = requests(), asked = expensesAsked();
    let h = '<h2>Approvals</h2>';
    if (!rs.length && !asked.length) h += empty(I.ok, 'Nothing is waiting for you.');
    rs.forEach(r => {
      h += '<div class="card req"><div class="row sp"><h3>' + esc(KIND[r.kind] || r.kind) + ' ' + esc(r.number) + '</h3><span class="tag">' + esc(r.branch) + (r.toBranch ? ' to ' + esc(r.toBranch) : '') + '</span></div>' +
        '<div class="small muted">Asked by ' + esc(r.by || '?') + ', ' + esc(time(r.at)) + (r.reason ? ': ' + esc(r.reason) : '') + '</div>' + reqLines(r) +
        '<textarea placeholder="Note (optional)" data-note="' + esc(r.id) + '">' + esc(S.notes[r.id] || '') + '</textarea><div class="acts"><button class="btn no" data-act="decide" data-ok="0" data-v="' + esc(r.id) + '">Reject</button><button class="btn ok" data-act="decide" data-ok="1" data-v="' + esc(r.id) + '">Approve</button></div></div>';
    });
    asked.forEach(e => {
      const pay = (e._u.can && e.id) ? '<div class="field"><label>Paid how</label><div class="row"><select data-paym="' + esc(e.id) + '"><option value="mpesa">M-Pesa</option><option value="bank">Bank</option><option value="cash">Cash (not from the drawer)</option><option value="till_cash">Cash from the drawer</option></select><input data-payref="' + esc(e.id) + '" placeholder="M-Pesa code" autocapitalize="characters"></div></div>' +
        '<div class="acts"><button class="btn no" data-act="declineExp" data-v="' + esc(e.id) + '">Decline</button><button class="btn ok" data-act="payExp" data-v="' + esc(e.id) + '">Paid</button></div>' : '<p class="small faint">Pay this on the computer (Expenses).</p>';
      h += '<div class="card req"><div class="row sp"><h3>Pay ' + esc(money(e.cents)) + '</h3><span class="tag">' + esc(e.branch) + '</span></div><div class="small muted">' + esc(e.category) + (e.payee ? ', ' + esc(e.payee) : '') + (e.site ? ' · ' + esc(e.site) : '') + ' · asked by ' + esc(e.by || '?') + '</div>' + pay + '</div>';
    });
    const done = Object.values(S.orders).filter(o => ['decide', 'payExpense', 'declineExpense'].indexOf(o.t) >= 0).sort((a, b) => b.at - a.at).slice(0, 10);
    if (done.length) h += '<h2>From this phone</h2><div class="card"><ul class="list">' + done.map(o => '<li><div class="m"><b class="' + (o.status === 'failed' ? 'bad' : '') + '">' + esc((o.result && o.result.text) || (o.status === 'queued' ? 'Waiting for the computer to come online' : 'Sent')) + '</b><span>' + esc(new Date(o.at).toLocaleString('en-KE')) + '</span></div></li>').join('') + '</ul></div>';
    return h;
  }
  function viewQuotes() {
    const qs = quotes();
    let h = '<h2>Quotations</h2>';
    if (!qs.length) return h + empty(I.doc, 'No open quotations. Make one from Sell: add products, then Save as quotation.');
    qs.forEach(q => {
      const canSell = !!seller((branches().find(b => b.name === q.branch) || {}).id);
      h += '<div class="card"><div class="row sp"><div><h3>' + esc(q.customer || '') + '</h3><div class="small muted">' + esc(q.number) + ' · ' + esc(q.branch) + ' · valid to ' + esc(q.until) + '</div></div><div class="amt num">' + esc(money(q.cents)) + '</div></div>' +
        '<div class="acts">' + (canSell ? '<button class="btn ok" data-act="sellQuote" data-v="' + esc(q.id) + '">' + I.phone + 'Get paid</button>' : '') + '</div></div>';
    });
    return h;
  }
  function viewAlerts() {
    const a = S.alerts, p = a.prefs;
    const ios = /iphone|ipad/i.test(navigator.userAgent), standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    let h = '<h2>Alerts</h2>';
    if (NATIVE) h += '<div class="note">Lock screen alerts in this iPhone app come in the next update. Your choices below are kept for it.</div>';
    else if (!can || (ios && !standalone)) h += '<div class="note">' + (ios ? 'On iPhone, alerts work once Liquid HQ is on the home screen: tap <b>Share</b>, then <b>Add to Home Screen</b>, then open it from there.' : 'This browser cannot show alerts. Open this link in Chrome.') + '</div>';
    else h += '<section class="card"><div class="row sp"><div><h3>Alerts on this phone</h3><div class="small muted">' + (a.on ? 'On. Your lock screen shows what you choose below.' : 'Off') + '</div></div>' +
      '<button class="switch ' + (a.on ? 'on' : '') + '" data-act="alertsToggle" aria-label="Alerts on or off"><i></i></button></div></section>';
    h += '<section class="card"><h3>Tell me about</h3><ul class="list">' + CATS.map(c => '<li><div class="m"><b>' + c[1] + '</b><span>' + c[2] + '</span></div><button class="switch sm ' + (p.cats[c[0]] !== false ? 'on' : '') + '" data-act="cat" data-v="' + c[0] + '" aria-label="' + c[1] + '"><i></i></button></li>').join('') + '</ul></section>';
    h += '<section class="card"><div class="field"><label>Only sales of at least</label><input id="minsale" inputmode="numeric" placeholder="Every sale" value="' + (p.minSaleCents ? p.minSaleCents / 100 : '') + '"></div>' +
      '<div class="field"><label>Quiet hours (still tells you about problems and approvals)</label><div class="row"><select id="qf"><option value="">None</option>' + hours(p.quiet && p.quiet[0]) + '</select><span class="muted">to</span><select id="qt"><option value="">None</option>' + hours(p.quiet && p.quiet[1]) + '</select></div></div>' +
      '<button class="btn ghost wide" data-act="savePrefs">Save</button></section>';
    return h;
  }
  const hours = sel => Array.from({ length: 24 }, (_, i) => '<option value="' + i + '"' + (sel === i ? ' selected' : '') + '>' + String(i).padStart(2, '0') + ':00</option>').join('');
  function viewSecurity() {
    return '<h2>Lock and this phone</h2><section class="card"><div class="field"><label>This phone\'s name (shown on sales made from it)</label><input id="pname" maxlength="40" value="' + esc(S.me.name) + '"></div>' +
      '<button class="btn ghost wide" data-act="saveName">Save name</button></section>' +
      '<section class="card"><h3>PIN lock</h3><p class="small muted">Liquid HQ asks for your PIN when you open it after 3 minutes away. Anyone with this phone unlocked cannot sell or move stock without it.</p>' +
      '<button class="btn ghost wide" data-act="changePin">Change PIN</button><button class="btn ghost wide" data-act="lock">Lock now</button></section>' +
      '<section class="card"><h3>Lost a phone?</h3><p class="small muted">On a shop computer: Liquid, Settings, HQ, <b>New phone link</b>. The old link stops working at once, on every phone. Then scan the new code on your phones.</p></section>' +
      '<section class="card"><h3>Forget this phone</h3><p class="small muted">Removes the link, the last update and the PIN from this phone. To use it again, scan the phone code again.</p><button class="btn ghost wide" data-act="forgot">Forget this phone</button></section>';
  }
  function viewComputers() {
    const us = updates().sort((a, b) => String(a.deviceName).localeCompare(String(b.deviceName)));
    if (!us.length) return waitingEmpty();
    return '<h2>Shop computers</h2><div class="card"><ul class="list">' + us.map(u => '<li><div class="m"><b>' + esc(u.deviceName || 'Computer') + '</b><span>' + esc((u.branches || []).filter(b => b.sell).map(b => b.name).join(', ') || 'Views only') + ' · Liquid ' + esc(u.appVersion || '?') + '</span></div><span class="tag ' + (isOnline(u) ? 'in' : '') + '"><span class="dot ' + liveClass(u) + ' il"></span>' + (isOnline(u) ? 'Online' : esc(ago(u._received))) + '</span></li>').join('') + '</ul></div>';
  }
  function viewInstall() {
    return '<h2>Put Liquid HQ on the home screen</h2><section class="card"><h3>iPhone</h3><ol class="steps"><li>Open this page in <b>Safari</b>.</li><li>Tap <b>Share</b> (the square with the arrow).</li><li>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open Liquid HQ from the home screen, then turn on <b>Alerts</b> in More.</li></ol></section>' +
      '<section class="card"><h3>Android</h3><ol class="steps"><li>Open this page in <b>Chrome</b>.</li><li>Tap the menu (three dots), then <b>Install app</b> or <b>Add to Home screen</b>.</li><li>Open Liquid HQ from the home screen, then turn on <b>Alerts</b> in More.</li></ol>' +
      (deferredInstall ? '<button class="btn primary wide" data-act="install">' + I.home + 'Install now</button>' : '') + '</section>';
  }

  /* ---------- alerts (Web Push) ---------- */
  function defaultPrefs(p) { const x = p || {}; x.cats = x.cats || {}; return x; }
  async function syncAlerts() {
    // Each time the app opens live, it re-sends its alert address (phones change them now and then).
    if (!S.alerts.on || !wsOpen() || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub && S.vapid && Notification.permission === 'granted') sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(S.vapid) });
      if (!sub) { S.alerts.on = false; store('lqhq-alerts', S.alerts); return; }
      ws.send(JSON.stringify({ t: 'sub', ref: 'sync', id: S.alerts.id || undefined, sub: sub.toJSON(), prefs: await seal(AAD.prefs(), defaultPrefs(S.alerts.prefs)) }));
    } catch (e) { /* tried again next time */ }
  }
  async function alertsOn() {
    if (!wsOpen()) return toast('Alerts can be turned on while Liquid HQ is live.', 'bad');
    if (!S.vapid) return toast('This Liquid HQ needs the newest relay for alerts. Ask for it to be updated.', 'bad');
    let perm = Notification.permission;
    if (perm !== 'granted') perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Alerts are blocked for Liquid HQ in this phone\'s settings.', 'bad');
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (sub && sub.options && sub.options.applicationServerKey && bytesB64u(new Uint8Array(sub.options.applicationServerKey)) !== S.vapid) { await sub.unsubscribe(); sub = null; }
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uBytes(S.vapid) });
      ws.send(JSON.stringify({ t: 'sub', ref: 'on', id: S.alerts.id || undefined, sub: sub.toJSON(), prefs: await seal(AAD.prefs(), defaultPrefs(S.alerts.prefs)) }));
    } catch (e) { toast('Alerts could not be turned on: ' + e.message, 'bad'); }
  }
  async function alertsOff() {
    try { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) await sub.unsubscribe(); } catch (e) { /* already off */ }
    if (S.alerts.id && wsOpen()) ws.send(JSON.stringify({ t: 'unsub', id: S.alerts.id }));
    S.alerts.on = false; S.alerts.id = null; store('lqhq-alerts', S.alerts); render();
  }
  function onSubAnswer(x) {
    if (x.t === 'unsub') return;
    if (x.error) { toast(x.error, 'bad'); return; }
    const first = !S.alerts.on;
    S.alerts.on = true; S.alerts.id = x.id; store('lqhq-alerts', S.alerts);
    if (x.ref === 'on' || x.ref === 'prefs') toast(first ? 'Alerts are on. The next sale shows on your lock screen.' : 'Saved.', 'good');
    render();
  }

  /* ---------- the PIN lock ---------- */
  const LOCK_AFTER = 3 * 60 * 1000;
  let pinBuf = '', pinStage = null, pinFirst = '', pinFails = +(sessionStorage.getItem('lqhq-fails') || 0), pinWait = 0;
  const hasPin = () => !!load('lqhq-pin', null);
  async function pinHash(pin, salt) {
    const k = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
    return bytesB64u(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: b64uBytes(salt), iterations: 150000 }, k, 256)));
  }
  /* The next step of the PIN (choose, again): the words change in place, the screen stays still. */
  function lockStep() {
    const h = $('.lock h1'), m = $('.lock .pinmsg');
    if (!h || !$('.pins')) return lockScreen();
    h.textContent = pinStage === 'new' ? 'Choose a 4-digit PIN' : pinStage === 'again' ? 'Type it again' : 'Enter your PIN';
    document.querySelectorAll('.pins i').forEach(d => d.classList.remove('on'));
    if (m) m.textContent = pinStage === 'again' ? 'The same 4 numbers once more.' : 'You type it when you open Liquid HQ.';
  }
  function lockScreen() {
    const setup = pinStage === 'new' || pinStage === 'again';
    const title = pinStage === 'name' ? '' : setup ? (pinStage === 'new' ? 'Choose a 4-digit PIN' : 'Type it again') : 'Enter your PIN';
    if (pinStage === 'name') {
      app.innerHTML = '<div class="lock"><div class="mark big">' + esc(((link.n || 'L').trim().charAt(0) || 'L').toUpperCase()) + '</div><h1>' + esc(link.n || 'Liquid HQ') + '</h1><p class="muted">Every branch, live, in your hand.</p>' +
        '<div class="field"><label>Name this phone</label><input id="pname1" maxlength="40" placeholder="For example Charles iPhone" value="' + esc(S.me.name) + '"></div><button class="btn primary wide" data-act="nameNext">Next</button>' + openInApp() + '</div>';
      setTimeout(() => { const i = $('#pname1'); if (i) i.focus(); }, 50);
      return;
    }
    app.innerHTML = '<div class="lock"><div class="mark big">' + I.lock + '</div><h1>' + title + '</h1>' +
      '<div class="pins">' + [0, 1, 2, 3].map(i => '<i class="' + (pinBuf.length > i ? 'on' : '') + '"></i>').join('') + '</div>' +
      '<p class="small ' + (pinWait > Date.now() ? 'bad' : 'muted') + ' pinmsg">' + (pinWait > Date.now() ? 'Too many tries. Wait a moment.' : setup ? 'You type it when you open Liquid HQ.' : '&nbsp;') + '</p>' +
      '<div class="pad">' + [1, 2, 3, 4, 5, 6, 7, 8, 9, '', 0, 'del'].map(k => k === '' ? '<span></span>' : '<button data-pin="' + k + '">' + (k === 'del' ? I.back : k) + '</button>').join('') + '</div>' +
      (!setup ? '<button class="link faint" data-act="forgot">Forgot the PIN?</button>' : '') + '</div>';
  }
  async function pinKey(k) {
    if (pinWait > Date.now()) return;
    if (k === 'del') pinBuf = pinBuf.slice(0, -1); else if (pinBuf.length < 4) pinBuf += k;
    // Only the dots change: redrawing the whole screen made it jump on every key.
    document.querySelectorAll('.pins i').forEach((d, i) => d.classList.toggle('on', pinBuf.length > i));
    if (pinBuf.length < 4) return;
    await new Promise(r => setTimeout(r, 120)); // the fourth dot shows before the screen moves on
    const pin = pinBuf; pinBuf = '';
    if (pinStage === 'new') { pinFirst = pin; pinStage = 'again'; return lockStep(); }
    if (pinStage === 'again') {
      if (pin !== pinFirst) { pinStage = 'new'; toast('The two PINs were different. Choose again.', 'bad'); return lockStep(); }
      const salt = bytesB64u(crypto.getRandomValues(new Uint8Array(16)));
      store('lqhq-pin', { salt, hash: await pinHash(pin, salt) });
      return unlock();
    }
    const p = load('lqhq-pin', null);
    if (p && await pinHash(pin, p.salt) === p.hash) { pinFails = 0; sessionStorage.removeItem('lqhq-fails'); return unlock(); }
    pinFails++; sessionStorage.setItem('lqhq-fails', pinFails);
    if (pinFails >= 5) { pinWait = Date.now() + 30000 * (pinFails - 4); setTimeout(lockScreen, pinWait - Date.now() + 50); }
    const box = $('.pins'); if (box) { box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); }
    setTimeout(() => document.querySelectorAll('.pins i').forEach(d => d.classList.remove('on')), 380);
  }
  function lock() { const tt = $('.toast'); if (tt) tt.remove(); S.locked = true; pinStage = hasPin() ? 'check' : (S.me.name ? 'new' : 'name'); pinBuf = ''; lockScreen(); }
  function unlock() { S.locked = false; pinStage = null; localStorage.setItem('lqhq-seen', String(Date.now())); render(); }
  function needsLock() { return !hasPin() || !S.me.name || Date.now() - (+localStorage.getItem('lqhq-seen') || 0) > LOCK_AFTER; }

  /* ---------- the whole of Liquid (tunnel.js) ---------- */
  // Opening Liquid HQ opens the whole of Liquid, exactly as on the shop computer. HQ's own screens (every shop
  // live, alerts) are one tap away inside it (More, All shops live) and open here with ?hq=1.
  const wantHq = /[?&]hq=1/.test(location.search);
  if (wantHq) history.replaceState(null, '', '/');
  const canFull = u => !!(u && u.can && u.can.app);
  function fullComputers() { return updates().filter(canFull).sort((a, b) => (isOnline(b) - isOnline(a)) || ((b.branches || []).filter(x => x.sell).length - (a.branches || []).filter(x => x.sell).length)); }
  function pickComputer() {
    const saved = load('lqhq-app', null), list = fullComputers();
    return (saved && list.find(u => u.device === saved.device && isOnline(u))) || list.find(isOnline) || null;
  }
  let opening = false;
  function openingScreen(text, share) {
    let el = $('.opening');
    if (!el) { el = document.createElement('div'); el.className = 'opening'; el.innerHTML = '<div class="mark big">L</div><b class="ot"></b><div class="obar"><i></i></div><p class="muted small oh"></p>'; document.body.appendChild(el); }
    el.querySelector('.ot').textContent = text;
    el.querySelector('.obar i').style.transform = 'scaleX(' + Math.max(0.03, Math.min(1, share || 0)) + ')';
    el.querySelector('.oh').textContent = share > 0.08 && share < 1 && /first time/.test(text) ? 'About 3 MB, once for each new version of Liquid. After this it opens at once.' : '';
  }
  async function openFull(u, auto) {
    if (opening || !u) return;
    if (!window.lqTunnel) return toast('Update this page: pull down to reload.', 'bad');
    opening = true;
    openingScreen('Opening Liquid', 0.03);
    try {
      const url = await window.lqTunnel.prepare(u.device, u.deviceName, openingScreen);
      location.replace(url);
    } catch (e) {
      // The shop computer is off: Liquid as kept on this phone opens, and works on its copy of the data.
      const kept = await window.lqTunnel.quickOpen().catch(() => null);
      if (kept) { location.replace(kept); return; }
      opening = false;
      const el = $('.opening'); if (el) el.remove();
      S.fullNote = e.message;
      if (auto) { if (needsLock()) lock(); else render(); } else toast(e.message, 'bad');
    }
  }
  /* An employee's own phone (made in Settings, Staff, Phone link on the shop computer): Liquid's till opens
   * straight away, for that one person, from the computer that made the link. No HQ screens, no feed, no alerts. */
  function staffStart() {
    const pick = load('lqhq-app', null);
    const q = window.lqTunnel && pick && pick.device === link.d ? window.lqTunnel.quickOpen() : Promise.resolve(null);
    q.then(url => { if (url) location.replace(url); else openStaff(); }).catch(() => openStaff());
  }
  async function openStaff() {
    if (opening) return;
    if (!window.lqTunnel) return toast('Update this page: pull down to reload.', 'bad');
    opening = true;
    openingScreen('Opening Liquid', 0.03);
    try { location.replace(await window.lqTunnel.prepare(link.d, '', openingScreen)); }
    catch (e) {
      opening = false;
      const el = $('.opening'); if (el) el.remove();
      app.innerHTML = '<div class="lock"><div class="mark big">' + esc(((link.n || 'L').trim().charAt(0) || 'L').toUpperCase()) + '</div><h1>' + esc(link.n || 'Liquid') + '</h1>' +
        '<p class="muted">' + esc(link.w ? link.w + '\'s phone' : 'Employee phone') + '</p><div class="note">' + esc(e.message) + '</div>' +
        '<button class="btn primary wide" data-act="staffRetry">Try again</button><button class="link faint" data-act="forgot">Forget this phone</button></div>';
    }
  }
  /* On opening: decide once, from the last update kept on this phone, or from the first live one. */
  let decided = wantHq || NATIVE;
  function decideStart(final) {
    if (decided) return false;
    const u = pickComputer();
    if (!u && !final) return true; // wait for the live connection
    decided = true;
    if (u) { openFull(u, true); return true; }
    const any = fullComputers()[0];
    S.fullNote = any ? (any.deviceName || 'The shop computer') + ' is offline, so the whole of Liquid cannot open. These are its last numbers.'
      : updates().length ? 'To use the whole of Liquid here, update Liquid on the shop computer to the newest version.' : null;
    return false;
  }
  function showHq() { const el = $('.opening'); if (el && !opening) el.remove(); if (needsLock()) lock(); else render(); }
  function fullCard() {
    const list = fullComputers();
    if (!list.length) return S.fullNote ? '<div class="note">' + esc(S.fullNote) + '</div>' : '';
    return (S.fullNote ? '<div class="note">' + esc(S.fullNote) + '</div>' : '') +
      list.map(u => '<button class="card openfull" data-act="openFull" data-v="' + esc(u.device) + '"><span class="mi">' + I.pc + '</span><span class="m"><b>Open Liquid' + (list.length > 1 ? ' on ' + esc(u.deviceName || 'Computer') : '') + '</b><span>Everything the shop computer has: sell, stock, reports, settings</span></span>' +
        '<span class="tag ' + (isOnline(u) ? 'in' : '') + '"><span class="dot ' + liveClass(u) + ' il"></span>' + (isOnline(u) ? 'Online' : 'Offline') + '</span></button>').join('');
  }

  /* ---------- drawing ---------- */
  function go(view, v) { S.stack.push({ view, v }); render(); window.scrollTo(0, 0); }
  function current() {
    if (S.conn === 'replaced') return '<div class="note">This phone link was replaced on the shop computer. Scan the new code there: Liquid, Settings, HQ.</div>';
    const top = S.stack[S.stack.length - 1];
    if (top) return ({ branch: viewBranch, approvals: viewApprovals, quotes: viewQuotes, alerts: viewAlerts, security: viewSecurity, computers: viewComputers, install: viewInstall, order: viewOrder, move: viewMove }[top.view] || viewLive)(top.v);
    return ({ live: viewLive, feed: viewFeed, sell: viewSell, stock: viewStock, more: viewMore }[S.tab] || viewLive)();
  }
  let renderQ = false, typing = false;
  function soon() { if (!renderQ) { renderQ = true; requestAnimationFrame(() => { renderQ = false; render(); }); } }
  function render(force) {
    if (!link) return welcome();
    if (S.locked) return;
    // Never redraw under someone typing: the keyboard would close. The header still shows the news.
    const a = document.activeElement;
    if (!force && a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { typing = true; paintTop(); return; }
    typing = false;
    document.querySelectorAll('[data-note]').forEach(t => { S.notes[t.dataset.note] = t.value; });
    const y = window.scrollY;
    const vkey = S.tab + '|' + S.stack.map(x => x.view + ':' + x.v).join('/');
    const same = vkey === render.last; render.last = vkey;
    app.innerHTML = top() + '<main class="' + (same ? '' : 'enter') + '">' + current() + '</main>' + tabs();
    if (same) window.scrollTo(0, y);
    countUp();
    setTimeout(() => { Object.keys(S.fresh).forEach(k => { if (Date.now() - S.fresh[k] > 6000) delete S.fresh[k]; }); }, 6500);
  }
  /* The day's total rises to its new figure. */
  let shown = null;
  function countUp() {
    const el = document.querySelector('[data-count]'); if (!el) return;
    const to = +el.dataset.count, from = shown == null ? to : shown; shown = to;
    if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now(), dur = 700;
    el.classList.add('rise');
    const step = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = money(Math.round((from + (to - from) * e) / 100) * 100); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  function pulse() { const d = $('.top .dot.on'); if (d) { d.classList.remove('beat'); void d.offsetWidth; d.classList.add('beat'); } }
  function welcome() {
    const inApp = NATIVE || /^android-app:/.test(document.referrer) || matchMedia('(display-mode: standalone)').matches;
    app.innerHTML = '<div class="lock"><div class="mark big">L</div><h1>Liquid HQ</h1><p class="muted">Every branch, live, in your hand.</p>' +
      '<ol class="steps"><li>On the shop computer, open Liquid, then <b>Settings</b>, <b>HQ</b>, <b>Show the phone code</b>.</li>' +
      (NATIVE ? '<li>Scan the code with the iPhone camera, open the link, then tap <b>Open in the app</b>. Or copy the link and paste it below.</li></ol>' +
        '<div class="field"><label>Phone link</label><input id="plink" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://..."></div><button class="btn primary wide" data-act="pasteLink">Open</button>'
        : inApp
          // The home-screen app keeps its own storage, apart from Safari, so the code is scanned here, inside the app.
          ? '<li>Tap <b>Scan the code</b> below and point this phone at it.</li></ol>' +
            '<button class="btn primary wide" data-act="scanLink">Scan the code</button>' +
            '<details class="pastebox"><summary>No camera? Paste the phone link</summary><div class="field"><input id="plink" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://..."></div><button class="btn ghost wide" data-act="pasteLink">Open</button></details>'
          : '<li>Scan the code with this phone\'s camera and open the link.</li><li>Put it on the home screen (Share, Add to Home Screen on iPhone; Install app on Android). Then open it from the home screen and scan the code once more there.</li></ol>') +
      '<p class="brandline">Powered by Liquid<br>Made by C\'saether Vision</p></div>';
  }
  // iPhone Safari with the link: offer to hand it to the App Store app (it holds the link from then on).
  function openInApp() {
    if (NATIVE || !/iphone|ipad/i.test(navigator.userAgent) || navigator.standalone || !link) return '';
    const p = { ...link }; delete p.o;
    const href = 'liquidhq://open?h=' + encodeURIComponent(location.host) + '#p=' + bytesB64u(enc.encode(JSON.stringify(p)));
    return '<a class="btn ghost wide" href="' + esc(href) + '">Have the Liquid HQ app? Open in the app</a>';
  }
  /* Scan the phone code with the camera, inside the home-screen app (iPhone keeps that app's storage apart
   * from Safari, so a code opened in Safari does not link the app). jsQR is loaded only here. */
  let scan = null;
  function loadJsqr() {
    if (window.jsQR) return Promise.resolve();
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/jsqr.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
  }
  function stopScan() {
    if (!scan) return; const s = scan; scan = null;
    clearTimeout(s.t); s.stream && s.stream.getTracks().forEach(t => t.stop()); s.box.remove();
  }
  async function scanLink() {
    if (scan) return;
    const box = document.createElement('div'); box.className = 'scanbox';
    box.innerHTML = '<video playsinline muted autoplay></video><div class="scanframe"></div><p>Point the camera at the phone code on the shop computer.</p><button class="btn ghost" data-act="stopScan">Cancel</button>';
    document.body.appendChild(box);
    scan = { box };
    try {
      const [stream] = await Promise.all([navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false }), loadJsqr()]);
      if (!scan) { stream.getTracks().forEach(t => t.stop()); return; }
      scan.stream = stream;
      const v = box.querySelector('video'); v.srcObject = stream; await v.play().catch(() => {});
      const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
      const tick = () => {
        if (!scan) return;
        if (v.videoWidth) {
          const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight));
          c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
          x.drawImage(v, 0, 0, c.width, c.height);
          const r = window.jsQR(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: 'dontInvert' });
          if (r && r.data) {
            if (parseLink(r.data)) { stopScan(); takeLink(r.data); return; }
            toast('That code is not a Liquid HQ phone code. Use Settings, HQ, Show the phone code.', 'bad');
          }
        }
        scan.t = setTimeout(tick, 160);
      };
      tick();
    } catch (e) {
      stopScan();
      toast(e && e.name === 'NotAllowedError' ? 'Camera not allowed. Allow the camera for this app in Settings, or paste the phone link.' : 'The camera could not start. Paste the phone link instead.', 'bad');
    }
  }
  let toastT = null;
  function toast(text, tone) {
    const old = $('.toast'); if (old) old.remove();
    const t = document.createElement('div'); t.className = 'toast ' + (tone || ''); t.textContent = text; document.body.appendChild(t);
    clearTimeout(toastT); toastT = setTimeout(() => t.remove(), 2800);
  }
  function buzz(ms) { try { navigator.vibrate && navigator.vibrate(ms || 12); } catch (e) { /* not on iPhone */ } }

  /* ---------- presses ---------- */
  function findProduct(code) { const u = seller(S.cart && S.cart.branchId); return catalogue(u && u.device).products.find(p => p.c === code); }
  async function act(t) {
    const a = t.dataset.act, v = t.dataset.v;
    if (a === 'back') { S.stack.pop(); render(); return; }
    if (a === 'lock') return lock();
    if (a === 'openFull') return openFull(updates().find(u => u.device === v), false);
    if (a === 'staffRetry') { openStaff(); return; }
    if (a === 'forgot') { if (confirmLike(t, 'Tap again to forget this phone\'s link. You will need to scan the phone code again.')) { localStorage.clear(); sessionStorage.clear(); idb(st => st.clear()).catch(() => {}); location.replace('/'); } return; }
    if (a === 'scanLink') return scanLink();
    if (a === 'stopScan') return stopScan();
    if (a === 'pasteLink') { if (!takeLink(($('#plink').value || '').trim())) toast('That is not a Liquid HQ phone link. Copy it again from the shop computer.', 'bad'); return; }
    if (a === 'nameNext') { const n = ($('#pname1').value || '').trim(); if (!n) return toast('Type a name for this phone.', 'bad'); S.me.name = n.slice(0, 40); store('lqhq-me', S.me); pinStage = 'new'; return lockScreen(); }
    if (a === 'filter') { S.feedFilter = v; render(); return; }
    if (a === 'older') { if (!S.feed.length) return; S.older = true; ws.send(JSON.stringify({ t: 'more', before: S.feed[S.feed.length - 1]._seq })); render(); return; }
    if (a === 'cartBranch') { if (S.cart && S.cart.branchId !== v) { newCart(v); } render(); return; }
    if (a === 'add') {
      const p = findProduct(v); if (!p) return;
      readCartFields();
      const l = S.cart.lines.find(x => x.code === v && !x.pack);
      if (l) l.qty = Math.round((l.qty + 1) * 1000) / 1000; else S.cart.lines.push({ code: v, qty: 1, pack: '' });
      saveCart(); buzz(); t.classList.add('added'); setTimeout(render, 120); return;
    }
    if (a === 'inc' || a === 'dec') { readCartFields(); const l = S.cart.lines[+t.dataset.i]; if (!l) return; l.qty = Math.round((l.qty + (a === 'inc' ? 1 : -1)) * 1000) / 1000; if (l.qty <= 0) S.cart.lines.splice(+t.dataset.i, 1); saveCart(); render(true); return; }
    if (a === 'clearCart') { newCart(S.cart.branchId); render(); return; }
    if (a === 'pay') { readCartFields(); S.cart.payment = v; saveCart(); render(true); return; }
    if (a === 'dropQuote') { newCart(S.cart.branchId); render(); return; }
    if (a === 'sell') { t.disabled = true; return sell(false); }
    if (a === 'saveQuote') { t.disabled = true; return sell(true); }
    if (a === 'newSale') { S.stack = []; S.tab = 'sell'; render(); return; }
    if (a === 'shareOrder') {
      const o = S.orders[v], text = orderText(o);
      if (navigator.share) { navigator.share({ text }).catch(() => {}); } else { location.href = 'https://wa.me/?text=' + encodeURIComponent(text); }
      return;
    }
    if (a === 'sellAt') { if (!S.cart || S.cart.branchId !== v || S.cart.quoteId) newCart(v); S.stack = []; S.tab = 'sell'; render(); return; }
    if (a === 'sellQuote') {
      const q = quotes().find(x => x.id === v); const b = q && branches().find(x => x.name === q.branch); if (!b) return;
      newCart(b.id); S.cart.quoteId = q.id; S.cart.mpesaPhone = q.phone || ''; S.cart.payment = 'mpesaPrompt'; saveCart(); S.stack = []; S.tab = 'sell'; render(); return;
    }
    if (a === 'moveFrom') { S.move = { from: v, to: (branches().find(b => b.id !== v) || {}).id, lines: [], q: '', reason: '' }; go('move'); return; }
    if (a === 'mvFrom') { S.move.from = v; S.move.lines = []; render(); return; }
    if (a === 'mvTo') { S.move.to = v; render(); return; }
    if (a === 'madd') { readMove(); const l = S.move.lines.find(x => x.code === v); if (l) l.qty++; else S.move.lines.push({ code: v, qty: 1 }); S.move.q = ''; buzz(); render(true); return; }
    if (a === 'minc' || a === 'mdec') { readMove(); const l = S.move.lines[+t.dataset.i]; l.qty = Math.round((l.qty + (a === 'minc' ? 1 : -1)) * 1000) / 1000; if (l.qty <= 0) S.move.lines.splice(+t.dataset.i, 1); render(true); return; }
    if (a === 'moveSend') {
      readMove(); const m = S.move, u = seller(m.from); if (!u) return;
      t.disabled = true;
      const o = await send(u.device, { t: 'transfer', fromBranchId: m.from, toBranchId: m.to, lines: m.lines.map(l => ({ code: l.code, qty: l.qty })), reason: m.reason || undefined }, 'Stock move');
      o.branch = (branches().find(b => b.id === m.from) || {}).name; saveOrders();
      S.move = null; S.stack.pop(); go('order', o.id); return;
    }
    if (a === 'stockBranch') { S.stockBranch = v; render(); return; }
    if (a === 'sfilter') { S.stockFilter = v; render(); return; }
    if (a === 'decide') {
      const r = requests().find(x => x.id === v); if (!r) return;
      const box = document.querySelector('[data-note="' + CSS.escape(v) + '"]');
      const o = await send(r._u.device, { t: 'decide', requestId: v, approve: t.dataset.ok === '1', note: (box && box.value || '').slice(0, 250) }, t.dataset.ok === '1' ? 'Approve' : 'Reject');
      o.requestId = v; saveOrders(); delete S.notes[v]; toast(t.dataset.ok === '1' ? 'Approved. The shop computer carries it out now.' : 'Rejected.', 'good'); render(true); return;
    }
    if (a === 'payExp' || a === 'declineExp') {
      const e = expensesAsked().find(x => x.id === v); if (!e) return;
      const method = (document.querySelector('[data-paym="' + CSS.escape(v) + '"]') || {}).value, ref = ((document.querySelector('[data-payref="' + CSS.escape(v) + '"]') || {}).value || '').trim().toUpperCase();
      if (a === 'payExp' && method === 'mpesa' && !ref) return toast('Type the M-Pesa code of the payment.', 'bad');
      const o = await send(e._u.device, a === 'payExp' ? { t: 'payExpense', expenseId: v, method, ref: ref || undefined } : { t: 'declineExpense', expenseId: v }, a === 'payExp' ? 'Pay expense' : 'Decline');
      o.expenseId = v; saveOrders(); render(true); return;
    }
    if (a === 'alertsToggle') return S.alerts.on ? alertsOff() : alertsOn();
    if (a === 'cat') { S.alerts.prefs.cats[v] = S.alerts.prefs.cats[v] === false; store('lqhq-alerts', S.alerts); render(true); return; }
    if (a === 'savePrefs') {
      const p = S.alerts.prefs, ms = parseFloat(($('#minsale').value || '').replace(/,/g, '')), f = $('#qf').value, to = $('#qt').value;
      p.minSaleCents = ms > 0 ? Math.round(ms * 100) : 0; p.quiet = f !== '' && to !== '' ? [+f, +to] : null; store('lqhq-alerts', S.alerts);
      if (S.alerts.on && wsOpen()) { const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription(); if (sub) { ws.send(JSON.stringify({ t: 'sub', ref: 'prefs', id: S.alerts.id, sub: sub.toJSON(), prefs: await seal(AAD.prefs(), p) })); return; } }
      toast('Saved.', 'good'); return;
    }
    if (a === 'saveName') { const n = ($('#pname').value || '').trim(); if (n) { S.me.name = n.slice(0, 40); store('lqhq-me', S.me); toast('Saved.', 'good'); } return; }
    if (a === 'changePin') { S.locked = true; pinStage = 'new'; pinBuf = ''; lockScreen(); return; }
    if (a === 'install' && deferredInstall) { deferredInstall.prompt(); deferredInstall = null; return; }
  }
  function readMove() {
    const m = S.move; if (!m) return;
    document.querySelectorAll('[data-act="mqty"]').forEach(inp => { const n = parseFloat(inp.value); const l = m.lines[+inp.dataset.i]; if (l && n > 0) l.qty = Math.round(n * 1000) / 1000; });
    const r = $('#mreason'); if (r) m.reason = r.value.trim();
  }
  function confirmLike(btn, text) { if (btn.dataset.sure) return true; btn.dataset.sure = '1'; btn.textContent = text; return false; }

  app.addEventListener('click', e => {
    const p = e.target.closest('[data-pin]'); if (p) return pinKey(p.dataset.pin === 'del' ? 'del' : p.dataset.pin);
    const t = e.target.closest('[data-act], [data-tab], [data-go]');
    if (!t || t.disabled) return;
    if (t.dataset.act) { if (t.tagName === 'SELECT' || t.tagName === 'INPUT') return; act(t); return; }
    if (t.dataset.tab) { if (S.tab === t.dataset.tab && !S.stack.length) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; } S.tab = t.dataset.tab; S.stack = []; render(true); window.scrollTo(0, 0); return; }
    if (t.dataset.go) { if (t.dataset.go === 'move') S.move = null; go(t.dataset.go, t.dataset.v); }
  });
  app.addEventListener('input', e => {
    const t = e.target;
    if (t.id === 'q') { S.q = t.value; const r = $('#results'); if (r) r.innerHTML = results(); }
    if (t.id === 'sq') { S.stockQ = t.value; const r = $('#sres'); if (r) r.innerHTML = stockResults(); }
    if (t.id === 'mq') { S.move.q = t.value; const r = $('#mres'); if (r) r.innerHTML = moveResults(); }
  });
  app.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.act === 'pack') { readCartFields(); const l = S.cart.lines[+t.dataset.i]; l.pack = t.value; saveCart(); render(true); }
    if (t.id === 'cust' || t.id === 'mpphone' || t.id === 'payref' || t.dataset.act === 'qty') { readCartFields(); }
    if (t.dataset.act === 'mqty' || t.id === 'mreason') readMove();
  });
  // After typing, catch up with what arrived meanwhile.
  app.addEventListener('focusout', () => setTimeout(() => { if (typing && !(document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName))) render(true); }, 120));
  app.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'pname1') act({ dataset: { act: 'nameNext' } }); });

  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); localStorage.setItem('lqhq-seen', String(Date.now())); return; }
    if (link && hasPin() && hiddenAt && Date.now() - hiddenAt > LOCK_AFTER) lock();
    if (link && !ws) { wsTries = 0; connect(); }
    if (link && pollT) poll();
  });
  window.addEventListener('online', () => { if (link && !ws) { wsTries = 0; connect(); } });
  setInterval(() => { if (document.visibilityState === 'visible' && link && !S.locked) { localStorage.setItem('lqhq-seen', String(Date.now())); if (!typing) paintTop(); } }, 20000);

  if (!NATIVE && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (!link) { welcome(); return; }
  if (link.s) { staffStart(); return; }
  // Opening again: Liquid as kept on this phone opens at once (it checks for a newer version by itself).
  const quick = !wantHq && !NATIVE && window.lqTunnel ? window.lqTunnel.quickOpen() : Promise.resolve(null);
  quick.then(url => { if (url) { location.replace(url); return new Promise(() => {}); } }).catch(() => {}).then(() => fromCache()).then(() => {
    // The whole of Liquid opens first, with its own sign-in; HQ's PIN lock guards only HQ's own screens.
    if (decideStart(false)) { if (!opening) openingScreen('Opening Liquid', 0.03); }
    else if (needsLock()) lock(); else render();
    connect();
    setTimeout(() => { if (S.conn !== 'live' && !pollT) fallback(); }, 4000);
    // No live answer in time (no internet): HQ's screens with the last numbers kept on this phone.
    setTimeout(() => { if (!decided && !decideStart(true)) showHq(); }, 6000);
  });
})();
