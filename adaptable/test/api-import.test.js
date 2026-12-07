'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');

async function setup() {
  const api = createApi(await openDb(null));
  const ok = (m, a) => { const r = api.call(m, a); if (!r.ok) throw new Error(m + ': ' + r.error); return r.value; };
  ok('setup', { company: { name: 'PGF' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Kamakis', 'Kariobangi'] });
  ok('addUser', { name: 'Wanjiru', role: 'cashier', pin: '5555' });
  return { api, ok };
}

test('nothing works before sign-in except the public screens', async () => {
  const { api, ok } = await setup();
  ok('logout');
  assert.equal(api.call('listProducts').ok, false);
  assert.match(api.call('completeSale', {}).error, /sign in/);
  assert.equal(api.call('publicSettings').ok, true);
  assert.equal(api.call('eval', {}).ok, false);
  assert.equal(api.call('constructor', {}).ok, false);
});

test('an admin can approve at the till with their PIN; a cashier PIN cannot', async () => {
  const { api, ok } = await setup();
  const [kam] = ok('listBranches');
  ok('upsertProduct', { code: 'R', name: 'Roller', price: 100 });
  ok('receiveGoods', { branchId: kam.id, lines: [{ code: 'R', qty: 10, unitCost: 50 }] });
  ok('logout');
  const cashier = ok('listUsersForLogin').find(u => u.name === 'Wanjiru');
  assert.equal(ok('login', { userId: cashier.id, pin: '5555' }).ok, true);
  const req = ok('requestAdjustment', { branchId: kam.id, reason: 'count', lines: [{ code: 'R', counted: 8 }] });
  assert.equal(req.status, 'pending');
  assert.match(api.call('approveWithPin', { requestId: req.id, pin: '5555' }).error, /does not belong to an owner or admin/);
  assert.equal(ok('approveWithPin', { requestId: req.id, pin: '1234' }).status, 'approved');
  assert.equal(api.service.onHand('R', kam.id), 8);
});

test('CSV import adds and updates products by code', async () => {
  const { ok } = await setup();
  const csv = 'Code,Name,Category,Unit,Price\r\nA1,"Hinge, heavy",Hinges,pcs,"1,250"\nA2,Bolt,Fixings,pcs,15.5\n';
  assert.deepEqual(ok('previewCsv', { text: csv }).added, 2);
  assert.deepEqual(ok('importCsv', { text: csv }), { added: 2, updated: 0 });
  const p = ok('listProducts').find(x => x.code === 'A1');
  assert.equal(p.name, 'Hinge, heavy');
  assert.equal(p.priceCents, 125000);
  assert.deepEqual(ok('importCsv', { text: 'code,name,price\nA2,Bolt M8,16\n' }), { added: 0, updated: 1 });
});

test('old POS backup brings products and current stock, once', async () => {
  const { api, ok } = await setup();
  const old = {
    products: [{ code: 'PGF-0005', name: 'Rollers 70mm', unit: 'pcs', price: 1200, cost: 870, category: 'Gate hardware' }],
    suppliers: [{ name: 'Steelmart' }],
    openingStock: [{ code: 'PGF-0005', qty: 5, branch: 'Kamakis' }],
    purchases: [{ branch: 'Kamakis', items: [{ code: 'PGF-0005', qty: 10 }] }, { branch: 'Kariobangi', items: [{ code: 'PGF-0005', qty: 4 }] }],
    sales: [{ branch: 'Kamakis', items: [{ code: 'PGF-0005', qty: 3 }] }, { branch: 'Kamakis', voided: true, items: [{ code: 'PGF-0005', qty: 100 }] }],
    adjustments: [{ branch: 'Kamakis', code: 'PGF-0005', qty: -1 }]
  };
  const pv = ok('previewLegacy', { data: old });
  assert.equal(pv.stockLines, 2);
  const res = ok('importLegacy', { data: old });
  assert.equal(res.stockLines, 2);
  const [kam, kar] = ok('listBranches');
  assert.equal(api.service.onHand('PGF-0005', kam.id), 11);
  assert.equal(api.service.onHand('PGF-0005', kar.id), 4);
  assert.equal(api.service.openBatches('PGF-0005', kam.id)[0].unit_cost_cents, 87000);
  // a second import must not double the stock, and changes nothing
  assert.match(api.call('importLegacy', { data: old }).error, /already has stock/);
  assert.equal(api.service.onHand('PGF-0005', kam.id), 11);
});
