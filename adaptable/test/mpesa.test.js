'use strict';
/* M-Pesa prompts against a pretend Safaricom that answers like Daraja does. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createApi } = require('../core/api');
const { normalisePhone, timestamp } = require('../core/mpesa');

function fakeDaraja() {
  const state = { calls: [], queries: {}, n: 0 };
  const reply = (status, json) => ({ status, json: async () => json });
  state.fetch = async (url, init) => {
    const u = new URL(url);
    state.calls.push({ path: u.pathname, init });
    if (u.pathname === '/oauth/v1/generate') {
      return init.headers.Authorization === 'Basic ' + Buffer.from('KEY:SECRET').toString('base64') ? reply(200, { access_token: 'tok', expires_in: '3599' }) : reply(400, {});
    }
    if (init.headers.Authorization !== 'Bearer tok') return reply(401, { errorMessage: 'Invalid Access Token' });
    const b = JSON.parse(init.body);
    if (u.pathname === '/mpesa/stkpush/v1/processrequest') {
      state.lastPush = b;
      const id = 'ws_CO_' + (++state.n);
      state.queries[id] = [];
      return reply(200, { MerchantRequestID: 'm' + state.n, CheckoutRequestID: id, ResponseCode: '0', ResponseDescription: 'Success. Request accepted for processing', CustomerMessage: 'Success. Request accepted for processing' });
    }
    if (u.pathname === '/mpesa/stkpushquery/v1/query') {
      const next = (state.queries[b.CheckoutRequestID] || []).shift();
      return next || reply(500, { requestId: 'x', errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' });
    }
    return reply(404, {});
  };
  state.answer = (id, code, desc) => state.queries[id].push(reply(200, { ResponseCode: '0', CheckoutRequestID: id, ResultCode: String(code), ResultDesc: desc }));
  return state;
}

async function shop(fake) {
  const api = createApi(await openDb(null), { mpesaFetch: fake.fetch });
  const ok = (m, a) => { const r = api.call(m, a); if (r && r.then) return r.then(x => { assert.equal(x.ok, true, m + ': ' + x.error); return x.value; }); assert.equal(r.ok, true, m + ': ' + r.error); return r.value; };
  ok('setup', { company: { name: 'Shop' }, owner: { name: 'Owner', pin: '1234' }, branches: ['Main'] });
  const branchId = ok('listBranches')[0].id;
  ok('upsertProduct', { code: 'SODA', name: 'Soda', unit: 'pcs', price: 60 });
  ok('upsertProduct', { code: 'GUM', name: 'Gum', unit: 'pcs', price: 2.5 });
  ok('addOpeningStock', { branchId, lines: [{ code: 'SODA', qty: 10, unitCost: 40 }, { code: 'GUM', qty: 10, unitCost: 1 }] });
  return { api, ok, branchId };
}

test('phone numbers and Daraja timestamps', () => {
  assert.equal(normalisePhone('0712 345 678'), '254712345678');
  assert.equal(normalisePhone('+254 112-345-678'), '254112345678');
  assert.equal(normalisePhone('712345678'), '254712345678');
  assert.throws(() => normalisePhone('0812345678'), /Safaricom number/);
  assert.equal(timestamp(new Date('2026-12-09T21:30:05Z')), '20261210003005');
});

test('a paid prompt completes exactly one sale for exactly its amount', async () => {
  const fake = fakeDaraja();
  const { api, ok, branchId } = await shop(fake);
  assert.match(api.call('mpesaSave', { shortcode: '174379', type: 'paybill', consumerKey: 'KEY', consumerSecret: 'SECRET', passkey: 'PK', callbackUrl: 'http://x' }).error, /https/);
  const cfg = ok('mpesaSave', { env: 'sandbox', shortcode: '174379', type: 'paybill', consumerKey: 'KEY', consumerSecret: 'SECRET', passkey: 'PK', callbackUrl: 'https://cloud.example/mpesa/callback/1', accountRef: 'PGF' });
  assert.equal(cfg.hasSecret, true);
  assert.equal(JSON.stringify(ok('mpesaConfig')).includes('SECRET'), false, 'secrets never go to the screen');
  // Saving again with empty secret fields keeps them.
  ok('mpesaSave', { env: 'sandbox', shortcode: '174379', type: 'paybill', callbackUrl: 'https://cloud.example/mpesa/callback/1', accountRef: 'PGF' });

  const lines = [{ code: 'SODA', qty: 2 }];
  assert.match((await api.call('mpesaPush', { phone: '0712345678', amountCents: 12050 })).error, /whole shillings/);
  const p = await ok('mpesaPush', { phone: '0712345678', amountCents: 12000 });
  const b = fake.lastPush;
  assert.deepEqual([b.BusinessShortCode, b.Amount, b.PartyA, b.PartyB, b.PhoneNumber, b.TransactionType, b.AccountReference], ['174379', 120, '254712345678', '174379', '254712345678', 'CustomerPayBillOnline', 'PGF']);
  assert.equal(Buffer.from(b.Password, 'base64').toString(), '174379PK' + b.Timestamp);

  // Not paid yet: the sale cannot be completed with it.
  assert.equal((await ok('mpesaCheck', { checkoutId: p.checkoutId })).status, 'pending');
  assert.match(api.call('completeSale', { branchId, lines, payment: 'mpesa', mpesaCheckoutId: p.checkoutId }).error, /not confirmed/);
  fake.answer(p.checkoutId, 0, 'The service request is processed successfully.');
  assert.equal((await ok('mpesaCheck', { checkoutId: p.checkoutId })).status, 'paid');
  assert.equal(fake.calls.filter(c => c.path === '/oauth/v1/generate').length, 1, 'the access token is reused');

  assert.match(api.call('completeSale', { branchId, lines: [{ code: 'SODA', qty: 3 }], payment: 'mpesa', mpesaCheckoutId: p.checkoutId }).error, /paid 120 but the sale is now 180/);
  assert.equal(ok('mpesaUnused').length, 1);
  const sale = ok('completeSale', { branchId, lines, payment: 'mpesa', mpesaCheckoutId: p.checkoutId });
  assert.equal(sale.payment_ref, 'STK ' + p.checkoutId);
  assert.match(api.call('completeSale', { branchId, lines, payment: 'mpesa', mpesaCheckoutId: p.checkoutId }).error, /already used/);
  assert.equal(ok('mpesaUnused').length, 0);
  assert.equal(api.service.onHand('SODA', branchId), 8);

  // A cancelled prompt is final.
  const p2 = await ok('mpesaPush', { phone: '0712345678', amountCents: 6000 });
  fake.answer(p2.checkoutId, 1032, 'Request cancelled by user');
  const c2 = await ok('mpesaCheck', { checkoutId: p2.checkoutId });
  assert.deepEqual([c2.status, c2.message], ['failed', 'Request cancelled by user']);
  assert.match(api.call('completeSale', { branchId, lines: [{ code: 'SODA', qty: 1 }], payment: 'mpesa', mpesaCheckoutId: p2.checkoutId }).error, /not confirmed/);
  assert.match(api.call('completeSale', { branchId, lines: [{ code: 'SODA', qty: 1 }], payment: 'cash', mpesaCheckoutId: p2.checkoutId }).error, /cannot be used/);
});

test('wrong keys give a plain message', async () => {
  const fake = fakeDaraja();
  const { api, ok } = await shop(fake);
  ok('mpesaSave', { shortcode: '174379', consumerKey: 'NOPE', consumerSecret: 'SECRET', passkey: 'PK', callbackUrl: 'https://cloud.example/cb' });
  assert.match((await api.call('mpesaPush', { phone: '0712345678', amountCents: 6000 })).error, /did not accept the consumer key/);
});
