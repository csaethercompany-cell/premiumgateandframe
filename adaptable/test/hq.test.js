'use strict';
/* Liquid HQ on the computer side: the update is locked before it leaves, the relay only ever sees locked
 * text, approvals from the phone are carried out once and reported back, and a wrong code or key gets nothing.
 * The relay here is a small stand-in with the same rules as hq/src/worker.js. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');
const H = require('../core/hq');

function fakeRelay(setupKey) {
  const cos = {};
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', c => { body += c; });
    req.on('end', () => {
      const out = (s, v) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
      if (req.url === '/api/register') {
        const x = JSON.parse(body);
        if (x.setupKey !== setupKey) return out(403, { error: 'Wrong setup key.' });
        if (cos[x.company]) return out(409, { error: 'exists' });
        cos[x.company] = { computer: x.computerHash, phone: x.phoneHash, snaps: {}, inbox: [], n: 0 };
        return out(200, { ok: true });
      }
      const m = /^\/api\/c\/([a-f0-9]{32})(\/.*)$/.exec(req.url); const c = m && cos[m[1]];
      const t = /^Bearer (.+)$/.exec(req.headers.authorization || '');
      const h = t && H.sha256(t[1]);
      const who = c && (h === c.computer ? 'computer' : h === c.phone ? 'phone' : null);
      if (!who) return out(401, { error: 'Not signed in.' });
      const p = m[2]; let k;
      if ((k = /^\/snap\/(\w+)$/.exec(p)) && req.method === 'PUT' && who === 'computer') { c.snaps[k[1]] = { device: k[1], at: Date.now(), body }; return out(200, { ok: true }); }
      if ((k = /^\/snap\/(\w+)$/.exec(p)) && req.method === 'DELETE' && who === 'computer') { delete c.snaps[k[1]]; return out(200, { ok: true }); }
      if (p === '/snaps' && who === 'phone') return out(200, { now: Date.now(), snaps: Object.values(c.snaps) });
      if ((k = /^\/inbox\/(\w+)$/.exec(p)) && req.method === 'POST' && who === 'phone') { c.inbox.push({ id: ++c.n, device: k[1], at: Date.now(), body }); return out(200, { ok: true }); }
      if ((k = /^\/inbox\/(\w+)$/.exec(p)) && req.method === 'GET' && who === 'computer') return out(200, { messages: c.inbox.filter(x => x.device === k[1]) });
      if ((k = /^\/inbox\/(\w+)\/(\d+)$/.exec(p)) && req.method === 'DELETE' && who === 'computer') { c.inbox = c.inbox.filter(x => !(x.device === k[1] && x.id === +k[2])); return out(200, { ok: true }); }
      if (p === '/phone-token' && who === 'computer') { c.phone = JSON.parse(body).phoneHash; return out(200, { ok: true }); }
      return out(403, { error: 'Not allowed.' });
    });
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, url: 'http://127.0.0.1:' + srv.address().port, cos })));
}

test('Liquid HQ: locked updates, phone approvals carried out once, lost phone shut out', async () => {
  const relay = await fakeRelay('setup-key-for-test');
  const db = await openDb(null);
  const api = createApi(db, {});
  assert.equal(api.call('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] }).ok, true);
  const owner = api.service.userById(api.signedInUserId());
  const kam = api.service.listBranches().find(b => b.name === 'Kamakis').id;
  api.call('upsertProduct', { code: 'ROL', name: 'Roller', unit: 'pc', price: 1300, category: 'Hardware', reorderLevel: 10 });
  api.call('receiveGoods', { branchId: kam, supplier: 'X', lines: [{ code: 'ROL', qty: 12, unitCost: 700 }] });
  assert.equal(api.call('completeSale', { branchId: kam, lines: [{ code: 'ROL', qty: 3 }], payment: 'cash', tendered: 5000 }).ok, true);
  api.call('addUser', { name: 'Duta', role: 'cashier', pin: '5555' });
  const duta = api.service.userById(api.service.listUsersForLogin().find(u => u.name === 'Duta').id);
  const req = api.service.requestAdjustment(duta, { branchId: kam, reason: 'Counted', lines: [{ code: 'ROL', counted: 8 }] });

  let saved = null;
  const hq = H.createHq(api.service, { store: { load: () => saved, save: c => { saved = c && JSON.parse(JSON.stringify(c)); } } });
  await assert.rejects(hq.create(owner, { relay: relay.url, setupKey: 'wrong' }), /setup key is wrong/);
  await assert.rejects(hq.create(owner, { relay: 'http://example.com', setupKey: 'x' }), /HQ address/);
  const st = await hq.create(owner, { relay: relay.url, setupKey: 'setup-key-for-test', deviceName: 'Kamakis till' });
  assert.equal(st.linked, true); assert.ok(st.lastSentAt); assert.equal(st.lastError, null);

  const p = JSON.parse(H.unb64u(hq.phoneLink().split('#p=')[1]));
  const key = H.unb64u(p.k);
  const co = relay.cos[p.c];
  const snap = Object.values(co.snaps)[0];
  assert.doesNotMatch(snap.body, /Kamakis|Roller|PGF/); // the relay holds locked text only
  const u = H.unseal(key, H.aadSnap(p.c, snap.device), snap.body);
  const day = u.today.branches.find(b => b.branch === 'Kamakis');
  assert.equal(day.totalCents, 390000);
  assert.equal(u.requests.length, 1);
  assert.ok(u.low.find(l => l.code === 'ROL' && l.qty === 9));
  // An update cannot be passed off as another computer's.
  assert.throws(() => H.unseal(key, H.aadSnap(p.c, 'f'.repeat(16)), snap.body));

  // The phone approves; the computer carries it out once, as the person who linked it, and reports back.
  const send = (dev, v) => fetch(relay.url + '/api/c/' + p.c + '/inbox/' + dev, { method: 'POST', headers: { Authorization: 'Bearer ' + p.t }, body: H.seal(key, H.aadMsg(p.c, dev), v) });
  await send(u.device, { t: 'decide', id: 'a1', requestId: req.id, approve: true, note: 'ok' });
  await send(u.device, { t: 'decide', id: 'a2', requestId: req.id, approve: true }); // twice: the second is refused, not done again
  await hq.tick();
  const r = api.service.listRequests({}).find(x => x.id === req.id);
  assert.equal(r.status, 'approved');
  assert.match(r.decision_note, /From Liquid HQ phone/);
  assert.equal(r.decided_by, owner.id);
  assert.equal(api.service.listProducts({ codes: ['ROL'] })[0].stock[kam], 8);
  assert.equal(co.inbox.length, 0);
  const u2 = H.unseal(key, H.aadSnap(p.c, u.device), Object.values(co.snaps)[0].body);
  assert.equal(u2.requests.length, 0);
  assert.deepEqual(u2.decisions.map(d => d.ok), [true, false]);
  assert.equal(api.service.checkNumbers().ok, true);

  // A message locked for another computer, or with the wrong key, is thrown away unread.
  const other = H.b64u(require('crypto').randomBytes(32));
  await fetch(relay.url + '/api/c/' + p.c + '/inbox/' + u.device, { method: 'POST', headers: { Authorization: 'Bearer ' + p.t }, body: H.seal(H.unb64u(other), H.aadMsg(p.c, u.device), { t: 'decide', requestId: req.id, approve: false }) });
  await hq.tick();
  assert.equal(api.service.listRequests({}).find(x => x.id === req.id).status, 'approved');

  // A second computer joins with the computer code; a bad code is refused.
  const db2 = await openDb(null); const api2 = createApi(db2, {});
  api2.call('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kariobangi'] });
  let saved2 = null;
  const hq2 = H.createHq(api2.service, { store: { load: () => saved2, save: c => { saved2 = c; } } });
  await assert.rejects(hq2.join(api2.service.userById(api2.signedInUserId()), { code: 'LQHQ1.xyz' }), /not complete/);
  await hq2.join(api2.service.userById(api2.signedInUserId()), { code: hq.computerCode() });
  assert.equal(Object.keys(co.snaps).length, 2);

  // Lost phone: the old link gets nothing.
  await hq.renewPhone(owner);
  assert.equal((await fetch(relay.url + '/api/c/' + p.c + '/snaps', { headers: { Authorization: 'Bearer ' + p.t } })).status, 401);
  // Leaving removes this computer's update.
  await hq2.leave(api2.service.userById(api2.signedInUserId()));
  assert.equal(Object.keys(co.snaps).length, 1);
  assert.equal(saved2, null);
  relay.srv.close();
});

test('Liquid HQ address: https only (this computer allowed for trying it out)', () => {
  assert.equal(H.cleanRelay('liquid-hq.pgf.workers.dev'), 'https://liquid-hq.pgf.workers.dev');
  assert.equal(H.cleanRelay('http://liquid-hq.pgf.workers.dev'), null);
  assert.equal(H.cleanRelay('http://127.0.0.1:8799'), 'http://127.0.0.1:8799');
  assert.equal(H.cleanRelay('https://a.b/c'), null);
  assert.equal(H.cleanRelay(''), null);
});
