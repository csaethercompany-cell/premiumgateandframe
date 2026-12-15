'use strict';
/* The receipt designer: what is saved, and what prints. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');
const Receipt = require('../ui/receipt.js');

async function fresh() {
  const db = await openDb(null);
  const s = createService(db);
  s.setup({ company: { name: 'Shop', kraPin: 'p051234567x', phone: '0700 000000' }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Main'] });
  const owner = s.userById(s.listUsersForLogin()[0].id);
  const cashier = s.userById(s.addUser(owner, { name: 'Wanjiru', role: 'cashier', pin: '5555' }));
  return { s, owner, cashier };
}
const sale = { number: 'MAIN-000045', at: '2026-12-14T09:30:00Z', branch: 'Main', cashier: 'Wanjiru', payment: 'cash', status: 'complete', total_cents: 123450,
  lines: [{ name: 'Hinge', qty: 2, price_cents: 61725, discount_cents: 0, vat_rate: 0, vat_cents: 0, total_cents: 123450 }] };

test('receipt design is checked and saved; only the owner or an admin can change it', async () => {
  const { s, owner, cashier } = await fresh();
  assert.throws(() => s.updateSettings(cashier, { receipt: { footer: 'x' } }), /change settings/);
  assert.throws(() => s.updateSettings(owner, { receipt: { width: 70 } }), /58 or 80/);
  assert.throws(() => s.updateSettings(owner, { receipt: { qrs: [1, 2, 3, 4, 5].map(i => ({ content: 'q' + i })) } }), /Up to 4 QR/);
  assert.throws(() => s.updateSettings(owner, { receipt: { logo: { image: 'javascript:alert(1)' } } }), /picture file/);
  s.updateSettings(owner, { receipt: {
    socials: [{ platform: 'instagram', handle: ' @pgf.ke ' }, { platform: 'nonsense', handle: 'pgf.co.ke' }],
    qrs: [{ label: 'Pay by M-Pesa', content: 'Till 123456', size: 'L' }],
    order: ['footer', 'logo', 'footer', 'bogus'], hidden: ['items', 'vat'], etr: { cuSerial: 'KRAMW0123', note: 'Ask for an ETR receipt' }
  } });
  const r = s.getSettings().receipt;
  assert.deepEqual(r.socials, [{ platform: 'instagram', handle: '@pgf.ke' }, { platform: 'website', handle: 'pgf.co.ke' }]);
  assert.deepEqual(r.order, ['footer', 'logo']);
  assert.deepEqual(r.hidden, ['vat']);                       // the sale itself can never be hidden
  assert.equal(r.footer, 'Thank you for your business');     // untouched parts stay as saved
  assert.equal(r.logo.size, 'M');
});

test('printed receipt follows the design: order, hidden blocks, socials, QR codes and ETR details', async () => {
  const { s } = await fresh();
  const st = s.getSettings();
  const html = Receipt.render(sale, Object.assign({}, st, { receipt: Object.assign({}, st.receipt, {
    order: ['footer', 'business'], hidden: ['header', 'items'],
    socials: [{ platform: 'instagram', handle: '@pgf.ke' }],
    qrs: [{ label: 'Find this receipt', content: 'R:{receipt}:{total}' }],
    etr: { cuSerial: 'KRAMW0123', note: '' }
  }) }));
  assert.ok(html.indexOf('Thank you for your business') < html.indexOf('>Shop<'), 'footer moved to the top');
  assert.ok(html.indexOf('Hinge') > 0, 'items still print although marked hidden');
  assert.ok(/@pgf\.ke/.test(html) && /<svg viewBox="0 0 24 24"/.test(html));
  assert.ok(/CU serial no\.<\/td><td class="r">KRAMW0123/.test(html));
  assert.ok(/KRA PIN P051234567X/.test(html));
  assert.ok(/Find this receipt/.test(html) && /shape-rendering="crispEdges"/.test(html));
  assert.ok(Receipt.qrSvg('R:MAIN-000045:1234.50', 24).length > 500);
  // Hiding the business block removes the name lines.
  const h2 = Receipt.render(sale, Object.assign({}, st, { receipt: Object.assign({}, st.receipt, { hidden: ['business'] }) }));
  assert.ok(!/KRA PIN P051/.test(h2) && /MAIN-000045/.test(h2));
});
