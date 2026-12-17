'use strict';
/* The whole of Liquid on the owner's phone, from anywhere, through Liquid HQ.
 *
 * The phone runs the very same screens as this computer (the files in ui/, sent from here once per version and
 * kept on the phone), and every action they take is carried out here, exactly as if it were pressed on this
 * computer: the same sign-in with a PIN, the same roles, the same rules. A person signed in on the phone has
 * their own session, like a phone on the shop Wi-Fi (core/phone.js); things only the computer itself may do
 * (linking the cloud, M-Pesa keys, importing a whole business) are refused on a phone, as there.
 *
 * Every question and answer is sealed with the company's HQ key (AES-256-GCM) before it leaves; the relay only
 * hands sealed text from one socket to the other and keeps none of it. The aad ties each question to this
 * company, this computer and its own id, and each answer to that question, so nothing can be swapped. A question
 * is answered once: the same id again (the phone retrying after a lost connection) gets the same answer, without
 * doing anything twice. A question more than 10 minutes old is refused, so an old one cannot be replayed.
 *
 *   phone -> relay -> here   { t: 'rpc', from, id, body: seal(aadAsk, { sid, name, ts, calls: [{ m, a }] }) }
 *   here -> relay -> phone   { t: 'rpcr', to: from, id, i, n, body: part i of n of seal(aadAnswer, { r: [result] }) }
 *
 * An employee's phone (Settings, Staff, Phone link) works the same way with three differences: it has its own key
 * (never the company's), only that one person can sign in on it, and it never gets the copy of the data. Its
 * questions arrive with x.staff (the relay adds it), and o.staff(id) gives its key and person. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_AGE_MS = 10 * 60 * 1000;
const IDLE_MS = 12 * 3600 * 1000;      // a phone left alone this long signs in again
const KEEP_ANSWER_MS = 3 * 60 * 1000;  // a retried question within this time gets the same answer
const PART = 600000;                   // characters per socket message (the relay takes up to 1,000,000)
const MAX_CALLS = 40;

const aadAsk = (company, device, id) => 'lq-hq1|' + company + '|rpc|' + device + '|' + id;
const aadAnswer = (company, device, id) => 'lq-hq1|' + company + '|rpcr|' + device + '|' + id;
const staffTail = staff => (staff ? '|staff|' + staff : '');
// What an employee's phone may never ask for: the whole data (its copy) is for the owner's phone only.
const STAFF_REFUSED = ['__db'];
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

/* Every file of the screens, with a short hash of each; version changes whenever any file does. */
function uiManifest(uiDir, appVersion, extra) {
  const files = [];
  const walk = rel => fs.readdirSync(path.join(uiDir, rel), { withFileTypes: true }).forEach(d => {
    const r = rel ? rel + '/' + d.name : d.name;
    if (d.isDirectory()) return walk(r);
    if (!d.isFile() || /(^|\/)\./.test(r)) return;
    const buf = fs.readFileSync(path.join(uiDir, r));
    files.push([r, sha(buf).slice(0, 16), buf.length]);
  });
  walk('');
  // Liquid's own core and SQLite, so the phone can keep working on its copy of the data while this computer is off.
  Object.keys(extra || {}).forEach(r => files.push([r, sha(extra[r]).slice(0, 16), extra[r].length]));
  files.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return { version: String(appVersion || '0') + '-' + sha(JSON.stringify(files)).slice(0, 10), files };
}

/* o: { api, uiDir, appVersion, seal, unseal, key(), company(), device(), deviceName(), send(value) -> bool,
 *      sessions: { load() -> {}, save(map) },
 *      extra() -> { path: Buffer } (more files for the phone), copy(userId, have) -> Promise (core/offline-pack.js),
 *      ops: { load() -> {}, save(map) } (actions made on the phone while this computer was off, already carried out),
 *      shopPrint(saleId, { auto, manual, copy }) -> { state }, printStatus(saleId) -> { state, reason } (receipts printed here),
 *      staff(id) -> { key: Buffer, userId, name } | null (employee phones) } */
