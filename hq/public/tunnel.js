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
  // An employee's own phone (link.s): its own key, and every question says which employee phone it is.
  const tail = () => (link.s ? '|staff|' + link.s : '');
  const aadAsk = (device, id) => 'lq-hq1|' + link.c + '|rpc|' + device + '|' + id + tail();
  const aadAnswer = (device, id) => 'lq-hq1|' + link.c + '|rpcr|' + device + '|' + id + tail();
  const isStaff = () => !!(getLink() && link.s);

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
  // No internet at all (flight mode): the connection is let go at once, so Liquid works on its copy straight away.
  window.addEventListener('offline', () => { if (ws) { try { ws.close(); } catch (e) { /* gone */ } } T.tries = Math.max(T.tries, 2); emit(); });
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
    else if (x.t === 'error' && x.code === 401 && isStaff() && inApp) {
      // An employee's phone that was switched off on the shop computer: back to the start page, which says so plainly.
      ['lqhq-app', 'lqhq-rc'].forEach(k => localStorage.removeItem(k));
      location.replace('/');
    }
    else if (x.t === 'error' && x.code === 401) { T.replaced = true; emit(); fail(null, isStaff() ? 'This phone was switched off on the shop computer. Ask your admin for a new code: Settings, Staff, Phone link.' : 'This phone\'s HQ link was replaced on the computer. Scan the new phone link: Liquid on the computer, Settings, HQ.'); }
  }
  function send(id, w) {
    if (!ws || !T.open) return;
    w.sentAt = Date.now(); w.tries++;
    try { ws.send(JSON.stringify({ t: 'rpc', device: w.device, id, body: w.body })); } catch (e) { /* reconnects and asks again */ }
  }
  async function onAnswer(x) {
    const w = waiting.get(x.id);
    if (!w) return;
    if (x.error === 'offline') { waiting.delete(x.id); return w.reject(offlineText(), true); }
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
        if (now - w.made > 20000) { waiting.delete(id); w.reject(navigator.onLine === false ? 'This phone has no internet right now, so nothing was done.' : 'Liquid HQ cannot be reached right now, so nothing was done. Check the internet and try again.', true); }
        return;
      }
      // A question that only reads, unanswered for 5 seconds (a weak or dead connection): the copy on this phone answers.
      if (w.safe && !w.slow && inApp && now - w.sentAt > 5000 && hasCopy()) { waiting.delete(id); return w.reject(offlineText(), true); }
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
      const w = { device, body, resolve, reject: (t, off) => { const e = new Error(t); if (off) e.offline = true; reject(e); }, tries: 0, made: Date.now(), slow: !!(opts && opts.slow), safe: !!(opts && opts.safe) };
      waiting.set(id, w);
      if (T.online && !T.online.has(device) && T.open) { waiting.delete(id); return w.reject(offlineText(), true); }
      connect();
      send(id, w);
    });
  }
  function send1(method, args, op) {
    if (!T.device) return Promise.resolve({ ok: false, error: 'No shop computer chosen.' });
    return new Promise(resolve => {
      if (!batch) {
        const b = batch = { list: [] };
        stats.batches++;
        setTimeout(() => {
          batch = null;
          ask(T.device, b.list.map(c => (c.op ? { m: c.m, a: c.a, op: c.op } : { m: c.m, a: c.a })), { slow: b.list.some(c => /^(syncNow|mpesa|salesBook|checkNumbers|importCsv|__db)/.test(c.m)), safe: b.list.every(c => safeOffline(c.m)) })
            .then(r => b.list.forEach((c, i) => c.done(r[i] || { ok: false, error: 'No answer for this step.' })))
            .catch(e => b.list.forEach(c => c.done({ ok: false, error: e.message, offline: !!e.offline, transport: true })));
        }, 0);
      }
      batch.list.push({ m: method, a: args || {}, op, done: resolve }); stats.calls++; if (stats.log) stats.log.push(method);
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
  async function call(method, args) {
    if (mode === 'local') return localCall(method, args);
    const k = keyOf(method, args);
    if (paging && READS.test(method)) {
      // A page being drawn never waits for the shop computer: it shows the last answer kept here, or else works it
      // out from the copy of the data on this phone (the computer's own core), in a few milliseconds. The same
      // questions then go to the shop computer (fresh) and the page is quietly drawn again if anything differs.
      const e = rc[k], x = { m: method, a: args || {}, k };
      if (used) used.push(x);
      if (e && (e.u === rcUser || SAME_FOR_ALL.test(method))) { x.v = e.v; return { ok: true, value: JSON.parse(e.v) }; }
      const here = nearby(method, args);
      if (here && here.ok) { x.v = JSON.stringify(here.value); return here; }
    }
    if (inApp && mode === 'remote' && !T.open && hasCopy()) await settle(2500); // just opened: is the shop computer there?
    if (mode === 'local') return localCall(method, args);
    const r = await send1(method, args);
    // The shop computer went away while asking: anything that only reads is answered from the copy on this phone.
    if (r && !r.ok && r.offline && hasCopy() && safeOffline(method)) return localCall(method, args);
    const was = rcUser;
    keep(method, k, r); follow(method, r);
    if (rcUser !== was) sameUser();
    if (rcUser && rcUser !== was && inApp) setTimeout(refreshCopy, 2500); // someone signed in: their copy for when the computer is off
    if (r && r.ok && !READS.test(method) && !/^(me|login|logout|takeEvents|__)/.test(method)) copySoon();
    return r;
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
    if (mode === 'local') return false;
    const seen = {}, todo = (list || []).filter(x => !seen[x.k] && (seen[x.k] = 1));
    if (!todo.length) return false;
    const rs = await Promise.all(todo.map(x => send1(x.m, x.a)));
    let changed = false;
    rs.forEach((r, i) => {
      const x = todo[i], kept = keep(x.m, x.k, r);
      // Compared with what the page actually showed (a kept answer, or one worked out from the copy here).
      if (r && r.ok && x.v !== undefined ? JSON.stringify(r.value) !== x.v : kept) changed = true;
    });
    return changed;
  }

  /* ---------- while the shop computer is off: Liquid on its copy, on this phone ----------
   * While the shop computer is on, this phone keeps a copy of the shop's data (refreshed whenever something
   * changed), sealed with the company key in this phone's storage. With the computer off or out of reach, Liquid
   * keeps working on that copy with the computer's own core (offline/core.js, sent with the screens): every page,
   * report and search shows exactly what the computer showed when the copy was taken. Only the person who was
   * signed in on this phone can sign in while it is off (the copy has no one else's PIN). Nothing is changed in
   * the books offline except quotations (and the person's own look), which are kept in a queue and sent to the
   * shop computer when it is back, each once (an id that the computer remembers). */
  const QUEUE_OK = /^(saveQuote|setMyPrefs|markTourDone)$/;
  const LOCAL_FREE = /^(login|logout|me|takeEvents|syncStatus)$/;
  const safeOffline = m => READS.test(m) || LOCAL_FREE.test(m);
  let mode = 'remote', eng = null, engVal = null;
  /* While the shop computer is on, the copy's core answers as the person the computer says is signed in here (that
     person already signed in with their PIN through the computer). */
  function sameUser() {
    if (!engVal || mode === 'local') return;
    if ((engVal.sess.userId() || '') !== (rcUser || '')) engVal.sess = engVal.api.phoneSession('Liquid HQ phone, from its copy', rcUser || null);
  }
  /* A reading answer from the copy on this phone, at once (null when the copy is not open yet, or is from another
     version of Liquid than these screens, or the question is not a plain read). */
  function nearby(method, args) {
    if (!engVal || !inApp || !READS.test(method) || !rcUser && !SAME_FOR_ALL.test(method)) return null;
    try { const r = engVal.sess.call(method, args || {}); return r && typeof r.then !== 'function' ? r : null; } catch (e) { return null; }
  }
  const modeFns = [];
  const copyMeta = () => { const c = load('lqhq-copy', null); return c && c.c === (getLink() || {}).c ? c : null; };
  const hasCopy = () => !isStaff() && !!copyMeta(); // an employee's phone never keeps or uses a copy of the data
  function computerAway() { return (T.open && !isOnline()) || (!T.open && (T.tries >= 2 || navigator.onLine === false)); }
  function settle(ms) {
    return new Promise(res => {
      const t0 = Date.now();
      const tick = () => { if (T.open || mode === 'local' || Date.now() - t0 > ms) return res(); setTimeout(tick, 100); };
      tick();
    });
  }
  function review() {
    if (!inApp) return;
    const want = hasCopy() && computerAway() ? 'local' : (T.open && isOnline() ? 'remote' : mode);
    if (want === mode) return;
    mode = want;
    if (mode === 'local') {
      // Questions that only read and are still waiting are answered from the copy instead.
      waiting.forEach((w, id) => { if (!w.sentAt || w.safe) { waiting.delete(id); w.reject(offlineText(), true); } });
    } else backOnline();
    modeFns.forEach(fn => { try { fn(mode); } catch (e) { /* the screen's own problem */ } });
    banner();
  }
  setInterval(() => { review(); if (mode === 'local' || document.getElementById('lqt-banner')) banner(); }, 1500);
  T.listeners.push(review);

  function idb(store, fn) {
    return new Promise((res, rej) => {
      const r = indexedDB.open('lq-copy', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onerror = () => rej(r.error);
      r.onsuccess = () => {
        const db = r.result, tx = db.transaction('kv', store ? 'readwrite' : 'readonly'), q = fn(tx.objectStore('kv'));
        tx.oncomplete = () => { db.close(); res(q && q.result); };
        tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
      };
    });
  }
  const aadCopy = () => 'lq-hq1|' + link.c + '|copy';
  async function sealBytes(bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aadCopy()) }, await getKey(), bytes));
    const all = new Uint8Array(12 + ct.length); all.set(iv); all.set(ct, 12);
    return all.buffer;
  }
  async function unsealBytes(buf) {
    const b = new Uint8Array(buf);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: enc.encode(aadCopy()) }, await getKey(), b.slice(12)));
  }
  const gunzip = bytes => new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer().then(b => new Uint8Array(b));
  function script(src) {
    return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
  }
  const appDir = () => location.pathname.replace(/[^/]*$/, '');
  /* Liquid's core opened on the copy: the same rules and maths as the shop computer. */
  function engine() {
    if (eng) return eng;
    eng = (async () => {
      const meta = copyMeta();
      const rec = await idb(false, s => s.get('copy'));
      if (!meta || !rec || rec.c !== link.c) throw new Error('none');
      const raw = await gunzip(await unsealBytes(rec.data));
      if (!window.initSqlJs) await script(appDir() + 'offline/sql-wasm.js');
      if (!window.lqCore) await script(appDir() + 'offline/core.js');
      const SQL = await window.initSqlJs({ locateFile: f => appDir() + 'offline/' + f });
      const db = window.lqCore.open(SQL, raw);
      const api = window.lqCore.createApi(db, {});
      // The person signed in on this phone stays signed in; nobody else can sign in (no PIN of theirs in the copy).
      const sess = api.phoneSession('Liquid HQ phone, shop computer off', rec.u && rec.u === rcUser ? rec.u : null);
      engVal = { db, api, sess, u: rec.u, at: rec.at };
      sameUser();
      return engVal;
    })();
    eng.catch(() => { eng = null; engVal = null; });
    return eng;
  }
  function offlineChange() {
    return (T.deviceName || 'The shop computer') + ' is off, so this cannot be done on the phone now. Everything can be looked at; quotations can be saved and are sent when it is back.';
  }
  async function localCall(method, args) {
    let e;
    try { e = await engine(); } catch (x) { return { ok: false, error: offlineText() }; }
    const a = args || {};
    if (method === 'login' && a.userId !== e.u) {
      const u = e.u && e.api.service.userById(e.u);
      return { ok: true, value: { ok: false, message: u ? 'While the shop computer is off, only ' + u.name + ' can sign in on this phone (the last person signed in here).' : 'Signing in needs the shop computer on.' } };
    }
    if (safeOffline(method)) return e.sess.call(method, a);
    if (!QUEUE_OK.test(method) || (method === 'saveQuote' && (a.layby || a.deposit))) return { ok: false, error: offlineChange() };
    const r = e.sess.call(method, a);
    if (!r.ok) return r;
    const op = rid(), item = { op, m: method, a, u: e.sess.userId(), at: Date.now() };
    if (method === 'saveQuote' && r.value && r.value.id) {
      // Its number is given by the shop computer when it is sent; until then it says so on the paper too.
      const number = 'NOT SENT ' + op.replace(/[^A-Za-z0-9]/g, '').slice(0, 5).toUpperCase();
      e.db.run('UPDATE quotes SET number=? WHERE id=?', [number, r.value.id]);
      r.value.number = number;
      item.what = 'Quotation for ' + (r.value.customer || 'a customer');
    }
    const q = load('lqhq-q', []); q.push(item); store('lqhq-q', q);
    banner();
    return r;
  }

  /* The copy: asked for while the computer is on and someone is signed in here, kept only when it changed. */
  let copying = false, copyT = null;
  async function refreshCopy() {
    if (!inApp || isStaff() || copying || mode !== 'remote' || !T.open || !isOnline() || !rcUser || document.visibilityState === 'hidden') return;
    copying = true;
    try {
      const meta = copyMeta();
      const r = await send1('__db', { have: meta && meta.u === rcUser ? meta.mark : '' });
      if (!r || !r.ok || !r.value || r.value.same || !r.value.gz || r.value.u !== rcUser) return;
      const data = await sealBytes(b64uBytes(r.value.gz));
      await idb(true, s => s.put({ c: link.c, mark: r.value.mark, at: r.value.at, u: r.value.u, data }, 'copy'));
      store('lqhq-copy', { c: link.c, mark: r.value.mark, at: r.value.at, u: r.value.u, size: r.value.size });
      eng = null; engVal = null; setTimeout(() => engine().catch(() => {}), 500); // the new copy answers from now on
    } catch (e) { /* tried again later */ } finally { copying = false; }
  }
  function copySoon() { clearTimeout(copyT); copyT = setTimeout(refreshCopy, 15000); }
  setInterval(refreshCopy, 3 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(refreshCopy, 3000); });

  /* Back online: what was saved on the phone goes to the shop computer, as the person who saved it. */
  let replaying = false;
  async function replay() {
    if (replaying || mode !== 'remote') return;
    let q = load('lqhq-q', []);
    if (!q.length) return;
    replaying = true;
    try {
      const me = await send1('me');
      const uid = me && me.ok && me.value && me.value.id;
      for (const item of q.slice()) {
        if (!uid || item.u !== uid) continue; // waits until that person is signed in here
        const r = await send1(item.m, item.a, item.op);
        if (!r || r.transport || r.pending) break; // not reached: sent again later (the same id, so never twice)
        q = load('lqhq-q', []).filter(x => x.op !== item.op); store('lqhq-q', q);
        if (item.what && window.A && window.A.toast) {
          window.A.toast(r.ok ? item.what + ' sent to the shop computer: ' + ((r.value && r.value.number) || 'saved') + '.' : item.what + ' could not be saved on the shop computer: ' + r.error, r.ok ? 'ok' : 'err');
        }
      }
    } finally { replaying = false; banner(); }
  }
  function backOnline() {
    eng = null; engVal = null; setTimeout(() => engine().catch(() => {}), 1500);
    setTimeout(async () => {
      await replay();
      copySoon();
    }, 500);
  }
  // The copy is opened as soon as Liquid is, so the first page drawn can already be answered from it.
  setTimeout(() => { if (inApp && hasCopy()) engine().catch(() => {}); }, 0);
  T.listeners.push(() => { if (inApp && mode === 'remote' && T.open && isOnline()) { replay(); if (!copyMeta()) setTimeout(refreshCopy, 3000); } });

  /* ---------- fetching the screens and opening them (Liquid HQ's own page) ---------- */
  const CACHE = 'lq-app';
  const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', json: 'application/json',
    woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8', ico: 'image/x-icon', wasm: 'application/wasm', webmanifest: 'application/manifest+json' };
  /* index.html of the screens, as the computer has it, with three additions for the phone: this file first (so
     the screens talk through HQ), the home-screen manifest, and the HQ socket allowed by its own security rule. */
  function forPhone(html) {
    return html
      .replace(/connect-src 'self'/, "connect-src 'self' wss: " + (NATIVE ? base() : ''))
      .replace(/script-src 'self'/, "script-src 'self' 'wasm-unsafe-eval'")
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
    const q = load('lqhq-q', []).length, meta = copyMeta();
    const when = meta ? new Date(meta.at).toLocaleString([], Date.now() - Date.parse(meta.at) < 20 * 3600000 ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : '';
    const waitingQ = q ? ' · ' + q + ' to send' : '';
    const bad = T.replaced ? (isStaff() ? 'This phone was switched off. Ask your admin for a new code.' : 'This phone\'s HQ link was replaced. Scan the new one.')
      : mode === 'local' ? 'Computer off · copy from ' + when + waitingQ
      : (!T.open && T.tries > 1) ? 'Reconnecting to the shop computer'
      : (T.open && !isOnline()) ? (T.deviceName || 'The shop computer') + ' is offline. Changes wait until it is back.'
      : q ? q + ' saved offline, sending to the shop computer' : '';
    // Never over a dialog (the PIN pad, a sheet): it shows again when the dialog closes.
    if (!bad || (window.A && window.A.modalOpen && window.A.modalOpen())) { if (el) el.remove(); return; }
    if (!el) {
      el = document.createElement('div'); el.id = 'lqt-banner'; el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 92px);transform:translateX(-50%);z-index:99999;max-width:92vw;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:7px 13px;border-radius:999px;background:#17181c;color:#fff;font:600 13px/1.3 -apple-system,system-ui,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.25);pointer-events:none;text-align:center';
      document.body.appendChild(el);
    }
    el.textContent = bad;
    // Just above whatever sits at the bottom of the screen (the tab bar, the sale bar on Sell).
    let top = innerHeight;
    ['.tabbar', '#chCount'].forEach(sel => {
      const e = document.querySelector(sel); if (!e) return;
      let x = e; while (x && x !== document.body && getComputedStyle(x).position !== 'fixed') x = x.parentElement;
      const r = (x && x !== document.body ? x : e).getBoundingClientRect();
      if (r.height && r.top > innerHeight * 0.5 && r.top < top) top = r.top;
    });
    el.style.bottom = (top < innerHeight ? innerHeight - top + 10 : 24) + 'px';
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
    /* An employee's own phone: the till only, no HQ screens. */
    get staff() { return isStaff(); },
    /* Opened again within 3 minutes (the phone only reloaded the page): stay signed in. */
    recent: () => Date.now() - (+localStorage.getItem('lqhq-app-seen') || 0) < 3 * 60 * 1000,
    touch,
    /* 'local' while working on the copy on this phone (the shop computer off), else 'remote'. */
    get mode() { return mode; },
    onMode: fn => { modeFns.push(fn); },
    copyInfo: () => copyMeta(),
    _refreshCopy: () => refreshCopy()
  };
})();
