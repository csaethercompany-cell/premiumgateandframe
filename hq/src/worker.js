/* Liquid HQ relay (Cloudflare Worker + one Durable Object per company).
 *
 * It only stores and hands on sealed text. Each shop computer seals what it sends with the company's key
 * (AES-256-GCM); the HQ phone app opens it. Neither the key nor anything readable ever reaches this relay.
 * Two tokens per company, kept here only as SHA-256 hashes:
 *   computer token: send this computer's update and activity, read and clear messages addressed to it
 *   phone token:    read every update and the activity feed, leave a message (an order) for one computer
 * and one staff token per employee phone (made by a computer, kept as a hash too): that phone can only ask the
 * computer that made it questions over the live socket (it runs Liquid's till as that one person). It never
 * gets an update, the activity feed, the price list or alerts, and it has its own key, not the company's.
 * A company can only be registered with the relay's setup key (secret HQ_SETUP_KEY).
 *
 * Live: computers and phones keep one WebSocket open to their company. A sale on a till reaches every open
 * phone in well under a second; an order from a phone reaches the shop computer the same way. The sockets
 * hibernate between messages (keep-alive pings are answered without waking anything), so the free plan holds.
 *
 * Push notifications (iPhone home-screen app from iOS 16.4, Android): the computer decides which phones get
 * an alert (each phone's choices are sealed, only computers read them) and hands the relay sealed text.
 * The relay wraps that sealed text in standard Web Push encryption (RFC 8291) for the phone's push service,
 * signs with this company's own VAPID key (RFC 8292) and sends it. Apple and Google see only ciphertext. */
import { DurableObject } from 'cloudflare:workers';
import { encryptPush, newVapid, vapidHeader } from './push.js';

const HEX32 = /^[a-f0-9]{32}$/, HEX64 = /^[a-f0-9]{64}$/, DEVICE = /^[a-f0-9]{16,32}$/, SUBID = /^[a-f0-9]{24}$/;
const MAX_SNAP = 1500000, MAX_WS = 1000000, MAX_MSG = 20000, MAX_DEVICES = 50, MAX_INBOX = 500, INBOX_DAYS = 30;
const MAX_STAFF = 200;
const MAX_FEED = 3000, FEED_DAYS = 8, MAX_SUBS = 40, MAX_SOCKETS = 200, MAX_PUSH = 3000;
// Push services the relay will post to. Nothing else, so a phone token cannot make the relay call other sites.
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|web\.push\.apple\.com|[a-z0-9-]+\.push\.apple\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)$/;
const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

function json(status, value) { return new Response(JSON.stringify(value), { status, headers: HEADERS }); }
const te = new TextEncoder();
function hex(buf) { return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join(''); }
async function sha256(text) { return hex(await crypto.subtle.digest('SHA-256', te.encode(String(text)))); }
function sameHex(a, b) { // constant time for equal lengths
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0; for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
async function bodyText(req, max) {
  const len = +(req.headers.get('content-length') || 0);
  if (len > max) return null;
  const t = await req.text();
  return t.length > max ? null : t;
}
const randomHex = n => hex(crypto.getRandomValues(new Uint8Array(n)));

/* The store apps. Google Play's app opens this relay's own pages and proves it belongs here through
 * /.well-known/assetlinks.json (package name and signing key fingerprints, from wrangler.toml [vars]).
 * The App Store app carries the pages inside it and calls the API from capacitor://localhost, so the API
 * answers that one origin (CORS). Tokens still go in the Authorization header; nothing else changes. */
const APP_ORIGINS = new Set(['capacitor://localhost']);
function wellKnown(path, env) {
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' };
  if (path === '/.well-known/assetlinks.json') {
    const certs = String(env.ANDROID_CERTS || '').split(/[\s,]+/).filter(c => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(c)).map(c => c.toUpperCase());
    if (!env.ANDROID_PACKAGE || !certs.length) return new Response('[]', { status: 404, headers: h });
    return new Response(JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: env.ANDROID_PACKAGE, sha256_cert_fingerprints: certs } }]), { headers: h });
  }
  if (path === '/.well-known/apple-app-site-association') {
    if (!/^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(env.APPLE_APP_ID || '')) return new Response('{}', { status: 404, headers: h });
    return new Response(JSON.stringify({ applinks: { details: [{ appIDs: [env.APPLE_APP_ID], components: [{ '/': '/', '#': 'p=*' }] }] } }), { headers: h });
  }
  return null;
}
function withCors(res, origin) {
  if (!APP_ORIGINS.has(origin) || res.status === 101) return res;
  const r = new Response(res.body, res);
  r.headers.set('Access-Control-Allow-Origin', origin);
  r.headers.set('Vary', 'Origin');
  return r;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/.well-known/')) { const r = wellKnown(url.pathname, env); if (r) return r; }
    // Liquid's own screens live on the phone (sw.js); a phone without them yet is sent to Liquid HQ's page, which fetches them.
    if (url.pathname.startsWith('/app/')) return new Response(null, { status: 302, headers: { Location: '/', 'Cache-Control': 'no-store' } });
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
    const origin = req.headers.get('origin') || '';
    if (req.method === 'OPTIONS') {
      if (!APP_ORIGINS.has(origin)) return new Response(null, { status: 403 });
      return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } });
    }
    return withCors(await api(req, env, url), origin);
  }
};

