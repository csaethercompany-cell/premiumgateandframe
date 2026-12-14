'use strict';
/* Two shop computers and one cloud, all in this process, talking over real HTTP. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');
const sync = require('../core/sync');
const { createCloud } = require('../cloud/server');

async function device() {
  const db = await openDb(null);
  const s = createService(db);
  return { db, s, c: sync.createSyncClient(db, s) };
}
const user = (d, name) => d.s.userById(d.s.listUsersForLogin().find(u => u.name === name).id);
const stock = (d, code, branchId) => d.s.onHand(code, branchId);
const rows = (db, sql) => JSON.stringify(db.all(sql));

/* Everything a business owns, in a fixed order, to compare copies. */
function fingerprint(db) {
  return Object.keys(sync.TABLES).map(t => {
    const skip = sync.TABLES[t].skip || [];
    const cols = db.all('PRAGMA table_info(' + t + ')').map(c => c.name).filter(n => skip.indexOf(n) < 0);
    return t + ':' + rows(db, 'SELECT ' + cols.join(',') + ' FROM ' + t + ' ORDER BY ' + sync.TABLES[t].pk.join(','));
  }).join('\n');
}

async function form(url, pathname, fields, cookie) {
  const res = await fetch(url + pathname, { method: 'POST', redirect: 'manual', body: new URLSearchParams(fields),
    headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, cookie ? { Cookie: cookie } : {}) });
  return { status: res.status, text: await res.text(), cookie: (res.headers.get('set-cookie') || '').split(';')[0], location: res.headers.get('location') };
}

let cloud, url, dir;
test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adp-cloud-'));
  cloud = await createCloud({ port: 0, dataDir: dir });
  url = await cloud.start();
});
test.after(async () => { await cloud.stop(); fs.rmSync(dir, { recursive: true, force: true }); });

