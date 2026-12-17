'use strict';
/* Liquid on the owner's phone while the shop computer is off (core/offline-pack.js, copy-worker.js, offline-shims.js):
 * the phone runs the very same core on a copy of the data, so every number matches the computer's; the copy carries
 * no secrets and only the PIN of the person signed in on that phone; an action sent again later is done once. */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const zlib = require('zlib');
const path = require('path');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');
const H = require('../core/hq');
const { createHqApp, aadAsk, aadAnswer } = require('../core/hq-app');
const { buildPack, createCopier, extraFiles } = require('../core/offline-pack');

async function shop() {
  const db = await openDb(null);
  const api = createApi(db, {});
  assert.equal(api.call('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] }).ok, true);
  const [kam, kar] = api.service.listBranches().map(b => b.id);
  api.call('upsertProduct', { code: 'ROL', name: 'Roller', unit: 'pc', price: 1300, category: 'Hardware' });
  api.call('upsertProduct', { code: 'HNG', name: 'Hinge 4in', unit: 'pc', price: 250.5, category: 'Hardware' });
  api.call('receiveGoods', { branchId: kam, supplier: 'X', lines: [{ code: 'ROL', qty: 10, unitCost: 700 }, { code: 'HNG', qty: 40, unitCost: 120.25 }] });
  api.call('receiveGoods', { branchId: kar, supplier: 'Y', lines: [{ code: 'ROL', qty: 3, unitCost: 760 }] });
  api.call('addUser', { name: 'Jane', role: 'cashier', pin: '5555' });
  const sale = api.call('completeSale', { branchId: kam, lines: [{ code: 'ROL', qty: 2 }, { code: 'HNG', qty: 3 }], payments: [{ method: 'cash', amount: 3351.5 }] });
  assert.equal(sale.ok, true, sale.error);
  api.call('saveQuote', { branchId: kam, customer: 'Mr Otieno', validDays: 7, lines: [{ code: 'HNG', qty: 10 }] });
  // Settings only this computer keeps (M-Pesa keys) and a cloud token: must never reach a phone.
  db.tx(() => { db.run("INSERT INTO local_settings(key, value) VALUES ('mpesa', ?)", [JSON.stringify({ consumerSecret: 'TOPSECRET' })]); db.run("INSERT OR REPLACE INTO sync_state(key, value) VALUES ('token', 'TOKENSECRET')"); });
  const charles = api.service.listUsersForLogin().find(u => u.name === 'Charles').id;
  return { db, api, kam, kar, charles };
}

function phoneCore() {
  const win = {};
  new Function('window', buildPack('9.9.9').toString('utf8'))(win);
  return win.lqCore;
}

test('offline: the phone\'s scrypt and Buffer give exactly what Node gives', () => {
  const core = phoneCore();
  assert.ok(core && core.createApi && core.Db);
  // The shims live inside the pack; check them through a Db-free path: the same PIN hash the core makes.
  const win = {};
  new Function('window', buildPack('9.9.9').toString('utf8').replace("window.lqCore = {", 'window.t = { crypto, Buffer }; window.lqCore = {'))(win);
  for (const [pin, salt] of [['1234', 'ab'.repeat(16)], ['00000000', crypto.randomBytes(16).toString('hex')], ['5555', '']]) {
    assert.equal(win.t.crypto.scryptSync(pin, salt, 32).toString('hex'), crypto.scryptSync(pin, salt, 32).toString('hex'));
  }
  const B = win.t.Buffer;
  assert.equal(B.from('héllo').toString('base64'), Buffer.from('héllo').toString('base64'));
  assert.equal(B.from('68c3a96c6c6f', 'hex').toString(), 'héllo');
  assert.equal(B.from(Buffer.from('xyz').toString('base64'), 'base64').toString(), 'xyz');
  assert.equal(B.from('abcPNGtRNSx').indexOf(B.from('tRNS')), 6);
  assert.equal(win.t.crypto._sha256(new TextEncoder().encode('abc')).reduce((s, b) => s + b.toString(16).padStart(2, '0'), ''), crypto.createHash('sha256').update('abc').digest('hex'));
});

test('offline: the copy has no secrets, only the signed-in person\'s PIN, and is not sent again when unchanged', async () => {
  const t = await shop();
  const cp = createCopier(t.db, t.api.service, '9.9.9');
  const c = await cp.copy(t.charles, '');
  assert.ok(c.gz && c.mark && !c.same);
  const raw = zlib.gunzipSync(Buffer.from(c.gz, 'base64'));
  assert.ok(raw.indexOf('TOPSECRET') < 0 && raw.indexOf('TOKENSECRET') < 0, 'secrets must not be anywhere in the file, free space included');
  const SQL = await require('sql.js')({ locateFile: f => path.join(path.dirname(require.resolve('sql.js/dist/sql-wasm.js')), f) });
  const d = new SQL.Database(raw);
  const one = q => d.exec(q)[0];
  assert.equal(one('SELECT COUNT(*) FROM local_settings').values[0][0], 0);
  const pins = Object.fromEntries(one('SELECT name, pin_hash FROM users').values);
  assert.ok(pins.Charles.length === 64 && pins.Jane === '');
  assert.equal(one("SELECT value FROM sync_state WHERE key='capture'").values[0][0], '0');
  d.close();
  assert.deepEqual(await cp.copy(t.charles, c.mark), { same: true, mark: c.mark });
  // Nobody signed in on the phone: no PIN at all.
  const none = await createCopier(t.db, t.api.service, '9.9.9').copy(null, '');
  const d2 = new SQL.Database(zlib.gunzipSync(Buffer.from(none.gz, 'base64')));
  assert.equal(d2.exec("SELECT COUNT(*) FROM users WHERE pin_hash<>''")[0].values[0][0], 0);
  d2.close();
  cp.stop();
});

test('offline: the phone runs the same core on the copy, with the same numbers, the same sign-in and roles', async () => {
  const t = await shop();
  const cp = createCopier(t.db, t.api.service, '9.9.9');
  const c = await cp.copy(t.charles, '');
  cp.stop();
  const core = phoneCore();
  const SQL = await require('sql.js')({ locateFile: f => path.join(path.dirname(require.resolve('sql.js/dist/sql-wasm.js')), f) });
  const pdb = core.open(SQL, new Uint8Array(zlib.gunzipSync(Buffer.from(c.gz, 'base64'))));
  const papi = core.createApi(pdb, {});
  const ph = papi.phoneSession('phone offline');
  const jane = t.api.service.listUsersForLogin().find(u => u.name === 'Jane').id;
  assert.equal(ph.call('login', { userId: jane, pin: '5555' }).value.ok, false); // only the phone's own person
  assert.equal(ph.call('login', { userId: t.charles, pin: '0000' }).value.ok, false);
  assert.equal(ph.call('login', { userId: t.charles, pin: '1234' }).value.ok, true);
  t.api.call('login', { userId: t.charles, pin: '1234' });
  const J = v => JSON.parse(JSON.stringify(v));
  const reads = [['listProducts', {}], ['stockValuation'], ['profitAndLoss', {}], ['listSales', {}], ['listQuotes', {}], ['daySheet', { branchId: t.kam }],
    ['productDetail', { code: 'ROL' }], ['productHistory', { code: 'HNG' }], ['listBranches'], ['publicSettings'], ['checkNumbers'], ['salesBook', {}], ['listUsers'], ['inTransit'], ['whatToOrder', { branchId: t.kam }], ['listCustomers', {}], ['expenseSummary', {}], ['shiftStatus', { branchId: t.kam }]];
  for (const [m, a] of reads) {
    const here = t.api.call(m, a), there = ph.call(m, a);
    assert.equal(there.ok, here.ok, m + ': ' + (there.error || ''));
    assert.ok(here.ok, m + ' works on the computer: ' + (here.error || ''));
    if (m === 'listUsers') { assert.deepEqual(J(there.value).map(u => u.name), J(here.value).map(u => u.name)); continue; }
    const w = v => { const x = v === undefined ? null : J(v); if (x) { delete x.checkedAt; delete x.since; } return x; }; // the moment it was worked out differs by a millisecond
    assert.deepEqual(w(there.value), w(here.value), m + ' must match the computer exactly');
  }
});

test('offline: an action sent again from the phone (op id) is carried out once', async () => {
  const t = await shop();
  t.api.call('logout');
  const key = crypto.randomBytes(32), company = 'c'.repeat(32), device = 'd'.repeat(16);
  const sent = []; let kept = {}, ops = {};
  const make = () => createHqApp({ api: t.api, uiDir: path.join(__dirname, '..', 'ui'), appVersion: '9.9.9', seal: H.seal, unseal: H.unseal, key: () => key, company: () => company, device: () => device,
    deviceName: () => 'Kamakis till', send: v => { sent.push(v); return true; }, sessions: { load: () => kept, save: m => { kept = JSON.parse(JSON.stringify(m)); } },
    extra: extraFiles('9.9.9'), copy: createCopier(t.db, t.api.service, '9.9.9').copy, ops: { load: () => ops, save: m => { ops = JSON.parse(JSON.stringify(m)); } } });
  let app = make();
  const sid = crypto.randomBytes(16).toString('hex');
  let n = 0;
  async function ask(calls) {
    const id = 'q' + (++n) + 'abcdefgh';
    const from = sent.length;
    await app.onRpc({ t: 'rpc', from: 'p1', id, body: H.seal(key, aadAsk(company, device, id), { sid, name: 'Charles phone', ts: Date.now(), calls }) });
    const mine = sent.slice(from).filter(m => m.id === id).sort((a, b) => a.i - b.i);
    return H.unseal(key, aadAnswer(company, device, id), mine.map(m => m.body).join('')).r;
  }
  assert.equal((await ask([{ m: 'login', a: { userId: t.charles, pin: '1234' } }]))[0].value.ok, true);
  const before = t.api.service.listQuotes({}).length;
  const q = { branchId: t.kam, customer: 'Offline customer', validDays: 7, lines: [{ code: 'ROL', qty: 1 }] };
  const r1 = (await ask([{ m: 'saveQuote', a: q, op: 'op-12345678' }]))[0];
  assert.equal(r1.ok, true, r1.error);
  const r2 = (await ask([{ m: 'saveQuote', a: q, op: 'op-12345678' }]))[0];
  assert.deepEqual(r2, r1);
  app = make(); // the computer restarted
  const r3 = (await ask([{ m: 'saveQuote', a: q, op: 'op-12345678' }]))[0];
  assert.deepEqual(J(r3), J(r1));
  assert.equal(t.api.service.listQuotes({}).length, before + 1);
  // The phone's files include the core and SQLite.
  const man = (await ask([{ m: '__ui' }]))[0].value;
  assert.ok(['offline/core.js', 'offline/sql-wasm.js', 'offline/sql-wasm.wasm'].every(p => man.files.some(f => f[0] === p)));
  const got = (await ask([{ m: '__files', a: { paths: ['offline/core.js'] } }]))[0].value;
  assert.ok(Buffer.from(got['offline/core.js'], 'base64').toString().indexOf('window.lqCore') > 0);
  const cp = (await ask([{ m: '__db', a: {} }]))[0];
  assert.equal(cp.ok, true); assert.ok(cp.value.gz);
  assert.equal((await ask([{ m: '__db', a: { have: cp.value.mark } }]))[0].value.same, true);
});
function J(v) { return JSON.parse(JSON.stringify(v)); }

test('phone sale: the shop computer is asked to print it; status and printing by hand need a sign-in', async () => {
  const t = await shop();
  t.api.call('logout');
  const key = crypto.randomBytes(32), company = 'c'.repeat(32), device = 'd'.repeat(16);
  const sent = [], printed = [];
  const app = createHqApp({ api: t.api, uiDir: path.join(__dirname, '..', 'ui'), appVersion: '9.9.9', seal: H.seal, unseal: H.unseal, key: () => key, company: () => company, device: () => device,
    deviceName: () => 'Kamakis till', send: v => { sent.push(v); return true; }, sessions: { load: () => ({}), save: () => {} },
    shopPrint: (id, how) => { printed.push([id, how]); return { state: 'waiting' }; }, printStatus: id => ({ state: printed.some(p => p[0] === id) ? 'printed' : 'none' }) });
  const sid = crypto.randomBytes(16).toString('hex'); let n = 0;
  async function ask(calls) {
    const id = 'p' + (++n) + 'abcdefgh', from = sent.length;
    await app.onRpc({ t: 'rpc', from: 'p1', id, body: H.seal(key, aadAsk(company, device, id), { sid, name: 'phone', ts: Date.now(), calls }) });
    return H.unseal(key, aadAnswer(company, device, id), sent.slice(from).filter(m => m.id === id).sort((a, b) => a.i - b.i).map(m => m.body).join('')).r;
  }
  assert.equal((await ask([{ m: '__printStatus', a: { saleId: 'x' } }]))[0].ok, false); // not signed in
  await ask([{ m: 'login', a: { userId: t.charles, pin: '1234' } }]);
  const sale = (await ask([{ m: 'completeSale', a: { branchId: t.kam, lines: [{ code: 'ROL', qty: 1 }], payments: [{ method: 'cash', amount: 1300 }] } }]))[0];
  assert.equal(sale.ok, true, sale.error);
  assert.deepEqual(printed, [[sale.value.id, { auto: true }]]);
  assert.equal((await ask([{ m: '__printStatus', a: { saleId: sale.value.id } }]))[0].value.state, 'printed');
  await ask([{ m: '__shopPrint', a: { saleId: sale.value.id, copy: true } }]);
  assert.deepEqual(printed[1], [sale.value.id, { copy: true, manual: true }]);
  // A failed sale asks nothing to print.
  await ask([{ m: 'completeSale', a: { branchId: t.kam, lines: [{ code: 'ROL', qty: 1 }], payments: [{ method: 'cash', amount: 1 }] } }]);
  assert.equal(printed.length, 2);
});
