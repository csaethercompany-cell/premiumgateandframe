'use strict';
/* M-Pesa payment prompts (Safaricom Daraja "M-Pesa Express", also called STK push).
 *
 * The till sends a prompt to the customer's phone, then asks Safaricom every few seconds whether it
 * was paid. Asking (the "query" call) needs no public web address, so it works on a shop computer.
 * The query answer has no M-Pesa receipt code; the request id is kept on the sale instead, and the
 * receipt code arrives through the callback once the cloud is on the internet.
 *
 * Keys stay on this computer (local_settings is never synced): each branch can use its own till.
 * A paid prompt can be used for exactly one sale, and only for the amount that was paid. */
const BASE = { sandbox: 'https://sandbox.safaricom.co.ke', production: 'https://api.safaricom.co.ke' };
const PENDING_CODES = ['500.001.1001']; // "The transaction is being processed"

function userError(msg) { const e = new Error(msg); e.userError = true; return e; }

/* 0712345678, 712345678, +254712345678, 254712345678, 0112345678 -> 254712345678 / 254112345678 */
function normalisePhone(raw) {
  const d = String(raw || '').replace(/[^\d]/g, '');
  let m = /^(?:254|0)?([17]\d{8})$/.exec(d);
  if (!m) throw userError('Type the customer\'s Safaricom number, for example 0712 345 678.');
  return '254' + m[1];
}

/* Daraja wants Kenyan time, YYYYMMDDHHmmss. */
function timestamp(date) {
  const k = new Date(date.getTime() + 3 * 3600000).toISOString();
  return k.slice(0, 4) + k.slice(5, 7) + k.slice(8, 10) + k.slice(11, 13) + k.slice(14, 16) + k.slice(17, 19);
}

