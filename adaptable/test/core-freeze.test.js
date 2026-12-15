'use strict';
/* The core folder (every rule about money, stock and records) is frozen while the screens are redesigned.
 * Each file's fingerprint is kept in core-freeze.json. A design change must never touch core/; if this test
 * fails, a core file changed. When a core change is truly wanted, review it, run the whole suite (the maths
 * snapshot included) and then refresh the fingerprints with LIQUID_FREEZE_WRITE=1. */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CORE = path.join(__dirname, '..', 'core');
const FILE = path.join(__dirname, 'core-freeze.json');

test('core folder is unchanged (frozen during the design work)', () => {
  const now = {};
  fs.readdirSync(CORE).filter(f => f.endsWith('.js')).sort().forEach(f => {
    now[f] = crypto.createHash('sha256').update(fs.readFileSync(path.join(CORE, f)).toString('utf8').replace(/\r\n/g, '\n')).digest('hex');
  });
  if (process.env.LIQUID_FREEZE_WRITE === '1') { fs.writeFileSync(FILE, JSON.stringify(now, null, 2) + '\n'); return; }
  assert.deepEqual(now, JSON.parse(fs.readFileSync(FILE, 'utf8')), 'a file in core/ changed');
});
