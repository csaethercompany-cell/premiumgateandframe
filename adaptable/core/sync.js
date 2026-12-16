'use strict';
/* Keeping every computer of one business in step, through the cloud.
 *
 * How it works
 *  - Triggers record every insert or update of a business table as a change: the whole row as JSON,
 *    a version number and the id of the computer that made it (its "origin").
 *  - Versions come from a Lamport clock: each change takes the highest version this computer has
 *    seen plus one. So a change made after seeing another one always wins over it, whatever the
 *    computers' clocks say. Two changes made without seeing each other are ordered by origin id,
 *    which every copy does the same way, so all copies end up identical.
 *  - Stock never conflicts: movements and batches are only ever added, and only the computer of
 *    the branch that owns the stock adds them (see ownsBranch in service.js).
 *  - The cloud keeps a full copy and a numbered list of changes (sync_feed). Each computer sends
 *    what it changed and reads the list from where it stopped last time.
 */
const crypto = require('crypto');

/* Business tables that travel, with their key columns. Columns in skip stay on this computer. */
const TABLES = {
  settings: { pk: ['key'] },
  branches: { pk: ['id'] },
  users: { pk: ['id'], skip: ['failed_attempts', 'locked_until'] },
  suppliers: { pk: ['id'] },
  products: { pk: ['code'] },
  batches: { pk: ['id'] },
  movements: { pk: ['id'], skip: ['seq'] },
  purchase_orders: { pk: ['id'] },
  po_lines: { pk: ['po_id', 'line_no'] },
  receipts: { pk: ['id'] },
  sales: { pk: ['id'] },
  sale_lines: { pk: ['sale_id', 'line_no'] },
  requests: { pk: ['id'] },
  transfers: { pk: ['id'] },
  transfer_lines: { pk: ['transfer_id', 'line_no'] },
  expenses: { pk: ['id'] },
  customers: { pk: ['id'] },
  sale_payments: { pk: ['sale_id', 'line_no'] },
  customer_payments: { pk: ['id'] },
  returns: { pk: ['id'] },
  return_lines: { pk: ['return_id', 'line_no'] },
  shifts: { pk: ['id'] },
  product_packs: { pk: ['product_code', 'name'] },
  quotes: { pk: ['id'] },
  quote_lines: { pk: ['quote_id', 'line_no'] },
  supplier_payments: { pk: ['id'] },
  jobs: { pk: ['id'] },
  job_moves: { pk: ['id'] },
  job_lines: { pk: ['move_id', 'line_no'] },
  agents: { pk: ['id'] },
  commissions: { pk: ['id'] },
  supplier_returns: { pk: ['id'] },
  supplier_return_lines: { pk: ['return_id', 'line_no'] },
  loyalty: { pk: ['id'] }
};
/* Order used when copying everything up for the first time, parents before children. */
const ORDER = Object.keys(TABLES);

/* Names that must be unique. If two computers each add "Bamburi" while offline, the row with the
 * larger id gets a short tag added to its name, on every copy, so nothing is lost or refused. */
const UNIQUE_NAMES = { branches: ['name', 'code'], users: ['name'], suppliers: ['name'], customers: ['name'], agents: ['name'] };

const colCache = new WeakMap();
function columns(db, tbl) {
  let m = colCache.get(db);
  if (!m) { m = {}; colCache.set(db, m); }
  if (!m[tbl]) {
    const skip = TABLES[tbl].skip || [];
    m[tbl] = db.all('PRAGMA table_info(' + tbl + ')').map(c => c.name).filter(n => skip.indexOf(n) < 0);
  }
  return m[tbl];
}