function createMpesa(db, opts) {
  const o = opts || {};
  const doFetch = o.fetch || ((u, i) => fetch(u, Object.assign({ signal: AbortSignal.timeout(30000) }, i)));
  const clock = o.now || (() => new Date());
  let token = null; // { value, until, key }

  function config() {
    const r = db.get("SELECT value FROM local_settings WHERE key='mpesa'");
    return r ? JSON.parse(r.value) : null;
  }
  /* What the screens may see: never the secret or the passkey. */
  function publicConfig() {
    const c = config();
    if (!c) return { configured: false };
    return { configured: true, env: c.env, type: c.type, shortcode: c.shortcode, till: c.till || '', accountRef: c.accountRef || '', callbackUrl: c.callbackUrl || '', hasSecret: !!c.consumerSecret, hasPasskey: !!c.passkey, consumerKeyEnd: String(c.consumerKey || '').slice(-4) };
  }
  /* Empty secret fields keep the saved ones, so the screen never needs to hold them. */
  function saveConfig(input) {
    const old = config() || {};
    const c = {
      env: input.env === 'production' ? 'production' : 'sandbox',
      type: input.type === 'till' ? 'till' : 'paybill',
      shortcode: String(input.shortcode || '').trim(),
      till: String(input.till || '').trim(),
      accountRef: String(input.accountRef || '').trim().slice(0, 12),
      callbackUrl: String(input.callbackUrl || '').trim(),
      consumerKey: String(input.consumerKey || '').trim() || old.consumerKey || '',
      consumerSecret: String(input.consumerSecret || '').trim() || old.consumerSecret || '',
      passkey: String(input.passkey || '').trim() || old.passkey || ''
    };
    if (!/^\d{5,7}$/.test(c.shortcode)) throw userError('The business short code is 5 to 7 digits.');
    if (c.type === 'till' && !/^\d{5,8}$/.test(c.till)) throw userError('Type the till number that receives the money.');
    if (!c.consumerKey || !c.consumerSecret || !c.passkey) throw userError('Fill in the consumer key, consumer secret and passkey from the Daraja portal.');
    if (!/^https:\/\/[^\s]+$/i.test(c.callbackUrl)) throw userError('The callback address must start with https://');
    db.tx(() => db.run("INSERT INTO local_settings(key, value) VALUES ('mpesa', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", [JSON.stringify(c)]));
    token = null;
    return publicConfig();
  }
  function clearConfig() { db.tx(() => db.run("DELETE FROM local_settings WHERE key='mpesa'")); token = null; return publicConfig(); }

  async function call(c, path, init) {
    let res;
    // ADAPTABLE_MPESA_TEST_BASE points at a pretend Safaricom for screen tests; never set in shops.
    try { res = await doFetch((process.env.ADAPTABLE_MPESA_TEST_BASE || BASE[c.env]) + path, init); } catch (e) { throw userError('Could not reach M-Pesa. Check the internet connection.'); }
    let json = null;
    try { json = await res.json(); } catch (_) { /* not JSON */ }
    return { status: res.status, json: json || {} };
  }

  async function accessToken(c) {
    if (token && token.key === c.consumerKey + c.env && token.until > Date.now()) return token.value;
    const r = await call(c, '/oauth/v1/generate?grant_type=client_credentials', { headers: { Authorization: 'Basic ' + Buffer.from(c.consumerKey + ':' + c.consumerSecret).toString('base64') } });
    if (r.status !== 200 || !r.json.access_token) throw userError('M-Pesa did not accept the consumer key and secret. Check them in Settings, Payments.');
    token = { value: r.json.access_token, key: c.consumerKey + c.env, until: Date.now() + Math.max(60, (parseInt(r.json.expires_in, 10) || 3599) - 60) * 1000 };
    return token.value;
  }

  function password(c, ts) { return Buffer.from(c.shortcode + c.passkey + ts).toString('base64'); }

  /* Sends the prompt. amountCents must be whole shillings: M-Pesa cannot take cents. */
  async function push(input) {
    const c = config();
    if (!c) throw userError('M-Pesa prompts are not set up on this computer. An admin sets them up in Settings, Payments.');
    const amount = Math.round(Number(input.amountCents));
    if (!(amount >= 100)) throw userError('The amount must be at least KSh 1.');
    if (amount % 100) throw userError('M-Pesa takes whole shillings only. Adjust the sale so the total has no cents.');
    const phone = normalisePhone(input.phone);
    const ts = timestamp(clock());
    const body = {
      BusinessShortCode: c.shortcode, Password: password(c, ts), Timestamp: ts,
      TransactionType: c.type === 'till' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
      Amount: amount / 100, PartyA: phone, PartyB: c.type === 'till' ? c.till : c.shortcode, PhoneNumber: phone,
      CallBackURL: c.callbackUrl, AccountReference: (String(input.accountRef || c.accountRef || 'Sale').replace(/[^A-Za-z0-9 -]/g, '').slice(0, 12)) || 'Sale',
      TransactionDesc: 'Payment'
    };
    const r = await call(c, '/mpesa/stkpush/v1/processrequest', { method: 'POST', headers: { Authorization: 'Bearer ' + await accessToken(c), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status !== 200 || String(r.json.ResponseCode) !== '0' || !r.json.CheckoutRequestID) {
      throw userError('M-Pesa refused the prompt: ' + (r.json.errorMessage || r.json.ResponseDescription || ('error ' + r.status)));
    }
    db.tx(() => db.run('INSERT INTO mpesa_requests(checkout_id, amount_cents, phone, status, created_at) VALUES (?,?,?,?,?)',
      [r.json.CheckoutRequestID, amount, phone, 'pending', clock().toISOString()]));
    return { checkoutId: r.json.CheckoutRequestID, message: r.json.CustomerMessage || 'Prompt sent' };
  }

  /* Asks Safaricom how the prompt went. status: pending | paid | failed. */
  async function check(checkoutId) {
    const row = db.get('SELECT * FROM mpesa_requests WHERE checkout_id=?', [String(checkoutId || '')]);
    if (!row) throw userError('Unknown payment prompt.');
    if (row.status !== 'pending') return { status: row.status, message: row.result_desc || '', amountCents: row.amount_cents };
    const c = config();
    if (!c) throw userError('M-Pesa prompts are not set up on this computer.');
    const ts = timestamp(clock());
    const r = await call(c, '/mpesa/stkpushquery/v1/query', { method: 'POST', headers: { Authorization: 'Bearer ' + await accessToken(c), 'Content-Type': 'application/json' },
      body: JSON.stringify({ BusinessShortCode: c.shortcode, Password: password(c, ts), Timestamp: ts, CheckoutRequestID: row.checkout_id }) });
    const j = r.json;
    if (j.ResultCode === undefined || j.ResultCode === null || PENDING_CODES.indexOf(String(j.errorCode)) >= 0) {
      return { status: 'pending', message: 'Waiting for the customer to enter their M-Pesa PIN…', amountCents: row.amount_cents };
    }
    const paid = String(j.ResultCode) === '0';
    const desc = String(j.ResultDesc || '').slice(0, 200);
    db.tx(() => db.run('UPDATE mpesa_requests SET status=?, result_code=?, result_desc=? WHERE checkout_id=?', [paid ? 'paid' : 'failed', String(j.ResultCode), desc, row.checkout_id]));
    return { status: paid ? 'paid' : 'failed', message: paid ? 'Paid' : (desc || 'The payment did not go through.'), amountCents: row.amount_cents };
  }

  /* Called inside the sale's transaction: the prompt must be paid, unused and for exactly this total. */
  function useForSale(checkoutId, totalCents, saleId) {
    const row = db.get('SELECT * FROM mpesa_requests WHERE checkout_id=?', [String(checkoutId || '')]);
    if (!row) throw userError('Unknown M-Pesa payment.');
    if (row.status !== 'paid') throw userError('This M-Pesa payment is not confirmed as paid.');
    if (row.sale_id) throw userError('This M-Pesa payment was already used for another sale.');
    if (row.amount_cents !== totalCents) throw userError('The customer paid ' + (row.amount_cents / 100) + ' but the sale is now ' + (totalCents / 100) + '. Send a new prompt for the right amount.');
    db.run('UPDATE mpesa_requests SET sale_id=? WHERE checkout_id=?', [saleId, row.checkout_id]);
  }

  return { publicConfig, saveConfig, clearConfig, push, check, useForSale };
}

module.exports = { createMpesa, normalisePhone, timestamp };