function createHqApp(o) {
  let manifest = null;
  const sessions = new Map();   // sid -> { s, seen, label }
  const done = new Map();       // id -> { at, parts|null }  (null while it is being worked on)
  let kept = (o.sessions && o.sessions.load()) || {}; // sha(sid) -> { u, seen }: sign-ins that outlive a restart

  let ops = (o.ops && o.ops.load()) || {}; // op id -> { at, r }
  const extra = () => (o.extra ? o.extra() : {});
  function ui() { if (!manifest) manifest = uiManifest(o.uiDir, o.appVersion, extra()); return manifest; }
  function files(list) {
    const m = ui(), known = new Set(m.files.map(f => f[0])), more = extra();
    const out = {}; let size = 0;
    (Array.isArray(list) ? list : []).slice(0, 400).forEach(p => {
      if (typeof p !== 'string' || !known.has(p)) return;
      if (Object.prototype.hasOwnProperty.call(more, p)) { if (size > 12e6) return; size += more[p].length; out[p] = more[p].toString('base64'); return; }
      const full = path.join(o.uiDir, p);
      if (!full.startsWith(o.uiDir + path.sep)) return;
      if (size > 12e6) return;
      const b = fs.readFileSync(full); size += b.length;
      out[p] = b.toString('base64');
    });
    return out;
  }
  function keep() {
    const now = Date.now();
    Object.keys(kept).forEach(k => { if (now - kept[k].seen > IDLE_MS) delete kept[k]; });
    if (o.sessions) { try { o.sessions.save(kept); } catch (e) { /* kept in memory */ } }
  }
  function session(sid, name, st) {
    const now = Date.now(), k = (st ? st.id + ':' : '') + sid;
    let x = sessions.get(k);
    if (x && now - x.seen > IDLE_MS) { sessions.delete(k); x = null; }
    if (!x) {
      const h = sha(k), was = kept[h] && now - kept[h].seen <= IDLE_MS ? kept[h].u : null;
      x = st ? { s: o.api.phoneSession((st.name || 'Employee') + '\'s phone', was, { onlyUser: st.userId }), seen: now, h, staff: st.id }
        : { s: o.api.phoneSession('Liquid HQ phone' + (name ? ' (' + name + ')' : ''), was), seen: now, h };
      sessions.set(k, x);
    }
    x.seen = now;
    return x;
  }
  /* Remember who is signed in on that phone (or that nobody is), so a restart of this computer keeps it. */
  function remember(x) {
    const u = x.s.userId();
    const had = kept[x.h];
    if (!u) { if (had) { delete kept[x.h]; keep(); } return; }
    if (!had || had.u !== u || Date.now() - had.seen > 10 * 60 * 1000) { kept[x.h] = { u, seen: Date.now() }; keep(); }
  }
  async function run(ask, st) {
    const x = session(ask.sid, String(ask.name || '').slice(0, 40), st);
    const out = [];
    for (const c of ask.calls.slice(0, MAX_CALLS)) {
      const m = String((c && c.m) || '');
      let r;
      try {
        if (st && STAFF_REFUSED.indexOf(m) >= 0) r = { ok: false, error: 'Not on an employee\'s phone.' };
        else if (m === '__ui') r = { ok: true, value: Object.assign({ device: o.device(), deviceName: o.deviceName() }, ui()) };
        else if (m === '__files') r = { ok: true, value: files(c.a && c.a.paths) };
        else if (m === '__ping') r = { ok: true, value: { at: Date.now(), signedIn: !!x.s.userId() } };
        // A receipt printed at the shop computer's receipt printer (core/hq-app.js o.shopPrint, main.js).
        else if (m === '__shopPrint') r = !x.s.userId() ? { ok: false, error: 'Please sign in.' } : o.shopPrint ? { ok: true, value: await o.shopPrint(String((c.a && c.a.saleId) || ''), { copy: !!(c.a && c.a.copy), manual: true }) } : { ok: false, error: 'This computer cannot print for phones.' };
        else if (m === '__printStatus') r = !x.s.userId() ? { ok: false, error: 'Please sign in.' } : { ok: true, value: o.printStatus ? o.printStatus(String((c.a && c.a.saleId) || '')) : { state: 'none' } };
        else if (m === '__db') r = o.copy ? { ok: true, value: await o.copy(x.s.userId(), String((c.a && c.a.have) || '')) } : { ok: false, error: 'This computer cannot send a copy.' };
        else if (c && typeof c.op === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(c.op)) r = await once(x, c.op, m, c.a || {});
        else r = await x.s.call(m, (c && c.a) || {});
        // A sale made on the phone: the shop computer prints its receipt, if it is set to (main.js decides).
        if (m === 'completeSale' && r && r.ok && r.value && r.value.id && o.shopPrint) { try { await o.shopPrint(r.value.id, { auto: true }); } catch (e) { /* the sale stands; printing is reported on its own */ } }
      } catch (e) { r = { ok: false, error: 'Something went wrong and nothing was saved. Details: ' + (e && e.message) }; }
      out.push(r);
    }
    remember(x);
    return out;
  }
  /* An action made on the phone while this computer was off, sent now. Its op id is kept for 60 days with the
     answer, so however many times the phone sends it (a lost answer, a phone that reopens), it is done once. */
  async function once(x, op, m, a) {
    if (ops[op]) return ops[op].r;
    ops[op] = { at: Date.now(), r: { ok: false, pending: true, error: 'Still being saved. Try again in a moment.' } };
    const r = await x.s.call(m, a);
    ops[op] = { at: Date.now(), r };
    const now = Date.now(), ks = Object.keys(ops);
    ks.forEach(k => { if (now - ops[k].at > 60 * 86400000) delete ops[k]; });
    if (o.ops) { try { o.ops.save(ops); } catch (e) { /* kept in memory */ } }
    return r;
  }
  function sendParts(to, id, parts) {
    parts.forEach((body, i) => o.send({ t: 'rpcr', to, id, i, n: parts.length, body }));
  }
  function tidy() {
    const now = Date.now();
    for (const [id, d] of done) {
      if (d.parts && now - d.at > KEEP_ANSWER_MS) d.parts = []; // the answer is let go; the id stays known
      if (now - d.at > MAX_AGE_MS + 60000) done.delete(id);
    }
  }
  async function onRpc(x) {
    const id = String(x.id || '');
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(id) || typeof x.body !== 'string' || typeof x.from !== 'string') return;
    const d = done.get(id);
    if (d) { if (d.parts && d.parts.length) sendParts(x.from, id, d.parts); return; } // asked again: same answer, nothing done twice
    // An employee's phone: its own key, known to this computer only while its link is on.
    const st = x.staff ? (o.staff ? o.staff(String(x.staff)) : null) : null;
    if (x.staff && !st) return;
    const k = st ? st.key : o.key(), tail = staffTail(st && st.id);
    let ask;
    try { ask = o.unseal(k, aadAsk(o.company(), o.device(), id) + tail, x.body); } catch (e) { return; } // not from a phone with the key
    if (!ask || typeof ask.sid !== 'string' || !/^[a-f0-9]{32}$/.test(ask.sid) || !Array.isArray(ask.calls)) return;
    if (!(Math.abs(Date.now() - (+ask.ts || 0)) <= MAX_AGE_MS)) {
      const parts = split(o.seal(k, aadAnswer(o.company(), o.device(), id) + tail, { r: ask.calls.map(() => ({ ok: false, error: 'This phone\'s clock is more than 10 minutes away from the shop computer\'s. Set the phone to set its time automatically, then try again.' })) }));
      return sendParts(x.from, id, parts);
    }
    done.set(id, { at: Date.now(), parts: null });
    tidy();
    const r = await run(ask, st);
    const parts = split(o.seal(k, aadAnswer(o.company(), o.device(), id) + tail, { r }));
    done.set(id, { at: Date.now(), parts });
    sendParts(x.from, id, parts);
  }
  function split(text) { const parts = []; for (let i = 0; i < text.length; i += PART) parts.push(text.slice(i, i + PART)); return parts.length ? parts : ['']; }
  /* Signed out everywhere (the phone link was renewed or HQ was left). */
  function forget() { sessions.clear(); done.clear(); kept = {}; keep(); }
  /* One employee's phone switched off: signed out at once. */
  function forgetStaff(id) {
    for (const [k, x] of sessions) if (x.staff === id) { sessions.delete(k); delete kept[x.h]; }
    keep();
  }
  // (ops are kept: an action already carried out must never be carried out again, whatever the link.)
  return { onRpc, forget, forgetStaff, manifest: ui, _sessions: () => sessions };
}

module.exports = { createHqApp, uiManifest, aadAsk, aadAnswer };
