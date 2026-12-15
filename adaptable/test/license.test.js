'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../core/license');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');
const { createCloud } = require('../cloud/server');

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const PUB = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PRIV = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const lic = (over) => L.sign(Object.assign({ id: 'abc', company: 'Shop', plan: 'business', branches: 2, expires: '2027-12-31', issued: '2026-12-09' }, over), PRIV);

test('licence codes: signed, checked offline, tamper-proof', () => {
  const code = lic();
  assert.equal(L.verify(code, PUB).company, 'Shop');
  const [h, body, sig] = code.split('.');
  const forged = h + '.' + Buffer.from(JSON.stringify(Object.assign(JSON.parse(Buffer.from(body, 'base64').toString()), { branches: 99 }))).toString('base64url') + '.' + sig;
  assert.throws(() => L.verify(forged, PUB), /not valid/);
  assert.throws(() => L.verify(code), /not valid/, 'a code signed by another key fails against the real seller key');
  assert.deepEqual(L.status(code, '2027-12-20', '2026-01-01', PUB).state, 'expiring');
  assert.deepEqual(L.status(code, '2028-01-01', '2026-01-01', PUB).state, 'expired');
  assert.deepEqual([L.status('', '2026-12-10', '2026-12-01').state, L.status('', '2026-12-10', '2026-12-01').daysLeft], ['trial', 21]);
  assert.equal(L.status('garbage', '2027-01-05', '2026-12-01').state, 'trial_over');
});

test('owner adds a licence; the branch limit applies; selling still works when it lapses', async () => {
  let clock = Date.parse('2026-12-09T08:00:00Z');
  const now = () => new Date(clock += 1000).toISOString();
  const db = await openDb(null);
  const s = createService(db, { now, licenceKey: PUB });
  s.setup({ company: { name: 'Shop' }, owner: { name: 'Owner', pin: '1234' }, branches: ['A', 'B'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  assert.equal(s.publicSettings().licence.state, 'trial');
  assert.throws(() => s.setLicence(owner, { code: lic({ branches: 1 }) }), /covers 1 branch, but you have 2/);
  s.setLicence(owner, { code: lic() });
  const st = s.publicSettings().licence;
  assert.deepEqual([st.state, st.company, st.branches, st.expires], ['active', 'Shop', 2, '2027-12-31']);
  assert.throws(() => s.addBranch(owner, { name: 'C' }), /licence covers 2 branches/);
  clock = Date.parse('2028-02-01T08:00:00Z');
  assert.equal(s.publicSettings().licence.state, 'expired');
  s.upsertProduct(owner, { code: 'X', name: 'X', price: 10 });
  s.addOpeningStock(owner, { branchId: s.listBranches()[0].id, lines: [{ code: 'X', qty: 1, unitCost: 5 }] });
  assert.equal(s.completeSale(owner, { branchId: s.listBranches()[0].id, lines: [{ code: 'X', qty: 1 }] }).total_cents, 1000);
});

test('the seller page takes only the real seller key and issues licences that verify', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adp-lic-'));
  const cloud = await createCloud({ port: 0, dataDir: dir, licenceKey: PUB });
  const url = await cloud.start();
  const post = (p, f) => fetch(url + p, { method: 'POST', body: new URLSearchParams(f), headers: { Origin: url } }).then(r => r.text());
  const other = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  assert.match(await post('/operator/key', { pem: other }), /not the Adaptable seller key/);
  assert.match(await post('/operator/key', { pem: PRIV }), /Seller key saved/);
  const html = await post('/operator/licence', { company: 'Mama Mboga Ltd', plan: 'starter', branches: '3', months: '12' });
  const code = /<textarea[^>]*>([^<]+)<\/textarea>/.exec(html)[1];
  const p = L.verify(code, PUB);
  assert.deepEqual([p.company, p.plan, p.branches], ['Mama Mboga Ltd', 'starter', 3]);
  assert.equal(cloud.registry.all('SELECT company FROM licences').length, 1);
  await cloud.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});
