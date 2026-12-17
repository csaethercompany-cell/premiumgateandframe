'use strict';
/* Makes the copy of the shop's data that the owner's phone keeps, away from the till (a worker thread), so a
 * sale never waits for it. The till thread only hands over a snapshot of the database (the same fast step the
 * background saver uses). Here, in a separate database:
 *   - what must never leave this computer is removed: M-Pesa keys and other settings kept only here, the cloud
 *     sign-in token, changes waiting for the cloud, website passwords, and the PIN of everyone except the person
 *     signed in on that phone (so only they can sign in on the phone while this computer is off);
 *   - VACUUM rewrites the file, so nothing removed is left behind in free space;
 *   - the result is compressed (gzip). The phone seals it with the company key before keeping it. */
const { parentPort } = require('worker_threads');
const zlib = require('zlib');
const path = require('path');

let SQL = null;
async function sql() {
  if (!SQL) {
    const initSqlJs = require('sql.js');
    const dist = path.dirname(require.resolve('sql.js/dist/sql-wasm.js'));
    SQL = await initSqlJs({ locateFile: f => path.join(dist, f) });
  }
  return SQL;
}

function strip(d, keepPinFor) {
  const has = t => d.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='" + t + "'").length > 0;
  const cols = t => (d.exec('PRAGMA table_info(' + t + ')')[0] || { values: [] }).values.map(r => r[1]);
  // Stop recording changes for the cloud first, so the steps below are not recorded as changes.
  if (has('sync_state')) {
    d.run("UPDATE sync_state SET value='0' WHERE key IN ('capture','applying')");
    d.run("UPDATE sync_state SET value=NULL WHERE key IN ('token','cursor')");
  }
  ['local_settings', 'sync_outbox', 'sync_feed', 'row_versions'].forEach(t => { if (has(t)) d.run('DELETE FROM ' + t); });
  const uc = cols('users');
  if (uc.indexOf('web_hash') >= 0) d.run('UPDATE users SET web_hash=NULL, web_salt=NULL');
  d.run("UPDATE users SET pin_salt='', pin_hash='' WHERE id IS NOT ?", [keepPinFor || null]);
  d.run('VACUUM');
}

parentPort.on('message', async m => {
  try {
    const S = await sql();
    const d = new S.Database(Buffer.from(m.bytes.buffer, m.bytes.byteOffset, m.bytes.byteLength));
    let out;
    try { strip(d, m.keepPinFor); out = d.export(); } finally { d.close(); }
    const gz = zlib.gzipSync(Buffer.from(out.buffer, out.byteOffset, out.byteLength), { level: 6 });
    parentPort.postMessage({ id: m.id, ok: true, gz: gz.toString('base64'), size: out.byteLength });
  } catch (e) {
    parentPort.postMessage({ id: m.id, ok: false, error: String(e && e.message || e) });
  }
});
