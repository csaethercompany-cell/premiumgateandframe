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
        cos[x.company] = { computer: x.computerHash, phone: x.phoneHash, snaps: {}, cats: {}, feed: [], subs: [], inbox: [], n: 0 };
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
      if ((k = /^\/cat\/(\w+)$/.exec(p)) && req.method === 'PUT' && who === 'computer') { c.cats[k[1]] = { device: k[1], at: Date.now(), body }; return out(200, { ok: true }); }
      if ((k = /^\/feed\/(\w+)$/.exec(p)) && req.method === 'POST' && who === 'computer') { JSON.parse(body).items.forEach(it => c.feed.push(Object.assign({ seq: c.feed.length + 1, device: k[1] }, it))); return out(200, { ok: true }); }
      if (p === '/subs' && who === 'computer') return out(200, { subs: c.subs });
      return out(404, { error: 'Not found.' });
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
  hq.stopLoop(); hq2.stopLoop();
  relay.srv.closeAllConnections(); relay.srv.close();
});

test('Liquid HQ address: https only (this computer allowed for trying it out)', () => {
  assert.equal(H.cleanRelay('liquid-hq.pgf.workers.dev'), 'https://liquid-hq.pgf.workers.dev');
  assert.equal(H.cleanRelay('http://liquid-hq.pgf.workers.dev'), null);
  assert.equal(H.cleanRelay('http://127.0.0.1:8799'), 'http://127.0.0.1:8799');
  assert.equal(H.cleanRelay('https://a.b/c'), null);
  assert.equal(H.cleanRelay(''), null);
});

