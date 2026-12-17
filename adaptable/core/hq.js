'use strict';
/* Liquid HQ: this computer keeps the owner's Liquid HQ phone app live, and carries out what the owner does
 * on that phone (approve, sell, send an M-Pesa prompt, make a quotation, move stock, pay an expense).
 *
 * The data itself never leaves this computer readable. Everything is sealed with the company's HQ key
 * (AES-256-GCM, 32 random bytes made when HQ is started) before it is sent; only computers that joined with
 * the computer code, and phones that scanned the phone link, have the key. The relay stores sealed text and
 * two token hashes, nothing else.
 *
 * Live: while online, this computer keeps one WebSocket open to the relay. Every sale or change made here is
 * sent at once (within about a quarter of a second), as
 *   - the update: today's day sheet per branch, 14 days' takings, today's sales, open shifts, stock on hand,
 *     low stock, requests and expenses waiting, open quotations;
 *   - the activity feed: one sealed line per thing that happened, in words; for each phone whose alert
 *     choices want it, a sealed lock-screen alert is handed to the relay to push;
 *   - the price list (products, packs, customers), only when it changes.
 * Without the socket (an older relay, a blocked network) the same goes over plain requests once a minute.
 *
 * Orders from a phone are carried out here as the owner or admin who linked this computer to HQ, recorded
 * as coming from that phone, with every rule of the till (stock, prices, credit limits, M-Pesa paid exactly
 * once). An order is done at most once, even if it arrives twice. Orders older than 15 minutes (this
 * computer was off) are refused, so a sale never happens hours after it was asked for; approvals keep. */
const crypto = require('crypto');
const { describe, wants } = require('./hq-events');
const { createHqApp } = require('./hq-app');
const { extraFiles, createCopier } = require('./offline-pack');

const VERSION = 2;
const TICK_MS = 60 * 1000;          // without a live socket: look for phone orders and changes once a minute
const HEARTBEAT_MS = 5 * 60 * 1000; // send even without changes, so HQ can tell the computer is on
const SOON_MS = 150, MAX_WAIT_MS = 700; // after a change: wait for a quiet moment, never longer than this
const ORDER_MAX_AGE_MS = 15 * 60 * 1000;
const PING_MS = 25 * 1000;
const WS_MAX = 900000;
const ORDERS = ['sale', 'quote', 'transfer', 'payExpense', 'declineExpense'];

const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = () => b64u(crypto.randomBytes(32));

/* Sealed text: base64url(12-byte iv | ciphertext | 16-byte tag). The aad ties it to one company, one kind
 * and one computer, so nothing can be passed off as another computer's or as another kind. */
function seal(key, aad, value) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(Buffer.from(JSON.stringify(value))), c.final()]);
  return b64u(Buffer.concat([iv, ct, c.getAuthTag()]));
}
function unseal(key, aad, text) {
  const b = unb64u(text);
  if (b.length < 29) throw new Error('too short');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(b.subarray(b.length - 16));
  return JSON.parse(Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString('utf8'));
}
const aadSnap = (company, device) => 'lq-hq1|' + company + '|snap|' + device;
const aadMsg = (company, device) => 'lq-hq1|' + company + '|msg|' + device;
const aadCat = (company, device) => 'lq-hq1|' + company + '|cat|' + device;
const aadFeed = (company, device) => 'lq-hq1|' + company + '|feed|' + device;
const aadAlert = (company, device) => 'lq-hq1|' + company + '|alert|' + device;
const aadPrefs = company => 'lq-hq1|' + company + '|prefs';

