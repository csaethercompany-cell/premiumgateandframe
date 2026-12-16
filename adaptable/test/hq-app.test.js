'use strict';
/* The whole of Liquid on the owner's phone, through Liquid HQ (core/hq-app.js): the phone's questions are opened
 * only with the company key, answered as the person signed in on that phone, never done twice, refused when old,
 * and the screens' files are sent exactly as they are on this computer. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');
const H = require('../core/hq');
const { createHqApp, aadAsk, aadAnswer, uiManifest } = require('../core/hq-app');

const UI = path.join(__dirname, '..', 'ui');

async function setup() {
  const db = await openDb(null);
  const api = createApi(db, {});
  assert.equal(api.call('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis'] }).ok, true);
  const kam = api.service.listBranches()[0].id;
  api.call('upsertProduct', { code: 'ROL', name: 'Roller', unit: 'pc', price: 1300, category: 'Hardware' });
  api.call('receiveGoods', { branchId: kam, supplier: 'X', lines: [{ code: 'ROL', qty: 10, unitCost: 700 }] });
  api.call('addUser', { name: 'Jane', role: 'cashier', pin: '5555' });
  api.call('logout');
  const key = crypto.randomBytes(32), company = 'c'.repeat(32), device = 'd'.repeat(16);
  const sent = [];
  let kept = {};
  const make = () => createHqApp({ api, uiDir: UI, appVersion: '9.9.9', seal: H.seal, unseal: H.unseal, key: () => key, company: () => company, device: () => device,
    deviceName: () => 'Kamakis till', send: v => { sent.push(v); return true; }, sessions: { load: () => kept, save: m => { kept = JSON.parse(JSON.stringify(m)); } } });
  const app = make();
  const sid = crypto.randomBytes(16).toString('hex');
  let n = 0;
  // One question from the phone; returns the answers (joined from their parts and opened like the phone does).
  async function ask(calls, o) {
    const x = o || {};
    const id = x.id || 'q' + (++n) + 'abcdefgh';
    const body = H.seal(x.key || key, aadAsk(company, device, id), { sid: x.sid || sid, name: 'Charles phone', ts: x.ts || Date.now(), calls });
    const from = sent.length;
    await (x.app || app).onRpc({ t: 'rpc', from: 'phone1', id, body });
    const mine = sent.slice(from).filter(m => m.id === id);
    if (!mine.length) return null;
    assert.ok(mine.every(m => m.to === 'phone1' && m.n === mine.length));
    return H.unseal(key, aadAnswer(company, device, id), mine.sort((a, b) => a.i - b.i).map(m => m.body).join('')).r;
  }
  return { api, kam, app, ask, sent, make, sid, key };
}

test('HQ phone app: sign in with a PIN, sell, roles kept, answers sealed to that question', async () => {
  const t = await setup();
  const users = (await t.ask([{ m: 'listUsersForLogin' }]))[0].value;
  const jane = users.find(u => u.name === 'Jane'), charles = users.find(u => u.name === 'Charles');
  assert.equal((await t.ask([{ m: 'listProducts', a: {} }]))[0].ok, false); // not signed in yet
  // A cashier on the phone is a cashier: settings are refused.
  assert.equal((await t.ask([{ m: 'login', a: { userId: jane.id, pin: '0000' } }]))[0].value.ok, false);
  assert.equal((await t.ask([{ m: 'login', a: { userId: jane.id, pin: '5555' } }]))[0].value.ok, true);
  assert.equal((await t.ask([{ m: 'updateSettings', a: { company: { name: 'X' } } }]))[0].ok, false);
  await t.ask([{ m: 'logout' }]);
  assert.equal((await t.ask([{ m: 'login', a: { userId: charles.id, pin: '1234' } }]))[0].value.ok, true);
  // Several calls in one question, in order.
  const r = await t.ask([{ m: 'quote', a: { lines: [{ code: 'ROL', qty: 2 }] } }, { m: 'completeSale', a: { branchId: t.kam, lines: [{ code: 'ROL', qty: 2 }], payment: 'cash', tendered: 3000 } }]);
  assert.equal(r[0].value.totalCents, 260000);
  assert.equal(r[1].ok, true);
  assert.equal(t.api.service.onHand('ROL', t.kam), 8);
  // Things only the computer itself may do are refused on a phone.
  assert.match((await t.ask([{ m: 'cloudJoinCode', a: {} }]))[0].error, /only be done on the computer/);
  // The relay sees sealed text only.
  assert.ok(t.sent.every(m => !/Roller|Charles|PGF/.test(m.body)));
});

test('HQ phone app: a question asked twice is done once; old, wrong-key and swapped questions get nothing', async () => {
  const t = await setup();
  const users = (await t.ask([{ m: 'listUsersForLogin' }]))[0].value;
  await t.ask([{ m: 'login', a: { userId: users.find(u => u.name === 'Charles').id, pin: '1234' } }]);
  const sale = [{ m: 'completeSale', a: { branchId: t.kam, lines: [{ code: 'ROL', qty: 1 }], payment: 'cash', tendered: 2000 } }];
  const a1 = await t.ask(sale, { id: 'sameid12345' });
  const a2 = await t.ask(sale, { id: 'sameid12345' }); // the phone lost the connection and asked again
  assert.deepEqual(a2, a1);
  assert.equal(t.api.service.onHand('ROL', t.kam), 9);
  // Wrong key: no answer at all.
  assert.equal(await t.ask(sale, { key: crypto.randomBytes(32) }), null);
  // A question sealed for another id cannot be passed off under a new id.
  const body = H.seal(t.key, aadAsk('c'.repeat(32), 'd'.repeat(16), 'origid12345'), { sid: t.sid, ts: Date.now(), calls: sale });
  const before = t.sent.length;
  await t.app.onRpc({ t: 'rpc', from: 'phone1', id: 'otherid1234', body });
  assert.equal(t.sent.length, before);
  // Too old: refused with words, nothing done.
  const old = await t.ask(sale, { ts: Date.now() - 11 * 60 * 1000 });
  assert.equal(old[0].ok, false); assert.match(old[0].error, /clock/);
  assert.equal(t.api.service.onHand('ROL', t.kam), 9);
});

test('HQ phone app: signed in stays signed in after the computer restarts; other phones are not', async () => {
  const t = await setup();
  const users = (await t.ask([{ m: 'listUsersForLogin' }]))[0].value;
  await t.ask([{ m: 'login', a: { userId: users.find(u => u.name === 'Charles').id, pin: '1234' } }]);
  const again = t.make(); // the computer restarted
  assert.equal((await t.ask([{ m: 'me' }], { app: again }))[0].value.name, 'Charles');
  assert.equal((await t.ask([{ m: 'me' }], { app: again, sid: 'e'.repeat(32) }))[0].ok, false);
  again.forget(); // new phone link: everyone signs in again
  assert.equal((await t.ask([{ m: 'me' }], { app: again }))[0].ok, false);
});

test('HQ phone app: the screens are sent exactly as they are here, nothing outside them', async () => {
  const t = await setup();
  const man = (await t.ask([{ m: '__ui' }]))[0].value;
  assert.equal(man.version, uiManifest(UI, '9.9.9').version);
  assert.ok(man.files.find(f => f[0] === 'index.html') && man.files.find(f => f[0] === 'depth.js') && man.files.find(f => f[0] === 'looks.css'));
  const got = (await t.ask([{ m: '__files', a: { paths: ['app.js', 'fonts/inter.woff2', '../package.json', '/etc/passwd'] } }]))[0].value;
  assert.deepEqual(Object.keys(got).sort(), ['app.js', 'fonts/inter.woff2']);
  assert.ok(Buffer.from(got['app.js'], 'base64').equals(fs.readFileSync(path.join(UI, 'app.js'))));
  // A big answer arrives in parts and is whole again on the phone.
  const all = (await t.ask([{ m: '__files', a: { paths: man.files.map(f => f[0]) } }]))[0].value;
  assert.equal(Object.keys(all).length, man.files.length);
  assert.ok(t.sent.some(m => m.n > 1));
});
