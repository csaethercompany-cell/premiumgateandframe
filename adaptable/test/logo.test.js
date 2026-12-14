'use strict';
/* The company logo standard, as the business rules enforce it. */
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { openDb } = require('../core/db');
const { createService } = require('../core/service');

function crc(buf) { let c, crcv = 0xFFFFFFFF; for (const b of buf) { c = (crcv ^ b) & 0xFF; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcv = (crcv >>> 8) ^ c; } return (crcv ^ 0xFFFFFFFF) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); }
function png(w, h, colourType) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = colourType;
  const bpp = colourType === 6 ? 4 : 3, raw = Buffer.alloc((w * bpp + 1) * h);
  return 'data:image/png;base64,' + Buffer.concat([Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
async function fresh(logo) {
  const s = createService(await openDb(null));
  s.setup({ company: { name: 'Shop', logo, logoInfo: logo ? { tone: 'dark', colours: ['#C41E3A', 'red'] } : undefined }, businessType: 'hardware', owner: { name: 'Charles', pin: '1234' }, branches: ['Main'] });
  return { s, owner: s.userById(s.listUsersForLogin()[0].id) };
}

test('only a see-through PNG of the right size is taken as the company logo', async () => {
  await assert.rejects(fresh('data:image/jpeg;base64,/9j/4AAQ'), /PNG file/);
  await assert.rejects(fresh(png(800, 800, 2)), /see-through background/);      // PNG without transparency
  await assert.rejects(fresh(png(300, 300, 6)), /between 500 and 1024/);
  const { s, owner } = await fresh(png(900, 600, 6));
  assert.deepEqual(s.getSettings().company.logoInfo, { w: 900, h: 600, tone: 'dark', colours: ['#C41E3A'] });
  // Changing it later is checked the same way; other company changes leave the logo alone.
  assert.throws(() => s.updateSettings(owner, { company: { logo: png(2000, 2000, 6) } }), /between 500 and 1024/);
  s.updateSettings(owner, { company: { phone: '0700' } });
  assert.equal(s.getSettings().company.logoInfo.w, 900);
  s.updateSettings(owner, { company: { logo: '' } });
  assert.equal(s.getSettings().company.logoInfo, null);
});
