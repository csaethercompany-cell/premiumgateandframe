'use strict';
/* Employees selling from their own phones (Settings, Staff, Phone link), and shifts being optional.
 * An employee phone has its own key, only its one person can sign in on it, it never gets the copy of the data,
 * and the company design is changed on the main shop computer only. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const crypto = require('crypto');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');
const H = require('../core/hq');
const { createHqApp, aadAsk, aadAnswer } = require('../core/hq-app');

const UI = path.join(__dirname, '..', 'ui');

async function setup(type) {
  const db = await openDb(null);
  const api = createApi(db, {});
  assert.equal(api.call('setup', { company: { name: 'PGF' }, businessType: type || 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis'] }).ok, true);
  const kam = api.service.listBranches()[0].id;
  api.call('upsertProduct', { code: 'ROL', name: 'Roller', unit: 'pc', price: 1300, category: 'Hardware' });
  api.call('receiveGoods', { branchId: kam, supplier: 'X', lines: [{ code: 'ROL', qty: 10, unitCost: 700 }] });
  api.call('addUser', { name: 'Jane', role: 'cashier', pin: '5555' });
  api.call('addUser', { name: 'Peter', role: 'cashier', pin: '6666' });
  api.call('logout');
  return { db, api, kam };
}

function rig(t) {
  const key = crypto.randomBytes(32), company = 'c'.repeat(32), device = 'd'.repeat(16);
  const staffKey = crypto.randomBytes(32);
  const jane = t.api.service.listUsersForLogin().find(u => u.name === 'Jane');
  let staffOn = true;
  const sent = [];
  const app = createHqApp({ api: t.api, uiDir: UI, appVersion: '9.9.9', seal: H.seal, unseal: H.unseal, key: () => key, company: () => company, device: () => device,
    deviceName: () => 'Kamakis till', send: v => { sent.push(v); return true; },
    copy: async () => ({ gz: 'everything' }),
    staff: id => (id === 'a1b2c3d4e5f60718' && staffOn ? { id, key: staffKey, userId: jane.id, name: 'Jane' } : null) });
  const sid = crypto.randomBytes(16).toString('hex');
  let n = 0;
  async function ask(calls, o) {
    const x = o || {};
    const id = 'q' + (++n) + 'abcdefgh';
    const staff = x.staff === undefined ? 'a1b2c3d4e5f60718' : x.staff;
    const k = x.key || (staff ? staffKey : key);
    const tail = staff ? '|staff|' + staff : '';
    const body = H.seal(k, aadAsk(company, device, id) + (x.noTail ? '' : tail), { sid, name: '', ts: Date.now(), calls });
    const from = sent.length;
    await app.onRpc({ t: 'rpc', from: 'phone1', id, body, staff: staff || undefined });
    const mine = sent.slice(from).filter(m => m.id === id);
    if (!mine.length) return null;
    return H.unseal(k, aadAnswer(company, device, id) + tail, mine.sort((a, b) => a.i - b.i).map(m => m.body).join('')).r;
  }
  return { ask, jane, app, off: () => { staffOn = false; app.forgetStaff('a1b2c3d4e5f60718'); } };
}

test('employee phone: only that person signs in, sells under their name, no data copy, no settings', async () => {
  const t = await setup();
  const r = rig(t);
  // The sign-in screen shows only Jane.
  const users = (await r.ask([{ m: 'listUsersForLogin' }]))[0].value;
  assert.deepEqual(users.map(u => u.name), ['Jane']);
  const peter = t.api.service.listUsersForLogin().find(u => u.name === 'Peter');
  const charles = t.api.service.listUsersForLogin().find(u => u.name === 'Charles');
  assert.match((await r.ask([{ m: 'login', a: { userId: peter.id, pin: '6666' } }]))[0].error, /belongs to Jane/);
  assert.match((await r.ask([{ m: 'login', a: { userId: charles.id, pin: '1234' } }]))[0].error, /belongs to Jane/);
  assert.equal((await r.ask([{ m: 'login', a: { userId: r.jane.id, pin: '5555' } }]))[0].value.ok, true);
  // Sells with no shift (a hardware shop): the sale is Jane's.
  const sale = (await r.ask([{ m: 'completeSale', a: { branchId: t.kam, lines: [{ code: 'ROL', qty: 2 }], payment: 'cash', tendered: 3000 } }]))[0];
  assert.equal(sale.ok, true, sale.error);
  assert.equal(t.api.service.onHand('ROL', t.kam), 8);
  const row = t.db.get('SELECT user_id FROM sales WHERE id=?', [sale.value.id]);
  assert.equal(row.user_id, r.jane.id);
  // The whole data copy is never sent to an employee phone.
  assert.match((await r.ask([{ m: '__db', a: {} }]))[0].error, /Not on an employee/);
  // Settings and the company design are refused.
  assert.equal((await r.ask([{ m: 'updateSettings', a: { sales: { useShifts: true } } }]))[0].ok, false);
  // Her own look is hers to set.
  assert.equal((await r.ask([{ m: 'setMyPrefs', a: { mode: 'liquid' } }]))[0].ok, true);
});

test('employee phone: the company key or a missing staff tag gets nothing; switched off = nothing', async () => {
  const t = await setup();
  const r = rig(t);
  // Sealed with the staff key but without saying which phone: the computer cannot open it.
  assert.equal(await r.ask([{ m: 'listUsersForLogin' }], { noTail: true }), null);
  // An unknown employee phone id: nothing.
  assert.equal(await r.ask([{ m: 'listUsersForLogin' }], { staff: 'ffffffffffffffff' }), null);
  assert.equal((await r.ask([{ m: 'login', a: { userId: r.jane.id, pin: '5555' } }]))[0].value.ok, true);
  r.off();
  assert.equal(await r.ask([{ m: 'listProducts', a: {} }]), null);
});

test('the owner phone cannot change the company design; the main computer can', async () => {
  const t = await setup();
  const s = t.api.phoneSession('Liquid HQ phone', null);
  const charles = t.api.service.listUsersForLogin().find(u => u.name === 'Charles');
  assert.equal(s.call('login', { userId: charles.id, pin: '1234' }).value.ok, true);
  assert.match(s.call('updateSettings', { look: { primary: '#ff0000' } }).error, /main shop computer/);
  assert.equal(s.call('updateSettings', { sales: { allowNegativeStock: false } }).ok, true); // other settings still work
  assert.equal(t.api.call('login', { userId: charles.id, pin: '1234' }).value.ok, true);
  assert.equal(t.api.call('updateSettings', { look: { primary: '#ff0000' } }).ok, true);
});

test('shifts: off for a shop (sell without one), on for a bar, and the admin can switch them', async () => {
  const shop = await setup('hardware');
  const owner = shop.api.service.listUsersForLogin().find(u => u.name === 'Charles');
  shop.api.call('login', { userId: owner.id, pin: '1234' });
  assert.equal(shop.api.call('publicSettings').value.sales.shiftsOn, false);
  // Even with "start a shift before selling" left on from before, a shop sells without one while shifts are off.
  shop.api.call('updateSettings', { sales: { requireShift: true } });
  assert.equal(shop.api.call('completeSale', { branchId: shop.kam, lines: [{ code: 'ROL', qty: 1 }], payment: 'cash', tendered: 2000 }).ok, true);
  const on = shop.api.call('updateSettings', { sales: { useShifts: true, shiftsOn: false } }).value;
  assert.equal(on.sales.shiftsOn, true);
  assert.match(shop.api.call('completeSale', { branchId: shop.kam, lines: [{ code: 'ROL', qty: 1 }], payment: 'cash', tendered: 2000 }).error, /Start your shift/);

  const bar = await setup('bar');
  const o2 = bar.api.service.listUsersForLogin().find(u => u.name === 'Charles');
  bar.api.call('login', { userId: o2.id, pin: '1234' });
  assert.equal(bar.api.call('publicSettings').value.sales.shiftsOn, true);
  assert.equal(bar.api.call('updateSettings', { sales: { useShifts: false } }).value.sales.shiftsOn, false);
});
