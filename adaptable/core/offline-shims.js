/* Browser stand-ins for the few Node parts that Liquid's core uses, so the very same core files (service.js,
 * api.js, db.js, ...) run on the owner's phone when the shop computer is off. Never loaded by Node: the shop
 * computer reads this file as text and puts it, with the core files, into one script for the phone
 * (core/offline-pack.js). Everything here runs inside that script's own scope.
 *
 * Only what the core really uses is here: Buffer (text, hex and base64), crypto (random ids, the PIN hash
 * scrypt exactly as Node's scryptSync with its defaults N=16384, r=8, p=1), and empty fs/path/zlib. */

class Buffer extends Uint8Array {
  static from(x, enc) {
    if (typeof x === 'string') {
      if (enc === 'hex') { const b = new Buffer(x.length >> 1); for (let i = 0; i < b.length; i++) b[i] = parseInt(x.substr(i * 2, 2), 16); return b; }
      if (enc === 'base64') { const s = atob(x.replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '')); const b = new Buffer(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
      const u = new TextEncoder().encode(x); const b = new Buffer(u.length); b.set(u); return b;
    }
    if (x instanceof ArrayBuffer) return new Buffer(x.slice(0));
    const b = new Buffer(x.length); b.set(x); return b;
  }
  static alloc(n) { return new Buffer(n); }
  static isBuffer(b) { return b instanceof Buffer; }
  static concat(list) { const n = list.reduce((s, b) => s + b.length, 0); const out = new Buffer(n); let o = 0; list.forEach(b => { out.set(b, o); o += b.length; }); return out; }
  toString(enc) {
    if (enc === 'hex') { let s = ''; for (let i = 0; i < this.length; i++) s += (this[i] < 16 ? '0' : '') + this[i].toString(16); return s; }
    if (enc === 'base64') { let s = ''; for (let i = 0; i < this.length; i += 32768) s += String.fromCharCode.apply(null, this.subarray(i, i + 32768)); return btoa(s); }
    return new TextDecoder().decode(this);
  }
  equals(b) { if (!b || b.length !== this.length) return false; for (let i = 0; i < b.length; i++) if (b[i] !== this[i]) return false; return true; }
  indexOf(x, from) {
    if (typeof x === 'number') return Uint8Array.prototype.indexOf.call(this, x, from);
    const n = typeof x === 'string' ? Buffer.from(x) : x;
    outer: for (let i = from || 0; i <= this.length - n.length; i++) { for (let j = 0; j < n.length; j++) if (this[i + j] !== n[j]) continue outer; return i; }
    return -1;
  }
}

/* ---------- SHA-256, HMAC, PBKDF2 and scrypt (RFC 7914), checked against Node's in test/offline.test.js ---------- */
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
function sha256(msg) {
  const l = msg.length, nb = ((l + 9 + 63) >> 6) << 6;
  const m = new Uint8Array(nb); m.set(msg); m[l] = 0x80;
  const bits = l * 8; const dv = new DataView(m.buffer);
  dv.setUint32(nb - 4, bits >>> 0); dv.setUint32(nb - 8, Math.floor(bits / 4294967296));
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let o = 0; o < nb; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32); const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, H[i]);
  return out;
}
function hmac256(key, msg) {
  if (key.length > 64) key = sha256(key);
  const ik = new Uint8Array(64 + msg.length), ok = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) { const k = key[i] || 0; ik[i] = k ^ 0x36; ok[i] = k ^ 0x5c; }
  ik.set(msg, 64); ok.set(sha256(ik), 64);
  return sha256(ok);
}
function pbkdf2once(pw, salt, len) { // one iteration, as scrypt uses it
  const out = new Uint8Array(len), blk = new Uint8Array(salt.length + 4); blk.set(salt);
  for (let i = 1, o = 0; o < len; i++, o += 32) {
    blk[salt.length] = i >>> 24; blk[salt.length + 1] = (i >>> 16) & 255; blk[salt.length + 2] = (i >>> 8) & 255; blk[salt.length + 3] = i & 255;
    out.set(hmac256(pw, blk).subarray(0, Math.min(32, len - o)), o);
  }
  return out;
}
function salsa8(B, x) { // B: 16 words, in place
  for (let i = 0; i < 16; i++) x[i] = B[i];
  for (let i = 0; i < 8; i += 2) {
    let u;
    u = x[0] + x[12]; x[4] ^= (u << 7) | (u >>> 25); u = x[4] + x[0]; x[8] ^= (u << 9) | (u >>> 23);
    u = x[8] + x[4]; x[12] ^= (u << 13) | (u >>> 19); u = x[12] + x[8]; x[0] ^= (u << 18) | (u >>> 14);
    u = x[5] + x[1]; x[9] ^= (u << 7) | (u >>> 25); u = x[9] + x[5]; x[13] ^= (u << 9) | (u >>> 23);
    u = x[13] + x[9]; x[1] ^= (u << 13) | (u >>> 19); u = x[1] + x[13]; x[5] ^= (u << 18) | (u >>> 14);
    u = x[10] + x[6]; x[14] ^= (u << 7) | (u >>> 25); u = x[14] + x[10]; x[2] ^= (u << 9) | (u >>> 23);
    u = x[2] + x[14]; x[6] ^= (u << 13) | (u >>> 19); u = x[6] + x[2]; x[10] ^= (u << 18) | (u >>> 14);
    u = x[15] + x[11]; x[3] ^= (u << 7) | (u >>> 25); u = x[3] + x[15]; x[7] ^= (u << 9) | (u >>> 23);
    u = x[7] + x[3]; x[11] ^= (u << 13) | (u >>> 19); u = x[11] + x[7]; x[15] ^= (u << 18) | (u >>> 14);
    u = x[0] + x[3]; x[1] ^= (u << 7) | (u >>> 25); u = x[1] + x[0]; x[2] ^= (u << 9) | (u >>> 23);
    u = x[2] + x[1]; x[3] ^= (u << 13) | (u >>> 19); u = x[3] + x[2]; x[0] ^= (u << 18) | (u >>> 14);
    u = x[5] + x[4]; x[6] ^= (u << 7) | (u >>> 25); u = x[6] + x[5]; x[7] ^= (u << 9) | (u >>> 23);
    u = x[7] + x[6]; x[4] ^= (u << 13) | (u >>> 19); u = x[4] + x[7]; x[5] ^= (u << 18) | (u >>> 14);
    u = x[10] + x[9]; x[11] ^= (u << 7) | (u >>> 25); u = x[11] + x[10]; x[8] ^= (u << 9) | (u >>> 23);
    u = x[8] + x[11]; x[9] ^= (u << 13) | (u >>> 19); u = x[9] + x[8]; x[10] ^= (u << 18) | (u >>> 14);
    u = x[15] + x[14]; x[12] ^= (u << 7) | (u >>> 25); u = x[12] + x[15]; x[13] ^= (u << 9) | (u >>> 23);
    u = x[13] + x[12]; x[14] ^= (u << 13) | (u >>> 19); u = x[14] + x[13]; x[15] ^= (u << 18) | (u >>> 14);
  }
  for (let i = 0; i < 16; i++) B[i] = (B[i] + x[i]) | 0;
}
function blockMix(B, Y, r, x, t) { // B: 32r words
  const n = 2 * r;
  t.set(B.subarray((n - 1) * 16, n * 16));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 16; j++) t[j] ^= B[i * 16 + j];
    salsa8(t, x);
    Y.set(t, ((i & 1) ? r + (i >> 1) : (i >> 1)) * 16);
  }
  B.set(Y);
}
function scrypt(pw, salt, N, r, p, len) {
  const W = 32 * r;
  const Bb = pbkdf2once(pw, salt, p * 128 * r);
  const B = new Int32Array(p * W), V = new Int32Array(N * W), Y = new Int32Array(W), x = new Int32Array(16), t = new Int32Array(16);
  const dv = new DataView(Bb.buffer);
  for (let i = 0; i < B.length; i++) B[i] = dv.getInt32(i * 4, true);
  for (let k = 0; k < p; k++) {
    const X = B.subarray(k * W, (k + 1) * W);
    for (let i = 0; i < N; i++) { V.set(X, i * W); blockMix(X, Y, r, x, t); }
    for (let i = 0; i < N; i++) {
      const j = (X[(2 * r - 1) * 16] >>> 0) & (N - 1);
      for (let q = 0; q < W; q++) X[q] ^= V[j * W + q];
      blockMix(X, Y, r, x, t);
    }
  }
  for (let i = 0; i < B.length; i++) dv.setInt32(i * 4, B[i], true);
  return pbkdf2once(pw, Bb, len);
}
const toBytes = v => (typeof v === 'string' ? new TextEncoder().encode(v) : v);