test('Liquid HQ phone orders: sell, M-Pesa prompt, quotation, transfer, each done once; live feed and alerts', async () => {
  const relay = await fakeRelay('setup-key-for-test');
  const db = await openDb(null);
  const api = createApi(db, {});
  api.call('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = api.service.userById(api.signedInUserId());
  const B = n => api.service.listBranches().find(b => b.name === n).id;
  const kam = B('Kamakis'), kar = B('Kariobangi');
  api.call('upsertProduct', { code: 'ROL', name: 'Roller', unit: 'pc', price: 1300, category: 'Hardware', packs: [{ name: 'Box', factor: 6, price: 7000 }] });
  api.call('upsertProduct', { code: 'HNG', name: 'Hinge', unit: 'pc', price: 250 });
  api.call('receiveGoods', { branchId: kam, supplier: 'X', lines: [{ code: 'ROL', qty: 30, unitCost: 700 }, { code: 'HNG', qty: 100, unitCost: 120 }] });
  // Sales need an open shift, and the shift is the cashier's: the owner on the phone still sells.
  api.call('updateSettings', { sales: { requireShift: true } });
  api.call('addUser', { name: 'Duta', role: 'cashier', pin: '5555' });
  const duta = api.service.userById(api.service.listUsersForLogin().find(u => u.name === 'Duta').id);
  api.service.openShift(duta, { branchId: kam, float: 1000 });

  // A fake M-Pesa: the prompt is "paid" on the second check.
  let checks = 0;
  const mpesa = {
    publicConfig: () => ({ configured: true }),
    push: async x => { db.tx(() => db.run("INSERT INTO mpesa_requests(checkout_id, amount_cents, phone, status, created_at) VALUES (?,?,?,?,?)", ['ws_CO_1', x.amountCents, '254700000001', 'pending', new Date().toISOString()])); return { checkoutId: 'ws_CO_1' }; },
    check: async id => { if (++checks < 2) return { status: 'pending' }; db.tx(() => db.run("UPDATE mpesa_requests SET status='paid' WHERE checkout_id=?", [id])); return { status: 'paid' }; }
  };
  let saved = null;
  const hq = H.createHq(api.service, { mpesa, mpesaStepMs: 5, store: { load: () => saved, save: c => { saved = c && JSON.parse(JSON.stringify(c)); } } });
  await hq.create(owner, { relay: relay.url, setupKey: 'setup-key-for-test', deviceName: 'Kamakis till' });
  const p = JSON.parse(H.unb64u(hq.phoneLink().split('#p=')[1]));
  const key = H.unb64u(p.k), co = relay.cos[p.c];
  const dev = Object.keys(co.snaps)[0];
  const snap = () => H.unseal(key, H.aadSnap(p.c, dev), co.snaps[dev].body);
  const feed = () => co.feed.map(f => Object.assign(H.unseal(key, H.aadFeed(p.c, dev), f.body), { kind: f.kind, push: f.push }));
  const result = id => feed().filter(f => f.kind === 'res' && f.re === id).pop();
  const send = (v, at) => { co.inbox.push({ id: ++co.n, device: dev, at: at || Date.now(), body: H.seal(key, H.aadMsg(p.c, dev), v) }); };

  // What the phone needs to sell: branches this computer sells for, stock on hand, the price list.
  const u = snap();
  assert.equal(u.branches.find(b => b.id === kam).sell, true);
  assert.equal(u.stock[kam].ROL, 30);
  assert.equal(u.can.mpesa, true);
  const cat = H.unseal(key, H.aadCat(p.c, dev), co.cats[dev].body);
  assert.equal(cat.products.find(x => x.c === 'ROL').k[0][0], 'Box');
  assert.doesNotMatch(co.cats[dev].body, /Roller/);

  // The phone turns alerts on for sales of KSh 1,000 or more only.
  co.subs = [{ id: 'a'.repeat(24), prefs: H.seal(key, H.aadPrefs(p.c), { cats: { sale: true, price: false }, minSaleCents: 100000 }) }];

  // Sell: a box and 2 hinges, cash. Sent twice by a flaky network: sold once.
  send({ t: 'sale', id: 's1', by: 'Charles iPhone', branchId: kam, lines: [{ code: 'ROL', qty: 1, pack: 'Box' }, { code: 'HNG', qty: 2 }], payment: 'cash' });
  send({ t: 'sale', id: 's1', by: 'Charles iPhone', branchId: kam, lines: [{ code: 'ROL', qty: 1, pack: 'Box' }, { code: 'HNG', qty: 2 }], payment: 'cash' });
  await hq.tick();
  const r1 = result('s1') || assert.fail('no result: ' + JSON.stringify(hq.status()) + JSON.stringify(feed().slice(-3)));
  assert.equal(r1.ok, true, r1.text);
  assert.equal(r1.data.totalCents, 750000);
  assert.equal(api.service.listSales({}).length, 1);
  assert.equal(feed().filter(f => f.kind === 'res' && f.re === 's1').length, 2); // answered twice, done once
  const sale = api.service.getSale(r1.data.number);
  assert.equal(sale.user_id, owner.id);
  assert.equal(api.service.shiftStatus(kam).byMethod.cash, 750000); // counts in the open shift's cash
  const ev = feed().filter(f => f.kind === 'ev' && f.action === 'sale').pop();
  assert.match(ev.title, /KSh 7,500 sale at Kamakis/);
  assert.match(ev.body, /Liquid HQ phone \(Charles iPhone\)/);
  assert.deepEqual(ev.push, ['a'.repeat(24)]); // KSh 7,500: above the phone's minimum
  const alert = co.feed.filter(f => f.push).pop().alert;
  assert.match(H.unseal(key, H.aadAlert(p.c, dev), alert).t, /7,500/);
  assert.equal(snap().stock[kam].ROL, 24);

  // Too little stock: refused with the reason, nothing changes.
  send({ t: 'sale', id: 's2', branchId: kam, lines: [{ code: 'ROL', qty: 99 }], payment: 'cash' });
  // An order that waited 20 minutes for the computer: refused, never done late.
  send({ t: 'sale', id: 's3', branchId: kam, lines: [{ code: 'HNG', qty: 1 }], payment: 'cash' }, Date.now() - 20 * 60000);
  // A small sale: no alert (below the phone's minimum).
  send({ t: 'sale', id: 's4', branchId: kam, lines: [{ code: 'HNG', qty: 1 }], payment: 'mpesa', paymentRef: 'QWE123' });
  await hq.tick();
  assert.equal(result('s2').ok, false); assert.match(result('s2').text, /Only|not enough|stock/i);
  assert.equal(result('s3').ok, false); assert.match(result('s3').text, /waited 20 minutes/);
  assert.equal(result('s4').ok, true);
  assert.equal(feed().filter(f => f.kind === 'ev' && f.action === 'sale').pop().push, undefined);
  assert.equal(api.service.listSales({}).length, 2);

  // M-Pesa prompt: the sale is recorded only once M-Pesa says paid, for the exact total.
  send({ t: 'sale', id: 'm1', branchId: kam, lines: [{ code: 'ROL', qty: 2 }], mpesaPhone: '0700000001' });
  await hq.tick();
  assert.equal(result('m1').stage, 'waiting');
  await new Promise(r => setTimeout(r, 80));
  const m1 = result('m1');
  assert.equal(m1.ok, true, m1.text); assert.match(m1.text, /Paid\. Sold/);
  assert.equal(db.get("SELECT sale_id FROM mpesa_requests WHERE checkout_id='ws_CO_1'").sale_id, api.service.getSale(m1.data.number).id);

  // Quotation, then a transfer to Kariobangi (sent at once: the owner approves by asking).
  send({ t: 'quote', id: 'q1', branchId: kam, lines: [{ code: 'HNG', qty: 10 }], customer: 'Mwangi', phone: '0711', validDays: 7 });
  send({ t: 'transfer', id: 't1', fromBranchId: kam, toBranchId: kar, lines: [{ code: 'HNG', qty: 20 }] });
  await hq.tick();
  assert.equal(result('q1').ok, true); assert.equal(result('q1').data.totalCents, 250000);
  assert.equal(result('t1').ok, true, result('t1').text);
  assert.equal(api.service.onHand('HNG', kam), 100 - 2 - 1 - 20);
  // Sell from the quotation (its lines come from the quotation).
  send({ t: 'sale', id: 's5', branchId: kam, quoteId: result('q1').data.id, payment: 'credit', customer: 'Mwangi' });
  await hq.tick();
  assert.equal(result('s5').ok, true, result('s5').text);
  assert.equal(api.service.getQuote(result('q1').data.id).status, 'sold');

  // A price change is in the feed, but this phone switched price alerts off.
  api.call('upsertProduct', { code: 'HNG', name: 'Hinge', unit: 'pc', price: 300 });
  await hq.tick();
  const pc = feed().filter(f => f.kind === 'ev' && f.action === 'product.update').pop();
  assert.match(pc.title, /Price changed: Hinge/); assert.match(pc.body, /250 to KSh 300/);
  assert.equal(pc.push, undefined);
  assert.equal(api.service.checkNumbers().ok, true);
  hq.stopLoop();
  relay.srv.closeAllConnections(); relay.srv.close();
});
