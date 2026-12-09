'use strict';
/* Licences for businesses that buy Adaptable.
 *
 * The seller (Csaether Vision) signs a licence with a private key that never leaves the seller's
 * cloud computer. Every copy of the app carries only the matching public key below, so it can check
 * a licence offline, and nobody can make one without the private key.
 *
 * A licence code is "ADL1." + base64url(JSON payload) + "." + base64url(Ed25519 signature).
 * Payload: { v: 1, id, company, plan, branches, expires: 'YYYY-MM-DD', issued: 'YYYY-MM-DD' }
 *
 * The app never stops a shop from selling because of a licence: it shows reminders only. */
const crypto = require('crypto');

const SELLER_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA+x3a+iBfMv0yoP4/Arvn6OlLk0cO1EN9O3lSv49DC1A=
-----END PUBLIC KEY-----`;
const TRIAL_DAYS = 30;
const PLANS = { starter: 'Starter', business: 'Business', enterprise: 'Enterprise' };

const b64u = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

function sign(payload, privateKeyPem) {
  const p = Object.assign({ v: 1 }, payload);
  if (!p.company || !isDate(p.expires) || !isDate(p.issued) || !(p.branches >= 1) || !PLANS[p.plan] || !p.id) throw new Error('Incomplete licence details.');
  const body = b64u(JSON.stringify(p));
  return 'ADL1.' + body + '.' + b64u(crypto.sign(null, Buffer.from(body), crypto.createPrivateKey(privateKeyPem)));
}

/* Returns the payload, or throws a message a person can act on. */
function verify(code, publicKeyPem) {
  const bad = () => { const e = new Error('This licence code is not valid. Copy it again exactly as you received it.'); e.userError = true; return e; };
  const parts = String(code || '').trim().replace(/\s+/g, '').split('.');
  if (parts.length !== 3 || parts[0] !== 'ADL1') throw bad();
  let ok = false;
  try { ok = crypto.verify(null, Buffer.from(parts[1]), crypto.createPublicKey(publicKeyPem || SELLER_PUBLIC_KEY), unb64u(parts[2])); } catch (e) { ok = false; }
  if (!ok) throw bad();
  let p;
  try { p = JSON.parse(unb64u(parts[1]).toString('utf8')); } catch (e) { throw bad(); }
  if (p.v !== 1 || !isDate(p.expires) || !(p.branches >= 1)) throw bad();
  return p;
}

/* today: 'YYYY-MM-DD'. trialStart: 'YYYY-MM-DD' (the day the business was set up). */
function status(code, today, trialStart, publicKeyPem) {
  const days = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  if (code) {
    try {
      const p = verify(code, publicKeyPem);
      const left = days(today, p.expires);
      return { state: left < 0 ? 'expired' : left <= 14 ? 'expiring' : 'active', company: p.company, plan: PLANS[p.plan] || p.plan, branches: p.branches, expires: p.expires, daysLeft: left, id: p.id };
    } catch (e) { /* a broken code counts as none */ }
  }
  const end = new Date(Date.parse(trialStart + 'T00:00:00Z') + TRIAL_DAYS * 86400000).toISOString().slice(0, 10);
  const left = days(today, end);
  return { state: left < 0 ? 'trial_over' : 'trial', expires: end, daysLeft: left };
}

module.exports = { sign, verify, status, PLANS, TRIAL_DAYS, SELLER_PUBLIC_KEY };
