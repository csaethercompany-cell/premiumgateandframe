'use strict';
/* Writes the data file away from the till (a worker thread), so a sale never waits for the disk.
 *
 * The till thread only takes a snapshot of the database (fast) and hands it over. Here it is encrypted,
 * written to "<file>.tmp", flushed to disk, and moved into place, keeping the last good copy as
 * "<file>.prev": exactly the same safe steps as before, only no longer in the way of the next press. */
const { parentPort } = require('worker_threads');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAGIC = Buffer.from('LQENC1\0\0');
function seal(key, plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), ct]);
}

parentPort.on('message', m => {
  try {
    const plain = Buffer.from(m.bytes.buffer, m.bytes.byteOffset, m.bytes.byteLength);
    const bytes = m.key ? seal(Buffer.from(m.key), plain) : plain;
    fs.mkdirSync(path.dirname(m.file), { recursive: true });
    const tmp = m.file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (fs.existsSync(m.file)) fs.renameSync(m.file, m.file + '.prev');
    fs.renameSync(tmp, m.file);
    parentPort.postMessage({ id: m.id, ok: true });
  } catch (e) {
    parentPort.postMessage({ id: m.id, ok: false, error: String(e && e.message || e) });
  }
});