const crypto = {
  randomUUID: () => globalThis.crypto.randomUUID(),
  randomBytes: n => { const b = new Buffer(n); globalThis.crypto.getRandomValues(b); return b; },
  scryptSync: (pw, salt, len) => { const o = scrypt(toBytes(pw), toBytes(salt), 16384, 8, 1, len); const b = new Buffer(o.length); b.set(o); return b; },
  timingSafeEqual: (a, b) => { if (a.length !== b.length) throw new Error('Input buffers must have the same byte length'); let d = 0; for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; },
  // A licence in this copy was already checked by the shop computer it came from (the copy arrives sealed with
  // the company key). Adding a licence is a change, and changes are not made in the copy.
  createPublicKey: () => null,
  verify: () => true,
  sign: () => { throw new Error('Not on a phone.'); },
  createHash: () => { throw new Error('Not on a phone.'); },
  createCipheriv: () => { throw new Error('Not on a phone.'); },
  createDecipheriv: () => { throw new Error('Not on a phone.'); },
  _sha256: sha256
};
const notHere = () => { const e = new Error('This needs the shop computer on.'); e.userError = true; throw e; };
const zlib = { deflateRawSync: notHere, inflateRawSync: notHere, gzipSync: notHere, gunzipSync: notHere, crc32: notHere };
const fs = { existsSync: () => false, readFileSync: notHere, writeFileSync: notHere, mkdirSync: notHere };
const path = { join: (...a) => a.join('/'), dirname: p => String(p).replace(/\/[^/]*$/, '') };
const process = { env: {} };
