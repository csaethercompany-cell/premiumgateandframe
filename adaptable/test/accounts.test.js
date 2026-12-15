'use strict';
/* Staff asking for their own account, and each person's own look. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

async function fresh() {
  const db = await openDb(null);
  const s = createService(db, {});
  s.setup({ company: { name: 'Shop' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Main'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  return { db, s, owner };
}

test('a new member of staff asks for an account; it is off until an admin approves and picks the role', async () => {
  const { s, owner } = await fresh();
  const r = s.requestAccount({ name: 'Achieng', pin: '4321' });
  assert.equal(s.listUsersForLogin().some(u => u.id === r.id), false, 'not on the sign-in screen yet');
  assert.throws(() => s.login(r.id, '4321'), /Unknown user/);
  assert.throws(() => s.requestAccount({ name: 'achieng', pin: '1111' }), /already someone called/);
  const cashier = s.userById(s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' }));
  assert.throws(() => s.decideAccount(cashier, { id: r.id, approve: true }), /Only/);
  assert.equal(s.listAccountRequests(owner).length, 1);
  const u = s.decideAccount(owner, { id: r.id, approve: true, role: 'accountant' });
  assert.equal(u.active, true); assert.equal(u.role, 'accountant'); assert.equal(u.pending, false);
  assert.equal(s.login(r.id, '4321').ok, true);
  assert.throws(() => s.decideAccount(owner, { id: r.id, approve: true }), /already been answered/);
  const r2 = s.requestAccount({ name: 'Kamau', pin: '9999' });
  assert.equal(s.decideAccount(owner, { id: r2.id, approve: false }).active, false);
  assert.equal(s.listAccountRequests(owner).length, 0);
});

test('each person keeps their own mode and animation switch; a locked mode stops staff changing it', async () => {
  const { s, owner } = await fresh();
  const cashier = s.userById(s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' }));
  assert.deepEqual(s.meInfo(cashier).prefs, { mode: null, motion: true });
  assert.deepEqual(s.setMyPrefs(cashier, { mode: 'liquid', motion: false }), { mode: 'liquid', motion: false });
  assert.throws(() => s.setMyPrefs(cashier, { mode: 'wobbly' }), /Unknown mode/);
  s.updateSettings(owner, { look: { mode: 'professional', lockMode: true } });
  assert.throws(() => s.setMyPrefs(cashier, { mode: 'normal' }), /one look for everyone/);
  assert.deepEqual(s.setMyPrefs(cashier, { motion: true }), { mode: 'liquid', motion: true }, 'animations can still be switched');
  assert.equal(s.publicSettings().look.mode, 'professional');
});

test('the look chosen at setup is kept, and Aesthetic is a look like the others', async () => {
  const db = await openDb(null);
  const s = createService(db, {});
  s.setup({ company: { name: 'Boutique' }, businessType: 'shop', look: { mode: 'aesthetic' }, owner: { name: 'Wairimu', pin: '1234' }, branches: ['Westlands'] });
  assert.equal(s.publicSettings().look.mode, 'aesthetic');
  const owner = s.userById(s.listUsersForLogin()[0].id);
  s.updateSettings(owner, { look: { mode: 'executive' } });
  assert.equal(s.publicSettings().look.mode, 'executive');
  assert.deepEqual(s.setMyPrefs(owner, { mode: 'aesthetic' }), { mode: 'aesthetic', motion: true });
});
