'use strict';
/* Adaptable Cloud: keeps a copy of each business, passes changes between its computers, and serves
 * the owner website (approvals, transfers, stock, linking computers) and the email approval links.
 *
 *   node cloud/server.js [--port 8787] [--data ./cloud-data] [--host 127.0.0.1]
 *
 * Each business is one database file in data/companies/. Accounts, linked computers, join codes,
 * emails and approval links are kept in data/registry.sqlite. Keys, tokens and codes are stored only
 * as SHA-256 hashes, so a stolen data folder does not let anyone link a computer. */
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');
const sync = require('../core/sync');
const M = require('../core/money');
const LICENCE = require('../core/license');

const REGISTRY_SCHEMA = {
  SCHEMA_VERSION: 3,
  /* 2: M-Pesa callbacks, kept so receipt codes can be matched to sales later. */
  MIGRATIONS: { 2: 'CREATE TABLE mpesa_callbacks (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, checkout_id TEXT, result_code TEXT, receipt TEXT, body TEXT NOT NULL, received_at TEXT NOT NULL);',
    /* 3: licences issued to customers, for the seller's own records. */
    3: 'CREATE TABLE licences (id TEXT PRIMARY KEY, company TEXT NOT NULL, plan TEXT NOT NULL, branches INTEGER NOT NULL, expires TEXT NOT NULL, issued_at TEXT NOT NULL, code TEXT NOT NULL);' },
  SCHEMA: `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE companies (id TEXT PRIMARY KEY, name TEXT NOT NULL, key_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, activated_at TEXT);
CREATE TABLE devices (id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), branch_id TEXT NOT NULL, name TEXT,
  token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, last_seen TEXT, revoked_at TEXT);
CREATE TABLE join_codes (code_hash TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), branch_id TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
CREATE TABLE mail (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id TEXT NOT NULL, to_addr TEXT NOT NULL, subject TEXT NOT NULL,
  html TEXT NOT NULL, created_at TEXT NOT NULL, sent_at TEXT, error TEXT);
CREATE TABLE email_tokens (hash TEXT PRIMARY KEY, company_id TEXT NOT NULL, request_id TEXT NOT NULL, user_id TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT);
`
};

const sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const nowIso = () => new Date().toISOString();
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function code(groups) {
  const out = [];
  for (let g = 0; g < groups; g++) { let s = ''; for (let i = 0; i < 4; i++) s += ALPHA[crypto.randomInt(ALPHA.length)]; out.push(s); }
  return out.join('-');
}
const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function createCloud(opts) {
  const o = Object.assign({ port: 8787, host: '127.0.0.1', dataDir: path.join(process.cwd(), 'cloud-data') }, opts || {});
  fs.mkdirSync(path.join(o.dataDir, 'companies'), { recursive: true });
  const reg = await openDb(path.join(o.dataDir, 'registry.sqlite'), REGISTRY_SCHEMA);
  const companies = new Map(); // id -> { db, service }
  const sessions = new Map();  // session id -> { companyId, userId, csrf, expires }
  const failures = new Map();  // ip -> { n, until } for wrong codes and passwords
  let publicUrl = o.publicUrl || null;

  async function company(id) {
    if (companies.has(id)) return companies.get(id);
    if (!/^[a-f0-9]{16}$/.test(id)) throw new HttpError(404, 'Unknown company.');
    const db = await openDb(path.join(o.dataDir, 'companies', id + '.sqlite'));
    if (sync.getState(db, 'role') !== 'cloud') {
      db.tx(() => { sync.setState(db, 'role', 'cloud'); sync.setState(db, 'origin', 'cloud'); sync.setState(db, 'capture', '1'); });
    }
    const c = { db, service: createService(db) };
    companies.set(id, c);
    return c;
  }

  /* Changes made here (website decisions) join the list every computer reads. */
  function drain(db) {
    db.tx(() => {
      const rows = db.all('SELECT * FROM sync_outbox ORDER BY seq');
      rows.forEach(r => db.run('INSERT INTO sync_feed(tbl, pk, data, ver, origin) VALUES (?,?,?,?,?)', [r.tbl, r.pk, r.data, r.ver, r.origin]));
      if (rows.length) db.run('DELETE FROM sync_outbox WHERE seq<=?', [rows[rows.length - 1].seq]);
    });
  }

  /* ---------- operator: creating business accounts ---------- */
  function createCompany(name) {
    const n = String(name || '').trim().slice(0, 80);
    if (!n) throw new HttpError(400, 'Please enter the business name.');
    const id = crypto.randomBytes(8).toString('hex');
    const key = 'ADP-' + code(4);
    reg.tx(() => reg.run('INSERT INTO companies(id, name, key_hash, created_at) VALUES (?,?,?,?)', [id, n, sha(normCode(key)), nowIso()]));
    return { id, name: n, key };
  }

  function limited(ip) {
    const f = failures.get(ip);
    if (f && f.n >= 10 && f.until > Date.now()) throw new HttpError(429, 'Too many wrong tries. Wait 10 minutes and try again.');
  }
  function failedTry(ip) {
    const f = failures.get(ip) || { n: 0, until: 0 };
    if (f.until < Date.now()) { f.n = 0; }
    f.n++; f.until = Date.now() + 10 * 60000;
    failures.set(ip, f);
  }

  function newDevice(companyId, branchId, origin, name) {
    if (!/^d-[a-f0-9]{16}$/.test(String(origin))) throw new HttpError(400, 'Bad computer id.');
    const token = crypto.randomBytes(32).toString('hex');
    const at = nowIso();
    // One computer per branch: linking a new one switches the old one off.
    reg.run('UPDATE devices SET revoked_at=? WHERE company_id=? AND branch_id=? AND revoked_at IS NULL', [at, companyId, branchId]);
    reg.run('INSERT INTO devices(id, company_id, branch_id, name, token_hash, created_at, last_seen) VALUES (?,?,?,?,?,?,?)',
      [origin, companyId, branchId, String(name || '').slice(0, 60) || null, sha(token), at, at]);
    return token;
  }

  function deviceFrom(req) {
    const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
    const d = m && reg.get('SELECT * FROM devices WHERE token_hash=? AND revoked_at IS NULL', [sha(m[1])]);
    if (!d) throw new HttpError(401, 'This computer is not linked, or was replaced by another computer for its branch.');
    return d;
  }

  function makeJoinCode(companyId, branchId, cdb) {
    const b = cdb.get('SELECT * FROM branches WHERE id=? AND active=1', [branchId]);
    if (!b) throw new HttpError(400, 'Unknown branch.');
    const c = code(2);
    const exp = new Date(Date.now() + 48 * 3600000).toISOString();
    reg.tx(() => reg.run('INSERT INTO join_codes(code_hash, company_id, branch_id, created_at, expires_at) VALUES (?,?,?,?,?)', [sha(normCode(c)), companyId, branchId, nowIso(), exp]));
    const current = reg.get('SELECT * FROM devices WHERE company_id=? AND branch_id=? AND revoked_at IS NULL', [companyId, branchId]);
    return { code: c, expiresAt: exp, branch: b.name, replaces: !!current };
  }

  /* ---------- emails for approvals ---------- */
  function linkBase() { return publicUrl || ('http://' + (o.host === '0.0.0.0' ? '127.0.0.1' : o.host) + ':' + o.port); }

  function requestTable(r) {
    const th = 'style="text-align:left;padding:6px 10px;border-bottom:1px solid #ddd"', td = 'style="padding:6px 10px;border-bottom:1px solid #eee"';
    if (r.kind === 'adjust') {
      return '<table style="border-collapse:collapse"><tr><th ' + th + '>Product</th><th ' + th + '>System had</th><th ' + th + '>Counted</th><th ' + th + '>Change</th></tr>' +
        r.lines.map(l => '<tr><td ' + td + '>' + esc(l.name) + ' <small>(' + esc(l.code) + ')</small></td><td ' + td + '>' + l.from + ' ' + esc(l.unit) + '</td><td ' + td + '>' + l.to + ' ' + esc(l.unit) +
          '</td><td ' + td + '><b>' + (l.change > 0 ? '+' : '') + l.change + '</b></td></tr>').join('') + '</table>';
    }
    if (r.kind === 'transfer') {
      return '<table style="border-collapse:collapse"><tr><th ' + th + '>Product</th><th ' + th + '>Quantity</th><th ' + th + '>' + esc(r.branch) + ' had</th></tr>' +
        r.lines.map(l => '<tr><td ' + td + '>' + esc(l.name) + ' <small>(' + esc(l.code) + ')</small></td><td ' + td + '><b>' + l.qty + ' ' + esc(l.unit) + '</b></td><td ' + td + '>' + l.available + '</td></tr>').join('') + '</table>';
    }
    return '<p>Sale <b>' + esc(r.lines[0].number) + '</b>, total ' + esc(M.format(r.lines[0].totalCents)) + '</p>';
  }
  function requestTitle(r) {
    if (r.kind === 'adjust') return 'Stock count change at ' + r.branch;
    if (r.kind === 'transfer') return 'Send stock from ' + r.branch + ' to ' + r.to_branch;
    return 'Void a sale at ' + r.branch;
  }
  function requestSummary(r) {
    return '<p style="margin:0 0 4px"><b>' + esc(r.number) + '</b> · ' + esc(requestTitle(r)) + '</p>' +
      '<p style="margin:0 0 10px;color:#555">Asked by ' + esc(r.requested_by_name || 'someone') + ' on ' + esc(new Date(r.at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })) + '. Reason: ' + esc(r.reason) + '</p>' + requestTable(r);
  }

  function queueApprovalMail(companyId, c, requestId) {
    const r = c.service.getRequest(requestId);
    const settings = c.service.publicSettings();
    const people = c.db.all("SELECT id, name, email FROM users WHERE active=1 AND role IN ('owner','admin') AND email IS NOT NULL AND email<>''");
    reg.tx(() => people.forEach(p => {
      const token = crypto.randomBytes(24).toString('hex');
      reg.run('INSERT INTO email_tokens(hash, company_id, request_id, user_id, created_at, expires_at) VALUES (?,?,?,?,?,?)',
        [sha(token), companyId, r.id, p.id, nowIso(), new Date(Date.now() + 7 * 86400000).toISOString()]);
      const link = linkBase() + '/e/' + token;
      const html = '<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;color:#222;max-width:640px">' +
        '<p>Hello ' + esc(p.name) + ',</p><p>' + esc(settings.company && settings.company.name || 'Your business') + ' needs your approval:</p>' + requestSummary(r) +
        '<p style="margin-top:18px"><a href="' + esc(link) + '" style="background:#0f766e;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Review and decide</a></p>' +
        '<p style="color:#777;font-size:13px">The link opens a page where you approve or reject. It works once and expires in 7 days. Nothing changes until you press a button there.</p></div>';
      reg.run('INSERT INTO mail(company_id, to_addr, subject, html, created_at) VALUES (?,?,?,?,?)',
        [companyId, p.email, 'Approval needed: ' + r.number + ' ' + requestTitle(r), html, nowIso()]);
    }));
  }

  /* ---------- the sync API used by shop computers ---------- */
  async function api(req, res, route, body, ip) {
    if (route === '/sync/v1/activate') {
      limited(ip);
      const c = reg.get('SELECT * FROM companies WHERE key_hash=?', [sha(normCode(body.companyKey))]);
      if (!c) { failedTry(ip); throw new HttpError(400, 'That company key is not right. Check it and try again.'); }
      if (c.activated_at) throw new HttpError(400, 'This company key was already used. To add or replace a computer, make a join code on the owner website or on a linked computer.');
      if (typeof body.branchId !== 'string' || !body.branchId) throw new HttpError(400, 'Choose this computer\'s branch.');
      let token;
      reg.tx(() => { token = newDevice(c.id, body.branchId, body.origin, body.deviceName); reg.run('UPDATE companies SET activated_at=? WHERE id=?', [nowIso(), c.id]); });
      return { token, companyId: c.id };
    }
    if (route === '/sync/v1/join') {
      limited(ip);
      const j = reg.get('SELECT * FROM join_codes WHERE code_hash=?', [sha(normCode(body.code))]);
      if (!j || j.used_at || j.expires_at < nowIso()) { failedTry(ip); throw new HttpError(400, 'That join code is not right, was already used, or has expired. Make a new one.'); }
      let token;
      reg.tx(() => { token = newDevice(j.company_id, j.branch_id, body.origin, body.deviceName); reg.run('UPDATE join_codes SET used_at=? WHERE code_hash=?', [nowIso(), j.code_hash]); });
      return { token, companyId: j.company_id, branchId: j.branch_id };
    }
    const d = deviceFrom(req);
    const c = await company(d.company_id);
    if (!d.last_seen || Date.now() - Date.parse(d.last_seen) > 60000) reg.tx(() => reg.run('UPDATE devices SET last_seen=? WHERE id=?', [nowIso(), d.id]));
    if (route === '/sync/v1/join-code') return makeJoinCode(d.company_id, String(body.branchId || ''), c.db);
    if (route === '/sync/v1/exchange') {
      const changes = Array.isArray(body.changes) ? body.changes : [];
      if (changes.length > 1000) throw new HttpError(413, 'Too many changes at once.');
      if (changes.some(x => x.origin !== d.id)) throw new HttpError(400, 'A computer can only send its own changes.');
      const newRequests = [];
      sync.applyChanges(c.db, changes, a => {
        c.db.run('INSERT INTO sync_feed(tbl, pk, data, ver, origin) VALUES (?,?,?,?,?)', [a.tbl, a.pk, JSON.stringify(a.data), a.ver, a.origin]);
        if (a.tbl === 'requests' && a.data.status === 'pending' && a.before === null) newRequests.push(a.data.id);
      });
      newRequests.forEach(id => { try { queueApprovalMail(d.company_id, c, id); } catch (e) { console.error('[cloud] approval email failed', e); } });
      const cursor = Math.max(0, parseInt(body.cursor, 10) || 0);
      const rows = c.db.all('SELECT seq, tbl, pk, data, ver, origin FROM sync_feed WHERE seq>? ORDER BY seq LIMIT 1000', [cursor]);
      return {
        changes: rows.filter(r => r.origin !== d.id).map(r => ({ tbl: r.tbl, pk: r.pk, data: r.data, ver: r.ver, origin: r.origin })),
        cursor: rows.length ? rows[rows.length - 1].seq : cursor, more: rows.length === 1000
      };
    }
    throw new HttpError(404, 'Unknown address.');
  }

  /* ---------- web pages ---------- */
  const CSS = `body{font-family:Segoe UI,system-ui,Arial,sans-serif;margin:0;background:#f4f6f8;color:#1f2933}
header{background:#0f766e;color:#fff;padding:14px 20px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
header b{font-size:18px}main{max-width:980px;margin:0 auto;padding:16px}
.card{background:#fff;border-radius:12px;padding:16px;margin:0 0 16px;box-shadow:0 1px 3px rgba(0,0,0,.08);overflow-x:auto}
h2{font-size:17px;margin:0 0 12px}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #eee;font-size:14px}
button,.btn{background:#0f766e;color:#fff;border:0;border-radius:8px;padding:9px 16px;font-size:15px;cursor:pointer;text-decoration:none;display:inline-block}
button.no{background:#b42318}button.ghost{background:#e5e7eb;color:#111}input,textarea,select{font-size:15px;padding:9px;border:1px solid #ccd;border-radius:8px;width:100%;box-sizing:border-box}
label{display:block;margin:0 0 10px;font-size:14px}.muted{color:#667085;font-size:13px}.row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.big{font-size:26px;font-weight:700;letter-spacing:2px}.pill{display:inline-block;padding:2px 8px;border-radius:99px;background:#eef;font-size:12px}
.ok{background:#e7f6ec}.warn{background:#fff4e5}.req{border-left:4px solid #f59e0b;padding-left:12px;margin:0 0 18px}`;
  function page(title, body, header) {
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) +
      ' · Adaptable</title><style>' + CSS + '</style></head><body><header><b>' + esc(header || 'Adaptable') + '</b>' + (arguments[3] || '') + '</header><main>' + body + '</main></body></html>';
  }
  function send(res, status, html, extra) {
    res.writeHead(status, Object.assign({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'" }, extra || {}));
    res.end(html);
  }
  function redirect(res, to, extra) { res.writeHead(303, Object.assign({ Location: to, 'Cache-Control': 'no-store' }, extra || {})); res.end(); }
  function cookieSession(req) {
    const m = /(?:^|;\s*)adp_s=([a-f0-9]{48})/.exec(req.headers.cookie || '');
    const s = m && sessions.get(m[1]);
    if (!s || s.expires < Date.now()) return null;
    return Object.assign({ id: m[1] }, s);
  }
  const isLocal = ip => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

  async function home(s, notice) {
    const c = await company(s.companyId);
    const sv = c.service, db = c.db;
    const u = sv.userById(s.userId);
    const settings = sv.publicSettings();
    const csrf = '<input type="hidden" name="csrf" value="' + s.csrf + '">';
    const pending = sv.listRequests({ status: 'pending' });
    const waiting = db.all("SELECT id FROM requests WHERE status='approved' AND applied_at IS NULL ORDER BY decided_at").map(r => sv.getRequest(r.id));
    const transit = sv.listTransfers({ status: 'in_transit' });
    const short = db.all("SELECT t.number, p.name, tl.qty_sent, tl.qty_received, fb.name AS from_name, tb.name AS to_name FROM transfer_lines tl JOIN transfers t ON t.id=tl.transfer_id JOIN products p ON p.code=tl.product_code JOIN branches fb ON fb.id=t.from_branch JOIN branches tb ON tb.id=t.to_branch WHERE tl.shortfall_status='open'");
    const branches = sv.listBranches();
    const today = new Date(Date.now() + 3 * 3600000).toISOString().slice(0, 10); // Nairobi date
    const sales = db.all("SELECT branch_id, COUNT(*) AS n, SUM(total_cents) AS total FROM sales WHERE status='complete' AND substr(datetime(at, '+3 hours'), 1, 10)=? GROUP BY branch_id", [today]);
    const stock = sv.stockValuation();
    const devices = reg.all('SELECT * FROM devices WHERE company_id=? AND revoked_at IS NULL', [s.companyId]);
    const cur = settings.currency || 'KSh';
    let h = notice ? '<div class="card ok">' + notice + '</div>' : '';
    h += '<div class="card"><h2>Waiting for your approval (' + pending.length + ')</h2>' + (pending.length ? pending.map(r =>
      '<div class="req">' + requestSummary(r) + '<form method="post" action="/decide" class="row" style="margin-top:10px">' + csrf +
      '<input type="hidden" name="requestId" value="' + esc(r.id) + '"><input name="note" placeholder="Note (optional)" style="max-width:280px">' +
      '<button name="approve" value="1">Approve</button><button class="no" name="approve" value="0">Reject</button></form></div>').join('') : '<p class="muted">Nothing is waiting.</p>') + '</div>';
    if (waiting.length) h += '<div class="card warn"><h2>Approved, waiting for the branch computer</h2>' + waiting.map(r => '<p><b>' + esc(r.number) + '</b> · ' + esc(requestTitle(r)) +
      '. The computer at ' + esc(r.branch) + ' will carry it out when it next connects.</p>').join('') + '</div>';
    h += '<div class="card"><h2>Today at each branch</h2><table><tr><th>Branch</th><th>Sales</th><th>Takings</th><th>Stock value (cost)</th></tr>' + branches.map(b => {
      const x = sales.find(r => r.branch_id === b.id) || { n: 0, total: 0 };
      const v = stock.filter(r => r.branch_id === b.id).reduce((a, r) => a + r.value_cents, 0);
      return '<tr><td>' + esc(b.name) + '</td><td>' + x.n + '</td><td>' + esc(M.format(x.total || 0, cur)) + '</td><td>' + esc(M.format(v, cur)) + '</td></tr>';
    }).join('') + '</table><p class="muted">Figures are as at each computer\'s last sync.</p></div>';
    h += '<div class="card"><h2>Stock on the road (' + transit.length + ')</h2>' + (transit.length ? '<table><tr><th>Transfer</th><th>From</th><th>To</th><th>Items</th><th>Sent</th></tr>' + transit.map(t =>
      '<tr><td>' + esc(t.number) + '</td><td>' + esc(t.from_name) + '</td><td>' + esc(t.to_name) + '</td><td>' + t.lines.map(l => esc(l.name) + ' × ' + l.qty_sent).join('<br>') + '</td><td>' +
      esc(new Date(t.sent_at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })) + '</td></tr>').join('') + '</table>' : '<p class="muted">Nothing on the road.</p>') +
      (short.length ? '<h2 style="margin-top:14px">Arrived short</h2><table><tr><th>Transfer</th><th>Product</th><th>Sent</th><th>Arrived</th></tr>' + short.map(x => '<tr><td>' + esc(x.number) + '</td><td>' + esc(x.name) +
        '</td><td>' + x.qty_sent + '</td><td>' + x.qty_received + '</td></tr>').join('') + '</table><p class="muted">Decide on these on the computer at the sending branch.</p>' : '') + '</div>';
    h += '<div class="card"><h2>Branch computers</h2><table><tr><th>Branch</th><th>Computer</th><th>Last seen</th><th></th></tr>' + branches.map(b => {
      const d = devices.find(x => x.branch_id === b.id);
      return '<tr><td>' + esc(b.name) + '</td><td>' + (d ? esc(d.name || 'Linked') : '<span class="muted">None yet</span>') + '</td><td>' + (d && d.last_seen ? esc(new Date(d.last_seen).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })) : '') +
        '</td><td><form method="post" action="/join-code">' + csrf + '<input type="hidden" name="branchId" value="' + esc(b.id) + '"><button class="ghost">' + (d ? 'Replace computer' : 'Link a computer') + '</button></form></td></tr>';
    }).join('') + '</table></div>';
    const signout = '<form method="post" action="/logout" style="margin:0">' + csrf + '<button class="ghost">Sign out</button></form>';
    return page('Home', h, (settings.company && settings.company.name) || 'Adaptable', '<span class="row"><span>' + esc(u ? u.name : '') + '</span>' + signout + '</span>');
  }

  function loginPage(msg) {
    return page('Sign in', '<div class="card" style="max-width:420px;margin:40px auto"><h2>Owner sign in</h2>' + (msg ? '<p style="color:#b42318">' + esc(msg) + '</p>' : '') +
      '<form method="post" action="/login"><label>Email<input name="email" type="email" required autocomplete="username"></label><label>Website password<input name="password" type="password" required autocomplete="current-password"></label><button>Sign in</button></form>' +
      '<p class="muted">Set your website password in the app: Settings, Cloud.</p></div>');
  }

  async function tokenRow(token) {
    if (!/^[a-f0-9]{48}$/.test(token)) return null;
    return reg.get('SELECT * FROM email_tokens WHERE hash=?', [sha(token)]);
  }

  async function web(req, res, route, form, ip) {
    if (route === '/' ) return redirect(res, cookieSession(req) ? '/home' : '/login');
    if (route === '/login' && req.method === 'GET') return send(res, 200, loginPage());
    if (route === '/login' && req.method === 'POST') {
      limited(ip);
      let found = null;
      for (const c of reg.all('SELECT id FROM companies WHERE activated_at IS NOT NULL')) {
        const u = (await company(c.id)).service.webLogin(form.email, form.password);
        if (u) { found = { companyId: c.id, userId: u.id }; break; }
      }
      if (!found) { failedTry(ip); return send(res, 200, loginPage('Wrong email or password.')); }
      const sid = crypto.randomBytes(24).toString('hex');
      sessions.set(sid, Object.assign(found, { csrf: crypto.randomBytes(16).toString('hex'), expires: Date.now() + 12 * 3600000 }));
      return redirect(res, '/home', { 'Set-Cookie': 'adp_s=' + sid + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200' + (publicUrl && publicUrl.startsWith('https') ? '; Secure' : '') });
    }
    const em = /^\/e\/([a-f0-9]+)$/.exec(route);
    if (em) {
      const t = await tokenRow(em[1]);
      if (!t) return send(res, 404, page('Link', '<div class="card">This link is not valid.</div>'));
      const c = await company(t.company_id);
      const r = c.service.getRequest(t.request_id);
      const user = c.service.userById(t.user_id);
      if (req.method === 'POST') {
        if (t.used_at || t.expires_at < nowIso()) return send(res, 200, page('Link', '<div class="card">This link was already used or has expired.</div>'));
        if (form.action !== 'approve' && form.action !== 'reject') throw new HttpError(400, 'Choose approve or reject.');
        let msg;
        try {
          const out = c.service.decide(user, { requestId: r.id, approve: form.action === 'approve', note: form.note });
          msg = out.status === 'approved' ? 'Approved. The computer at ' + esc(out.branch) + ' will carry it out when it next connects.' : 'Rejected.';
        } catch (e) { if (!e.userError) throw e; msg = esc(e.message); }
        reg.tx(() => reg.run('UPDATE email_tokens SET used_at=? WHERE hash=?', [nowIso(), t.hash]));
        drain(c.db);
        return send(res, 200, page('Done', '<div class="card"><p>' + msg + '</p>' + requestSummary(c.service.getRequest(r.id)) + '</div>'));
      }
      const open = r.status === 'pending' && !t.used_at && t.expires_at >= nowIso() && user && user.active;
      return send(res, 200, page(r.number, '<div class="card">' + requestSummary(r) + (open
        ? '<form method="post" class="row" style="margin-top:14px"><input name="note" placeholder="Note (optional)" style="max-width:280px"><button name="action" value="approve">Approve</button><button class="no" name="action" value="reject">Reject</button></form><p class="muted">Deciding as ' + esc(user.name) + '.</p>'
        : '<p class="pill">This request is ' + esc(r.status) + (t.used_at ? ' and this link was used' : '') + '.</p>') + '</div>'));
    }
    if (route.startsWith('/operator')) return operator(req, res, route, form, ip);

    const s = cookieSession(req);
    if (!s) return redirect(res, '/login');
    if (req.method === 'GET' && route === '/home') return send(res, 200, await home(s));
    if (req.method !== 'POST' || form.csrf !== s.csrf) throw new HttpError(403, 'This page has expired. Go back and reload it.');
    if (route === '/logout') { sessions.delete(s.id); return redirect(res, '/login', { 'Set-Cookie': 'adp_s=; Path=/; Max-Age=0' }); }
    const c = await company(s.companyId);
    const user = c.service.userById(s.userId);
    if (route === '/decide') {
      let notice;
      try {
        const out = c.service.decide(user, { requestId: form.requestId, approve: form.approve === '1', note: form.note });
        notice = esc(out.number) + (out.status === 'approved' ? ' approved. The computer at ' + esc(out.branch) + ' carries it out when it next connects.' : ' rejected.');
      } catch (e) { if (!e.userError) throw e; notice = esc(e.message); }
      drain(c.db);
      return send(res, 200, await home(s, notice));
    }
    if (route === '/join-code') {
      if (!user || ['owner', 'admin'].indexOf(user.role) < 0) throw new HttpError(403, 'Only owners and admins can link computers.');
      const j = makeJoinCode(s.companyId, String(form.branchId || ''), c.db);
      return send(res, 200, await home(s, 'Join code for <b>' + esc(j.branch) + '</b>: <span class="big">' + esc(j.code) + '</span><br>On the new computer, install Adaptable and choose "Join my business". The code works once, for 48 hours.' +
        (j.replaces ? '<br><b>The computer now linked to ' + esc(j.branch) + ' will stop syncing once the new one joins.</b>' : '')));
    }
    throw new HttpError(404, 'Unknown page.');
  }

  /* The seller's own page, only reachable on the cloud computer itself. */
  async function operator(req, res, route, form, ip) {
    if (!isLocal(ip)) throw new HttpError(404, 'Unknown page.');
    // Only this computer's own browser may use it: refuse forms posted from other sites.
    if (req.method === 'POST' && req.headers.origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.origin)) throw new HttpError(403, 'Refused.');
    let notice = '';
    if (req.method === 'POST' && route === '/operator/company') {
      const c = createCompany(form.name);
      notice = '<div class="card ok">Company <b>' + esc(c.name) + '</b> created. Its key (shown only now, copy it):<p class="big">' + esc(c.key) + '</p>On the business\'s first computer: Settings, Cloud, Link to the cloud.</div>';
    }
    // The seller's signing key lives in the cloud's data folder only.
    const keyFile = path.join(o.dataDir, 'seller-key.pem');
    if (req.method === 'POST' && route === '/operator/key') {
      let k;
      try { k = crypto.createPrivateKey(String(form.pem || '')); } catch (e) { k = null; }
      const pub = k && k.asymmetricKeyType === 'ed25519' ? crypto.createPublicKey(k).export({ type: 'spki', format: 'pem' }).toString().trim() : '';
      if (pub !== (o.licenceKey || LICENCE.SELLER_PUBLIC_KEY).trim()) throw new HttpError(400, 'That is not the Adaptable seller key.');
      fs.writeFileSync(keyFile, String(form.pem).trim() + '\n', { mode: 0o600 });
      notice = '<div class="card ok">Seller key saved. You can issue licences now.</div>';
    }
    if (req.method === 'POST' && route === '/operator/licence') {
      if (!fs.existsSync(keyFile)) throw new HttpError(400, 'Add the seller key first.');
      const months = Math.max(1, Math.min(60, parseInt(form.months, 10) || 12));
      const now = new Date();
      const exp = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, now.getUTCDate())).toISOString().slice(0, 10);
      const p = { id: crypto.randomBytes(6).toString('hex'), company: String(form.company || '').trim().slice(0, 80), plan: form.plan, branches: Math.max(1, Math.min(500, parseInt(form.branches, 10) || 1)),
        expires: exp, issued: now.toISOString().slice(0, 10) };
      let codeStr;
      try { codeStr = LICENCE.sign(p, fs.readFileSync(keyFile, 'utf8')); } catch (e) { throw new HttpError(400, 'Fill in the business name, plan and branches.'); }
      reg.tx(() => reg.run('INSERT INTO licences(id, company, plan, branches, expires, issued_at, code) VALUES (?,?,?,?,?,?,?)', [p.id, p.company, p.plan, p.branches, p.expires, nowIso(), codeStr]));
      notice = '<div class="card ok">Licence for <b>' + esc(p.company) + '</b>, ' + p.branches + ' branch(es), until ' + esc(p.expires) + '. Send this code to the owner; they paste it in Settings, Licence:<textarea readonly rows="4" style="margin-top:8px;font-family:monospace">' + esc(codeStr) + '</textarea></div>';
    }
    const mm = /^\/operator\/mail\/(\d+)$/.exec(route);
    if (mm) {
      const m = reg.get('SELECT * FROM mail WHERE id=?', [+mm[1]]);
      if (!m) throw new HttpError(404, 'No such email.');
      return send(res, 200, page('Email', '<p><a class="btn" href="/operator">Back</a></p><div class="card"><p class="muted">To: ' + esc(m.to_addr) + '<br>Subject: ' + esc(m.subject) + '</p>' + m.html + '</div>', 'Adaptable Cloud (seller)'));
    }
    const cs = reg.all('SELECT c.*, (SELECT COUNT(*) FROM devices d WHERE d.company_id=c.id AND d.revoked_at IS NULL) AS devices FROM companies c ORDER BY created_at DESC');
    const mail = reg.all('SELECT id, to_addr, subject, created_at FROM mail ORDER BY id DESC LIMIT 50');
    const lic = reg.all('SELECT * FROM licences ORDER BY issued_at DESC LIMIT 50');
    const h = notice + '<div class="card"><h2>New business account</h2><form method="post" action="/operator/company" class="row"><input name="name" placeholder="Business name" required style="max-width:320px"><button>Create</button></form></div>' +
      '<div class="card"><h2>Businesses</h2><table><tr><th>Name</th><th>Linked</th><th>Computers</th></tr>' + cs.map(c => '<tr><td>' + esc(c.name) + '</td><td>' + (c.activated_at ? 'Yes' : 'Waiting for first computer') + '</td><td>' + c.devices + '</td></tr>').join('') + '</table></div>' +
      '<div class="card"><h2>Emails</h2><p class="muted">Sending email is not switched on yet, so emails wait here. Open one to see exactly what the owner will receive, and use its link.</p><table><tr><th>When</th><th>To</th><th>Subject</th></tr>' +
      mail.map(m => '<tr><td>' + esc(new Date(m.created_at).toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' })) + '</td><td>' + esc(m.to_addr) + '</td><td><a href="/operator/mail/' + m.id + '">' + esc(m.subject) + '</a></td></tr>').join('') + '</table></div>' +
      (fs.existsSync(path.join(o.dataDir, 'seller-key.pem'))
        ? '<div class="card"><h2>Issue a licence</h2><form method="post" action="/operator/licence"><label>Business name<input name="company" required></label><div class="row">' +
          '<label>Plan<select name="plan">' + Object.keys(LICENCE.PLANS).map(k => '<option value="' + k + '">' + LICENCE.PLANS[k] + '</option>').join('') + '</select></label>' +
          '<label>Branches<input name="branches" type="number" min="1" value="1" style="max-width:90px"></label><label>Months<input name="months" type="number" min="1" max="60" value="12" style="max-width:90px"></label></div><button>Make licence</button></form>' +
          (lic.length ? '<table style="margin-top:12px"><tr><th>Business</th><th>Plan</th><th>Branches</th><th>Until</th></tr>' + lic.map(l => '<tr><td>' + esc(l.company) + '</td><td>' + esc(LICENCE.PLANS[l.plan] || l.plan) + '</td><td>' + l.branches + '</td><td>' + esc(l.expires) + '</td></tr>').join('') + '</table>' : '') + '</div>'
        : '<div class="card"><h2>Seller key</h2><p class="muted">To issue licences, paste the seller key (the file adaptable-seller-key.pem). It stays on this computer.</p><form method="post" action="/operator/key"><textarea name="pem" rows="4" required placeholder="-----BEGIN PRIVATE KEY-----"></textarea><button style="margin-top:8px">Save key</button></form></div>') +
      '<div class="card"><h2>Owner website</h2><p><a class="btn" href="/login">Open the owner sign-in</a></p></div>';
    return send(res, 200, page('Cloud', h, 'Adaptable Cloud (seller)'));
  }

  /* ---------- product feed for company websites ---------- */
  const feeds = new Map(); // feedId -> { companyId, at, body }
  async function feed(feedId) {
    const hit = feeds.get(feedId);
    if (hit && Date.now() - hit.at < 60000) return hit.body;
    let companyId = hit && hit.companyId;
    if (!companyId) {
      for (const c of reg.all('SELECT id FROM companies WHERE activated_at IS NOT NULL')) {
        const w = (await company(c.id)).service.getSettings().website;
        if (w && w.feedId === feedId) { companyId = c.id; break; }
      }
    }
    if (!companyId) return null;
    const sv = (await company(companyId)).service;
    const w = sv.getSettings().website;
    if (!w.feed || w.feedId !== feedId) { feeds.delete(feedId); return null; }
    const body = JSON.stringify(sv.websiteFeed());
    feeds.set(feedId, { companyId, at: Date.now(), body });
    return body;
  }

  /* ---------- HTTP plumbing ---------- */
  function readBody(req, limit) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', c => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Too large.')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    const ip = req.socket.remoteAddress || '';
    const route = (req.url || '/').split('?')[0];
    const isApi = route.startsWith('/sync/');
    const mc = /^\/mpesa\/callback\/([a-f0-9]{16})$/.exec(route);
    if (mc && req.method === 'POST') {
      // Safaricom posts the result of each payment prompt here. Always answer "accepted".
      try {
        const raw = await readBody(req, 64e3);
        const cb = ((JSON.parse(raw) || {}).Body || {}).stkCallback || {};
        const items = ((cb.CallbackMetadata || {}).Item || []);
        const receipt = (items.find(i => i && i.Name === 'MpesaReceiptNumber') || {}).Value || null;
        if (reg.get('SELECT 1 AS x FROM companies WHERE id=?', [mc[1]])) {
          reg.tx(() => reg.run('INSERT INTO mpesa_callbacks(company_id, checkout_id, result_code, receipt, body, received_at) VALUES (?,?,?,?,?,?)',
            [mc[1], cb.CheckoutRequestID ? String(cb.CheckoutRequestID).slice(0, 80) : null, cb.ResultCode === undefined ? null : String(cb.ResultCode), receipt ? String(receipt).slice(0, 40) : null, raw, nowIso()]));
        }
      } catch (e) { console.error('[cloud] mpesa callback', e.message); }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ResultCode":0,"ResultDesc":"Accepted"}');
      return;
    }
    const fm = /^\/feed\/([a-f0-9]{24})\.json$/.exec(route);
    if (fm && req.method === 'GET') {
      try {
        const body = await feed(fm[1]);
        res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Cache-Control': body ? 'public, max-age=60' : 'no-store' });
        res.end(body || '{"error":"No such feed"}');
      } catch (e) { console.error('[cloud] feed', e); res.writeHead(500); res.end(); }
      return;
    }
    try {
      const raw = req.method === 'POST' ? await readBody(req, isApi ? 20e6 : 64e3) : '';
      if (isApi) {
        if (req.method !== 'POST') throw new HttpError(405, 'Use POST.');
        let body;
        try { body = raw ? JSON.parse(raw) : {}; } catch (_) { throw new HttpError(400, 'Bad request.'); }
        const out = await api(req, res, route, body, ip);
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(Object.assign({ ok: true }, out)));
      } else {
        const form = Object.fromEntries(new URLSearchParams(raw));
        await web(req, res, route, form, ip);
      }
    } catch (e) {
      const status = e instanceof HttpError ? e.status : (e && e.userError ? 400 : 500);
      if (status === 500) console.error('[cloud]', route, e);
      const msg = status === 500 ? 'Something went wrong on the cloud. Nothing was changed.' : e.message;
      if (res.headersSent) return res.end();
      if (isApi) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: msg })); }
      else send(res, status, page('Problem', '<div class="card"><p>' + esc(msg) + '</p><p><a class="btn" href="/">Back</a></p></div>'));
    }
  });

  function start() {
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(o.port, o.host, () => { o.port = server.address().port; resolve(linkBase()); });
    });
  }
  function stop() {
    return new Promise(resolve => server.close(() => { companies.forEach(c => c.db.close()); reg.close(); resolve(); }));
  }

  return { start, stop, createCompany, registry: reg, company, url: linkBase, setPublicUrl: u => { publicUrl = u; } };
}

if (require.main === module) {
  const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : d; };
  createCloud({ port: +arg('port', 8787), host: arg('host', '127.0.0.1'), dataDir: path.resolve(arg('data', path.join(process.cwd(), 'cloud-data'))), publicUrl: arg('public-url', null) })
    .then(c => c.start()).then(url => console.log('Adaptable Cloud on ' + url + '  (seller page: ' + url + '/operator)'));
}

module.exports = { createCloud };
