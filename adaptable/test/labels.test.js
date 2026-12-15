'use strict';
/* Barcode labels: Code 128 values and check digit, and the sheet layout. Scans were checked with a real decoder. */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../ui/labels.js');

test('Code 128 values, check digit and the switch for an odd last digit', () => {
  assert.deepEqual(L.encode('1234'), [105, 12, 34, (105 + 12 + 2 * 34) % 103, 106]);
  const b = L.encode('RL-100');
  assert.equal(b[0], 104); assert.equal(b[b.length - 1], 106);
  const sum = b.slice(0, -2).reduce((t, v, i) => t + (i ? i * v : v), 0);
  assert.equal(b[b.length - 2], sum % 103);
  assert.deepEqual(L.encode('12345').slice(0, 5), [105, 12, 34, 100, 21]);
  assert.throws(() => L.encode('café'), /plain letters/);
  assert.throws(() => L.encode(''), /Nothing/);
});

test('sheets skip used labels and start a new page when full', () => {
  const html = L.render([{ code: 'A1', name: 'A', priceCents: 100, copies: 30 }], { layout: 'a4-24', skip: 2 });
  assert.equal((html.match(/class="sheet"/g) || []).length, 2, '2 skipped + 30 labels = 32 places, 2 sheets of 24');
  assert.equal((html.match(/<svg/g) || []).length, 30);
  assert.throws(() => L.render([{ code: 'A1', copies: 0 }], {}), /at least one/);
});
