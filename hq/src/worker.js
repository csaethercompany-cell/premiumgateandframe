/* Liquid HQ relay (Cloudflare Worker + one Durable Object per company).
 *
 * It only stores and hands back sealed text. Each shop computer seals its update with the company's key
 * (AES-256-GCM) before sending; the HQ phone app opens it. Neither the key nor anything readable ever
 * reaches this relay. Two tokens per company, kept here only as SHA-256 hashes:
 *   computer token: send this computer's update, read and clear messages addressed to it
 *   phone token:    read every update, leave a message (an approval) for one computer
 * A company can only be registered with the relay's setup key (secret HQ_SETUP_KEY). */
import { DurableObject } from 'cloudflare:workers';

const HEX32 = /^[a-f0-9]{32}$/, HEX64 = /^[a-f0-9]{64}$/, DEVICE = /^[a-f0-9]{16,32}$/;
const MAX_SNAP = 1500000, MAX_MSG = 20000, MAX_DEVICES = 50, MAX_INBOX = 500, INBOX_DAYS = 30;
const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

function json(status, value) { return new Response(JSON.stringify(value), { status, headers: HEADERS }); }
async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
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

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS ? env.ASSETS.fetch(req) : new Response('Not found', { status: 404 });
    if (url.pathname === '/api/ping') return json(200, { ok: true, liquidHq: 1 });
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
    const auth = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.get('authorization') || '');
    if (!auth) return json(401, { error: 'Not signed in.' });
    const stub = env.COMPANY.get(env.COMPANY.idFromName(m[1]));
    let body = null;
    if (!['GET', 'HEAD', 'DELETE'].includes(req.method)) { body = await bodyText(req, MAX_SNAP); if (body === null) return json(413, { error: 'Too big.' }); }
    return stub.fetch(new Request('https://do' + m[2], { method: req.method, body, headers: { 'x-token-hash': await sha256(auth[1]) } }));
  }
};

export class Company extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snaps(device TEXT PRIMARY KEY, at INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS inbox(id INTEGER PRIMARY KEY AUTOINCREMENT, device TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL);`);
  }
  meta(k) { const r = this.sql.exec('SELECT v FROM meta WHERE k=?', k).toArray()[0]; return r ? r.v : null; }
  setMeta(k, v) { this.sql.exec('INSERT INTO meta(k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, v); }
  role(hash) {
    if (sameHex(hash, this.meta('computer') || '')) return 'computer';
    if (sameHex(hash, this.meta('phone') || '')) return 'phone';
    return null;
  }
  async fetch(req) {
    const url = new URL(req.url), p = url.pathname, now = Date.now();
    if (p === '/register') {
      const x = JSON.parse(await req.text());
      if (this.meta('computer')) return json(409, { error: 'This company is already on the relay.' });
      this.setMeta('computer', x.computerHash); this.setMeta('phone', x.phoneHash); this.setMeta('created', String(now));
      return json(200, { ok: true });
    }
    const who = this.role(req.headers.get('x-token-hash') || '');
    if (!who) return json(401, { error: 'Not signed in.' });
    let m;
    // A computer sends its whole latest update; only the newest is kept.
    if ((m = /^\/snap\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'PUT') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      const body = await bodyText(req, MAX_SNAP);
      if (!body) return json(413, { error: 'Too big.' });
      const known = this.sql.exec('SELECT 1 FROM snaps WHERE device=?', m[1]).toArray().length;
      if (!known && this.sql.exec('SELECT COUNT(*) AS n FROM snaps').one().n >= MAX_DEVICES) return json(409, { error: 'Too many computers.' });
      this.sql.exec('INSERT INTO snaps(device, at, body) VALUES (?, ?, ?) ON CONFLICT(device) DO UPDATE SET at=excluded.at, body=excluded.body', m[1], now, body);
      return json(200, { ok: true, at: now });
    }
    if (p === '/snaps' && req.method === 'GET') {
      if (who !== 'phone') return json(403, { error: 'Not allowed.' });
      return json(200, { now, snaps: this.sql.exec('SELECT device, at, body FROM snaps ORDER BY device').toArray() });
    }
    // The phone leaves a message (an approval) for one computer, which collects it on its next check.
    if ((m = /^\/inbox\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'POST') {
      if (who !== 'phone') return json(403, { error: 'Not allowed.' });
      const body = await bodyText(req, MAX_MSG);
      if (!body) return json(413, { error: 'Too big.' });
      this.sql.exec('DELETE FROM inbox WHERE at < ?', now - INBOX_DAYS * 86400000);
      if (this.sql.exec('SELECT COUNT(*) AS n FROM inbox').one().n >= MAX_INBOX) return json(409, { error: 'Too many waiting messages.' });
      this.sql.exec('INSERT INTO inbox(device, at, body) VALUES (?, ?, ?)', m[1], now, body);
      return json(200, { ok: true });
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
      return json(200, { ok: true });
    }
    // A computer leaving HQ removes its own update.
    if ((m = /^\/snap\/([a-f0-9]{16,32})$/.exec(p)) && req.method === 'DELETE') {
      if (who !== 'computer') return json(403, { error: 'Not allowed.' });
      this.sql.exec('DELETE FROM snaps WHERE device=?', m[1]); this.sql.exec('DELETE FROM inbox WHERE device=?', m[1]);
      return json(200, { ok: true });
    }
    return json(404, { error: 'Not found.' });
  }
}