test('two branches stay in step through the cloud: transfer approved by email, received short, returned', async () => {
  // Kamakis computer: the business as it was in Phase 1.
  const A = await device();
  A.s.setup({ company: { name: 'Premium Gate & Frame' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234', email: 'owner@example.com' }, branches: ['Kamakis', 'Kariobangi'] });
  const owner = user(A, 'Charles');
  const kam = A.s.listBranches().find(b => b.name === 'Kamakis'), kar = A.s.listBranches().find(b => b.name === 'Kariobangi');
  A.s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' });
  A.s.upsertProduct(owner, { code: 'R100', name: 'Rollers 100mm', unit: 'pcs', price: 1200 });
  A.s.receiveGoods(owner, { branchId: kam.id, supplier: 'Steelmart', date: '2026-11-03', lines: [{ code: 'R100', qty: 10, unitCost: 850 }] });
  A.s.receiveGoods(owner, { branchId: kam.id, supplier: 'Steelmart', date: '2026-12-01', lines: [{ code: 'R100', qty: 10, unitCost: 910 }] });
  assert.equal(A.s.listPOs().length, 0);

  // The seller makes an account; Kamakis links with its key.
  const co = cloud.createCompany('Premium Gate & Frame');
  await assert.rejects(A.c.activate({ cloudUrl: url, companyKey: 'ADP-AAAA-AAAA-AAAA-AAAA', branchId: kam.id }), /not right/);
  await A.c.activate({ cloudUrl: url, companyKey: co.key.toLowerCase(), branchId: kam.id });
  assert.equal(A.c.status().linked, true);
  assert.equal(A.c.status().waiting, 0);
  const B0 = await device();
  await assert.rejects(B0.c.activate({ cloudUrl: url, companyKey: co.key, branchId: kar.id }), /already linked|already used|Choose/);

  // Kariobangi joins with a code made on the Kamakis computer.
  const jc = await A.c.joinCode(kar.id);
  assert.match(jc.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const B = await device();
  await B.c.join({ cloudUrl: url, code: jc.code.toLowerCase().replace('-', ' ') });
  await assert.rejects((await device()).c.join({ cloudUrl: url, code: jc.code }), /already used/);
  assert.equal(fingerprint(B.db), fingerprint(A.db), 'Kariobangi has an exact copy');
  assert.equal(stock(B, 'R100', kam.id), 20);
  assert.equal(B.s.login(user(B, 'Wanjiru').id, '5555').ok, true, 'staff PINs work on the new computer');

  // Each computer only moves its own branch's stock.
  const cashierB = user(B, 'Wanjiru');
  assert.throws(() => B.s.completeSale(cashierB, { branchId: kam.id, lines: [{ code: 'R100', qty: 1 }] }), /only be changed on the computer at Kamakis/);

  // Owner sets a website password on Kamakis; it reaches the cloud.
  A.s.setWebPassword(owner, { password: 'gate-and-frame-2026' });
  await A.c.syncNow();

  // A cashier at Kariobangi asks for 12 rollers from Kamakis.
  const req = B.s.requestTransfer(cashierB, { fromBranchId: kam.id, toBranchId: kar.id, lines: [{ code: 'R100', qty: 12 }], reason: 'Kariobangi ran out' });
  assert.equal(req.number, 'KAR-REQ-000001');
  await B.c.syncNow();
  const evA = await A.c.syncNow();
  assert.ok(evA.events.some(e => e.kind === 'request'), 'Kamakis is told a request is waiting');

  // The owner got an email with the exact lines and a one-time link.
  const mail = cloud.registry.all('SELECT * FROM mail');
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to_addr, 'owner@example.com');
  assert.match(mail[0].html, /KAR-REQ-000001/);
  assert.match(mail[0].html, /Rollers 100mm/);
  assert.match(mail[0].html, /<b>12 pcs<\/b>/);
  const link = /href="([^"]+\/e\/[a-f0-9]+)"/.exec(mail[0].html)[1];
  const look = await fetch(link);
  assert.match(await look.text(), /Approve/);
  assert.equal(A.s.getRequest(req.id).status, 'pending', 'opening the link changes nothing');
  const done = await form(link, '', { action: 'approve', note: 'Go ahead' });
  assert.match(done.text, /Approved/);
  assert.match((await form(link, '', { action: 'reject' })).text, /already used/);

  // Kamakis carries it out on its next sync: oldest batch first.
  const ev2 = await A.c.syncNow();
  assert.ok(ev2.applied.length === 1 && ev2.applied[0].ok);
  assert.equal(stock(A, 'R100', kam.id), 8);
  const r = A.s.getRequest(req.id);
  assert.equal(r.status, 'approved');
  assert.ok(r.applied_at);
  const t = A.s.getTransfer(r.result_ref);
  assert.equal(t.number, 'KAM-TRF-000001');
  assert.deepEqual(t.lines.map(l => [l.qty_sent, l.unit_cost_cents]), [[10, 85000], [2, 91000]]);

  // Kariobangi is told stock is on the way, and receives 11 of 12.
  const ev3 = await B.c.syncNow();
  assert.ok(ev3.events.some(e => e.kind === 'transfer'));
  assert.equal(B.s.getTransfer(t.id).status, 'in_transit');
  assert.throws(() => A.s.receiveTransfer(owner, { transferId: t.id }), /only be changed on the computer at Kariobangi/);
  B.s.receiveTransfer(cashierB, { transferId: t.id, lines: [{ lineNo: 2, qtyReceived: 1 }] });
  assert.equal(stock(B, 'R100', kar.id), 11);
  await B.c.syncNow();
  const ev4 = await A.c.syncNow();
  assert.ok(ev4.events.some(e => e.kind === 'received'));
  assert.equal(A.s.getTransfer(t.id).status, 'received_short');

  // The missing roller goes back to Kamakis, decided on the Kamakis computer.
  assert.throws(() => B.s.resolveShortfall(user(B, 'Charles'), { transferId: t.id, lineNo: 2, action: 'return' }), /computer at Kamakis/);
  A.s.resolveShortfall(owner, { transferId: t.id, lineNo: 2, action: 'return' });
  assert.equal(stock(A, 'R100', kam.id), 9);
  await A.c.syncNow(); await B.c.syncNow(); await A.c.syncNow();

  // Every copy agrees, including the cloud's.
  const C = await cloud.company(co.id);
  assert.equal(fingerprint(A.db), fingerprint(B.db));
  assert.equal(fingerprint(C.db), fingerprint(A.db));
  assert.equal(stock(B, 'R100', kam.id), 9);
  assert.equal(stock(A, 'R100', kar.id), 11);
  assert.equal(A.db.get('SELECT COUNT(*) AS n FROM sync_outbox').n, 0);

  // Website feed: off until switched on; then prices and in-stock only, no quantities or costs.
  A.s.updateSettings(owner, { website: { feed: true, branchId: kar.id } });
  const feedId = A.s.getSettings().website.feedId;
  assert.match(feedId, /^[a-f0-9]{24}$/);
  await A.c.syncNow();
  const fr = await fetch(url + '/feed/' + feedId + '.json');
  assert.equal(fr.headers.get('access-control-allow-origin'), '*');
  const feed = await fr.json();
  assert.equal(feed.company, 'Premium Gate & Frame');
  assert.deepEqual(feed.products, [{ code: 'R100', name: 'Rollers 100mm', variant: '', category: '', unit: 'pcs', price: 1200, inStock: true }]);
  assert.equal((await fetch(url + '/feed/' + 'a'.repeat(24) + '.json')).status, 404);
});

test('owner website: sign in, approve, and an approval that can no longer be done is rejected with the reason', async () => {
  const A = await device();
  A.s.setup({ company: { name: 'Shop Two' }, businessType: 'shop', owner: { name: 'Amina', pin: '4321', email: 'amina@example.com' }, branches: ['Town', 'Market'] });
  const owner = user(A, 'Amina');
  const town = A.s.listBranches().find(b => b.name === 'Town'), market = A.s.listBranches().find(b => b.name === 'Market');
  A.s.addUser(owner, { name: 'Kevo', role: 'cashier', pin: '9999' });
  A.s.upsertProduct(owner, { code: 'SOAP', name: 'Soap', unit: 'pcs', price: 50 });
  A.s.receiveGoods(owner, { branchId: town.id, lines: [{ code: 'SOAP', qty: 5, unitCost: 30 }] });
  A.s.setWebPassword(owner, { password: 'amina-secret-1' });
  const co = cloud.createCompany('Shop Two');
  await A.c.activate({ cloudUrl: url, companyKey: co.key, branchId: town.id });

  const kevo = user(A, 'Kevo');
  const req = A.s.requestTransfer(kevo, { fromBranchId: town.id, toBranchId: market.id, lines: [{ code: 'SOAP', qty: 4 }], reason: 'Market needs soap' });
  assert.equal(req.number, 'TOW-REQ-000001');
  await A.c.syncNow();
  // Meanwhile 3 soaps are sold at Town, so 4 can no longer be sent.
  A.s.completeSale(kevo, { branchId: town.id, lines: [{ code: 'SOAP', qty: 3 }], payment: 'cash', tendered: 150 });

  assert.equal((await form(url, '/login', { email: 'amina@example.com', password: 'wrong-one' })).text.includes('Wrong email or password'), true);
  const li = await form(url, '/login', { email: 'AMINA@example.com', password: 'amina-secret-1' });
  assert.equal(li.status, 303);
  const homeHtml = await (await fetch(url + '/home', { headers: { Cookie: li.cookie } })).text();
  assert.match(homeHtml, /TOW-REQ-000001/);
  const csrf = /name="csrf" value="([a-f0-9]+)"/.exec(homeHtml)[1];
  assert.equal((await form(url, '/decide', { csrf: 'bad', requestId: req.id, approve: '1' }, li.cookie)).status, 403);
  const dec = await form(url, '/decide', { csrf, requestId: req.id, approve: '1' }, li.cookie);
  assert.match(dec.text, /approved/);

  const ev = await A.c.syncNow();
  assert.equal(ev.applied[0].ok, false);
  const r = A.s.getRequest(req.id);
  assert.equal(r.status, 'rejected');
  assert.match(r.decision_note, /could not be done: Not enough Soap/);
  assert.equal(A.s.onHand('SOAP', town.id), 2, 'nothing moved');
  await A.c.syncNow();
  assert.equal((await cloud.company(co.id)).service.getRequest(req.id).status, 'rejected');
});

test('edits made on two computers while apart settle the same way everywhere', async () => {
  const A = await device();
  A.s.setup({ company: { name: 'Shop Three' }, businessType: 'shop', owner: { name: 'Peter', pin: '1111' }, branches: ['North', 'South'] });
  const north = A.s.listBranches().find(b => b.name === 'North'), south = A.s.listBranches().find(b => b.name === 'South');
  A.s.upsertProduct(user(A, 'Peter'), { code: 'MILK', name: 'Milk', unit: 'pcs', price: 60 });
  const co = cloud.createCompany('Shop Three');
  await A.c.activate({ cloudUrl: url, companyKey: co.key, branchId: north.id });
  const B = await device();
  await B.c.join({ cloudUrl: url, code: (await A.c.joinCode(south.id)).code });

  // Both change the price without seeing each other; both add a supplier with the same name.
  A.s.upsertProduct(user(A, 'Peter'), { code: 'MILK', name: 'Milk', unit: 'pcs', price: 65 });
  B.s.upsertProduct(user(B, 'Peter'), { code: 'MILK', name: 'Milk', unit: 'pcs', price: 70 });
  A.s.addSupplier(user(A, 'Peter'), { name: 'Brookside' });
  B.s.addSupplier(user(B, 'Peter'), { name: 'Brookside' });
  await A.c.syncNow(); await B.c.syncNow(); await A.c.syncNow();
  assert.equal(fingerprint(A.db), fingerprint(B.db));
  assert.equal(fingerprint((await cloud.company(co.id)).db), fingerprint(A.db));
  const names = A.s.listSuppliers().map(x => x.name);
  assert.equal(names.length, 2);
  assert.ok(names.includes('Brookside'));

  // A change made after seeing the other one always wins.
  B.s.upsertProduct(user(B, 'Peter'), { code: 'MILK', name: 'Milk', unit: 'pcs', price: 75 });
  await B.c.syncNow(); await A.c.syncNow();
  assert.equal(A.db.get("SELECT price_cents FROM products WHERE code='MILK'").price_cents, 7500);

  // Linking another computer to South switches the old one off.
  const B2 = await device();
  await B2.c.join({ cloudUrl: url, code: (await A.c.joinCode(south.id)).code });
  await assert.rejects(B.c.syncNow(), /no longer accepts|not linked|replaced/);
  assert.equal(fingerprint(B2.db), fingerprint(A.db));
});

test('the cloud records M-Pesa callbacks for a known company only', async () => {
  const co = cloud.createCompany('Callback Co');
  const body = { Body: { stkCallback: { MerchantRequestID: 'm1', CheckoutRequestID: 'ws_CO_1', ResultCode: 0, ResultDesc: 'ok',
    CallbackMetadata: { Item: [{ Name: 'Amount', Value: 120 }, { Name: 'MpesaReceiptNumber', Value: 'SKL3ABC123' }] } } } };
  for (const id of [co.id, 'f'.repeat(16)]) {
    const r = await fetch(url + '/mpesa/callback/' + id, { method: 'POST', body: JSON.stringify(body) });
    assert.deepEqual(await r.json(), { ResultCode: 0, ResultDesc: 'Accepted' });
  }
  assert.deepEqual(cloud.registry.all('SELECT company_id, checkout_id, receipt FROM mpesa_callbacks'), [{ company_id: co.id, checkout_id: 'ws_CO_1', receipt: 'SKL3ABC123' }]);
});

test('two computers trade for weeks, syncing now and then: every copy ends up identical and every count exact', async () => {
  function rng(seed) { let x = seed >>> 0; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; }
  const R = rng(4242), pick = a => a[Math.floor(R() * a.length)];
  const A = await device();
  A.s.setup({ company: { name: 'Sync Sim' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  const ownerA = user(A, 'Charles');
  const kam = A.s.listBranches().find(b => b.name === 'Kamakis').id, kar = A.s.listBranches().find(b => b.name === 'Kariobangi').id;
  const codes = ['R1', 'R2', 'R3'];
  codes.forEach((c, i) => A.s.upsertProduct(ownerA, { code: c, name: 'Item ' + c, unit: 'pcs', price: 100 + i * 37, vatClass: 'standard' }));
  A.s.updateSettings(ownerA, { tax: Object.assign({}, A.s.getSettings().tax, { vatRegistered: true, vatRate: 16 }) });
  const co = cloud.createCompany('Sync Sim');
  await A.c.activate({ cloudUrl: url, companyKey: co.key, branchId: kam });
  const B = await device();
  await B.c.join({ cloudUrl: url, code: (await A.c.joinCode(kar)).code });
  const ownerB = user(B, 'Charles');
  const dev = { [kam]: { d: A, o: ownerA }, [kar]: { d: B, o: ownerB } };
  const model = {}; codes.forEach(c => { model[c] = { [kam]: 0, [kar]: 0 }; });
  const sales = { [kam]: [], [kar]: [] };
  const incoming = { [kam]: [], [kar]: [] };
  const tryIt = (fn, ok) => { try { const r = fn(); ok(r); } catch (e) { if (!e.userError) throw e; } };
  for (const br of [kam, kar]) tryIt(() => dev[br].d.s.receiveGoods(dev[br].o, { branchId: br, supplier: 'S', lines: codes.map(c => ({ code: c, qty: 200, unitCost: 50 })) }), () => codes.forEach(c => { model[c][br] += 200; }));
  for (let i = 0; i < 400; i++) {
    const br = R() < 0.5 ? kam : kar, other = br === kam ? kar : kam, { d, o } = dev[br], roll = R();
    if (roll < 0.45) {
      const c = pick(codes), qty = 1 + Math.floor(R() * 5);
      tryIt(() => d.s.completeSale(o, { branchId: br, payment: pick(['cash', 'mpesa']), lines: [{ code: c, qty }] }), s => { model[c][br] -= qty; sales[br].push(s.id); });
    } else if (roll < 0.55 && sales[br].length) {
      const sale = d.s.getSale(pick(sales[br])), l = sale.lines[0], left = l.qty - (sale.returned[l.line_no] || 0);
      if (left > 0 && sale.status === 'complete') tryIt(() => d.s.requestReturn(o, { saleId: sale.id, lines: [{ lineNo: l.line_no, qty: 1 }], refundMethod: 'cash', reason: 'Back' }), () => { model[l.product_code][br] += 1; });
    } else if (roll < 0.6 && sales[br].length) {
      const sale = d.s.getSale(pick(sales[br]));
      tryIt(() => d.s.requestVoid(o, { saleId: sale.id, reason: 'Mistake' }), () => sale.lines.forEach(l => { model[l.product_code][br] += l.qty; }));
    } else if (roll < 0.75) {
      const c = pick(codes), qty = 1 + Math.floor(R() * 10);
      tryIt(() => d.s.requestTransfer(o, { fromBranchId: br, toBranchId: other, lines: [{ code: c, qty }] }), req => { model[c][br] -= qty; incoming[other].push({ id: d.s.getRequest(req.id).result_ref, c, qty }); });
    } else if (roll < 0.85) {
      const c = pick(codes), qty = 1 + Math.floor(R() * 20);
      tryIt(() => d.s.receiveGoods(o, { branchId: br, supplier: 'S', onCredit: R() < 0.5, lines: [{ code: c, qty, unitCost: 40 + Math.floor(R() * 30) }] }), () => { model[c][br] += qty; });
    } else {
      // This branch receives anything that has reached it by sync.
      incoming[br] = incoming[br].filter(t => {
        let has = false; try { has = d.s.getTransfer(t.id).status === 'in_transit'; } catch (e) { if (!e.userError) throw e; }
        if (!has) return true;
        d.s.receiveTransfer(o, { transferId: t.id }); model[t.c][br] += t.qty; return false;
      });
    }
    if (R() < 0.15) await pick([A, B]).c.syncNow();
  }
  for (let k = 0; k < 3; k++) { await A.c.syncNow(); await B.c.syncNow(); }
  const C = await cloud.company(co.id);
  assert.equal(fingerprint(A.db), fingerprint(B.db), 'both shop computers hold the same records');
  assert.equal(fingerprint(C.db), fingerprint(A.db), 'the cloud holds the same records');
  for (const c of codes) for (const br of [kam, kar]) {
    assert.equal(A.s.onHand(c, br), model[c][br]);
    assert.equal(B.s.onHand(c, br), model[c][br]);
  }
  assert.deepEqual(A.s.profitAndLoss({}), B.s.profitAndLoss({}));
  assert.deepEqual(A.s.supplierBalances(), B.s.supplierBalances());
  assert.ok(A.s.checkNumbers().ok, A.s.checkNumbers().problems.join('\n'));
  assert.ok(B.s.checkNumbers().ok, B.s.checkNumbers().problems.join('\n'));
});