/* The relay address as typed: only https, except this computer itself (for trying it out). */
function cleanRelay(input) {
  let a = String(input || '').trim();
  if (!a) return null;
  if (!/^https?:\/\//i.test(a)) a = 'https://' + a;
  let u; try { u = new URL(a); } catch (e) { return null; }
  const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if ((u.protocol !== 'https:' && !(local && u.protocol === 'http:')) || u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) return null;
  return u.protocol + '//' + u.host.toLowerCase();
}

/* Everything the HQ phone shows for the branches this computer holds. Amounts are in cents. */
function buildUpdate(service, user, device, deviceName, appVersion, decisions, cache, extra) {
  const s = service;
  // Stock and its value are kept as running totals: only movements since the last update are read.
  const c = cache || {};
  if (!c.levels) { c.seq = 0; c.levels = {}; c.values = {}; }
  const fresh = s.stockSince(c.seq);
  fresh.levels.forEach(r => { const k = r.code + '|' + r.b; c.levels[k] = (c.levels[k] || 0) + r.q; });
  fresh.values.forEach(r => { c.values[r.b] = (c.values[r.b] || 0) + r.v; });
  c.seq = fresh.maxSeq;
  const today = s.daySheet(user, {});
  const ps = s.publicSettings();
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const from14 = new Date(dayStart); from14.setDate(from14.getDate() - 13);
  const localDay = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const branches = s.listBranches();
  const days = {};
  s.listSales({ from: from14.toISOString(), limit: 2000 }).forEach(x => {
    if (x.status !== 'complete') return;
    const k = x.branch + '|' + localDay(x.at);
    days[k] = (days[k] || 0) + x.total_cents;
  });
  const dayList = [];
  for (let i = 0; i < 14; i++) { const d = new Date(from14); d.setDate(d.getDate() + i); dayList.push(localDay(d)); }
  const products = fresh.products;
  const low = [];
  // On hand per branch, for selling and moving stock from the phone: only what is there.
  const stock = {};
  branches.forEach(b => { stock[b.id] = {}; });
  products.forEach(p => branches.forEach(b => {
    const q = Math.round((c.levels[p.code + '|' + b.id] || 0) * 1000) / 1000;
    if (q) stock[b.id][p.code] = q;
    const level = p.level || 0;
    if (q <= 0 || (level > 0 && q <= level)) low.push({ code: p.code, name: p.name, unit: p.unit, branch: b.name, qty: q, level });
  }));
  low.sort((a, b) => a.qty - b.qty);
  const value = {};
  branches.forEach(b => { value[b.name] = Math.round(c.values[b.id] || 0); });
  const lastSale = {};
  fresh.lastSale.forEach(r => { lastSale[r.b] = r.at; });
  const requests = s.listRequests({ status: 'pending' }).slice(0, 60).map(r => ({
    id: r.id, number: r.number, kind: r.kind, branch: r.branch, toBranch: r.to_branch || null, by: r.requested_by_name, at: r.at, reason: r.reason,
    lines: (r.lines || []).slice(0, 30).map(l => ({ name: l.name || l.number || '', code: l.code || '', unit: l.unit || '', qty: l.qty, from: l.from, to: l.to, change: l.change, totalCents: l.totalCents, refundCents: l.refundCents })),
    more: Math.max(0, (r.lines || []).length - 30)
  }));
  const expensesAsked = s.listExpenses(user, { status: 'asked', limit: 60 }).map(e => ({ id: e.id, number: e.number, branch: e.branch || 'Shared', category: e.category, payee: e.payee, site: e.site, cents: e.amount_cents, by: e.asked_by_name, at: e.at }));
  const quotes = s.listQuotes({ limit: 60 }).filter(q => q.state === 'open').slice(0, 40).map(q => ({ id: q.id, number: q.number, at: q.at, branch: q.branch, customer: q.customer, phone: q.phone, until: q.valid_until, cents: q.total_cents, items: q.items }));
  const x = extra || {};
  return {
    v: VERSION, at: now.toISOString(), device, deviceName, appVersion, company: (ps.company && ps.company.name) || '', currency: ps.currency || 'KSh',
    vat: !!(ps.tax && ps.tax.enabled),
    // The newest sale per branch: when two computers both hold a branch, HQ shows the one that is selling there.
    // sell: this computer moves that branch's stock, so the phone sends its orders for that branch here.
    branches: branches.map(b => ({ id: b.id, name: b.name, lastSaleAt: lastSale[b.id] || null, sell: s.ownsBranch(b.id) })),
    can: { orders: ORDERS, mpesa: !!x.mpesa, live: true, app: !!x.app },
    today,
    days: dayList, daily: branches.map(b => ({ branch: b.name, cents: dayList.map(d => days[b.name + '|' + d] || 0) })),
    sales: s.listSales({ from: dayStart.toISOString(), limit: 80 }).map(x => ({ number: x.number, at: x.at, branch: x.branch, cashier: x.cashier, payment: x.payment, cents: x.total_cents, status: x.status })),
    shifts: branches.map(b => { const z = s.shiftStatus(b.id); return z ? { branch: b.name, by: z.openedBy, since: z.openedAt, expectedCashCents: z.expectedCashCents != null ? z.expectedCashCents : null } : null; }).filter(Boolean),
    stockValueCents: value, low: low.slice(0, 120), lowCount: low.length, productCount: products.length, stock,
    requests, expensesAsked, quotes,
    decisions: (decisions || []).slice(-20)
  };
}

/* store: { load() -> conf|null, save(conf|null) }. fetch: the global fetch. WebSocket: the global one.
 * mpesa: this computer's M-Pesa (prompts are sent from here, with this computer's keys). */
function createHq(service, opts) {
  const o = opts || {};
  const fetchFn = o.fetch || fetch;
  const WS = o.WebSocket !== undefined ? o.WebSocket : (typeof WebSocket === 'function' ? WebSocket : null);
  const timers = { set: o.setTimeout || setTimeout, clear: o.clearTimeout || clearTimeout };
  let conf = o.store.load();
  let timer = null, busy = false, again = false;
  const st = { lastSentAt: null, lastError: null, lastCheckAt: null };
  let lastHash = null, lastSentMs = 0, lastMark = null, lastCatHash = null, catDirty = true;
  let cache = {};
  const breathe = () => new Promise(r => setImmediate(r)); // lets a sale on the till go first
  let decisions = (conf && conf.decisions) || [];
  let subs = [];               // phones with alerts on: [{ id, prefs }]
  let sock = null, live = false, backoff = 1000, reconnectT = null, pingT = null, stopped = true;
  let soonT = null, firstPoke = 0;
  const working = {};          // orders being carried out now (M-Pesa prompts wait for the customer)
  // The whole of Liquid on the phone (core/hq-app.js), when this computer was given its screens and its api.
  const app = o.api && o.uiDir ? createHqApp({ api: o.api, uiDir: o.uiDir, appVersion: o.appVersion, seal, unseal,
    key: () => key(), company: () => conf.company, device: () => conf.device, deviceName: () => conf.deviceName || 'Computer',
    send: v => wsSend(v), sessions: { load: () => (conf && conf.appSessions) || {}, save: m => { if (conf) { conf.appSessions = m; save(); } } },
    // The phone keeps Liquid's core and a copy of the data, so it keeps working while this computer is off (core/offline-pack.js).
    extra: o.db ? extraFiles(o.appVersion) : null,
    shopPrint: o.shopPrint || null, printStatus: o.printStatus || null,
    copy: o.db ? createCopier(o.db, o.api.service, o.appVersion).copy : null,
    staff: id => { const e = conf && conf.staff && conf.staff[id]; const u = e && service.userById(e.u); return e && u && u.active ? { id, key: unb64u(e.k), userId: u.id, name: u.name } : null; },
    ops: { load: () => (conf && conf.appOps) || {}, save: m => { if (conf) { conf.appOps = m; save(); } } } }) : null;

  function save() { o.store.save(conf); }
  function key() { return unb64u(conf.key); }
  function userError(msg) { const e = new Error(msg); e.userError = true; return e; }
  async function call(method, pathname, tok, body, type) {
    let r;
    try {
      r = await fetchFn(conf.relay + pathname, { method, headers: Object.assign({ Authorization: 'Bearer ' + tok }, body ? { 'Content-Type': type || 'text/plain' } : {}), body: body || undefined });
    } catch (e) { throw userError('No connection to Liquid HQ. This computer may be offline.'); }
    let x = null; try { x = await r.json(); } catch (e) { /* not json */ }
    if (!r.ok) { const e = userError((x && x.error) || ('Liquid HQ answered ' + r.status + '.')); e.status = r.status; throw e; }
    return x;
  }
  function owner() {
    const u = conf && service.userById(conf.userId);
    if (!u || !u.active || ['owner', 'admin'].indexOf(u.role) < 0) throw userError('The person who linked this computer to HQ is no longer an active owner or admin. Link it again.');
    return u;
  }
  function currency() { try { return service.publicSettings().currency || 'KSh'; } catch (e) { return 'KSh'; } }

  function status() {
    if (!conf) return { linked: false };
    return { linked: true, relay: conf.relay, device: conf.device, deviceName: conf.deviceName, since: conf.since, linkedBy: (service.userById(conf.userId) || {}).name || '',
      lastSentAt: st.lastSentAt, lastError: st.lastError, lastCheckAt: st.lastCheckAt, live, phonesWithAlerts: subs.length, staff: staffList() };
  }

  /* Start a new HQ for this business (the first computer). */
  async function create(user, input) {
    if (conf) throw userError('This computer is already linked to Liquid HQ.');
    const relay = cleanRelay(input && input.relay);
    if (!relay) throw userError('Type the HQ address, for example https://liquid-hq.yourname.workers.dev');
    const setupKey = String((input && input.setupKey) || '').trim();
    if (!setupKey) throw userError('Type the HQ setup key.');
    const c = { relay, company: crypto.randomBytes(16).toString('hex'), key: b64u(crypto.randomBytes(32)), computerToken: token(), phoneToken: token() };
    let r;
    try {
      r = await fetchFn(relay + '/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ company: c.company, setupKey, computerHash: sha256(c.computerToken), phoneHash: sha256(c.phoneToken) }) });
    } catch (e) { throw userError('Could not reach ' + relay + '. Check the address and that this computer is online.'); }
    let x = null; try { x = await r.json(); } catch (e) { /* not json */ }
    if (!r.ok) throw userError(r.status === 403 ? 'The HQ setup key is wrong.' : ((x && x.error) || 'Liquid HQ answered ' + r.status + '.'));
    return link(user, c, input && input.deviceName);
  }
  /* Another computer joins with the computer code shown on a linked computer. */
  async function join(user, input) {
    if (conf) throw userError('This computer is already linked to Liquid HQ.');
    const code = String((input && input.code) || '').trim().replace(/\s+/g, '');
    const m = /^LQHQ1\.([A-Za-z0-9_-]+)$/.exec(code);
    let c = null;
    try { c = m && JSON.parse(unb64u(m[1]).toString('utf8')); } catch (e) { c = null; }
    if (!c || !cleanRelay(c.u) || !/^[a-f0-9]{32}$/.test(c.c || '') || unb64u(c.k || '').length !== 32 || !c.t || !c.p) throw userError('That computer code is not complete. Copy all of it again.');
    const cc = { relay: cleanRelay(c.u), company: c.c, key: c.k, computerToken: c.t, phoneToken: c.p };
    const saved = conf; conf = Object.assign({}, cc, { device: 'x'.repeat(16) });
    try { await call('GET', '/api/c/' + cc.company + '/inbox/' + '0'.repeat(16), cc.computerToken); }
    catch (e) { conf = saved; throw e.message.indexOf('Not signed in') >= 0 ? userError('That computer code is no longer valid.') : e; }
    conf = saved;
    return link(user, cc, input && input.deviceName);
  }
  async function link(user, c, deviceName) {
    // The feed starts with the last 60 things that happened here, without alerts, so the phone is not empty.
    const top = service.activitySince(0, 1).maxSeq;
    conf = Object.assign(c, { device: crypto.randomBytes(8).toString('hex'), deviceName: String(deviceName || 'Computer').slice(0, 60), userId: user.id, since: new Date().toISOString(),
      decisions: [], feedSeq: Math.max(0, top - 60), quietUpTo: top, done: {} });
    try { save(); } catch (e) { conf = null; throw e; }
    decisions = conf.decisions;
    service.auditNote(user, 'hq.link', null, { relay: conf.relay, device: conf.device });
    lastHash = null; lastMark = null; lastCatHash = null; catDirty = true; cache = {};
    await tick(true).catch(() => {});
    if (!stopped) connect();
    return status();
  }
  function computerCode() {
    if (!conf) throw userError('Not linked to Liquid HQ.');
    return 'LQHQ1.' + b64u(Buffer.from(JSON.stringify({ u: conf.relay, c: conf.company, k: conf.key, t: conf.computerToken, p: conf.phoneToken })));
  }
  /* The phone's link: everything after # stays on the phone and is never sent to the relay. */
  function phoneLink() {
    if (!conf) throw userError('Not linked to Liquid HQ.');
    let name = ''; try { name = (service.publicSettings().company || {}).name || ''; } catch (e) { /* no name */ }
    return conf.relay + '/#p=' + b64u(Buffer.from(JSON.stringify({ c: conf.company, k: conf.key, t: conf.phoneToken, n: String(name).slice(0, 60) })));
  }
  /* A lost phone: a new phone token shuts the old link out on the relay. Other computers learn it with a new code. */
  async function renewPhone(user) {
    if (!conf) throw userError('Not linked to Liquid HQ.');
    const t = token();
    await call('POST', '/api/c/' + conf.company + '/phone-token', conf.computerToken, JSON.stringify({ phoneHash: sha256(t) }));
    conf.phoneToken = t; save();
    if (app) app.forget();
    service.auditNote(user, 'hq.phone-renew', null, null);
    return phoneLink();
  }
  /* ---------- employees' phones ----------
   * Each employee gets their own phone link (Settings, Staff, Phone link): its own key and token, made here and
   * known to the relay only as a hash. That phone opens Liquid's till straight away, talks to this computer
   * only, and only that person can sign in on it. It never sees HQ's live view, the activity feed, alerts or the
   * copy of the data. Switching it off (or the person being switched off) shuts it out at once. */
  function staffEntry(userId) { const m = (conf && conf.staff) || {}; const id = Object.keys(m).find(k => m[k].u === userId); return id ? { id, e: m[id] } : null; }
  function staffUrl(id, e) {
    const u = service.userById(e.u) || {};
    let co = ''; try { co = service.publicSettings().company.name || ''; } catch (er) { co = ''; }
    return conf.relay + '/#p=' + b64u(Buffer.from(JSON.stringify({ c: conf.company, k: e.k, t: e.t, s: id, d: conf.device, n: String(co).slice(0, 60), w: String(u.name || '').slice(0, 60) })));
  }
  async function staffLink(actor, input) {
    if (!conf) throw userError('Start Liquid HQ first: Settings, HQ. Employee phones connect to this computer through it.');
    const u = service.userById(String((input && input.userId) || ''));
    if (!u || !u.active) throw userError('Choose a person who can sign in.');
    if (u.role === 'owner' && actor.role !== 'owner') throw userError('Only the owner can make a phone link for an owner.');
    let have = staffEntry(u.id);
    if (have && !(input && input.renew)) return { url: staffUrl(have.id, have.e), name: u.name, at: have.e.at };
    const id = crypto.randomBytes(8).toString('hex'), e = { u: u.id, k: b64u(crypto.randomBytes(32)), t: token(), at: new Date().toISOString(), by: actor.id };
    await call('PUT', '/api/c/' + conf.company + '/staff/' + id, conf.computerToken, JSON.stringify({ hash: sha256(e.t), device: conf.device }));
    if (have) { try { await call('DELETE', '/api/c/' + conf.company + '/staff/' + have.id, conf.computerToken); } catch (er) { /* replaced below anyway */ } if (app) app.forgetStaff(have.id); delete conf.staff[have.id]; }
    conf.staff = conf.staff || {}; conf.staff[id] = e; save();
    service.auditNote(actor, have ? 'staff.phone-renew' : 'staff.phone-link', u.id, { name: u.name });
    return { url: staffUrl(id, e), name: u.name, at: e.at };
  }
  async function staffOff(actor, input) {
    const have = conf && staffEntry(String((input && input.userId) || ''));
    if (!have) return staffList();
    await call('DELETE', '/api/c/' + conf.company + '/staff/' + have.id, conf.computerToken);
    if (app) app.forgetStaff(have.id);
    delete conf.staff[have.id]; save();
    service.auditNote(actor, 'staff.phone-off', have.e.u, { name: (service.userById(have.e.u) || {}).name });
    return staffList();
  }
  function staffList() { const m = (conf && conf.staff) || {}; return Object.keys(m).map(id => ({ userId: m[id].u, at: m[id].at })); }

  async function leave(user) {
    if (!conf) return status();
    try { await call('DELETE', '/api/c/' + conf.company + '/snap/' + conf.device, conf.computerToken); } catch (e) { /* offline: the relay keeps the last update */ }
    service.auditNote(user, 'hq.leave', null, { device: conf.device });
    disconnect();
    if (app) app.forget();
    // Employee phones talked to this computer only: their links end with it.
    for (const id of Object.keys((conf && conf.staff) || {})) { try { await call('DELETE', '/api/c/' + conf.company + '/staff/' + id, conf.computerToken); } catch (e) { /* offline: they cannot reach anything here anyway */ } }
    conf = null; save(); lastHash = null; lastMark = null; subs = [];
    return status();
  }

  /* ---------- sending ---------- */
  function wsSend(value) {
    if (!live || !sock) return false;
    const t = JSON.stringify(value);
    if (t.length > WS_MAX) return false;
    try { sock.send(t); return true; } catch (e) { return false; }
  }
  async function sendSnap(body) {
    if (!wsSend({ t: 'snap', body })) await call('PUT', '/api/c/' + conf.company + '/snap/' + conf.device, conf.computerToken, body);
  }
  async function sendCat(body) {
    if (wsSend({ t: 'cat', body })) return;
    try { await call('PUT', '/api/c/' + conf.company + '/cat/' + conf.device, conf.computerToken, body); } catch (e) { if (e.status !== 404) throw e; } // an older relay: no price list
  }
  async function sendFeed(items) {
    if (!items.length) return;
    for (let i = 0; i < items.length; i += 50) {
      const part = items.slice(i, i + 50);
      if (wsSend({ t: 'feed', items: part })) continue;
      try { await call('POST', '/api/c/' + conf.company + '/feed/' + conf.device, conf.computerToken, JSON.stringify({ items: part }), 'application/json'); }
      catch (e) { if (e.status !== 404) throw e; } // an older relay has no feed
    }
  }
  function sendResult(msgId, r) {
    const item = { kind: 'res', body: seal(key(), aadFeed(conf.company, conf.device), Object.assign({ re: msgId, at: new Date().toISOString() }, r)) };
    return sendFeed([item]).catch(e => { st.lastError = e.message; });
  }

  /* The activity feed: what was recorded since the last round, in words, with alerts for phones that want them. */
  function feedItems() {
    const items = [];
    const cur = currency(), hour = new Date().getHours();
    for (let n = 0; n < 20; n++) {
      const page = service.activitySince(conf.feedSeq || 0, 200);
      page.rows.forEach(row => {
        if (/^(product\.|customer\.|settings\.|branch\.)/.test(row.action)) catDirty = true;
        const ev = describe(row, cur);
        if (!ev) return;
        ev.device = conf.device;
        const item = { kind: 'ev', body: seal(key(), aadFeed(conf.company, conf.device), ev) };
        const quiet = row.seq <= (conf.quietUpTo || 0);
        const to = quiet ? [] : subs.filter(sb => wants(sb.prefs, ev, hour)).map(sb => sb.id);
        if (to.length) { item.push = to; item.alert = seal(key(), aadAlert(conf.company, conf.device), { t: ev.title, b: ev.body, c: ev.cat, s: ev.seq, tone: ev.tone }); }
        items.push(item);
      });
      if (page.rows.length) conf.feedSeq = page.rows[page.rows.length - 1].seq;
      if (page.rows.length < 200) break;
    }
    return items;
  }

  /* One round: phone orders (without a live socket), then whatever changed. */
  async function tick(force) {
    if (!conf) return status();
    if (busy) { again = true; return status(); }
    busy = true;
    try {
      st.lastCheckAt = new Date().toISOString();
      const u = owner();
      if (!live) {
        // Without the socket, alert choices and orders are fetched here.
        try { setSubs(((await call('GET', '/api/c/' + conf.company + '/subs', conf.computerToken)) || {}).subs); } catch (e) { if (e.status !== 404) throw e; }
        const inbox = await call('GET', '/api/c/' + conf.company + '/inbox/' + conf.device, conf.computerToken);
        for (const m of (inbox && inbox.messages) || []) await onMessage(m, u);
      }
      // Nothing recorded since the last update and no heartbeat due: nothing to build.
      const mark = service.changeMark() + '|' + (decisions.length ? decisions[decisions.length - 1].at : '');
      if (!force && mark === lastMark && Date.now() - lastSentMs < HEARTBEAT_MS) { st.lastError = null; return status(); }
      await breathe();
      const feed = feedItems();
      await sendFeed(feed);
      if (feed.length) save();
      const update = buildUpdate(service, u, conf.device, conf.deviceName, o.appVersion || '', decisions, cache, { mpesa: !!(o.mpesa && o.mpesa.publicConfig().configured), app: !!app });
      const h = sha256(JSON.stringify(Object.assign({}, update, { at: null })));
      if (force || h !== lastHash || Date.now() - lastSentMs > HEARTBEAT_MS) {
        await sendSnap(seal(key(), aadSnap(conf.company, conf.device), update));
        lastHash = h; lastSentMs = Date.now(); st.lastSentAt = new Date().toISOString();
      }
      if (catDirty || force) {
        await breathe();
        const cat = Object.assign({ v: VERSION, at: new Date().toISOString() }, service.hqCatalogue());
        const ch = sha256(JSON.stringify(Object.assign({}, cat, { at: null })));
        if (force || ch !== lastCatHash) { await sendCat(seal(key(), aadCat(conf.company, conf.device), cat)); lastCatHash = ch; }
        catDirty = false;
      }
      lastMark = mark;
      st.lastError = null;
    } catch (e) {
      lastMark = null;
      st.lastError = e.userError ? e.message : 'Liquid HQ: ' + e.message;
    } finally {
      busy = false;
      if (again) { again = false; poke(); }
    }
    return status();
  }
  /* Something was recorded on this computer: send it within a moment. Many presses in a row make one round. */
  function poke() {
    if (!conf) return;
    const now = Date.now();
    if (!soonT) firstPoke = now;
    if (soonT) timers.clear(soonT);
    const wait = Math.max(0, Math.min(SOON_MS, firstPoke + MAX_WAIT_MS - now));
    soonT = timers.set(() => { soonT = null; tick().catch(() => {}); }, wait);
  }

  /* ---------- orders from a phone ---------- */
  function remember(id, result) {
    conf.done = conf.done || {};
    conf.done[id] = { at: Date.now(), result };
    const ids = Object.keys(conf.done);
    if (ids.length > 300) ids.sort((a, b) => conf.done[a].at - conf.done[b].at).slice(0, ids.length - 300).forEach(k => { delete conf.done[k]; });
    save();
  }
  async function ack(m) {
    if (wsSend({ t: 'ack', id: m.id })) return;
    await call('DELETE', '/api/c/' + conf.company + '/inbox/' + conf.device + '/' + m.id, conf.computerToken);
  }
  async function onMessage(m, u) {
    let msg = null;
    try { msg = unseal(key(), aadMsg(conf.company, conf.device), m.body); } catch (e) { msg = null; }
    try {
      if (msg && msg.t === 'decide' && msg.requestId) decideFromPhone(msg, u);
      else if (msg && ORDERS.indexOf(msg.t) >= 0 && msg.id) await order(msg, u, m);
    } finally { await ack(m).catch(() => {}); }
  }
  function decideFromPhone(msg, u) {
    let result;
    try {
      const r = service.decide(u, { requestId: msg.requestId, approve: !!msg.approve, note: ('From Liquid HQ phone' + (msg.by ? ' (' + String(msg.by).slice(0, 40) + ')' : '') + '. ' + String(msg.note || '')).trim().slice(0, 300) });
      result = { ok: true, text: (msg.approve ? 'Approved ' : 'Rejected ') + r.number + ' at ' + r.branch };
    } catch (e) { result = { ok: false, text: e.userError || e.name === 'UserError' ? e.message : 'Could not be done: ' + e.message }; }
    decisions.push(Object.assign({ id: msg.id || null, requestId: msg.requestId, at: new Date().toISOString() }, result));
    while (decisions.length > 20) decisions.shift();
    conf.decisions = decisions; save();
    if (msg.id) sendResult(msg.id, result);
    poke();
  }
  const words = e => (e && (e.userError || e.name === 'UserError') ? e.message : 'Could not be done: ' + (e && e.message));
  async function order(msg, u, m) {
    const id = String(msg.id).slice(0, 40);
    const done = conf.done && conf.done[id];
    if (done) { if (done.result) sendResult(id, done.result); return; } // sent twice: done once, answered again
    if (working[id]) return;
    if (m.at && Date.now() - m.at > ORDER_MAX_AGE_MS) {
      const r = { ok: false, text: 'Not done: this order waited ' + Math.round((Date.now() - m.at) / 60000) + ' minutes for this computer to come online. Send it again if it is still wanted.' };
      remember(id, r); sendResult(id, r); return;
    }
    const via = 'Liquid HQ phone' + (msg.by ? ' (' + String(msg.by).slice(0, 40) + ')' : '');
    if (msg.t === 'sale' && msg.mpesaPhone) return mpesaSale(id, msg, u, via);
    let r;
    try {
      if (msg.t === 'sale') {
        const sale = service.completeSale(u, saleInput(msg), { hq: via });
        r = { ok: true, kind: 'sale', text: 'Sold: ' + sale.number + ' at ' + sale.branch, data: saleData(sale) };
      } else if (msg.t === 'quote') {
        const q = service.saveQuote(u, { branchId: msg.branchId, lines: cleanLines(msg.lines), customerId: msg.customerId || undefined, customer: msg.customer, phone: msg.phone, validDays: msg.validDays || 14, note: msg.note });
        r = { ok: true, kind: 'quote', text: 'Quotation ' + q.number + ' saved at ' + q.branch, data: { number: q.number, id: q.id, branch: q.branch, customer: q.customer, phone: q.phone, until: q.valid_until, totalCents: q.total_cents, vatCents: q.vat_cents,
          lines: q.lines.map(l => ({ name: l.name, qty: l.pack_name ? l.pack_qty : l.qty, pack: l.pack_name || null, priceCents: l.price_cents, totalCents: l.total_cents })) } };
      } else if (msg.t === 'transfer') {
        const t = service.requestTransfer(u, { fromBranchId: msg.fromBranchId, toBranchId: msg.toBranchId, lines: (msg.lines || []).slice(0, 200).map(l => ({ code: String(l.code), qty: l.qty })), reason: String(msg.reason || 'Moved from Liquid HQ phone').slice(0, 300) });
        const sent = t.status === 'approved';
        r = { ok: sent, kind: 'transfer', text: sent ? 'Sent: ' + t.number + ', ' + t.branch + ' to ' + t.to_branch + '. ' + t.to_branch + ' confirms when it arrives.' : 'Transfer ' + t.number + ' is ' + t.status + '.', data: { number: t.number } };
      } else if (msg.t === 'payExpense') {
        service.payExpense(u, { id: msg.expenseId, method: msg.method, ref: msg.ref, amount: msg.amount });
        r = { ok: true, kind: 'expense', text: 'Paid and recorded.' };
      } else if (msg.t === 'declineExpense') {
        service.declineExpense(u, { id: msg.expenseId, reason: msg.reason || 'Declined on Liquid HQ phone' });
        r = { ok: true, kind: 'expense', text: 'Declined.' };
      }
    } catch (e) { r = { ok: false, kind: msg.t, text: words(e) }; }
    remember(id, r);
    await sendResult(id, r);
    poke();
  }
  function cleanLines(lines) {
    return (Array.isArray(lines) ? lines : []).slice(0, 300).map(l => ({ code: String(l.code || ''), qty: l.qty, pack: l.pack || undefined, discount: l.discount || undefined }));
  }
  function saleInput(msg, extra) {
    const x = { branchId: msg.branchId, lines: cleanLines(msg.lines), customerId: msg.customerId || undefined, customer: msg.customer || undefined,
      payment: msg.payment || 'cash', paymentRef: msg.paymentRef || undefined, quoteId: msg.quoteId || undefined };
    if (msg.quoteId && !x.lines.length) {
      const q = service.getQuote(msg.quoteId);
      x.lines = q.lines.map(l => ({ code: l.product_code, qty: l.pack_name ? l.pack_qty : l.qty, pack: l.pack_name || undefined }));
      if (!x.customerId && q.customer_id) x.customerId = q.customer_id;
      if (!x.customerId && !x.customer) x.customer = q.customer;
    }
    return Object.assign(x, extra || {});
  }
  function saleData(sale) {
    return { number: sale.number, branch: sale.branch, totalCents: sale.total_cents, payment: sale.payment, at: sale.at,
      lines: sale.lines.map(l => ({ name: l.name, qty: l.pack_name ? l.pack_qty : l.qty, pack: l.pack_name || null, totalCents: l.total_cents })) };
  }
  /* Selling with an M-Pesa prompt: the exact total is worked out here, the prompt goes to the customer's
   * phone, and the sale is recorded only when M-Pesa says it is paid (the payment is used once, for exactly
   * this total). Each step is reported to the phone as it happens. */
  async function mpesaSale(id, msg, u, via) {
    const mp = o.mpesa;
    let q, input;
    try {
      if (!mp || !mp.publicConfig().configured) throw userError('M-Pesa prompts are not set up on this computer (Settings, Payments).');
      input = saleInput(msg, { payment: 'mpesa' });
      q = service.quote(input.lines, { customerId: input.customerId, quoteId: input.quoteId });
      // Check stock now, so the customer is never asked to pay for goods the branch does not have.
      const need = {};
      q.lines.forEach(l => { need[l.code] = (need[l.code] || 0) + l.qty; });
      Object.keys(need).forEach(code => {
        const have = service.onHand(code, input.branchId);
        if (have + 1e-9 < need[code]) throw userError('Only ' + have + ' of ' + q.lines.find(l => l.code === code).name + ' at that branch.');
      });
      if (!service.ownsBranch(input.branchId)) throw userError('This computer does not sell for that branch.');
    } catch (e) { const r = { ok: false, kind: 'sale', text: words(e) }; remember(id, r); return sendResult(id, r); }
    working[id] = true;
    let sent;
    try { sent = await mp.push({ phone: msg.mpesaPhone, amountCents: q.totalCents, accountRef: msg.accountRef }); }
    catch (e) { delete working[id]; const r = { ok: false, kind: 'sale', text: words(e) }; remember(id, r); return sendResult(id, r); }
    remember(id, null); delete working[id];
    sendResult(id, { ok: true, kind: 'sale', stage: 'waiting', text: 'Prompt sent for ' + require('./money').format(q.totalCents, currency()) + '. Waiting for the customer to enter their M-Pesa PIN.' });
    const until = Date.now() + (o.mpesaWaitMs || 150000);
    const step = o.mpesaStepMs || 4000;
    const finish = r => { remember(id, r); sendResult(id, r); poke(); };
    const check = async () => {
      let s;
      try { s = await mp.check(sent.checkoutId); } catch (e) { s = { status: 'pending' }; }
      if (s.status === 'paid') {
        try {
          const sale = service.completeSale(u, Object.assign({}, input, { payment: 'mpesa', mpesaCheckoutId: sent.checkoutId }), { hq: via });
          return finish({ ok: true, kind: 'sale', text: 'Paid. Sold: ' + sale.number + ' at ' + sale.branch, data: saleData(sale) });
        } catch (e) {
          return finish({ ok: false, kind: 'sale', text: 'The customer paid, but the sale could not be recorded: ' + words(e) + ' The payment waits on the computer, under unused M-Pesa payments, for a sale of the same amount.' });
        }
      }
      if (s.status === 'failed') return finish({ ok: false, kind: 'sale', text: 'Not paid: ' + (s.message || 'the customer did not pay.') });
      if (Date.now() > until) return finish({ ok: false, kind: 'sale', text: 'No answer from M-Pesa yet. If the customer pays later, the payment waits on the computer under unused M-Pesa payments.' });
      timers.set(check, step);
    };
    timers.set(check, step);
  }

  /* ---------- the live socket ---------- */
  function connect() {
    if (!conf || sock || !WS || stopped) return;
    let s;
    try { s = new WS(conf.relay.replace(/^http/, 'ws') + '/api/c/' + conf.company + '/ws?as=computer'); }
    catch (e) { return later(); }
    sock = s;
    s.onopen = () => { try { s.send(JSON.stringify({ t: 'hi', token: conf.computerToken, device: conf.device })); } catch (e) { /* closed */ } };
    s.onmessage = ev => { onSocket(s, typeof ev.data === 'string' ? ev.data : String(ev.data)); };
    s.onerror = () => { /* onclose follows */ };
    s.onclose = () => {
      if (sock !== s) return;
      sock = null; live = false;
      if (pingT) { clearInterval(pingT); pingT = null; }
      later();
    };
  }
  function later() {
    if (stopped || reconnectT || !conf) return;
    reconnectT = timers.set(() => { reconnectT = null; connect(); }, backoff);
    backoff = Math.min(backoff * 2, 5 * 60 * 1000);
  }
  function disconnect() {
    if (reconnectT) { timers.clear(reconnectT); reconnectT = null; }
    if (pingT) { clearInterval(pingT); pingT = null; }
    const s = sock; sock = null; live = false;
    if (s) try { s.close(); } catch (e) { /* closed */ }
  }
  function setSubs(list) {
    subs = (list || []).map(sb => { let prefs = null; try { prefs = unseal(key(), aadPrefs(conf.company), sb.prefs); } catch (e) { prefs = null; } return prefs ? { id: sb.id, prefs } : null; }).filter(Boolean);
  }
  async function onSocket(s, text) {
    if (text === 'pong' || !conf) return;
    let x; try { x = JSON.parse(text); } catch (e) { return; }
    if (x.t === 'hi') {
      live = true; backoff = 1000; setSubs(x.subs);
      if (!pingT) { pingT = setInterval(() => { try { s.send('ping'); } catch (e) { /* closed */ } }, PING_MS); if (pingT.unref) pingT.unref(); }
      lastHash = null; // the relay may have restarted: send a fresh update
      poke();
    } else if (x.t === 'subs') setSubs(x.subs);
    else if (x.t === 'rpc' && app) { app.onRpc(x).catch(() => { /* the phone asks again */ }); }
    else if (x.t === 'msgs') {
      let u; try { u = owner(); } catch (e) { st.lastError = e.message; return; }
      for (const m of x.messages || []) await onMessage(m, u);
    } else if (x.t === 'error') {
      st.lastError = x.code === 401 ? 'Liquid HQ does not know this computer any more. Leave HQ and join again.' : (x.error || 'Liquid HQ error');
      if (x.code === 401) { stopped = true; disconnect(); }
    }
  }

  function startLoop() {
    stopped = false;
    if (!timer) { timer = setInterval(() => { tick().catch(() => {}); if (!sock) connect(); }, o.tickMs || TICK_MS); if (timer.unref) timer.unref(); }
    if (conf) { tick().catch(() => {}); connect(); }
  }
  function stopLoop() { stopped = true; if (timer) clearInterval(timer); timer = null; if (soonT) timers.clear(soonT); soonT = null; disconnect(); }
  return { status, create, join, computerCode, phoneLink, renewPhone, leave, staffLink, staffOff, staffList, tick, poke, startLoop, stopLoop, _subs: () => subs };
}

module.exports = { createHq, seal, unseal, aadSnap, aadMsg, aadCat, aadFeed, aadAlert, aadPrefs, cleanRelay, buildUpdate, b64u, unb64u, sha256 };
