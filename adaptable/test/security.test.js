'use strict';
/* Data locked on disk, a record of activity that can only grow, and sync only over https. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { openDb, isEncrypted } = require('../core/db');
const { createService } = require('../core/service');
const { createSyncClient } = require('../core/sync');

function tmpFile() { return path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lq-')), 'shop.sqlite'); }
function setUp(db) {
  const s = createService(db, {});
  s.setup({ company: { name: 'Secret Hardware' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Main'] });
  return s;
}

test('with a key the data file on disk is encrypted, opens only with that key, and refuses a tampered file', async () => {
  const file = tmpFile(), key = crypto.randomBytes(32);
  const db = await openDb(file, undefined, { key });
  setUp(db);
  db.close();
  const raw = fs.readFileSync(file);
  assert.ok(isEncrypted(raw));
  assert.equal(raw.includes(Buffer.from('Secret Hardware')), false, 'the company name cannot be read from the file');
  assert.equal(raw.includes(Buffer.from('SQLite format')), false);
  const again = await openDb(file, undefined, { key });
  assert.equal(createService(again, {}).publicSettings().company.name, 'Secret Hardware');
  await assert.rejects(openDb(file), /locked to the computer/);
  await assert.rejects(openDb(file, undefined, { key: crypto.randomBytes(32) }), /could not be unlocked/);
  const bad = Buffer.from(raw); bad[bad.length - 5] ^= 1; fs.writeFileSync(file, bad); fs.rmSync(file + '.prev', { force: true });
  await assert.rejects(openDb(file, undefined, { key }), /could not be unlocked/);
});

test('an older unencrypted file opens and is locked on its next save', async () => {
  const file = tmpFile(), key = crypto.randomBytes(32);
  const plain = await openDb(file);
  setUp(plain); plain.close();
  assert.equal(isEncrypted(fs.readFileSync(file)), false);
  const db = await openDb(file, undefined, { key });
  assert.equal(createService(db, {}).publicSettings().company.name, 'Secret Hardware');
  db.persist();
  assert.equal(isEncrypted(fs.readFileSync(file)), true);
});

test('the activity record and returned lines can only grow', async () => {
  const db = await openDb(null);
  const s = setUp(db);
  const owner = s.userById(s.listUsersForLogin()[0].id);
  s.login(owner.id, '0000');
  assert.ok(db.get("SELECT COUNT(*) AS n FROM audit WHERE action='login.failed'").n >= 1);
  assert.throws(() => db.run("UPDATE audit SET action='nothing'"), /can never be changed/);
  assert.throws(() => db.run("DELETE FROM audit WHERE action='login.failed'"), /can never be deleted/);
  assert.deepEqual(db.all("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'guard_return_line%' ORDER BY name").map(r => r.name), ['guard_return_line_delete', 'guard_return_line_edit']);
});

test('five wrong PINs lock the person out for five minutes', async () => {
  const db = await openDb(null);
  const s = setUp(db);
  const owner = s.userById(s.listUsersForLogin()[0].id);
  for (let i = 0; i < 4; i++) assert.equal(s.login(owner.id, '9999').ok, false);
  assert.match(s.login(owner.id, '9999').message, /Locked for 5 minutes/);
  assert.throws(() => s.login(owner.id, '1234'), /Too many wrong PINs/);
});

test('the cloud address must be https, except on this computer or the shop network', async () => {
  const db = await openDb(null);
  setUp(db);
  const c = createSyncClient(db, {});
  await assert.rejects(c.activate({ cloudUrl: 'http://liquid.example.com', companyKey: 'x' }), /must start with https/);
  for (const u of ['http://127.0.0.1:8787', 'http://192.168.1.20:8787', 'http://localhost:8787', 'https://cloud.example.com']) {
    await assert.rejects(c.activate({ cloudUrl: u, companyKey: 'x', branchId: 'nope' }), e => !/must start with https/.test(e.message));
  }
});
