'use strict';
/* Phone access: only a phone that opened the secret link gets in, each phone has its own sign-in,
 * the computer's own sign-in is untouched, and turning it off shuts every phone out. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');
const { createPhoneAccess, isPrivate } = require('../core/phone');

test('phone access: secret link, own session per phone, PIN sign-in, off locks everyone out', async () => {
  const db = await openDb(null);
  const api = createApi(db, {});
  assert.equal(api.call('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis'] }).ok, true);
  const owner = api.signedInUserId();
  api.call('addUser', { name: 'Duta', role: 'cashier', pin: '5555' });
  const duta = api.service.listUsersForLogin().find(u => u.name === 'Duta').id;

  const ph = createPhoneAccess(api, { uiDir: path.join(__dirname, '..', 'ui'), port: 18790, host: '127.0.0.1' });
  const st = await ph.start();
  assert.equal(st.on, true);
  const base = 'http://127.0.0.1:' + st.port;
  const link = base + '/p/' + ph._secretForTest() + '/';
  // Without the link: nothing, not even the screens.
  assert.equal((await fetch(base + '/')).status, 403);
  assert.equal((await fetch(base + '/api/listUsersForLogin', { method: 'POST', body: '{}' })).status, 403);
  assert.equal((await fetch(base + '/p/' + 'a'.repeat(32) + '/', { redirect: 'manual' })).status, 403);
  // The link without its last slash goes to the screens.
  assert.equal((await fetch(link.slice(0, -1), { redirect: 'manual' })).headers.get('location'), '/p/' + ph._secretForTest() + '/');
  assert.equal(st.localUrl, 'http://127.0.0.1:18790/p/' + ph._secretForTest() + '/');
  // Opening the link: screens come back and this phone gets its own cookie, for this link only.
  const open = await fetch(link);
  assert.equal(open.status, 200);
  assert.match(await open.text(), /<div id="root">/);
  const cookie = open.headers.get('set-cookie').split(';')[0];
  assert.match(cookie, /^lq_phone=[a-f0-9]{48}$/);
  assert.match(open.headers.get('set-cookie'), /HttpOnly/);
  assert.match(open.headers.get('set-cookie'), new RegExp('Path=/p/' + ph._secretForTest() + '/'));
  const call = (c, m, a) => fetch(link + 'api/' + m, { method: 'POST', headers: { Cookie: c }, body: JSON.stringify(a || {}) }).then(r => r.json());
  assert.equal((await fetch(link + 'style.css', { headers: { Cookie: cookie } })).status, 200);
  assert.equal((await fetch(link + '..%2Fcore%2Fdb.js', { headers: { Cookie: cookie } })).status, 404);

  // Signed out until a PIN is typed; a wrong PIN does nothing.
  assert.equal((await call(cookie, 'listProducts', {})).ok, false);
  assert.equal((await call(cookie, 'login', { userId: duta, pin: '0000' })).value.ok, false);
  assert.equal((await call(cookie, 'login', { userId: duta, pin: '5555' })).value.ok, true);
  assert.equal((await call(cookie, 'listProducts', {})).ok, true);
  // A cashier on the phone is still a cashier; things done at the computer only are refused.
  assert.equal((await call(cookie, 'updateSettings', { tax: { vatRegistered: true } })).ok, false);
  assert.match((await call(cookie, 'cloudJoinCode', {})).error, /computer itself/);
  // The computer's own sign-in did not change.
  assert.equal(api.signedInUserId(), owner);
  // A second phone has its own session.
  // A second phone (or the same iPhone opening it from its Home Screen, with no cookie) has its own session.
  const open2 = await fetch(link);
  const cookie2 = open2.headers.get('set-cookie').split(';')[0];
  assert.notEqual(cookie2, cookie);
  assert.equal((await call(cookie2, 'listProducts', {})).ok, false, 'second phone is not signed in');
  assert.equal(ph.status().phones, 1);
  // The sign-in from a phone is in the activity record.
  assert.ok(db.get("SELECT 1 AS x FROM audit WHERE action='phone.signin'"));

  // Off: everyone out; on again: old links and cookies no longer work.
  await ph.stop();
  await assert.rejects(fetch(base + '/', { headers: { Cookie: cookie } }));
  const st2 = await ph.start();
  const base2 = 'http://127.0.0.1:' + st2.port;
  assert.equal((await fetch(link.replace(base, base2), { headers: { Cookie: cookie } })).status, 403, 'old link refused after off and on');
  assert.equal((await fetch(base2 + '/p/' + ph._secretForTest() + '/')).status, 200, 'new link works');
  await ph.stop();
});

test('only the shop\'s own network addresses are let in', () => {
  ['127.0.0.1', '::1', '192.168.1.20', '10.0.0.5', '172.16.4.1', '172.31.255.1', '::ffff:192.168.0.7', 'fe80::1', 'fd12::3'].forEach(a => assert.equal(isPrivate(a), true, a));
  ['8.8.8.8', '172.32.0.1', '41.90.1.2', '::ffff:41.90.1.2', '2001:db8::1'].forEach(a => assert.equal(isPrivate(a), false, a));
});

test('phone from anywhere: own door on this computer only, same link after restart, https-only cookie', async () => {
  const { cleanAddress } = require('../core/phone');
  const db = await openDb(null);
  const api = createApi(db, {});
  assert.equal(api.call('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis'] }).ok, true);
  const owner = api.signedInUserId();
  const secret = 'b'.repeat(32);
  const any = createPhoneAccess(api, { uiDir: path.join(__dirname, '..', 'ui'), port: 18791, anywhere: true, secret, address: 'https://liquid.example.co.ke' });
  const st = await any.start();
  assert.equal(any._secretForTest(), secret);
  assert.equal(st.url, 'https://liquid.example.co.ke/p/' + secret + '/');
  const link = 'http://127.0.0.1:18791/p/' + secret + '/';
  // A tunnel on this computer brings the phone in; its cookie is https-only and nothing leaks the link onwards.
  const open = await fetch(link, { headers: { 'cf-connecting-ip': '41.90.1.2' } });
  assert.equal(open.status, 200);
  assert.match(open.headers.get('set-cookie'), /; Secure/);
  assert.equal(open.headers.get('referrer-policy'), 'no-referrer');
  const cookie = open.headers.get('set-cookie').split(';')[0];
  const call = (m, a) => fetch(link + 'api/' + m, { method: 'POST', headers: { Cookie: cookie }, body: JSON.stringify(a || {}) }).then(r => r.json());
  assert.equal((await call('listProducts')).ok, false); // a PIN first
  assert.equal((await call('login', { userId: owner, pin: '1234' })).ok, true);
  assert.equal((await call('listProducts')).ok, true);
  assert.equal((await fetch('http://127.0.0.1:18791/p/' + 'c'.repeat(32) + '/')).status, 403);
  await any.stop();
  // Same secret again after a restart; a new link means every phone scans again.
  const again = createPhoneAccess(api, { uiDir: path.join(__dirname, '..', 'ui'), port: 18791, anywhere: true, secret, address: 'https://liquid.example.co.ke' });
  await again.start();
  assert.equal(again._secretForTest(), secret);
  // (the first try may meet a kept-alive connection from before the restart, which is gone)
  const post = () => fetch(link + 'api/listProducts', { method: 'POST', headers: { Cookie: cookie }, body: '{}' }).then(r => r.json());
  assert.equal((await post().catch(post)).ok, false);
  await again.stop();

  // The Wi-Fi door never lets in something that came through a tunnel or proxy.
  const lan = createPhoneAccess(api, { uiDir: path.join(__dirname, '..', 'ui'), port: 18792, host: '127.0.0.1' });
  await lan.start();
  const lanLink = 'http://127.0.0.1:18792/p/' + lan._secretForTest() + '/';
  assert.equal((await fetch(lanLink)).status, 200);
  assert.equal((await fetch(lanLink, { headers: { 'cf-connecting-ip': '41.90.1.2' } })).status, 403);
  assert.equal((await fetch(lanLink, { headers: { 'x-forwarded-for': '41.90.1.2' } })).status, 403);
  await lan.stop();

  assert.equal(cleanAddress('liquid.premiumgateandframe.com'), 'https://liquid.premiumgateandframe.com');
  assert.equal(cleanAddress('https://Liquid.Example.co.ke/'), 'https://liquid.example.co.ke');
  assert.equal(cleanAddress('http://liquid.example.com'), null);
  assert.equal(cleanAddress('https://liquid.example.com:8080'), null);
  assert.equal(cleanAddress('https://user:pw@liquid.example.com'), null);
  assert.equal(cleanAddress('192.168.1.5'), null);
  assert.equal(cleanAddress('https://liquid.example.com/x'), null);
  assert.equal(cleanAddress(''), '');
});
