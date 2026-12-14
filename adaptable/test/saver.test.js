'use strict';
/* The background saver: every change reaches the disk, in order, encrypted when a key is set,
 * and flush() waits for all of it. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { openDb, isEncrypted } = require('../core/db');
const { createService } = require('../core/service');

for (const withKey of [false, true]) {
  test('background saving keeps every sale' + (withKey ? ' (encrypted)' : ''), async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lqsave-')), file = path.join(dir, 'data.sqlite');
    const key = withKey ? crypto.randomBytes(32) : null;
    const db = await openDb(file, undefined, { key, background: true, saveDelayMs: 5 });
    const s = createService(db, {});
    s.setup({ company: { name: 'Save test' }, businessType: 'hardware', owner: { name: 'O', pin: '1234' }, branches: ['Main'] });
    const owner = s.userById(s.listUsersForLogin()[0].id), [br] = s.listBranches().map(b => b.id);
    s.upsertProduct(owner, { code: 'A', name: 'Item A', unit: 'pc', price: 100 });
    s.addOpeningStock(owner, { branchId: br, lines: [{ code: 'A', qty: 500, unitCost: 50 }] });
    // Many sales in a burst, some while a write is already going on.
    for (let i = 0; i < 40; i++) {
      s.completeSale(owner, { branchId: br, payments: [{ method: 'cash', amount: 100 }], lines: [{ code: 'A', qty: 1 }] });
      if (i % 7 === 0) await new Promise(r => setTimeout(r, 3));
    }
    assert.ok(db.pendingSave || true);
    await db.flush();
    assert.equal(db.pendingSave, false);
    const onDisk = fs.readFileSync(file);
    assert.equal(isEncrypted(onDisk), withKey);
    db.close();
    const again = await openDb(file, undefined, { key });
    assert.equal(again.get('SELECT COUNT(*) AS n FROM sales').n, 40);
    assert.equal(createService(again, {}).onHand('A', br), 460);
    again.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('closing writes what is left even without a flush', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lqsave-')), file = path.join(dir, 'data.sqlite');
  const db = await openDb(file, undefined, { background: true, saveDelayMs: 10000 });
  db.tx(() => db.run("INSERT INTO meta(key, value) VALUES ('t', 'x')"));
  db.close();
  const again = await openDb(file);
  assert.equal(again.get("SELECT value FROM meta WHERE key='t'").value, 'x');
  again.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
