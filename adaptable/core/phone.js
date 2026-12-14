'use strict';
/* Phone access: Liquid on this computer, opened from a phone on the same Wi-Fi.
 *
 * Off until an owner or admin turns it on, and off again whenever Liquid restarts. Turning it on makes a
 * new secret link (shown as a QR code). Only a phone that has that link gets in: it gets its own
 * session cookie and then signs in with a PIN like at the till. Everyone else, and any address outside
 * the shop's own network, gets nothing. Turning it off closes every phone's session at once.
 * The phone talks plain http on the local Wi-Fi only; nothing is opened to the internet. */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json' };
const IDLE_MS = 12 * 3600 * 1000;

/* Addresses of the shop's own network (and this computer). */
function isPrivate(addr) {
  const a = String(addr || '').replace(/^::ffff:/, '');
  if (a === '::1' || a === '127.0.0.1' || /^127\./.test(a)) return true;
  if (/^10\./.test(a) || /^192\.168\./.test(a) || /^169\.254\./.test(a)) return true;
  const m = /^172\.(\d+)\./.exec(a); if (m && +m[1] >= 16 && +m[1] <= 31) return true;
  return /^f[cd][0-9a-f]{2}:/i.test(a) || /^fe80:/i.test(a);
}
/* This computer's address on the shop Wi-Fi, best guess first. */
function lanAddresses() {
  const out = [];
  Object.entries(os.networkInterfaces()).forEach(([name, list]) => (list || []).forEach(i => {
    if (i.family !== 'IPv4' && i.family !== 4) return;
    if (i.internal || !isPrivate(i.address) || /^169\.254\./.test(i.address)) return;
    const virtual = /vEthernet|VirtualBox|VMware|Hyper-V|WSL|docker|vbox|Loopback/i.test(name);
    out.push({ name, address: i.address, rank: (virtual ? 2 : 0) + (/^192\.168\./.test(i.address) ? 0 : 1) });
  }));
  return out.sort((a, b) => a.rank - b.rank).map(x => ({ name: x.name, address: x.address }));
}

function createPhoneAccess(api, opts) {
  const o = opts || {};
  const uiDir = o.uiDir;
  const port = o.port || 8790;
  let server = null, secret = null, startedAt = null;
  const sessions = new Map(); // cookie -> {s: phoneSession, seen, from}

  function cookieOf(req) {
    const m = /(?:^|;\s*)lq_phone=([a-f0-9]{48})/.exec(req.headers.cookie || '');
    return m ? m[1] : null;
  }
  function sessionOf(req) {
    const c = cookieOf(req), x = c && sessions.get(c);
    if (!x) return null;
    if (Date.now() - x.seen > IDLE_MS) { sessions.delete(c); return null; }
    x.seen = Date.now();
    return x;
  }
  function page(res, code, title, text) {
    res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Liquid</title><body style="font-family:-apple-system,system-ui,sans-serif;padding:32px 22px;color:#17181c;background:#f4f4f5">' +
      '<h2 style="margin:0 0 10px">' + title + '</h2><p style="font-size:17px;line-height:1.45;color:#4a4c52">' + text + '</p></body>');
  }
  function handle(req, res) {
    const from = req.socket.remoteAddress;
    if (!isPrivate(from)) { res.writeHead(403); res.end(); return; }
    const url = decodeURIComponent(req.url.split('?')[0]);
    // Everything lives under the secret link from the QR code, so a phone that saves it to its Home Screen
    // (which on iPhone starts with empty cookies) comes straight back in and only needs a PIN.
    const pm = /^\/p\/([a-f0-9]{32})(\/.*)?$/.exec(url);
    if (!pm) return page(res, 403, 'Scan the code first', 'On the computer, open Liquid, then Settings, Phone, and scan the QR code with this phone\'s camera.');
    if (!secret || !crypto.timingSafeEqual(Buffer.from(pm[1]), Buffer.from(secret))) return page(res, 403, 'This link has expired', 'Phone access was turned off, or turned off and on again, on the computer. Scan the new QR code in Liquid on the computer: Settings, Phone.');
    const base = '/p/' + secret + '/';
    if (!pm[2]) { res.writeHead(302, { Location: base, 'Cache-Control': 'no-store' }); res.end(); return; }
    const rest = pm[2].slice(1);
    // Each phone has its own sign-in, kept in a cookie for this link only.
    let sess = sessionOf(req);
    const headers = {};
    if (!sess) {
      const c = crypto.randomBytes(24).toString('hex');
      const label = String(from).replace(/^::ffff:/, '');
      sess = { s: api.phoneSession(label), seen: Date.now(), from: label };
      sessions.set(c, sess);
      headers['Set-Cookie'] = 'lq_phone=' + c + '; Path=' + base + '; HttpOnly; SameSite=Strict; Max-Age=' + (IDLE_MS / 1000);
    }
    if (req.method === 'POST' && rest.startsWith('api/')) {
      let body = '', big = false;
      req.on('data', c => { body += c; if (body.length > 25e6) { big = true; req.destroy(); } });
      req.on('end', async () => {
        if (big) return;
        let out;
        try { out = await sess.s.call(rest.slice(4), body ? JSON.parse(body) : {}); }
        catch (e) { out = { ok: false, error: 'That request could not be read.' }; }
        res.writeHead(200, Object.assign({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, headers));
        res.end(JSON.stringify(out));
      });
      return;
    }
    if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
    const p = path.normalize(path.join(uiDir, rest || 'index.html'));
    if (!p.startsWith(uiDir + path.sep) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, Object.assign({ 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }, headers));
    fs.createReadStream(p).pipe(res);
  }

  function status() {
    const addrs = lanAddresses();
    return { on: !!server, port, startedAt, phones: [...sessions.values()].filter(x => x.s.userId()).length,
      addresses: addrs, url: server && addrs.length ? 'http://' + addrs[0].address + ':' + port + '/p/' + secret + '/' : null,
      urls: server ? addrs.map(a => 'http://' + a.address + ':' + port + '/p/' + secret + '/') : [],
      localUrl: server ? 'http://127.0.0.1:' + port + '/p/' + secret + '/' : null };
  }
  function start() {
    if (server) return Promise.resolve(status());
    secret = crypto.randomBytes(16).toString('hex');
    sessions.clear();
    return new Promise((resolve, reject) => {
      const s = http.createServer(handle);
      s.on('error', e => { server = null; secret = null; reject(e.code === 'EADDRINUSE' ? Object.assign(new Error('Port ' + port + ' is already in use on this computer. Close the other program using it and try again.'), { userError: true }) : e); });
      s.listen(port, o.host || '0.0.0.0', () => { server = s; startedAt = new Date().toISOString(); resolve(status()); });
    });
  }
  function stop() {
    sessions.clear(); secret = null; startedAt = null;
    if (!server) return Promise.resolve(status());
    const s = server; server = null;
    return new Promise(resolve => { s.close(() => resolve(status())); if (s.closeAllConnections) s.closeAllConnections(); });
  }
  return { start, stop, status, _secretForTest: () => secret };
}

module.exports = { createPhoneAccess, isPrivate, lanAddresses };
