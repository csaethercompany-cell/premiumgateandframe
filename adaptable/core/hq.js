'use strict';
/* Liquid HQ: this computer sends a short, locked update to the company's HQ relay while it is online, so the
 * owner's Liquid HQ phone app can see every branch live. It also collects approvals made on that phone.
 *
 * The data itself never leaves this computer readable. Each update is sealed with the company's HQ key
 * (AES-256-GCM, 32 random bytes made when HQ is started) before it is sent; only computers that joined with
 * the computer code, and the phone that scanned the phone link, have the key. The relay stores sealed text
 * and two token hashes, nothing else.
 *
 * What an update holds: today's day sheet per branch, the last 14 days' takings, today's sales list, open
 * shifts, stock that is low or out, requests and expenses waiting for a decision, and the results of
 * decisions made on the phone. Approvals from the phone are carried out here as the person who linked this
 * computer to HQ (an owner or admin), and are recorded in the activity log as coming from the HQ phone. */
const crypto = require('crypto');

const VERSION = 1;
const TICK_MS = 60 * 1000;          // look for changes and phone approvals once a minute
const HEARTBEAT_MS = 5 * 60 * 1000; // send even without changes, so HQ can tell the computer is on

const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = () => b64u(crypto.randomBytes(32));

/* Sealed text: base64url(12-byte iv | ciphertext | 16-byte tag). The aad ties it to one company, one kind
 * and one computer, so an update cannot be passed off as another computer's or as a phone message. */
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
function buildUpdate(service, user, device, deviceName, appVersion, decisions, cache) {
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
  products.forEach(p => branches.forEach(b => {
    const q = Math.round((c.levels[p.code + '|' + b.id] || 0) * 1000) / 1000;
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
  const expensesAsked = s.listExpenses(user, { status: 'asked', limit: 60 }).map(e => ({ number: e.number, branch: e.branch || 'Shared', category: e.category, payee: e.payee, site: e.site, cents: e.amount_cents, by: e.asked_by_name, at: e.at }));
  return {
    v: VERSION, at: now.toISOString(), device, deviceName, appVersion, company: (ps.company && ps.company.name) || '', currency: ps.currency || 'KSh',
    vat: !!(ps.tax && ps.tax.enabled),
    // The newest sale per branch: when two computers both hold a branch, HQ shows the one that is selling there.
    branches: branches.map(b => ({ id: b.id, name: b.name, lastSaleAt: lastSale[b.id] || null })),
    today,
    days: dayList, daily: branches.map(b => ({ branch: b.name, cents: dayList.map(d => days[b.name + '|' + d] || 0) })),
    sales: s.listSales({ from: dayStart.toISOString(), limit: 80 }).map(x => ({ number: x.number, at: x.at, branch: x.branch, cashier: x.cashier, payment: x.payment, cents: x.total_cents, status: x.status })),
    shifts: branches.map(b => { const z = s.shiftStatus(b.id); return z ? { branch: b.name, by: z.openedBy, since: z.openedAt, expectedCashCents: z.expectedCashCents != null ? z.expectedCashCents : null } : null; }).filter(Boolean),
    stockValueCents: value, low: low.slice(0, 120), lowCount: low.length, productCount: products.length,
    requests, expensesAsked,
    decisions: (decisions || []).slice(-20)
  };
}

/* store: { load() -> conf|null, save(conf|null) }. fetch: the global fetch. */
function createHq(service, opts) {
  const o = opts || {};
  const fetchFn = o.fetch || fetch;
  let conf = o.store.load();
  let timer = null, busy = false;
  const st = { lastSentAt: null, lastError: null, lastCheckAt: null };
  let lastHash = null, lastSentMs = 0, lastMark = null;
  const cache = {};
  const breathe = () => new Promise(r => setImmediate(r)); // lets a sale on the till go first
  const decisions = (conf && conf.decisions) || [];

  function save() { o.store.save(conf); }
  function key() { return unb64u(conf.key); }
  function userError(msg) { const e = new Error(msg); e.userError = true; return e; }
  async function call(method, pathname, tok, body) {
    let r;
    try {
      r = await fetchFn(conf.relay + pathname, { method, headers: Object.assign({ Authorization: 'Bearer ' + tok }, body ? { 'Content-Type': 'text/plain' } : {}), body: body || undefined });
    } catch (e) { throw userError('No connection to Liquid HQ. This computer may be offline.'); }
    let x = null; try { x = await r.json(); } catch (e) { /* not json */ }
    if (!r.ok) throw userError((x && x.error) || ('Liquid HQ answered ' + r.status + '.'));
    return x;
  }
  function owner() {
    const u = conf && service.userById(conf.userId);
    if (!u || !u.active || ['owner', 'admin'].indexOf(u.role) < 0) throw userError('The person who linked this computer to HQ is no longer an active owner or admin. Link it again.');
    return u;
  }

  function status() {
    if (!conf) return { linked: false };
    return { linked: true, relay: conf.relay, device: conf.device, deviceName: conf.deviceName, since: conf.since, linkedBy: (service.userById(conf.userId) || {}).name || '',
      lastSentAt: st.lastSentAt, lastError: st.lastError, lastCheckAt: st.lastCheckAt };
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
    conf = Object.assign(c, { device: crypto.randomBytes(8).toString('hex'), deviceName: String(deviceName || 'Computer').slice(0, 60), userId: user.id, since: new Date().toISOString(), decisions: [] });
    try { save(); } catch (e) { conf = null; throw e; }
    service.auditNote(user, 'hq.link', null, { relay: conf.relay, device: conf.device });
    lastHash = null; lastMark = null;
    await tick().catch(() => {});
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
    service.auditNote(user, 'hq.phone-renew', null, null);
    return phoneLink();
  }
  async function leave(user) {
    if (!conf) return status();
    try { await call('DELETE', '/api/c/' + conf.company + '/snap/' + conf.device, conf.computerToken); } catch (e) { /* offline: the relay keeps the last update */ }
    service.auditNote(user, 'hq.leave', null, { device: conf.device });
    conf = null; save(); lastHash = null; lastMark = null;
    return status();
  }

  /* One round: carry out phone approvals, then send the update if anything changed (or every 5 minutes). */
  async function tick(force) {
    if (!conf || busy) return status();
    busy = true;
    try {
      st.lastCheckAt = new Date().toISOString();
      const u = owner();
      const inbox = await call('GET', '/api/c/' + conf.company + '/inbox/' + conf.device, conf.computerToken);
      for (const m of (inbox && inbox.messages) || []) {
        let msg = null;
        try { msg = unseal(key(), aadMsg(conf.company, conf.device), m.body); } catch (e) { msg = null; }
        if (msg && msg.t === 'decide' && msg.requestId) {
          let result;
          try {
            const r = service.decide(u, { requestId: msg.requestId, approve: !!msg.approve, note: ('From Liquid HQ phone. ' + String(msg.note || '')).trim().slice(0, 300) });
            result = { ok: true, text: (msg.approve ? 'Approved ' : 'Rejected ') + r.number + ' at ' + r.branch };
          } catch (e) { result = { ok: false, text: e.userError || e.name === 'UserError' ? e.message : 'Could not be done: ' + e.message }; }
          decisions.push(Object.assign({ id: msg.id || null, requestId: msg.requestId, at: new Date().toISOString() }, result));
          while (decisions.length > 20) decisions.shift();
          conf.decisions = decisions; save();
        }
        await call('DELETE', '/api/c/' + conf.company + '/inbox/' + conf.device + '/' + m.id, conf.computerToken);
      }
      // Nothing recorded since the last update and no heartbeat due: nothing to build.
      const mark = service.changeMark() + '|' + (decisions.length ? decisions[decisions.length - 1].at : '');
      if (!force && mark === lastMark && Date.now() - lastSentMs < HEARTBEAT_MS) { st.lastError = null; return status(); }
      await breathe();
      const update = buildUpdate(service, u, conf.device, conf.deviceName, o.appVersion || '', decisions, cache);
      const h = sha256(JSON.stringify(Object.assign({}, update, { at: null })));
      if (force || h !== lastHash || Date.now() - lastSentMs > HEARTBEAT_MS) {
        await call('PUT', '/api/c/' + conf.company + '/snap/' + conf.device, conf.computerToken, seal(key(), aadSnap(conf.company, conf.device), update));
        lastHash = h; lastSentMs = Date.now(); st.lastSentAt = new Date().toISOString();
      }
      lastMark = mark;
      st.lastError = null;
    } catch (e) {
      lastMark = null;
      st.lastError = e.userError ? e.message : 'Liquid HQ: ' + e.message;
    } finally { busy = false; }
    return status();
  }
  function startLoop() { if (!timer) { timer = setInterval(() => { tick().catch(() => {}); }, o.tickMs || TICK_MS); if (timer.unref) timer.unref(); } if (conf) tick().catch(() => {}); }
  function stopLoop() { if (timer) clearInterval(timer); timer = null; }
  return { status, create, join, computerCode, phoneLink, renewPhone, leave, tick, startLoop, stopLoop };
}

module.exports = { createHq, seal, unseal, aadSnap, aadMsg, cleanRelay, buildUpdate, b64u, unb64u, sha256 };