function getState(db, key) { const r = db.get('SELECT value FROM sync_state WHERE key=?', [key]); return r ? r.value : null; }
function setState(db, key, value) {
  db.run('INSERT INTO sync_state(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, value == null ? null : String(value)]);
}

function pkExpr(tbl, prefix) {
  const pk = TABLES[tbl].pk;
  return pk.length === 1 ? 'CAST(' + prefix + pk[0] + ' AS TEXT)' : 'json_array(' + pk.map(c => prefix + c).join(', ') + ')';
}

/* Drops and rebuilds the change-recording triggers, so they always match the current columns.
 * No OR REPLACE inside triggers: SQLite lets the outer statement's conflict rule (for example an
 * upsert) override it, so the old version row is deleted first instead. */
function installTriggers(db) {
  const colsCache = colCache.get(db); if (colsCache) colCache.delete(db);
  const when = "(SELECT value FROM sync_state WHERE key='capture')='1' AND (SELECT value FROM sync_state WHERE key='applying')='0'";
  ORDER.forEach(tbl => {
    const cols = columns(db, tbl);
    const json = 'json_object(' + cols.map(c => "'" + c + "', NEW." + c).join(', ') + ')';
    const body = `
      UPDATE sync_state SET value = CAST(value AS INTEGER) + 1 WHERE key='clock';
      INSERT INTO sync_outbox(tbl, pk, data, ver, origin) VALUES ('${tbl}', ${pkExpr(tbl, 'NEW.')}, ${json},
        (SELECT CAST(value AS INTEGER) FROM sync_state WHERE key='clock'), (SELECT value FROM sync_state WHERE key='origin'));
      DELETE FROM row_versions WHERE tbl='${tbl}' AND pk=${pkExpr(tbl, 'NEW.')};
      INSERT INTO row_versions(tbl, pk, ver, origin) VALUES ('${tbl}', ${pkExpr(tbl, 'NEW.')},
        (SELECT CAST(value AS INTEGER) FROM sync_state WHERE key='clock'), (SELECT value FROM sync_state WHERE key='origin'));`;
    db.sql.exec(`DROP TRIGGER IF EXISTS sync_i_${tbl}; DROP TRIGGER IF EXISTS sync_u_${tbl};
      CREATE TRIGGER sync_i_${tbl} AFTER INSERT ON ${tbl} WHEN ${when} BEGIN ${body} END;
      CREATE TRIGGER sync_u_${tbl} AFTER UPDATE ON ${tbl} WHEN ${when} BEGIN ${body} END;`);
  });
}

/* Puts every existing row in the outbox, for the first computer that links a business to the cloud. */
function queueEverything(db) {
  ORDER.forEach(tbl => {
    const cols = columns(db, tbl);
    const c = cols.find(x => TABLES[tbl].pk.indexOf(x) < 0) || cols[0];
    db.run('UPDATE ' + tbl + ' SET ' + c + '=' + c); // fires the update trigger once per row
  });
}

function isNewer(ver, origin, cur) {
  return !cur || ver > cur.ver || (ver === cur.ver && origin > cur.origin);
}

function upsert(db, tbl, data) {
  const cols = columns(db, tbl).filter(c => Object.prototype.hasOwnProperty.call(data, c));
  const pk = TABLES[tbl].pk;
  pk.forEach(k => { if (data[k] === undefined || data[k] === null) throw new Error('Change for ' + tbl + ' has no ' + k); });
  const set = cols.filter(c => pk.indexOf(c) < 0).map(c => c + '=excluded.' + c);
  db.run('INSERT INTO ' + tbl + ' (' + cols.join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')' +
    ' ON CONFLICT(' + pk.join(', ') + ')' + (set.length ? ' DO UPDATE SET ' + set.join(', ') : ' DO NOTHING'),
    cols.map(c => data[c]));
}

function tagged(value, id) { return String(value) + ' (' + String(id).slice(0, 4) + ')'; }

/* Writes one incoming row, settling clashes on unique names the same way on every copy. */
function writeRow(db, tbl, data) {
  for (let tries = 0; ; tries++) {
    try { upsert(db, tbl, data); return; } catch (e) {
      const m = /UNIQUE constraint failed: (\w+)\.(\w+)/.exec(e && e.message);
      const col = m && m[1] === tbl && (UNIQUE_NAMES[tbl] || []).indexOf(m[2]) >= 0 ? m[2] : null;
      if (!col || tries > 3) throw e;
      const other = db.get('SELECT id, ' + col + ' AS v FROM ' + tbl + ' WHERE ' + col + '=? AND id<>?', [data[col], data.id]);
      if (!other) throw e;
      if (String(data.id) > String(other.id)) data[col] = tagged(data[col], data.id);
      else db.run('UPDATE ' + tbl + ' SET ' + col + '=? WHERE id=?', [tagged(other.v, other.id), other.id]);
    }
  }
}

/* Applies changes from elsewhere. Returns the ones that were newer than what this copy held.
 * Everything happens in one transaction: either all of it lands, or none of it. */
function applyChanges(db, changes, onAccepted) {
  const accepted = [];
  if (!changes || !changes.length) return accepted;
  db.tx(() => {
    db.run('PRAGMA defer_foreign_keys = ON');
    setState(db, 'applying', '1');
    let clock = parseInt(getState(db, 'clock') || '0', 10);
    changes.forEach(c => {
      if (!Object.prototype.hasOwnProperty.call(TABLES, c.tbl)) throw new Error('Unknown table in change: ' + c.tbl);
      const ver = parseInt(c.ver, 10);
      if (!(ver > 0) || typeof c.origin !== 'string' || !c.origin) throw new Error('Change without a version or origin');
      if (ver > clock) clock = ver;
      const cur = db.get('SELECT ver, origin FROM row_versions WHERE tbl=? AND pk=?', [c.tbl, String(c.pk)]);
      if (!isNewer(ver, c.origin, cur)) return;
      const data = typeof c.data === 'string' ? JSON.parse(c.data) : c.data;
      const before = c.tbl === 'requests' || c.tbl === 'transfers' ? db.get('SELECT status FROM ' + c.tbl + ' WHERE id=?', [data.id]) : null;
      writeRow(db, c.tbl, data);
      db.run('INSERT OR REPLACE INTO row_versions(tbl, pk, ver, origin) VALUES (?,?,?,?)', [c.tbl, String(c.pk), ver, c.origin]);
      const a = { tbl: c.tbl, pk: String(c.pk), data, ver, origin: c.origin, before: before ? before.status : null };
      accepted.push(a);
      if (onAccepted) onAccepted(a);
    });
    setState(db, 'clock', String(clock));
    setState(db, 'applying', '0');
  });
  return accepted;
}

function outbox(db, limit) {
  return db.all('SELECT seq, tbl, pk, data, ver, origin FROM sync_outbox ORDER BY seq LIMIT ?', [limit || 500]);
}

function newId(bytes) { return crypto.randomBytes(bytes || 16).toString('hex'); }

/* ---------- the shop computer's side ---------- */

function linkInfo(db) {
  const url = getState(db, 'cloud_url');
  if (!url) return { linked: false };
  return {
    linked: true, cloudUrl: url, companyId: getState(db, 'company_id'), branchId: getState(db, 'branch_id'),
    lastSyncAt: getState(db, 'last_sync_at'), lastError: getState(db, 'last_error'),
    waiting: db.get('SELECT COUNT(*) AS n FROM sync_outbox').n
  };
}

function cleanUrl(u) {
  const s = String(u || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+(:\d+)?(\/[^\s]*)?$/i.test(s)) { const e = new Error('Please type the cloud address, for example http://127.0.0.1:8787'); e.userError = true; throw e; }
  // Anything leaving the shop's own network must be encrypted on the way (https).
  const host = /^https?:\/\/([^/:]+)/i.exec(s)[1].toLowerCase();
  const local = host === 'localhost' || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (/^http:/i.test(s) && !local) { const e = new Error('The cloud address must start with https:// so the data is encrypted on the way.'); e.userError = true; throw e; }
  return s;
}

async function post(url, path, body, token) {
  let res;
  try {
    res = await fetch(url + path, {
      method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
      body: JSON.stringify(body || {}), signal: AbortSignal.timeout(30000)
    });
  } catch (e) {
    const err = new Error('Could not reach the cloud at ' + url + '. Check the internet connection and the address.'); err.userError = true; err.offline = true; throw err;
  }
  let json = null;
  try { json = await res.json(); } catch (_) { /* not JSON */ }
  if (!res.ok || !json || json.ok === false) {
    const err = new Error((json && json.error) || ('The cloud answered ' + res.status + '.')); err.userError = true; err.status = res.status; throw err;
  }
  return json;
}

function startLink(db, info) {
  db.tx(() => {
    setState(db, 'origin', info.origin);
    setState(db, 'cloud_url', info.cloudUrl);
    setState(db, 'token', info.token);
    setState(db, 'company_id', info.companyId);
    setState(db, 'branch_id', info.branchId);
    setState(db, 'cursor', '0');
    setState(db, 'last_error', null);
    setState(db, 'capture', '1');
  });
}

/* The sync client for one shop computer. service is createService(db). */
function createSyncClient(db, service) {
  let running = null;

  /* First computer: link this business to a new cloud account using the key the seller gave. */
  async function activate(input) {
    if (linkInfo(db).linked) fail('This computer is already linked to the cloud.');
    const url = cleanUrl(input.cloudUrl);
    const branch = db.get('SELECT * FROM branches WHERE id=? AND active=1', [input.branchId]);
    if (!branch) fail('Choose the branch this computer is at.');
    const origin = 'd-' + newId(8);
    const r = await post(url, '/sync/v1/activate', { companyKey: String(input.companyKey || '').trim(), branchId: branch.id, origin, deviceName: input.deviceName || '' });
    startLink(db, { origin, cloudUrl: url, token: r.token, companyId: r.companyId, branchId: branch.id });
    db.tx(() => queueEverything(db));
    return syncNow();
  }

  /* Another computer: join an existing business with a code made for its branch. */
  async function join(input) {
    if (linkInfo(db).linked) fail('This computer is already linked to the cloud.');
    if (db.get('SELECT 1 AS x FROM users LIMIT 1') || db.get('SELECT 1 AS x FROM movements LIMIT 1')) fail('This computer already has a business on it. Joining needs a fresh install.');
    const url = cleanUrl(input.cloudUrl);
    const origin = 'd-' + newId(8);
    const r = await post(url, '/sync/v1/join', { code: String(input.code || '').trim(), origin, deviceName: input.deviceName || '' });
    startLink(db, { origin, cloudUrl: url, token: r.token, companyId: r.companyId, branchId: r.branchId });
    return syncNow();
  }

  async function joinCode(branchId) {
    const li = linkInfo(db);
    if (!li.linked) fail('Link this computer to the cloud first.');
    return post(li.cloudUrl, '/sync/v1/join-code', { branchId }, getState(db, 'token'));
  }

  /* Sends what changed here and takes in what changed elsewhere. Only one run at a time. */
  function syncNow() {
    if (!running) running = runOnce().finally(() => { running = null; });
    return running;
  }

  async function runOnce() {
    const li = linkInfo(db);
    if (!li.linked) return { linked: false };
    const received = [];
    try {
      for (let round = 0; round < 200; round++) {
        const out = outbox(db, 500);
        const res = await post(li.cloudUrl, '/sync/v1/exchange', { changes: out, cursor: parseInt(getState(db, 'cursor') || '0', 10) }, getState(db, 'token'));
        db.tx(() => {
          if (out.length) db.run('DELETE FROM sync_outbox WHERE seq<=?', [out[out.length - 1].seq]);
          applyChanges(db, res.changes, a => received.push(a));
          setState(db, 'cursor', String(res.cursor));
        });
        if (out.length < 500 && !res.more) break;
      }
      const applied = service.applyPending();
      db.tx(() => { setState(db, 'last_sync_at', new Date().toISOString()); setState(db, 'last_error', null); });
      // Anything carried out just now goes up straight away.
      if (applied.length && outbox(db, 1).length) {
        const out = outbox(db, 500);
        await post(li.cloudUrl, '/sync/v1/exchange', { changes: out, cursor: parseInt(getState(db, 'cursor') || '0', 10) }, getState(db, 'token'))
          .then(res => db.tx(() => {
            db.run('DELETE FROM sync_outbox WHERE seq<=?', [out[out.length - 1].seq]);
            applyChanges(db, res.changes, a => received.push(a));
            setState(db, 'cursor', String(res.cursor));
          }));
      }
      return { linked: true, received, applied, events: describe(db, received, applied) };
    } catch (e) {
      db.tx(() => setState(db, 'last_error', e.message));
      if (e.status === 401) db.tx(() => setState(db, 'last_error', 'The cloud no longer accepts this computer. Another computer may have been linked to this branch.'));
      throw e;
    }
  }

  return { activate, join, joinCode, syncNow, status: () => linkInfo(db) };
}

/* Turns what just arrived into short messages for the people at this computer. */
function describe(db, received, applied) {
  const mine = getState(db, 'branch_id');
  const ev = [];
  const name = id => { const b = id ? db.get('SELECT name FROM branches WHERE id=?', [id]) : null; return b ? b.name : 'another branch'; };
  received.forEach(a => {
    const d = a.data;
    const what = a.tbl !== 'requests' ? '' : d.kind === 'transfer' ? 'stock from ' + name(d.branch_id) + ' to ' + name(d.to_branch_id) : d.kind === 'adjust' ? 'stock count at ' + name(d.branch_id) : 'void a sale at ' + name(d.branch_id);
    if (a.tbl === 'requests' && d.status === 'pending' && a.before === null) ev.push({ kind: 'request', title: 'Waiting for approval', body: d.number + ': ' + what });
    if (a.tbl === 'requests' && a.before === 'pending' && (d.status === 'approved' || d.status === 'rejected') && (d.branch_id === mine || d.to_branch_id === mine))
      ev.push({ kind: 'decision', title: 'Request ' + d.status, body: d.number + (d.decision_note ? ': ' + d.decision_note : '') });
    if (a.tbl === 'transfers' && d.status === 'in_transit' && a.before === null && d.to_branch === mine)
      ev.push({ kind: 'transfer', title: 'Stock on the way', body: d.number + ' from ' + name(d.from_branch) + '. Count it and confirm when it arrives.' });
    if (a.tbl === 'transfers' && a.before === 'in_transit' && d.status !== 'in_transit' && d.from_branch === mine)
      ev.push({ kind: 'received', title: d.status === 'received' ? 'Transfer received' : 'Transfer received short', body: d.number + ' at ' + name(d.to_branch) });
  });
  applied.forEach(x => ev.push({ kind: 'applied', title: x.ok ? 'Approved change carried out' : 'Approved change could not be done', body: x.number + (x.ok ? '' : ': ' + x.error) }));
  return ev;
}

function fail(msg) { const e = new Error(msg); e.userError = true; throw e; }

module.exports = { TABLES, installTriggers, queueEverything, applyChanges, outbox, getState, setState, linkInfo, createSyncClient, newId };
