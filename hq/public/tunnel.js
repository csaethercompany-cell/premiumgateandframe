/* The whole of Liquid on this phone, through Liquid HQ.
 *
 * The shop computer sends its own screens (the files of Liquid on the computer) once per version; they are kept
 * on this phone (Cache Storage, served by sw.js under /app/<version>/), so the phone shows exactly what the
 * computer shows: the same looks, intro, animations and pages. Every action those screens take is sealed here
 * with the company key and carried out on the shop computer, as the person signed in on this phone, with every
 * rule of the till. The relay in between hands sealed text from one socket to the other and keeps none of it.
 *
 * Used twice: by Liquid HQ's own page (/), to fetch the screens and open them (LQT.open), and inside the
 * screens themselves (/app/<version>/index.html loads this file before lib.js), where it is window.lqTunnel. */
(function () {
  'use strict';
  const NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  const enc = new TextEncoder(), dec = new TextDecoder();
  function b64uBytes(s) {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    const bin = atob(t + '==='.slice((t.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesB64u(b) {
    let s = '';
    for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const hexId = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
  const rid = () => bytesB64u(crypto.getRandomValues(new Uint8Array(12)));
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* kept in memory */ } };

  // The link is read when first needed: on the first visit, Liquid HQ's page takes it from the address after this file loads.
  let link = null;
  const getLink = () => { if (!link) { const l = load('lqhq', null); if (l && l.c && l.k && l.t) link = l; } return link; };
  const base = () => NATIVE ? (getLink() && link.o) || '' : location.origin;
  // This phone's own sign-in on the shop computer (like a browser cookie, but only this phone has it).
  let sid = localStorage.getItem('lqhq-sid');
  if (!/^[a-f0-9]{32}$/.test(sid || '')) { sid = hexId(16); localStorage.setItem('lqhq-sid', sid); }

  let key = null;
  async function getKey() {
    if (!key) key = await crypto.subtle.importKey('raw', b64uBytes(getLink().k), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return key;
  }
  async function seal(aad, value) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, await getKey(), enc.encode(JSON.stringify(value))));
    const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
    return bytesB64u(all);
  }
  async function unseal(aad, text) {
    const b = b64uBytes(text);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(aad) }, await getKey(), b.slice(12));
    return JSON.parse(dec.decode(plain));
  }
  const aadAsk = (device, id) => 'lq-hq1|' + link.c + '|rpc|' + device + '|' + id;
  const aadAnswer = (device, id) => 'lq-hq1|' + link.c + '|rpcr|' + device + '|' + id;

  /* ---------- the connection ---------- */
  const T = { device: null, deviceName: '', online: null, open: false, tries: 0, listeners: [] };
  let ws = null, retryT = null, pingT = null;
  const waiting = new Map(); // id -> { calls, body, parts, sentAt, tries }
  let batch = null;
  const stats = { batches: 0, calls: 0 }; // how many trips to the shop computer (to keep pages quick)
  function emit() { T.listeners.forEach(fn => { try { fn(T); } catch (e) { /* a listener's own problem */ } }); }
  function connect() {
    if (!getLink() || ws) return;
    let s;
    try { s = new WebSocket(base().replace(/^http/, 'ws') + '/api/c/' + link.c + '/ws?as=phone'); } catch (e) { return later(); }
    ws = s;
    s.onopen = () => { try { s.send(JSON.stringify({ t: 'hi', token: link.t, lite: true })); } catch (e) { /* closed */ } };
    s.onmessage = ev => onSocket(typeof ev.data === 'string' ? ev.data : '');
    s.onclose = () => {
      if (ws !== s) return;
      ws = null; T.open = false; clearInterval(pingT); pingT = null; emit();
      later();
    };
  }
  function later() {
    clearTimeout(retryT);
    T.tries++;
    if (document.visibilityState !== 'hidden') retryT = setTimeout(connect, Math.min(8000, 300 * Math.pow(2, T.tries)));
  }
  // A phone that comes back from the background reconnects at once (iPhone closes sockets of apps in the background).
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && !ws) { clearTimeout(retryT); connect(); } });
  window.addEventListener('online', () => { if (!ws) { clearTimeout(retryT); connect(); } });
  function isOnline() { return !T.online || !T.device || T.online.has(T.device); }
  async function onSocket(text) {
    if (!text || text === 'pong') return;
    let x; try { x = JSON.parse(text); } catch (e) { return; }
    if (x.t === 'hi') {
      T.open = true; T.tries = 0; T.online = new Set(x.online || []);
      clearInterval(pingT); pingT = setInterval(() => { try { ws && ws.send('ping'); } catch (e) { /* closed */ } }, 25000);
      emit();
      // Questions that were on their way when the connection dropped are asked again (with the same id, so the
      // computer never does anything twice).
      waiting.forEach((w, id) => send(id, w));
    } else if (x.t === 'online') { T.online = new Set(x.devices || []); emit(); }
    else if (x.t === 'rpcr') onAnswer(x);
    else if (x.t === 'error' && x.code === 401) { T.replaced = true; emit(); fail(null, 'This phone\'s HQ link was replaced on the computer. Scan the new phone link: Liquid on the computer, Settings, HQ.'); }
  }
  function send(id, w) {
    if (!ws || !T.open) return;
    w.sentAt = Date.now(); w.tries++;
    try { ws.send(JSON.stringify({ t: 'rpc', device: w.device, id, body: w.body })); } catch (e) { /* reconnects and asks again */ }
  }
  async function onAnswer(x) {
    const w = waiting.get(x.id);
    if (!w) return;
    if (x.error === 'offline') { waiting.delete(x.id); return w.reject(offlineText()); }
    if (!w.parts || w.parts.length !== x.n) w.parts = new Array(x.n);
    w.parts[x.i] = x.body;
    for (let i = 0; i < x.n; i++) if (typeof w.parts[i] !== 'string') return;
    waiting.delete(x.id);
    let v;
    try { v = await unseal(aadAnswer(w.device, x.id), w.parts.join('')); } catch (e) { return w.reject('The answer from the shop computer could not be opened. Close Liquid and open it again.'); }
    w.resolve(v.r || []);
  }
  function offlineText() {
    return (T.deviceName ? 'The shop computer (' + T.deviceName + ')' : 'The shop computer') + ' is off or offline right now, so nothing was done. This works again as soon as it is back online.';
  }
  function fail(device, text) { waiting.forEach((w, id) => { if (!device || w.device === device) { waiting.delete(id); w.reject(text); } }); }
  // No answer: ask again once (same id), then give up and say so plainly.
  setInterval(() => {
    const now = Date.now();
    waiting.forEach((w, id) => {
      if (!w.sentAt) {
        if (now - w.made > 20000) { waiting.delete(id); w.reject(navigator.onLine === false ? 'This phone has no internet right now, so nothing was done.' : 'Liquid HQ cannot be reached right now, so nothing was done. Check the internet and try again.'); }
        return;
      }
      if (now - w.sentAt < (w.slow ? 90000 : 25000)) return;
      if (w.tries < 3 && T.open) return send(id, w);
      waiting.delete(id);
      w.reject('No answer from the shop computer. Check that it is on and online, then try again.');
    });
  }, 2000);

  /* One question with any number of calls; calls made together on the same tick go as one question. */
  async function ask(device, calls, opts) {
    if (!getLink()) throw new Error('This phone is not linked to Liquid HQ yet. Scan the phone code on the shop computer.');
    const id = rid();
    const body = await seal(aadAsk(device, id), { sid, name: (load('lqhq-me', {}) || {}).name || '', ts: Date.now(), calls });
    if (body.length > 950000) throw new Error('That is too much to send from a phone at once.');
    return new Promise((resolve, reject) => {
      const w = { device, body, resolve, reject: t => reject(new Error(t)), tries: 0, made: Date.now(), slow: !!(opts && opts.slow) };
      waiting.set(id, w);
      if (T.online && !T.online.has(device) && T.open) { waiting.delete(id); return w.reject(offlineText()); }
      connect();
      send(id, w);
    });
  }
  function send1(method, args) {
    if (!T.device) return Promise.resolve({ ok: false, error: 'No shop computer chosen.' });
    return new Promise(resolve => {
      if (!batch) {
        const b = batch = { list: [] };
        stats.batches++;
        setTimeout(() => {
          batch = null;
          ask(T.device, b.list.map(c => ({ m: c.m, a: c.a })), { slow: b.list.some(c => /^(syncNow|mpesa|salesBook|checkNumbers|importCsv)/.test(c.m)) })
            .then(r => b.list.forEach((c, i) => c.done(r[i] || { ok: false, error: 'No answer for this step.' })))
            .catch(e => b.list.forEach(c => c.done({ ok: false, error: e.message })));
        }, 0);
      }
      batch.list.push({ m: method, a: args || {}, done: resolve }); stats.calls++; if (stats.log) stats.log.push(method);
      touch();
    });
  }
  function touch() { try { localStorage.setItem('lqhq-app-seen', String(Date.now())); } catch (e) { /* */ } }

  /* ---------- answers kept on the phone, so a page shows at once ----------
   * While Liquid draws a page (A.go -> lqTunnel.page), what the page reads is taken from the last answer kept here,
   * if there is one, so it appears in the same instant; the same questions then go to the shop computer, and the page
   * is drawn again quietly if anything changed. Only reading questions are kept, each for the person who was signed
   * in when it was answered (a cashier never sees what was kept for the owner). Anything that changes data, prints a
   * total or moves money always goes to the shop computer. */
  const READS = /^(list[A-Z]\w*|get[A-Z]\w*|publicSettings|deviceInfo|stockValuation|profitAndLoss|expensesWaiting|mpesaReady|mpesaUnused|commissionReport|daySheet|productDetail|productHistory|customerStatement|supplierBalances|supplierStatement|inTransit|expiryReport|whatToOrder|shiftStatus|staffOverview|customerPoints|expenseSummary|auditLog)$/;
  const RC_KEY = 'lqhq-rc', RC_MAX = 3e6;
  const SAME_FOR_ALL = /^(publicSettings|deviceInfo|listUsersForLogin|listBranches)$/; // the same answer whoever asks
  let rc = {}, rcUser = '', paging = 0, used = null, rcT = null;
  try { const x = JSON.parse(localStorage.getItem(RC_KEY) || 'null'); if (x && x.c === (getLink() || {}).c) { rc = x.e || {}; rcUser = x.u || ''; } } catch (e) { rc = {}; }
  function rcSave() {
    clearTimeout(rcT);
    rcT = setTimeout(() => {
      let text = JSON.stringify({ c: (getLink() || {}).c, u: rcUser, e: rc });
      if (text.length > RC_MAX) { // too much: keep the newest answers
        const ks = Object.keys(rc).sort((a, b) => rc[b].t - rc[a].t); const keep = {}; let n = 0;
        for (const k of ks) { n += JSON.stringify(rc[k]).length; if (n > RC_MAX * 0.7) break; keep[k] = rc[k]; }
        rc = keep; text = JSON.stringify({ c: (getLink() || {}).c, u: rcUser, e: rc });
      }
      try { localStorage.setItem(RC_KEY, text); } catch (e) { /* full: kept in memory */ }
    }, 400);
  }
  const keyOf = (m, a) => m + '|' + JSON.stringify(a || {});
  // Who is signed in on this phone, as the shop computer answered it.
  function follow(method, r) {
    if (!r || !r.ok) { if (r && /sign in/i.test(r.error || '')) rcUser = ''; return; }
    if (method === 'login' && r.value && r.value.ok) rcUser = r.value.user.id;
    else if (method === 'me' && r.value) rcUser = r.value.id;
    else if (method === 'logout') rcUser = '';
  }
  function call(method, args) {
    const k = keyOf(method, args);
    if (paging && READS.test(method)) {
      const e = rc[k];
      if (used) used.push({ m: method, a: args || {}, k });
      if (e && (e.u === rcUser || SAME_FOR_ALL.test(method))) return Promise.resolve({ ok: true, value: JSON.parse(e.v) });
    }
    return send1(method, args).then(r => { keep(method, k, r); follow(method, r); return r; });
  }
  function keep(method, k, r) {
    if (!READS.test(method) || !r || !r.ok) return false;
    const v = JSON.stringify(r.value), was = rc[k];
    rc[k] = { v, u: rcUser, t: Date.now() }; rcSave();
    return !(was && was.v === v && was.u === rcUser);
  }
  /* Draw a page: fn() runs with kept answers. Resolves to the questions it read, for fresh(). */
  async function page(fn) {
    const mine = []; const outer = used; used = mine; paging++;
    try { await fn(); } finally { paging--; used = outer; if (outer) outer.push.apply(outer, mine); }
    return mine;
  }
  /* Ask the shop computer the same questions again, in one trip. Resolves to true if any answer changed. */
  async function fresh(list) {
    const seen = {}, todo = (list || []).filter(x => !seen[x.k] && (seen[x.k] = 1));
    if (!todo.length) return false;
    const rs = await Promise.all(todo.map(x => send1(x.m, x.a)));
    let changed = false;
    rs.forEach((r, i) => { if (keep(todo[i].m, todo[i].k, r)) changed = true; });
    return changed;
  }

  /* ---------- fetching the screens and opening them (Liquid HQ's own page) ---------- */
  const CACHE = 'lq-app';
  const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', json: 'application/json',
    woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8', ico: 'image/x-icon', webmanifest: 'application/manifest+json' };
  /* index.html of the screens, as the computer has it, with three additions for the phone: this file first (so
     the screens talk through HQ), the home-screen manifest, and the HQ socket allowed by its own security rule. */
  function forPhone(html) {
    return html
      .replace(/connect-src 'self'/, "connect-src 'self' wss: " + (NATIVE ? base() : ''))
      .replace('<script src="lib.js"></script>', '<script src="/tunnel.js"></script>\n<script src="lib.js"></script>')
      .replace('</head>', '<link rel="manifest" href="/manifest.webmanifest">\n<meta name="theme-color" content="#0b0c0f">\n</head>');
  }
  async function controlled() {
    if (!('serviceWorker' in navigator)) return false;
    if (navigator.serviceWorker.controller) return true;
    try { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; } catch (e) { return false; }
    if (navigator.serviceWorker.controller) return true;
    await new Promise(r => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); setTimeout(r, 4000); });
    return !!navigator.serviceWorker.controller;
  }
  /* progress(text, share 0..1). Resolves to the address to open. */
  async function prepare(device, deviceName, progress) {
    T.device = device; T.deviceName = deviceName || '';
    const say = progress || (() => {});
    if (!(await controlled())) throw new Error('This browser cannot keep Liquid on the phone. On iPhone use Safari; on Android use Chrome.');
    say('Connecting to ' + (deviceName || 'the shop computer'), 0.05);
    connect();
    const one = async (m, a, slow) => { const r = (await ask(device, [{ m, a }], { slow }))[0]; if (!r || !r.ok) throw new Error((r && r.error) || 'No answer'); return r.value; };
    const man = await one('__ui', {});
    await download(device, man, say, one);
    // Older versions are let go.
    const cache = await caches.open(CACHE), base = '/app/' + man.version + '/';
    (await cache.keys()).forEach(r => { const p = new URL(r.url).pathname; if (p.startsWith('/app/') && !p.startsWith(base)) cache.delete(r); });
    store('lqhq-app', { device, name: deviceName || man.deviceName || '', version: man.version, at: Date.now() });
    say('Opening Liquid', 1);
    return base + 'index.html';
  }
  /* The files of one version that this phone does not have yet, a few at a time. */
  async function download(device, man, say, one) {
    say = say || (() => {});
    const cache = await caches.open(CACHE);
    const base = '/app/' + man.version + '/';
    const missing = [];
    for (const f of man.files) { if (!(await cache.match(base + f[0]))) missing.push(f); }
    // index.html last: a version only counts as on this phone once every file of it is.
    missing.sort((a, b) => (a[0] === 'index.html') - (b[0] === 'index.html'));
    if (missing.length) {
      // Several files per question, about half a megabyte each time, so progress shows and nothing is too big.
      const total = missing.reduce((s, f) => s + f[2], 0) || 1;
      let got = 0, group = [], size = 0;
      const groups = [];
      missing.forEach(f => { group.push(f); size += f[2]; if (size > 450000) { groups.push(group); group = []; size = 0; } });
      if (group.length) groups.push(group);
      say('Getting Liquid ' + man.version.split('-')[0] + ' from the shop computer (first time only)', 0.1);
      for (const g of groups) {
        const got1 = await one('__files', { paths: g.map(f => f[0]) }, true);
        for (const f of g) {
          if (typeof got1[f[0]] !== 'string') throw new Error('A file of Liquid did not arrive (' + f[0] + '). Try again.');
          const bin = Uint8Array.from(atob(got1[f[0]]), ch => ch.charCodeAt(0));
          const ext = (/\.([a-z0-9]+)$/i.exec(f[0]) || [])[1] || '';
          const body = f[0] === 'index.html' ? forPhone(dec.decode(bin)) : bin;
          await cache.put(base + f[0], new Response(body, { headers: { 'Content-Type': TYPES[ext.toLowerCase()] || 'application/octet-stream' } }));
          got += f[2];
        }
        say('Getting Liquid ' + man.version.split('-')[0] + ' from the shop computer (first time only)', 0.1 + 0.85 * got / total);
      }
    }
  }
  /* Opening again: the version kept on this phone opens at once, without asking the shop computer first.
     Resolves to its address, or null when this phone has none yet. */
  async function quickOpen() {
    const pick = load('lqhq-app', null);
    if (!getLink() || !pick || !pick.device || !pick.version || !('caches' in window) || !navigator.serviceWorker || !navigator.serviceWorker.controller) return null;
    try {
      const cache = await caches.open(CACHE), base = '/app/' + pick.version + '/';
      if (!(await cache.match(base + 'index.html'))) return null;
      cache.keys().then(ks => ks.forEach(r => { const p = new URL(r.url).pathname; if (p.startsWith('/app/') && !p.startsWith(base)) cache.delete(r); })).catch(() => {});
      return base + 'index.html';
    } catch (e) { return null; }
  }

  /* Inside the screens: which computer they talk to comes from what Liquid HQ's page chose. */
  const inApp = /^\/app\//.test(location.pathname);
  if (inApp) {
    const pick = load('lqhq-app', null);
    if (!getLink() || !pick || !pick.device) { location.replace('/'); return; }
    T.device = pick.device; T.deviceName = pick.name || '';
    connect();
    // A newer Liquid on the shop computer: its files come down quietly now and open next time.
    setTimeout(async () => {
      try {
        const r = await send1('__ui', {});
        if (!r || !r.ok || r.value.version === pick.version) return;
        const one = async (m, a) => { const x = await send1(m, a); if (!x || !x.ok) throw new Error((x && x.error) || 'No answer'); return x.value; };
        await download(pick.device, r.value, null, one);
        store('lqhq-app', Object.assign({}, pick, { version: r.value.version, at: Date.now() }));
      } catch (e) { /* tried again next time */ }
    }, 4000);
  }

  /* A small line at the top while the shop computer cannot be reached; it never covers the till. */
  function banner() {
    if (!inApp) return;
    let el = document.getElementById('lqt-banner');
    const bad = T.replaced ? 'This phone\'s HQ link was replaced. Scan the new one.' : (!T.open && T.tries > 1) ? 'Reconnecting to the shop computer' : (T.open && !isOnline()) ? (T.deviceName || 'The shop computer') + ' is offline. Changes wait until it is back.' : '';
    if (!bad) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'lqt-banner'; el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 8px);transform:translateX(-50%);z-index:99999;max-width:92vw;padding:8px 14px;border-radius:999px;background:#17181c;color:#fff;font:600 13px/1.3 -apple-system,system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);pointer-events:none;text-align:center';
      document.body.appendChild(el);
    }
    el.textContent = bad;
  }
  T.listeners.push(() => { if (document.body) banner(); });

  window.lqTunnel = {
    call,
    page,
    fresh,
    prepare,
    quickOpen,
    stats,
    get device() { return T.device; },
    get deviceName() { return T.deviceName; },
    get online() { return T.open && isOnline(); },
    onChange: fn => { T.listeners.push(fn); },
    /* Back to Liquid HQ's own screens: every shop live, alerts, this phone. */
    toHq: () => { location.href = '/?hq=1'; },
    /* Opened again within 3 minutes (the phone only reloaded the page): stay signed in. */
    recent: () => Date.now() - (+localStorage.getItem('lqhq-app-seen') || 0) < 3 * 60 * 1000,
    touch
  };
})();