async function api(req, env, url) {
  if (url.pathname === '/api/ping') return json(200, { ok: true, liquidHq: 2 });
  if (url.pathname === '/api/register' && req.method === 'POST') {
    const t = await bodyText(req, 2000); let x;
    try { x = JSON.parse(t || ''); } catch (e) { return json(400, { error: 'Bad request.' }); }
    if (!env.HQ_SETUP_KEY) return json(503, { error: 'This relay has no setup key yet.' });
    if (!sameHex(await sha256(x.setupKey || ''), await sha256(env.HQ_SETUP_KEY))) return json(403, { error: 'Wrong setup key.' });
    if (!HEX32.test(x.company || '') || !HEX64.test(x.computerHash || '') || !HEX64.test(x.phoneHash || '')) return json(400, { error: 'Bad request.' });
    const stub = env.COMPANY.get(env.COMPANY.idFromName(x.company));
    return stub.fetch('https://do/register', { method: 'POST', body: JSON.stringify({ computerHash: x.computerHash, phoneHash: x.phoneHash }) });
  }
  const m = /^\/api\/c\/([a-f0-9]{32})(\/.*)$/.exec(url.pathname);
  if (!m) return json(404, { error: 'Not found.' });
  const stub = env.COMPANY.get(env.COMPANY.idFromName(m[1]));
  // The live socket signs in with its first message (a browser cannot send headers on a WebSocket).
  if (m[2] === '/ws') {
    if ((req.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return json(426, { error: 'Expected a WebSocket.' });
    return stub.fetch(new Request('https://do/ws' + url.search, { headers: { upgrade: 'websocket', 'x-origin': url.origin } }));
  }
  const auth = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.get('authorization') || '');
  if (!auth) return json(401, { error: 'Not signed in.' });
  let body = null;
  if (!['GET', 'HEAD', 'DELETE'].includes(req.method)) { body = await bodyText(req, MAX_SNAP); if (body === null) return json(413, { error: 'Too big.' }); }
  return stub.fetch(new Request('https://do' + m[2] + url.search, { method: req.method, body, headers: { 'x-token-hash': await sha256(auth[1]), 'x-origin': url.origin } }));
}

export class Company extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snaps(device TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cats(device TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS feed(seq INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS subs(id TEXT PRIMARY KEY, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL, prefs TEXT NOT NULL, at INTEGER NOT NULL, fails INTEGER NOT NULL DEFAULT 0);`);
    // Keep-alive pings never wake the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  meta(k) { const r = this.sql.exec('SELECT v FROM meta WHERE k=?', k).toArray()[0]; return r ? r.v : null; }
  setMeta(k, v) { this.sql.exec('INSERT INTO meta(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v); }
  role(hash) {
    if (sameHex(hash, this.meta('computer') || '')) return 'computer';
    if (sameHex(hash, this.meta('phone') || '')) return 'phone';
    return null;
  }
  /* Employee phones: { staffId: { h: token hash, d: the computer that made it } }. */
  staffMap() { try { return JSON.parse(this.meta('staff') || '{}') || {}; } catch (e) { return {}; } }
  staffOf(hash) { const m = this.staffMap(); for (const id of Object.keys(m)) if (sameHex(hash, m[id].h)) return { id, device: m[id].d }; return null; }
  dropStaffSockets(id) { this.ctx.getWebSockets('phone').forEach(ws => { const a = ws.deserializeAttachment() || {}; if (a.staff === id) { this.send(ws, { t: 'error', code: 401, error: 'This phone was switched off.' }); try { ws.close(4001, 'Switched off'); } catch (e) { /* closed */ } } }); }

  /* ---------- sockets ---------- */
  sockets(role) { return this.ctx.getWebSockets(role).filter(ws => { const a = ws.deserializeAttachment(); return a && a.ok; }); }
  send(ws, value) { try { ws.send(typeof value === 'string' ? value : JSON.stringify(value)); } catch (e) { /* closed */ } }
  // A phone running the whole of Liquid (lite) only needs to know which computers are online; the rest is for HQ's own screens.
  toPhones(value) { const t = JSON.stringify(value), any = value.t === 'online' || value.t === 'gone'; this.sockets('phone').forEach(ws => { if (any || !ws.deserializeAttachment().lite) this.send(ws, t); }); }
  toPhone(cid, text) { let n = 0; this.sockets('phone').forEach(ws => { if (ws.deserializeAttachment().cid === cid) { this.send(ws, text); n++; } }); return n; }
  toComputer(device, value) { const t = JSON.stringify(value); let n = 0; this.sockets('computer').forEach(ws => { if (ws.deserializeAttachment().device === device) { this.send(ws, t); n++; } }); return n; }
  online(except) { return [...new Set(this.sockets('computer').filter(ws => ws !== except).map(ws => ws.deserializeAttachment().device))]; }
  subsForComputers() { return this.sql.exec('SELECT id, prefs FROM subs ORDER BY at').toArray(); }

  /* ---------- shared steps (sockets and plain requests) ---------- */
  storeSnap(device, body, now) {
    const known = this.sql.exec('SELECT 1 FROM snaps WHERE device=?', device).toArray().length;
    if (!known && this.sql.exec('SELECT COUNT(*) AS n FROM snaps').one().n >= MAX_DEVICES) return 'Too many computers.';
    this.sql.exec('INSERT INTO snaps(device, at, body) VALUES (?, ?, ?) ON CONFLICT(device) DO UPDATE SET at=excluded.at, body=excluded.body', device, now, body);
    this.toPhones({ t: 'snap', device, at: now, body });
    return null;
  }
  storeCat(device, body, now) {
    this.sql.exec('INSERT INTO cats(device, at, body) VALUES (?, ?, ?) ON CONFLICT(device) DO UPDATE SET at=excluded.at, body=excluded.body', device, now, body);
    this.toPhones({ t: 'cat', device, at: now, body });
  }
  queueMessage(device, body, now) {
    this.sql.exec('DELETE FROM inbox WHERE at < ?', now - INBOX_DAYS * 86400000);
    if (this.sql.exec('SELECT COUNT(*) AS n FROM inbox').one().n >= MAX_INBOX) return { error: 'Too many waiting messages.' };
    const id = this.sql.exec('INSERT INTO inbox(device, at, body) VALUES (?, ?, ?) RETURNING id', device, now, body).one().id;
    const live = this.toComputer(device, { t: 'msgs', messages: [{ id, at: now, body }] });
    return { id, live: live > 0 };
  }
  async addFeed(device, items, now) {
    const out = [], pushes = [];
    for (const it of items.slice(0, 200)) {
      if (!it || typeof it.body !== 'string' || it.body.length > MAX_MSG || !['ev', 'res'].includes(it.kind)) continue;
      const seq = this.sql.exec('INSERT INTO feed(device, at, kind, body) VALUES (?, ?, ?, ?) RETURNING seq', device, now, it.kind, it.body).one().seq;
      out.push({ seq, device, at: now, kind: it.kind, body: it.body });
      if (Array.isArray(it.push) && it.push.length && typeof it.alert === 'string') pushes.push({ seq, ids: it.push.filter(x => SUBID.test(x)).slice(0, MAX_SUBS), alert: it.alert });
    }
    if (!out.length) return;
    this.toPhones({ t: 'feed', items: out });
    const cut = this.sql.exec('SELECT seq FROM feed ORDER BY seq DESC LIMIT 1 OFFSET ?', MAX_FEED).toArray()[0];
    this.sql.exec('DELETE FROM feed WHERE at < ?' + (cut ? ' OR seq <= ' + Number(cut.seq) : ''), now - FEED_DAYS * 86400000);
    if (pushes.length) await this.push(pushes, device);
  }
  async vapid() {
    let v = this.meta('vapid');
    if (!v) { v = JSON.stringify(await newVapid()); this.setMeta('vapid', v); }
    return JSON.parse(v);
  }
  async push(list, device) {
    const vapid = await this.vapid();
    const subject = 'https://' + (this.meta('host') || 'liquid-hq.workers.dev');
    const jobs = [];
    for (const p of list) {
      for (const id of p.ids) {
        const s = this.sql.exec('SELECT * FROM subs WHERE id=?', id).toArray()[0];
        if (!s) continue;
        // The alert is sealed with the company key; only the phone's own app can open it.
        const payload = p.alert.length <= MAX_PUSH ? JSON.stringify({ s: p.seq, d: device, a: p.alert }) : JSON.stringify({ s: p.seq, d: device });
        jobs.push((async () => {
          try {
            const r = await fetch(s.endpoint, { method: 'POST', body: await encryptPush(payload, s.p256dh, s.auth),
              headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high', Authorization: await vapidHeader(vapid, s.endpoint, subject) } });
            if (r.status === 404 || r.status === 410) this.sql.exec('DELETE FROM subs WHERE id=?', id); // the phone turned alerts off or removed the app
            else if (!r.ok) this.sql.exec('UPDATE subs SET fails=fails+1 WHERE id=?', id);
            else this.sql.exec('UPDATE subs SET fails=0 WHERE id=?', id);
          } catch (e) { this.sql.exec('UPDATE subs SET fails=fails+1 WHERE id=?', id); }
        })());
      }
    }
    await Promise.allSettled(jobs);
    this.sql.exec('DELETE FROM subs WHERE fails >= 20');
  }
  saveSub(x, now) {
    const sub = x && x.sub, keys = sub && sub.keys;
    let host = '';
    try { const u = new URL(sub.endpoint); host = u.protocol === 'https:' ? u.hostname : ''; } catch (e) { host = ''; }
    if (!PUSH_HOSTS.test(host) || !keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' || keys.p256dh.length > 120 || keys.auth.length > 40) return { error: 'This phone\'s alert address is not one Liquid HQ can use.' };
    if (typeof x.prefs !== 'string' || x.prefs.length > 4000) return { error: 'Bad request.' };
    const old = this.sql.exec('SELECT id FROM subs WHERE endpoint=? OR id=?', sub.endpoint, SUBID.test(x.id || '') ? x.id : '').toArray()[0];
    const id = old ? old.id : randomHex(12);
    if (!old && this.sql.exec('SELECT COUNT(*) AS n FROM subs').one().n >= MAX_SUBS) return { error: 'Too many phones have alerts on. Turn alerts off on a phone you no longer use.' };
    this.sql.exec('INSERT INTO subs(id, endpoint, p256dh, auth, prefs, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET endpoint=excluded.endpoint, p256dh=excluded.p256dh, auth=excluded.auth, prefs=excluded.prefs, at=excluded.at, fails=0',
      id, sub.endpoint, keys.p256dh, keys.auth, x.prefs, now);
    this.sockets('computer').forEach(ws => this.send(ws, { t: 'subs', subs: this.subsForComputers() }));
    return { id };
  }

  /* ---------- WebSocket ---------- */
  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > MAX_WS) { ws.close(1009, 'Too big'); return; }
    let x; try { x = JSON.parse(raw); } catch (e) { return; }
    const a = ws.deserializeAttachment() || {};
    const now = Date.now();
    if (!a.ok) {
      if (!x || x.t !== 'hi' || typeof x.token !== 'string' || x.token.length > 100) { ws.close(4001, 'Not signed in'); return; }
      const th = await sha256(x.token);
      let role = this.role(th);
      const want = a.tag === 'computer' ? 'computer' : 'phone'; // the tag chosen when the socket opened
      const staff = !role && want === 'phone' ? this.staffOf(th) : null;
      if (staff) role = 'staff';
      if ((role !== want && role !== 'staff') || (role === 'computer' && !DEVICE.test(x.device || ''))) { this.send(ws, { t: 'error', code: 401, error: 'Not signed in.' }); ws.close(4001, 'Not signed in'); return; }
      // Each phone socket gets its own id, so a computer's answer to it goes to that phone only.
      const cid = role !== 'computer' ? hex(crypto.getRandomValues(new Uint8Array(12))) : null;
      // An employee phone is always lite: it only hears which computers are online.
      ws.serializeAttachment({ ok: true, role, device: role === 'computer' ? x.device : staff ? staff.device : null, staff: staff ? staff.id : null, tag: a.tag, cid, lite: role === 'staff' || (role === 'phone' && x.lite === true) });
      if (role === 'computer') {
        this.send(ws, { t: 'hi', now, subs: this.subsForComputers() });
        const msgs = this.sql.exec('SELECT id, at, body FROM inbox WHERE device=? ORDER BY id LIMIT 100', x.device).toArray();
        if (msgs.length) this.send(ws, { t: 'msgs', messages: msgs });
        this.toPhones({ t: 'online', devices: this.online() });
      } else if (role === 'staff' || x.lite === true) {
        this.send(ws, { t: 'hi', now, online: this.online(), lite: true });
      } else {
        const since = Math.max(0, parseInt(x.since, 10) || 0);
        const feed = this.sql.exec('SELECT seq, device, at, kind, body FROM feed WHERE seq > ? ORDER BY seq DESC LIMIT 300', since).toArray().reverse();
        this.send(ws, { t: 'hi', now, vapid: (await this.vapid()).pub, online: this.online(),
          snaps: this.sql.exec('SELECT device, at, body FROM snaps ORDER BY device').toArray(),
          cats: x.cats === false ? [] : this.sql.exec('SELECT device, at, body FROM cats ORDER BY device').toArray().filter(c => !(x.catAt && x.catAt[c.device] === c.at)),
          feed, feedTop: (this.sql.exec('SELECT MAX(seq) AS s FROM feed').one().s || 0) });
      }
      return;
    }
    if (a.role === 'computer') {
      if (x.t === 'snap' && typeof x.body === 'string') { const err = this.storeSnap(a.device, x.body, now); if (err) this.send(ws, { t: 'error', error: err }); }
      else if (x.t === 'cat' && typeof x.body === 'string') this.storeCat(a.device, x.body, now);
      else if (x.t === 'feed' && Array.isArray(x.items)) await this.addFeed(a.device, x.items, now);
      else if (x.t === 'ack' && Number.isInteger(x.id)) this.sql.exec('DELETE FROM inbox WHERE device=? AND id=?', a.device, x.id);
      // An answer for one phone running the whole of Liquid: handed on as it is, never kept.
      else if (x.t === 'rpcr' && typeof x.to === 'string' && typeof x.body === 'string') this.toPhone(x.to, raw);
      return;
    }
    // An employee phone: questions for the one computer that made its link, nothing else.
    if (a.role === 'staff') {
      if (x.t === 'rpc' && typeof x.id === 'string' && x.id.length <= 40 && typeof x.body === 'string') {
        if (!this.staffMap()[a.staff] || !this.toComputer(a.device, { t: 'rpc', from: a.cid, staff: a.staff, id: x.id, body: x.body })) this.send(ws, { t: 'rpcr', id: x.id, error: 'offline' });
      }
      return;
    }
    // A phone
    if (x.t === 'cmd' && DEVICE.test(x.device || '') && typeof x.body === 'string' && x.body.length <= MAX_MSG) {
      const r = this.queueMessage(x.device, x.body, now);
      this.send(ws, { t: 'queued', ref: String(x.ref || '').slice(0, 40), id: r.id || null, live: !!r.live, error: r.error || null });
    } else if (x.t === 'rpc' && DEVICE.test(x.device || '') && typeof x.id === 'string' && x.id.length <= 40 && typeof x.body === 'string') {
      // A question from the whole of Liquid on a phone, for one computer: handed on at once, never kept.
      // If that computer is not online, the phone is told straight away.
      if (!a.cid || !this.toComputer(x.device, { t: 'rpc', from: a.cid, id: x.id, body: x.body })) this.send(ws, { t: 'rpcr', id: x.id, error: 'offline' });
    } else if (x.t === 'sub') {
      const r = this.saveSub(x, now);
      this.send(ws, Object.assign({ t: 'sub', ref: String(x.ref || '').slice(0, 40) }, r));
    } else if (x.t === 'unsub' && SUBID.test(x.id || '')) {
      this.sql.exec('DELETE FROM subs WHERE id=?', x.id);
      this.sockets('computer').forEach(c => this.send(c, { t: 'subs', subs: this.subsForComputers() }));
      this.send(ws, { t: 'unsub', id: x.id });
    } else if (x.t === 'more' && Number.isInteger(x.before)) {
      // Older activity, a page at a time.
      this.send(ws, { t: 'older', items: this.sql.exec('SELECT seq, device, at, kind, body FROM feed WHERE seq < ? ORDER BY seq DESC LIMIT 200', x.before).toArray().reverse() });
    }
  }
  async webSocketClose(ws) {
    const a = ws.deserializeAttachment() || {};
    try { ws.close(); } catch (e) { /* already closed */ }
    if (a.role === 'computer') this.toPhones({ t: 'online', devices: this.online(ws) });
  }
  async webSocketError(ws) { await this.webSocketClose(ws); }

  async fetch(req) {
    const url = new URL(req.url), p = url.pathname, now = Date.now();
    const origin = req.headers.get('x-origin');
    if (origin && /^https:\/\//.test(origin) && this.meta('host') !== new URL(origin).host) this.setMeta('host', new URL(origin).host);
    if (p === '/register') {
      const x = JSON.parse(await req.text());
      if (this.meta('computer')) return json(409, { error: 'This company is already on the relay.' });
      this.setMeta('computer', x.computerHash); this.setMeta('phone', x.phoneHash); this.setMeta('created', String(now));
      return json(200, { ok: true });
    }
    if (p === '/ws') {
      if (!this.meta('computer')) return json(404, { error: 'Unknown company.' });
      if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return json(429, { error: 'Too many open connections.' });
      const pair = new WebSocketPair();
      // The socket says what it is when it opens (?as=computer); its first message must prove it with that role's token.
      const role = url.searchParams.get('as') === 'computer' ? 'computer' : 'phone';
      this.ctx.acceptWebSocket(pair[1], [role]);
      pair[1].serializeAttachment({ ok: false, tag: role });
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    const who = this.role(req.headers.get('x-token-hash') || '');
    if (!who) return json(401, { error: 'Not signed in.' });
    let m;
    // A computer sends its whole latest update; only the newest is kept.
    if ((m = /^\/snap\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'PUT') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      const body = await bodyText(req, MAX_SNAP);
      if (!body) return json(413, { error: 'Too big.' });
      const err = this.storeSnap(m[1], body, now);
      return err ? json(409, { error: err }) : json(200, { ok: true, at: now });
    }
    if ((m = /^\/cat\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'PUT') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      const body = await bodyText(req, MAX_SNAP);
      if (!body) return json(413, { error: 'Too big.' });
      this.storeCat(m[1], body, now);
      return json(200, { ok: true, at: now });
    }
    if ((m = /^\/feed\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'POST') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      let x; try { x = JSON.parse((await bodyText(req, MAX_SNAP)) || ''); } catch (e) { return json(400, { error: 'Bad request.' }); }
      await this.addFeed(m[1], (x && x.items) || [], now);
      return json(200, { ok: true });
    }
    if (p === '/subs' && req.method === 'GET') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      return json(200, { subs: this.subsForComputers() });
    }
    if (p === '/snaps' && req.method === 'GET') {
      if (who !== 'phone') return json(403, { error: 'Not allowed.' });
      return json(200, { now, snaps: this.sql.exec('SELECT device, at, body FROM snaps ORDER BY device').toArray() });
    }
    // A phone without a live socket (or an older phone app) reads the same things here.
    if (p === '/live' && req.method === 'GET') {
      if (who !== 'phone') return json(403, { error: 'Not allowed.' });
      const since = Math.max(0, parseInt(url.searchParams.get('since'), 10) || 0);
      return json(200, { now, online: this.online(), snaps: this.sql.exec('SELECT device, at, body FROM snaps ORDER BY device').toArray(),
        cats: this.sql.exec('SELECT device, at, body FROM cats ORDER BY device').toArray(),
        feed: this.sql.exec('SELECT seq, device, at, kind, body FROM feed WHERE seq > ? ORDER BY seq DESC LIMIT 300', since).toArray().reverse() });
    }
    // The phone leaves a message (an approval or an order) for one computer.
    if ((m = /^\/inbox\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'POST') {
      if (who !== 'phone') return json(403, { error: 'Not allowed.' });
      const body = await bodyText(req, MAX_MSG);
      if (!body) return json(413, { error: 'Too big.' });
      const r = this.queueMessage(m[1], body, now);
      return r.error ? json(409, r) : json(200, { ok: true, id: r.id, live: r.live });
    }
    if ((m = /^\/inbox\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'GET') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      return json(200, { messages: this.sql.exec('SELECT id, at, body FROM inbox WHERE device=? ORDER BY id LIMIT 100', m[1]).toArray() });
    }
    if ((m = /^\/inbox\/([a-f0-9]{16,32})\/(\d+)$/.exec(p)) && req.method === 'DELETE') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      this.sql.exec('DELETE FROM inbox WHERE device=? AND id=?', m[1], +m[2]);
      return json(200, { ok: true });
    }
    // A lost phone: any linked computer can replace the phone token, which shuts the old link out.
    if (p === '/phone-token' && req.method === 'POST') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      const x = JSON.parse((await bodyText(req, 500)) || '{}');
      if (!HEX64.test(x.phoneHash || '')) return json(400, { error: 'Bad request.' });
      this.setMeta('phone', x.phoneHash);
      // Open phone sockets and every phone's alerts end with the old link.
      this.sockets('phone').forEach(ws => { this.send(ws, { t: 'error', code: 401, error: 'Not signed in.' }); try { ws.close(4001, 'Replaced'); } catch (e) { /* closed */ } });
      this.sql.exec('DELETE FROM subs');
      this.sockets('computer').forEach(ws => this.send(ws, { t: 'subs', subs: [] }));
      return json(200, { ok: true });
    }
    // An employee phone's link, made or switched off by the computer it will talk to.
    if ((m = /^\/staff\/([a-f0-9]{16})$/.exec(p)) && (req.method === 'PUT' || req.method === 'DELETE')) {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      const map = this.staffMap();
      if (req.method === 'PUT') {
        let x; try { x = JSON.parse((await bodyText(req, 500)) || '{}'); } catch (e) { return json(400, { error: 'Bad request.' }); }
        if (!HEX64.test(x.hash || '') || !DEVICE.test(x.device || '')) return json(400, { error: 'Bad request.' });
        if (!map[m[1]] && Object.keys(map).length >= MAX_STAFF) return json(409, { error: 'Too many employee phones. Switch off phones that are no longer used.' });
        if (map[m[1]]) this.dropStaffSockets(m[1]);
        map[m[1]] = { h: x.hash, d: x.device };
      } else { delete map[m[1]]; this.dropStaffSockets(m[1]); }
      this.setMeta('staff', JSON.stringify(map));
      return json(200, { ok: true });
    }
    // A computer leaving HQ removes its own update.
    if ((m = /^\/snap\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'DELETE') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      this.sql.exec('DELETE FROM snaps WHERE device=?', m[1]); this.sql.exec('DELETE FROM cats WHERE device=?', m[1]); this.sql.exec('DELETE FROM inbox WHERE device=?', m[1]);
      this.toPhones({ t: 'gone', device: m[1] });
      return json(200, { ok: true });
    }
    return json(404, { error: 'Not found.' });
  }
}
