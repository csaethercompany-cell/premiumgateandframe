'use strict';
/* Adaptable business rules. Every screen goes through these functions; nothing writes to the
 * database any other way. Each function that changes data runs in one transaction, so it
 * either fully happens or does not happen at all, and each one writes an audit row.
 *
 * `actor` is the signed-in user, loaded from the database by the main process from its own
 * session (the screen cannot claim to be someone else).
 */
const crypto = require('crypto');
const M = require('./money');
const { getState } = require('./sync');
const LICENCE = require('./license');

const ROLES = ['owner', 'admin', 'accountant', 'cashier'];
const APPROVERS = ['owner', 'admin'];
const MANAGERS = ['owner', 'admin', 'accountant'];
const EPS = 0.0005;

const BUSINESS_TYPES = {
  hardware: { label: 'Hardware and building materials', ready: true,
    features: ['batches', 'units', 'purchase_orders', 'transfers', 'credit_customers', 'receipt_printer'] },
  shop: { label: 'General shop or supermarket', ready: true,
    features: ['barcodes', 'batches', 'purchase_orders', 'mpesa', 'receipt_printer'] },
  restaurant: { label: 'Restaurant', ready: false, features: ['tables', 'kitchen_tickets', 'menu_options', 'tips'] },
  bar: { label: 'Bar or club', ready: false, features: ['tabs', 'bottles_and_tots', 'happy_hour'] },
  pharmacy: { label: 'Pharmacy or chemist', ready: true, features: ['expiry_dates', 'expiry_warnings', 'batches', 'purchase_orders', 'barcodes', 'receipt_printer'] },
  salon: { label: 'Salon', ready: false, features: ['services', 'appointments'] },
  other: { label: 'Something else', ready: true, features: ['batches', 'purchase_orders', 'receipt_printer'] }
};

const DEFAULT_SETTINGS = {
  company: { name: '', tagline: '', logo: '', logoInfo: null, kraPin: '', phone: '', email: '', address: '' },
  look: { primary: '#1B1C1E', accent: '#A8A9AD', theme: 'light', adaptMotion: 'normal', animation: 'full', mode: 'normal', lockMode: false, glow: 'match', glowLeft: '#FF3D9A', glowRight: '#2F7BFF' },
  businessType: 'hardware',
  features: BUSINESS_TYPES.hardware.features.slice(),
  tax: { vatRegistered: false, vatRate: 16, pricesIncludeVat: true },
  receipt: { width: 80, header: '', footer: 'Thank you for your business', showCashier: true, showVatSummary: true, printer: '',
    fontSize: 'normal', logo: { show: true, size: 'M', image: '', style: 'bw' }, details: { tagline: false, address: true, phone: true, email: false, kraPin: true },
    socialsTitle: 'Follow us', socials: [], qrs: [], etr: { cuSerial: '', note: '' }, order: [], hidden: [] },
  sales: { allowNegativeStock: false, requireShift: false, useShifts: null },
  /* Loyalty points: a saved customer earns 1 point for every spendPerCents paid and can spend points at the till,
   * each worth pointCents, once they have at least minPoints. Off until the owner switches it on. */
  loyalty: { on: false, spendPerCents: 10000, pointCents: 100, minPoints: 100 },
  /* A4 invoices, quotations and delivery notes: how to pay (paybill, bank), terms, a bottom line, and the office printer. */
  invoice: { payDetails: '', terms: '', footer: '', printer: '', showLogo: true, labelPrinter: '' },
  /* Expenses are optional: a business that keeps them elsewhere can switch the section off. */
  expenses: { on: true, categories: ['Rent', 'Salaries and wages', 'Casual labour', 'Lunch and food', 'Fuel', 'Transport and fares', 'Delivery of goods',
    'Commission', 'Airtime and bundles', 'Electricity', 'Water', 'Repairs and maintenance', 'Materials for jobs', 'Packaging', 'Licences and fees', 'Bank and M-Pesa charges', 'Other'] },
  /* Product list for the company website, served by the cloud. branchId '' = in stock at any branch. */
  website: { feed: false, feedId: '', branchId: '' },
  licence: '',
  currency: 'KSh'
};

class UserError extends Error { constructor(msg) { super(msg); this.userError = true; } }
const fail = msg => { throw new UserError(msg); };

function round3(n) { return Math.round(n * 1000) / 1000; }
function uuid() { return crypto.randomUUID(); }
function hashPin(pin, salt) { return crypto.scryptSync(String(pin), salt, 32).toString('hex'); }
function checkPin(pin) { if (!/^\d{4,8}$/.test(String(pin || ''))) fail('A PIN must be 4 to 8 digits.'); }
function clean(s, max) { return String(s == null ? '' : s).trim().slice(0, max || 200); }
function deepMerge(base, patch) {
  const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
  Object.keys(patch || {}).forEach(k => {
    const v = patch[k];
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && base && typeof base[k] === 'object' && !Array.isArray(base[k]))
      ? deepMerge(base[k], v) : v;
  });
  return out;
}

/* Checks a receipt design sent from Settings > Receipt. Only the parts present are checked, the rest stay as saved. */
const RECEIPT_BLOCKS = ['logo', 'business', 'header', 'info', 'items', 'totals', 'vat', 'etr', 'socials', 'qrs', 'footer'];
const SOCIAL_KINDS = ['instagram', 'facebook', 'tiktok', 'x', 'whatsapp', 'youtube', 'website', 'email'];
function cleanReceipt(r) {
  const o = Object.assign({}, r);
  const bad = fail;
  if (o.width !== undefined) { if ([58, 80].indexOf(Number(o.width)) < 0) bad('Receipt width must be 58 or 80 mm.'); o.width = Number(o.width); }
  if (o.header !== undefined) o.header = String(o.header || '').slice(0, 400);
  if (o.footer !== undefined) o.footer = String(o.footer || '').slice(0, 400);
  if (o.socialsTitle !== undefined) o.socialsTitle = clean(o.socialsTitle, 40);
  if (o.fontSize !== undefined && ['small', 'normal', 'large'].indexOf(o.fontSize) < 0) o.fontSize = 'normal';
  if (o.logo !== undefined) {
    const l = o.logo || {};
    const img = String(l.image || '');
    if (img && !/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/.test(img)) bad('The receipt logo must be a picture file.');
    if (img.length > 700000) bad('The receipt logo is too large. Use a smaller picture.');
    o.logo = { show: l.show !== false, size: ['S', 'M', 'L'].indexOf(l.size) >= 0 ? l.size : 'M', image: img, style: l.style === 'gray' ? 'gray' : 'bw' };
  }
  if (o.details !== undefined) {
    const d = o.details || {};
    o.details = { tagline: !!d.tagline, address: d.address !== false, phone: d.phone !== false, email: !!d.email, kraPin: d.kraPin !== false };
  }
  if (o.socials !== undefined) {
    if (!Array.isArray(o.socials) || o.socials.length > 8) bad('Up to 8 social media lines fit on a receipt.');
    o.socials = o.socials.map(x => ({ platform: SOCIAL_KINDS.indexOf(x && x.platform) >= 0 ? x.platform : 'website', handle: clean(x && x.handle, 60) }));
  }
  if (o.qrs !== undefined) {
    if (!Array.isArray(o.qrs) || o.qrs.length > 4) bad('Up to 4 QR codes fit on a receipt.');
    o.qrs = o.qrs.map(x => ({ label: clean(x && x.label, 40), content: String((x && x.content) || '').trim().slice(0, 300), size: ['S', 'M', 'L'].indexOf(x && x.size) >= 0 ? x.size : 'M' }));
  }
  if (o.etr !== undefined) o.etr = { cuSerial: clean(o.etr && o.etr.cuSerial, 40), note: String((o.etr && o.etr.note) || '').slice(0, 200) };
  if (o.order !== undefined) o.order = (Array.isArray(o.order) ? o.order : []).filter((id, i, a) => RECEIPT_BLOCKS.indexOf(id) >= 0 && a.indexOf(id) === i);
  if (o.hidden !== undefined) o.hidden = (Array.isArray(o.hidden) ? o.hidden : []).filter((id, i, a) => ['logo', 'business', 'header', 'vat', 'etr', 'socials', 'qrs', 'footer'].indexOf(id) >= 0 && a.indexOf(id) === i);
  return o;
}

/* The company logo standard, checked again here so no screen can skip it (the screen does the full check).
 * A PNG with see-through pixels, at least 500 pixels on its longest side, at most 1024 after the screen trims it. */
function checkCompanyLogo(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) fail('The logo must be a PNG file with a see-through background.');
  const b = Buffer.from(m[1], 'base64');
  if (b.length > 4 * 1024 * 1024) fail('The logo file is too large.');
  if (b.length < 33 || b.readUInt32BE(0) !== 0x89504E47 || b.toString('latin1', 12, 16) !== 'IHDR') fail('The logo must be a PNG file with a see-through background.');
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20), colourType = b[25];
  const alpha = colourType === 4 || colourType === 6 || b.indexOf(Buffer.from('tRNS')) > 0;
  if (!alpha) fail('The logo must have a see-through background.');
  if (Math.max(w, h) < 500 || Math.max(w, h) > 1100) fail('The logo must be between 500 and 1024 pixels on its longest side. Upload it again so Liquid can prepare it.');
  return { w, h };
}
function cleanLogoInfo(i, size) {
  const hex = /^#[0-9a-fA-F]{6}$/;
  return { w: size.w, h: size.h, tone: ['light', 'dark', 'mixed'].indexOf(i && i.tone) >= 0 ? i.tone : 'mixed',
    colours: (Array.isArray(i && i.colours) ? i.colours : []).filter(c => hex.test(c)).slice(0, 6) };
}

function createService(db, opts) {
  const now = (opts && opts.now) || (() => new Date().toISOString());

  /* ---------- small helpers ---------- */
  function audit(actor, action, ref, detail) {
    db.run('INSERT INTO audit(at, user_id, action, ref, detail) VALUES (?,?,?,?,?)',
      [now(), actor ? actor.id : null, action, ref || null, detail ? JSON.stringify(detail) : null]);
  }
  function need(actor, roles, what) {
    if (!actor || !actor.active) fail('Please sign in again.');
    if (roles.indexOf(actor.role) < 0) fail('Only ' + roles.join(' or ') + ' users can ' + what + '.');
  }
  /* The next free number, read from the records themselves, so a computer that was set up again
   * never repeats a number. A computer linked to the cloud puts its branch code in front
   * (KAM-PO-000001), and only one computer serves each branch, so numbers never clash. */
  function nextNumber(table, prefix) {
    const r = db.get('SELECT MAX(CAST(substr(number, ?) AS INTEGER)) AS n FROM ' + table + ' WHERE substr(number, 1, ?)=?', [prefix.length + 1, prefix.length, prefix]);
    return prefix + String(((r && r.n) || 0) + 1).padStart(6, '0');
  }
  function devicePrefix() {
    const b = getState(db, 'branch_id');
    const row = b && db.get('SELECT code FROM branches WHERE id=?', [b]);
    return row ? row.code + '-' : '';
  }

  /* Stock of a branch is only ever moved by that branch's own computer, so two computers can never
   * sell or send the same items. A computer not linked to the cloud serves every branch;
   * the cloud copy serves none (it only records decisions). */
  function ownsBranch(branchId) {
    if (getState(db, 'role') === 'cloud') return false;
    const mine = getState(db, 'branch_id');
    return !mine || mine === branchId;
  }
  function mustOwn(branchId) {
    if (ownsBranch(branchId)) return;
    const b = db.get('SELECT name FROM branches WHERE id=?', [branchId]);
    fail('Stock at ' + (b ? b.name : 'that branch') + ' can only be changed on the computer at ' + (b ? b.name : 'that branch') + '.');
  }
  function branchRow(id) {
    const b = db.get('SELECT * FROM branches WHERE id=?', [id == null ? '' : String(id)]);
    if (!b || !b.active) fail('Choose a branch.');
    return b;
  }
  function productRow(code) {
    const p = db.get('SELECT * FROM products WHERE code=?', [code]);
    if (!p) fail('Unknown product code ' + code + '.');
    return p;
  }
  function positiveQty(v, label) {
    const q = M.qty(v);
    if (!(q > 0)) fail((label || 'Quantity') + ' must be more than zero.');
    return q;
  }
  function addMovement(m) {
    mustOwn(m.branch_id);
    // Second wall behind allocate(): a movement must name the same product and branch as its batch,
    // and may never take a batch below zero. One mismatch here would put the wrong count on a product.
    const q = round3(m.qty);
    if (!Number.isFinite(q) || Math.abs(q) < EPS) throw new Error('Refused a stock movement of ' + m.qty + ' for ' + m.product_code + '.');
    const b = db.get('SELECT product_code, branch_id FROM batches WHERE id=?', [m.batch_id]);
    if (!b || b.product_code !== m.product_code || b.branch_id !== m.branch_id) throw new Error('Refused a stock movement: batch ' + m.batch_id + ' does not belong to ' + m.product_code + ' at this branch.');
    if (q < 0) {
      const left = db.get('SELECT ROUND(COALESCE(SUM(qty),0),3) AS q FROM movements WHERE batch_id=?', [m.batch_id]).q;
      if (round3(left + q) < -EPS) throw new Error('Refused a stock movement: it would take ' + m.product_code + ' below zero.');
    }
    db.run('INSERT INTO movements(id, at, branch_id, product_code, batch_id, qty, kind, ref_type, ref_id, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [uuid(), m.at || now(), m.branch_id, m.product_code, m.batch_id, round3(m.qty), m.kind, m.ref_type || null, m.ref_id || null, m.user_id || null]);
  }
  function newBatch(b) {
    mustOwn(b.branch_id);
    const id = uuid();
    db.run('INSERT INTO batches(id, product_code, branch_id, received_at, unit_cost_cents, source, source_id, supplier, origin_batch_id, created_at, expires_on) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [id, b.product_code, b.branch_id, b.received_at, b.unit_cost_cents, b.source, b.source_id || null, b.supplier || null, b.origin_batch_id || null, now(), b.expires_on || null]);
    return id;
  }
  /* Today's date in Kenya, YYYY-MM-DD: a batch expiring today can still be sold today. */
  function today() { return new Date(Date.parse(now()) + 3 * 3600000).toISOString().slice(0, 10); }
  function dayOnly(v, label) {
    const s = clean(v, 10);
    const t = Date.parse(s + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || isNaN(t) || new Date(t).toISOString().slice(0, 10) !== s) fail(label + ' must be a real date (YYYY-MM-DD).');
    return s;
  }
  function expiryDate(v, label) {
    const s = clean(v, 10);
    if (!s) return null;
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!d || isNaN(Date.parse(s + 'T00:00:00Z')) || new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) !== s) fail('Expiry date for ' + label + ' must be a real date (YYYY-MM-DD).');
    return s;
  }

  /* ---------- settings ---------- */
  function getSettings() {
    const rows = db.all('SELECT key, value FROM settings');
    let s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    rows.forEach(r => { s = deepMerge(s, { [r.key]: JSON.parse(r.value) }); });
    return s;
  }
  function saveSettingsObj(s) {
    Object.keys(s).forEach(k => db.run('INSERT INTO settings(key, value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [k, JSON.stringify(s[k])]));
  }
  /* Shifts are for bars, clubs and restaurants, where the drawer changes hands. A shop does not need them:
   * every sale already says who sold it. useShifts null follows the business type; true or false is the admin's choice. */
  function shiftsOn(s) { s = s || getSettings(); const u = s.sales && s.sales.useShifts; return u === true || u === false ? u : (s.businessType === 'bar' || s.businessType === 'restaurant'); }
  function isSetUp() { return !!db.get("SELECT 1 AS x FROM users WHERE role='owner' AND active=1"); }

  function publicSettings() {
    const s = getSettings();
    return { company: s.company, look: s.look, businessType: s.businessType, features: s.features, tax: s.tax,
      receipt: s.receipt, invoice: s.invoice, sales: Object.assign({}, s.sales, { shiftsOn: shiftsOn(s) }), loyalty: s.loyalty, expenses: s.expenses, website: s.website, currency: s.currency, setUp: isSetUp(), businessTypes: BUSINESS_TYPES,
      licence: isSetUp() ? licenceStatus() : null };
  }

  function updateSettings(actor, patch) {
    need(actor, APPROVERS, 'change settings');
    return db.tx(() => {
      const allowed = ['company', 'look', 'businessType', 'features', 'tax', 'receipt', 'invoice', 'sales', 'website', 'expenses', 'loyalty'];
      const p = {};
      allowed.forEach(k => { if (patch && patch[k] !== undefined) p[k] = patch[k]; });
      if (p.businessType && !BUSINESS_TYPES[p.businessType]) fail('Unknown business type.');
      if (p.sales) {
        const x = Object.assign({}, p.sales); delete x.shiftsOn; // worked out from the business type, never stored
        if (x.useShifts !== undefined && x.useShifts !== null) x.useShifts = !!x.useShifts;
        p.sales = x;
      }
      if (p.loyalty) {
        const cur = getSettings().loyalty, x = p.loyalty;
        const per = x.spendPer !== undefined ? M.toCents(x.spendPer) : cur.spendPerCents;
        const val = x.pointValue !== undefined ? M.toCents(x.pointValue) : cur.pointCents;
        const min = x.minPoints !== undefined && x.minPoints !== '' ? Number(x.minPoints) : cur.minPoints;
        if (!(Number.isInteger(per) && per >= 100)) fail('Points: the amount to spend for one point must be at least KSh 1.');
        if (!(Number.isInteger(val) && val >= 1 && val <= per)) fail('Points: one point must be worth at least KSh 0.01 and no more than what is spent to earn it.');
        if (!(Number.isInteger(min) && min >= 1 && min <= 1000000)) fail('Points: the least a customer can use must be a whole number from 1.');
        p.loyalty = { on: x.on !== undefined ? !!x.on : cur.on, spendPerCents: per, pointCents: val, minPoints: min };
      }
      if (p.tax && p.tax.vatRate !== undefined) {
        const r = Number(p.tax.vatRate);
        if (!(r >= 0 && r <= 50)) fail('VAT rate must be between 0 and 50.');
        p.tax.vatRate = r;
      }
      if (p.receipt) p.receipt = cleanReceipt(p.receipt);
      if (p.invoice) p.invoice = { payDetails: clean(p.invoice.payDetails, 600), terms: clean(p.invoice.terms, 1200), footer: clean(p.invoice.footer, 300), printer: clean(p.invoice.printer, 200), labelPrinter: clean(p.invoice.labelPrinter, 200), showLogo: p.invoice.showLogo !== false };
      if (p.look && p.look.theme !== undefined && ['light', 'dark', 'adaptable'].indexOf(p.look.theme) < 0) p.look = Object.assign({}, p.look, { theme: 'light' });
      if (p.look && p.look.side !== undefined && ['classic', 'light', 'dark', 'brand'].indexOf(p.look.side) < 0) p.look = Object.assign({}, p.look, { side: 'classic' });
      if (p.look && p.look.mode !== undefined && MODES.indexOf(p.look.mode) < 0) p.look = Object.assign({}, p.look, { mode: 'normal' });
      if (p.look && p.look.adaptMotion !== undefined && ['still', 'normal', 'liquid'].indexOf(p.look.adaptMotion) < 0) p.look = Object.assign({}, p.look, { adaptMotion: 'normal' });
      if (p.company) {
        p.company = Object.assign({}, p.company);
        if (p.company.logo !== undefined && p.company.logo !== getSettings().company.logo) {
          p.company.logoInfo = p.company.logo ? cleanLogoInfo(p.company.logoInfo, checkCompanyLogo(p.company.logo)) : null;
        } else delete p.company.logoInfo;
      }
      if (p.expenses) {
        const cur = getSettings().expenses;
        const cats = Array.isArray(p.expenses.categories) ? p.expenses.categories : cur.categories;
        const seen = {};
        const list = cats.map(c => clean(c, 60)).filter(c => c && !seen[c.toLowerCase()] && (seen[c.toLowerCase()] = 1)).slice(0, 60);
        if (!list.length) fail('Keep at least one expense category.');
        p.expenses = { on: p.expenses.on === undefined ? cur.on !== false : !!p.expenses.on, categories: list };
      }
      if (p.website) {
        p.website = { feed: !!p.website.feed, branchId: p.website.branchId ? branchRow(p.website.branchId).id : '' };
        // The feed address is a long random id, made once, so nobody can guess another shop's feed.
        if (!getSettings().website.feedId) p.website.feedId = crypto.randomBytes(12).toString('hex');
      }
      const merged = deepMerge(getSettings(), p);
      if (!clean(merged.company.name)) fail('The company name cannot be empty.');
      saveSettingsObj(merged);
      audit(actor, 'settings.update', null, Object.keys(p));
      return publicSettings();
    });
  }

  /* ---------- licence: reminders only, selling is never blocked ---------- */
  function licenceStatus() {
    const first = db.get('SELECT MIN(created_at) AS at FROM branches');
    const start = first && first.at ? new Date(Date.parse(first.at) + 3 * 3600000).toISOString().slice(0, 10) : today();
    return LICENCE.status(getSettings().licence, today(), start, opts && opts.licenceKey);
  }
  function setLicence(actor, input) {
    need(actor, ['owner'], 'add a licence');
    const code = String((input && input.code) || '').trim().replace(/\s+/g, '');
    const p = LICENCE.verify(code, opts && opts.licenceKey);
    const branches = db.get('SELECT COUNT(*) AS n FROM branches WHERE active=1').n;
    if (branches > p.branches) fail('This licence covers ' + p.branches + ' branch' + (p.branches > 1 ? 'es' : '') + ', but you have ' + branches + '. Ask your Adaptable seller for a licence with more branches.');
    return db.tx(() => {
      saveSettingsObj({ licence: code });
      audit(actor, 'licence.set', p.id, { company: p.company, expires: p.expires, branches: p.branches });
      return licenceStatus();
    });
  }

  /* ---------- first-run setup ---------- */
  function setup(input) {
    if (isSetUp()) fail('This computer is already set up.');
    const c = input.company || {};
    if (!clean(c.name)) fail('Please enter the company name.');
    const owner = input.owner || {};
    if (!clean(owner.name)) fail('Please enter the owner name.');
    checkPin(owner.pin);
    const branches = (input.branches || []).map(b => clean(b, 60)).filter(Boolean);
    if (!branches.length) fail('Please name at least one branch.');
    const type = BUSINESS_TYPES[input.businessType] ? input.businessType : 'other';
    return db.tx(() => {
      const s = deepMerge(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), {
        company: { name: clean(c.name, 80), tagline: clean(c.tagline, 120), logo: c.logo || '', logoInfo: c.logo ? cleanLogoInfo(c.logoInfo, checkCompanyLogo(c.logo)) : null, kraPin: clean(c.kraPin, 20).toUpperCase(),
          phone: clean(c.phone, 40), email: clean(c.email, 120), address: clean(c.address, 200) },
        look: Object.assign({}, DEFAULT_SETTINGS.look, input.look || {}),
        businessType: type,
        features: Array.isArray(input.features) ? input.features.slice(0, 50) : BUSINESS_TYPES[type].features.slice(),
        tax: { vatRegistered: !!(input.tax && input.tax.vatRegistered), vatRate: 16, pricesIncludeVat: true }
      });
      if (input.receipt) s.receipt = Object.assign({}, s.receipt, input.receipt);
      saveSettingsObj(s);
      branches.forEach(name => insertBranch(name));
      const ownerId = insertUser({ name: owner.name, role: 'owner', pin: owner.pin, email: owner.email });
      audit({ id: ownerId }, 'setup', null, { company: s.company.name, businessType: type, branches });
      return { ownerId };
    });
  }

  /* ---------- branches ---------- */
  function insertBranch(name) {
    if (db.get('SELECT 1 AS x FROM branches WHERE name=?', [name])) fail('A branch called ' + name + ' already exists.');
    const base = (name.replace(/[^A-Za-z]/g, '').slice(0, 3) || 'BR').toUpperCase();
    let code = base, n = 1;
    while (db.get('SELECT 1 AS x FROM branches WHERE code=?', [code])) code = base + (++n);
    const id = uuid();
    db.run('INSERT INTO branches(id, name, code, active, created_at) VALUES (?,?,?,1,?)', [id, name, code, now()]);
    return id;
  }
  function listBranches() { return db.all('SELECT id, name, code FROM branches WHERE active=1 ORDER BY created_at, name'); }
  function addBranch(actor, input) {
    need(actor, APPROVERS, 'add branches');
    const name = clean(input && input.name, 60);
    if (!name) fail('Please enter the branch name.');
    const lic = licenceStatus();
    if (lic.branches && db.get('SELECT COUNT(*) AS n FROM branches WHERE active=1').n >= lic.branches) fail('Your licence covers ' + lic.branches + ' branch' + (lic.branches > 1 ? 'es' : '') + '. Ask your Adaptable seller to add more.');
    return db.tx(() => { const id = insertBranch(name); audit(actor, 'branch.add', id, { name }); return id; });
  }

  /* ---------- users and sign-in ---------- */
  function insertUser(u) {
    const name = clean(u.name, 60);
    if (!name) fail('Please enter a name.');
    if (ROLES.indexOf(u.role) < 0) fail('Unknown role.');
    checkPin(u.pin);
    if (db.get('SELECT 1 AS x FROM users WHERE name=?', [name])) fail('There is already a user called ' + name + '.');
    const salt = crypto.randomBytes(16).toString('hex');
    const id = uuid();
    db.run('INSERT INTO users(id, name, role, email, pin_salt, pin_hash, active, created_at) VALUES (?,?,?,?,?,?,1,?)',
      [id, name, u.role, clean(u.email, 120) || null, salt, hashPin(u.pin, salt), now()]);
    return id;
  }
  function publicUser(u) { return u && { id: u.id, name: u.name, role: u.role, email: u.email, active: !!u.active, tourDone: !!u.tour_done, webPassword: !!u.web_hash, pending: !!u.signup_pending, prefs: userPrefs(u) }; }
  const MODES = ['professional', 'executive', 'functional', 'normal', 'liquid', 'aesthetic', 'flow'];  // liquid = Glass Effect; flow = the new Liquid look (0.31)
  function userPrefs(u) {
    let p = {}; try { p = JSON.parse(u.ui_prefs || '{}') || {}; } catch (e) { p = {}; }
    return { mode: MODES.indexOf(p.mode) >= 0 ? p.mode : null, motion: p.motion === false ? false : true };
  }
  /* Each person may pick their own mode (unless the admin locked it) and switch animations off. */
  function setMyPrefs(actor, input) {
    const cur = userPrefs(userById(actor.id));
    const next = { mode: cur.mode, motion: cur.motion };
    if (input.mode !== undefined) {
      if (input.mode !== null && MODES.indexOf(input.mode) < 0) fail('Unknown mode.');
      if (input.mode !== null && getSettings().look.lockMode && actor.role !== 'owner' && actor.role !== 'admin') fail('Your admin has set one look for everyone.');
      next.mode = input.mode;
    }
    if (input.motion !== undefined) next.motion = !!input.motion;
    db.tx(() => db.run('UPDATE users SET ui_prefs=? WHERE id=?', [JSON.stringify(next), actor.id]));
    return next;
  }
  /* A new member of staff asks for their own account at the sign-in screen. It stays switched off
   * until an owner or admin approves it and chooses their role. */
  function requestAccount(input) {
    const name = clean(input && input.name, 60);
    if (!name) fail('Type your name.');
    if (db.get('SELECT COUNT(*) AS n FROM users WHERE signup_pending=1').n >= 20) fail('Too many accounts are waiting. Ask your admin to look at them first.');
    if (db.get('SELECT 1 AS x FROM users WHERE name=?', [name])) fail('There is already someone called ' + name + '. Add your surname or initial.');
    checkPin(input.pin);
    const salt = crypto.randomBytes(16).toString('hex');
    const id = uuid();
    db.tx(() => {
      db.run("INSERT INTO users(id, name, role, email, pin_salt, pin_hash, active, signup_pending, created_at) VALUES (?,?,'cashier',?,?,?,0,1,?)",
        [id, name, clean(input.email, 120) || null, salt, hashPin(input.pin, salt), now()]);
      audit(null, 'user.requested', id, { name });
    });
    return { id, name };
  }
  function meInfo(actor) { return publicUser(userById(actor.id)); }
  function listAccountRequests(actor) { need(actor, APPROVERS, 'see account requests'); return db.all('SELECT * FROM users WHERE signup_pending=1 ORDER BY created_at').map(publicUser); }
  function decideAccount(actor, input) {
    need(actor, APPROVERS, 'approve accounts');
    const u = userById(input.id);
    if (!u || !u.signup_pending) fail('That request has already been answered.');
    const role = input.role || 'cashier';
    if (ROLES.indexOf(role) < 0) fail('Unknown role.');
    if (role === 'owner' && actor.role !== 'owner') fail('Only the owner can make someone an owner.');
    return db.tx(() => {
      if (input.approve) db.run('UPDATE users SET active=1, signup_pending=0, role=? WHERE id=?', [role, u.id]);
      else db.run('UPDATE users SET active=0, signup_pending=0 WHERE id=?', [u.id]);
      audit(actor, input.approve ? 'user.approved' : 'user.refused', u.id, { name: u.name, role: input.approve ? role : null });
      return publicUser(userById(u.id));
    });
  }
  function userById(id) { return db.get('SELECT * FROM users WHERE id=?', [id]); }
  function listUsersForLogin() { return db.all('SELECT id, name, role FROM users WHERE active=1 ORDER BY name'); }
  function listUsers(actor) { need(actor, APPROVERS, 'manage users'); return db.all('SELECT * FROM users ORDER BY active DESC, name').map(publicUser); }

  function addUser(actor, input) {
    need(actor, APPROVERS, 'add users');
    if (input.role === 'owner' && actor.role !== 'owner') fail('Only the owner can add another owner.');
    return db.tx(() => { const id = insertUser(input); audit(actor, 'user.add', id, { name: input.name, role: input.role }); return id; });
  }
  function updateUser(actor, input) {
    need(actor, APPROVERS, 'change users');
    const u = userById(input.id); if (!u) fail('Unknown user.');
    if (u.role === 'owner' && actor.role !== 'owner') fail('Only the owner can change an owner.');
    return db.tx(() => {
      if (input.role !== undefined) {
        if (ROLES.indexOf(input.role) < 0) fail('Unknown role.');
        if (input.role === 'owner' && actor.role !== 'owner') fail('Only the owner can make someone an owner.');
        if (u.role === 'owner' && input.role !== 'owner' && ownersLeft(u.id) === 0) fail('There must always be at least one owner.');
        db.run('UPDATE users SET role=? WHERE id=?', [input.role, u.id]);
      }
      if (input.active !== undefined) {
        if (!input.active && u.id === actor.id) fail('You cannot switch off your own account.');
        if (!input.active && u.role === 'owner' && ownersLeft(u.id) === 0) fail('There must always be at least one owner.');
        db.run('UPDATE users SET active=? WHERE id=?', [input.active ? 1 : 0, u.id]);
      }
      if (input.pin !== undefined) {
        checkPin(input.pin);
        const salt = crypto.randomBytes(16).toString('hex');
        db.run('UPDATE users SET pin_salt=?, pin_hash=? WHERE id=?', [salt, hashPin(input.pin, salt), u.id]);
        db.run('DELETE FROM login_state WHERE user_id=?', [u.id]);
      }
      if (input.email !== undefined) db.run('UPDATE users SET email=? WHERE id=?', [clean(input.email, 120) || null, u.id]);
      audit(actor, 'user.update', u.id, { role: input.role, active: input.active, pinChanged: input.pin !== undefined });
      return publicUser(userById(u.id));
    });
  }
  function ownersLeft(exceptId) { return db.get("SELECT COUNT(*) AS n FROM users WHERE role='owner' AND active=1 AND id<>?", [exceptId]).n; }

  /* Returns the user on success. Five wrong PINs lock that user for 5 minutes. */
  function login(userId, pin) {
    const u = userById(userId);
    if (!u || !u.active) fail('Unknown user.');
    // Kept on this computer only (login_state is never synced).
    const ls = db.get('SELECT * FROM login_state WHERE user_id=?', [u.id]) || { failed_attempts: 0, locked_until: null };
    if (ls.locked_until && ls.locked_until > now()) fail('Too many wrong PINs. Try again in a few minutes.');
    return db.tx(() => {
      if (hashPin(pin, u.pin_salt) !== u.pin_hash) {
        const f = ls.failed_attempts + 1;
        const lock = f >= 5 ? new Date(Date.parse(now()) + 5 * 60000).toISOString() : null;
        db.run('INSERT INTO login_state(user_id, failed_attempts, locked_until) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET failed_attempts=excluded.failed_attempts, locked_until=excluded.locked_until',
          [u.id, lock ? 0 : f, lock]);
        audit(u, 'login.failed', u.id, null);
        return { ok: false, message: lock ? 'Too many wrong PINs. Locked for 5 minutes.' : 'Wrong PIN.' };
      }
      db.run('DELETE FROM login_state WHERE user_id=?', [u.id]);
      audit(u, 'login', u.id, null);
      return { ok: true, user: publicUser(u) };
    });
  }
  /* Owners and admins sign in to the website with their email and a separate, longer password. */
  function setWebPassword(actor, input) {
    need(actor, APPROVERS, 'use the owner website');
    const pw = String((input && input.password) || '');
    if (pw.length < 8) fail('The website password must be at least 8 characters.');
    if (!actor.email) fail('Add your email address first (Settings, Staff). You sign in to the website with it.');
    const salt = crypto.randomBytes(16).toString('hex');
    return db.tx(() => {
      db.run('UPDATE users SET web_salt=?, web_hash=? WHERE id=?', [salt, hashPin(pw, salt), actor.id]);
      audit(actor, 'user.web_password', actor.id, null);
      return true;
    });
  }
  function webLogin(email, password) {
    const e = clean(email, 120).toLowerCase();
    if (!e || !password) return null;
    const u = db.all("SELECT * FROM users WHERE active=1 AND role IN ('owner','admin') AND web_hash IS NOT NULL").find(x => (x.email || '').toLowerCase() === e);
    if (!u) return null;
    const h = Buffer.from(hashPin(String(password), u.web_salt), 'hex');
    return crypto.timingSafeEqual(h, Buffer.from(u.web_hash, 'hex')) ? u : null;
  }

  /* An admin standing at the till types their PIN to approve something right there. */
  function approverByPin(pin) {
    const admins = db.all("SELECT * FROM users WHERE active=1 AND role IN ('owner','admin')");
    return admins.find(a => hashPin(pin, a.pin_salt) === a.pin_hash) || null;
  }
  function markTourDone(actor) { db.tx(() => db.run('UPDATE users SET tour_done=1 WHERE id=?', [actor.id])); return true; }
  function resetTour(actor) { db.tx(() => db.run('UPDATE users SET tour_done=0 WHERE id=?', [actor.id])); return true; }

  /* ---------- products and suppliers ---------- */
  /* ---------- packs: a box of 12, a roll of 50 m. Stock stays in the product's own unit. ---------- */
  function packsOf(code) {
    return db.all('SELECT name, factor, price_cents, barcode FROM product_packs WHERE product_code=? AND active=1 ORDER BY factor, name', [code]);
  }
  function packRow(code, name) {
    if (name === undefined || name === null || String(name).trim() === '') return null;
    const k = db.get('SELECT * FROM product_packs WHERE product_code=? AND lower(name)=lower(?) AND active=1', [code, String(name).trim()]);
    if (!k) fail('There is no pack called "' + String(name).trim() + '" for ' + productRow(code).name + '.');
    return k;
  }
  /* A quantity (and a buying price) typed in packs, turned into the product's own unit. */
  function inUnits(code, packName, qty, costCents) {
    const pk = packRow(code, packName);
    if (!pk) return { qty, cost: costCents, pack: null };
    return { qty: round3(qty * pk.factor), cost: costCents === undefined ? undefined : Math.round(costCents / pk.factor * 10000) / 10000, pack: pk };
  }
  function savePacks(actor, code, unit, list) {
    const seen = {};
    const want = (Array.isArray(list) ? list : []).filter(k => k && (String(k.name || '').trim() || Number(k.factor) > 0)).map(k => {
      const name = clean(k.name, 30);
      if (!name) fail('Give every pack a name, like "Box of 12".');
      const lname = name.toLowerCase();
      if (seen[lname]) fail('Two packs are called "' + name + '". Give each pack its own name.');
      seen[lname] = true;
      if (lname === String(unit || '').toLowerCase()) fail('"' + name + '" is already the product\'s own unit. Give the pack another name, like "Box of 12".');
      const factor = M.qty(k.factor);
      if (!(factor > 0)) fail('Say how many ' + (unit || 'units') + ' are in "' + name + '".');
      if (Math.abs(factor - 1) < EPS) fail('"' + name + '" holds 1 ' + (unit || 'unit') + ', which is the product itself. A pack must hold more or less than one.');
      const price = k.price === undefined || k.price === null || String(k.price).trim() === '' ? 0 : M.toCents(k.price);
      if (price < 0) fail('A pack price cannot be negative.');
      const barcode = clean(k.barcode, 60) || null;
      if (barcode) {
        const clash = db.get('SELECT code FROM products WHERE barcode=? AND code<>? UNION ALL SELECT product_code FROM product_packs WHERE barcode=? AND active=1 AND NOT (product_code=? AND lower(name)=?)', [barcode, code, barcode, code, lname]);
        if (clash) fail('The barcode ' + barcode + ' is already used by ' + clash.code + '.');
      }
      return { name, factor, price, barcode };
    });
    const have = db.all('SELECT * FROM product_packs WHERE product_code=? AND active=1', [code]);
    const key = arr => arr.map(k => [k.name.toLowerCase(), k.factor, k.price, k.barcode || ''].join('|')).sort().join('#');
    if (key(want) === key(have.map(k => ({ name: k.name, factor: k.factor, price: k.price_cents, barcode: k.barcode })))) return false;
    if (APPROVERS.indexOf(actor.role) < 0) fail('Only an admin can change packs, because packs carry prices.');
    have.forEach(k => { if (!seen[k.name.toLowerCase()]) db.run('UPDATE product_packs SET active=0 WHERE product_code=? AND name=?', [code, k.name]); });
    want.forEach(k => {
      // A pack switched off earlier keeps its stored spelling, so the same row comes back.
      const old = db.get('SELECT name FROM product_packs WHERE product_code=? AND lower(name)=lower(?)', [code, k.name]);
      if (old) db.run('UPDATE product_packs SET name=?, factor=?, price_cents=?, barcode=?, active=1 WHERE product_code=? AND name=?', [k.name, k.factor, k.price, k.barcode, code, old.name]);
      else db.run('INSERT INTO product_packs(product_code, name, factor, price_cents, barcode, active) VALUES (?,?,?,?,?,1)', [code, k.name, k.factor, k.price, k.barcode]);
    });
    audit(actor, 'product.packs', code, { packs: want.map(k => k.name + ' = ' + k.factor) });
    return true;
  }

  function upsertProduct(actor, p) {
    need(actor, MANAGERS, 'change products');
    const code = clean(p.code, 40);
    if (!code) fail('Every product needs a code.');
    const name = clean(p.name, 120);
    if (!name) fail('Every product needs a name.');
    const price = M.toCents(p.price);
    if (price < 0) fail('Price cannot be negative.');
    const vat = p.vatClass || 'standard';
    if (['standard', 'zero', 'exempt'].indexOf(vat) < 0) fail('Unknown VAT class.');
    const wholesale = p.wholesalePrice === undefined || p.wholesalePrice === null || p.wholesalePrice === '' ? null : M.toCents(p.wholesalePrice);
    if (wholesale !== null && wholesale < 0) fail('Wholesale price cannot be negative.');
    return db.tx(() => {
      const old = db.get('SELECT * FROM products WHERE code=?', [code]);
      if (old && old.price_cents !== price && APPROVERS.indexOf(actor.role) < 0) fail('Only an admin can change a selling price.');
      if (old && wholesale !== null && old.wholesale_price_cents !== wholesale && APPROVERS.indexOf(actor.role) < 0) fail('Only an admin can change a selling price.');
      const vals = [name, clean(p.variant, 60), clean(p.category, 60), clean(p.unit, 20) || 'pcs', clean(p.barcode, 60) || null, price, vat,
        Math.max(0, M.qty(p.reorderLevel || 0)), Math.max(0, M.qty(p.reorderQty || 0)), clean(p.supplier, 80) || null, p.img || null,
        p.active === false ? 0 : 1, now()];
      if (old) {
        db.run('UPDATE products SET name=?, variant=?, category=?, unit=?, barcode=?, price_cents=?, vat_class=?, reorder_level=?, reorder_qty=?, supplier=?, img=?, active=?, updated_at=? WHERE code=?', vals.concat([code]));
        const after = db.get('SELECT * FROM products WHERE code=?', [code]);
        const changed = {};
        ['name', 'category', 'unit', 'barcode', 'price_cents', 'vat_class', 'reorder_level', 'supplier', 'active'].forEach(k => { if (String(old[k] == null ? '' : old[k]) !== String(after[k] == null ? '' : after[k])) changed[k] = [old[k], after[k]]; });
        if (old.price_cents !== price) { changed.priceFrom = old.price_cents; changed.priceTo = price; }
        audit(actor, 'product.update', code, Object.keys(changed).length ? changed : null);
      } else {
        if (APPROVERS.indexOf(actor.role) < 0 && price > 0) { /* accountants may add products; price is still recorded */ }
        db.run('INSERT INTO products(name, variant, category, unit, barcode, price_cents, vat_class, reorder_level, reorder_qty, supplier, img, active, updated_at, code, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', vals.concat([code, now()]));
        audit(actor, 'product.add', code, { price });
      }
      if (wholesale !== null) {
        const was = db.get('SELECT wholesale_price_cents AS w FROM products WHERE code=?', [code]).w;
        if (was !== wholesale) { db.run('UPDATE products SET wholesale_price_cents=? WHERE code=?', [wholesale, code]); if (old) audit(actor, 'product.update', code, { wholesale_price_cents: [was, wholesale] }); }
      }
      if (Array.isArray(p.packs)) savePacks(actor, code, clean(p.unit, 20) || 'pcs', p.packs);
      return code;
    });
  }

  function addSupplier(actor, s) {
    need(actor, MANAGERS, 'add suppliers');
    const name = clean(s && s.name, 80);
    if (!name) fail('Please enter the supplier name.');
    return db.tx(() => {
      if (db.get('SELECT 1 AS x FROM suppliers WHERE name=?', [name])) fail('That supplier already exists.');
      const id = uuid();
      db.run('INSERT INTO suppliers(id, name, phone, note) VALUES (?,?,?,?)', [id, name, clean(s.phone, 40), clean(s.note, 200)]);
      audit(actor, 'supplier.add', id, { name });
      return id;
    });
  }
  function listSuppliers() { return db.all('SELECT * FROM suppliers ORDER BY name'); }

  /* ---------- what is owed to suppliers ---------- */
  function supplierLedger(name) {
    const credit = db.all('SELECT id, number, at, due_on, total_cents, branch_id FROM receipts WHERE on_credit=1 AND lower(supplier)=lower(?) ORDER BY at, number', [name]);
    const paid = db.all('SELECT id, number, at, method, ref, amount_cents, note FROM supplier_payments WHERE lower(supplier)=lower(?) ORDER BY at, number', [name]);
    // Goods sent back and taken off the bill: the supplier is owed that much less.
    const back = db.all(`SELECT sr.id, sr.number, sr.at, sr.total_cents, r.number AS grn FROM supplier_returns sr JOIN receipts r ON r.id=sr.receipt_id
      WHERE sr.settle='credit' AND lower(sr.supplier)=lower(?) ORDER BY sr.at, sr.number`, [name]);
    return { credit, paid, back };
  }
  function supplierOwed(name) {
    const r = db.get(`SELECT COALESCE((SELECT SUM(total_cents) FROM receipts WHERE on_credit=1 AND lower(supplier)=lower(?)),0) - COALESCE((SELECT SUM(amount_cents) FROM supplier_payments WHERE lower(supplier)=lower(?)),0)
      - COALESCE((SELECT SUM(total_cents) FROM supplier_returns WHERE settle='credit' AND lower(supplier)=lower(?)),0) AS owed`, [name, name, name]);
    return r.owed;
  }
  function supplierBalances() {
    const names = db.all("SELECT supplier AS name FROM receipts WHERE on_credit=1 AND supplier IS NOT NULL UNION SELECT supplier FROM supplier_payments UNION SELECT supplier FROM supplier_returns WHERE settle='credit'").map(r => r.name);
    const seen = {};
    const out = [];
    names.forEach(n => {
      const k = n.toLowerCase(); if (seen[k]) return; seen[k] = true;
      const { credit, paid, back } = supplierLedger(n);
      // Payments (and goods sent back on credit) settle the oldest deliveries first; the first one not fully covered is the oldest still owed.
      const settled = paid.reduce((t, p) => t + p.amount_cents, 0) + back.reduce((t, b) => t + b.total_cents, 0);
      let left = settled, oldest = null;
      for (const c of credit) { if (left >= c.total_cents) { left -= c.total_cents; continue; } oldest = c; break; }
      const owed = credit.reduce((t, c) => t + c.total_cents, 0) - settled;
      const t = today();
      out.push({ name: n, owedCents: owed, deliveries: credit.length, oldestAt: oldest ? oldest.at : null, oldestNumber: oldest ? oldest.number : null,
        dueOn: oldest ? oldest.due_on : null, overdue: !!(oldest && oldest.due_on && oldest.due_on < t), lastPaidAt: paid.length ? paid[paid.length - 1].at : null });
    });
    return out.sort((a, b) => b.owedCents - a.owedCents || a.name.localeCompare(b.name));
  }
  function supplierStatement(name) {
    const n = clean(name, 80);
    if (!n) fail('Choose a supplier.');
    const { credit, paid, back } = supplierLedger(n);
    const rows = back.map(b => ({ at: b.at, what: 'Goods sent back ' + b.number + ' (from delivery ' + b.grn + '), taken off the bill', cents: -b.total_cents })).concat(credit.map(c => ({ at: c.at, what: 'Delivery ' + c.number + ' on credit' + (c.due_on ? ', due ' + c.due_on : ''), cents: c.total_cents }))
      .concat(paid.map(p => ({ at: p.at, what: 'Paid ' + p.number + ' by ' + ({ cash: 'cash', mpesa: 'M-Pesa', bank: 'bank', cheque: 'cheque' }[p.method] || p.method) + (p.ref ? ' ' + p.ref : '') + (p.note ? ' (' + p.note + ')' : ''), cents: -p.amount_cents })))
      .sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    rows.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
    let bal = 0;
    rows.forEach(r => { bal += r.cents; r.balanceCents = bal; });
    return { name: n, owedCents: bal, rows };
  }
  function paySupplier(actor, input) {
    need(actor, MANAGERS, 'pay suppliers');
    const name = clean(input.supplier, 80);
    if (!name) fail('Choose the supplier.');
    const amount = M.toCents(input.amount);
    if (!(amount > 0)) fail('Type the amount paid.');
    const method = input.method || 'cash';
    if (['cash', 'mpesa', 'bank', 'cheque'].indexOf(method) < 0) fail('Choose how it was paid.');
    return db.tx(() => {
      const owed = supplierOwed(name);
      if (owed <= 0) fail('Nothing is owed to ' + name + '.');
      if (amount > owed) fail(name + ' is owed ' + M.format(owed) + '. The payment cannot be more than that.');
      const id = uuid(), number = nextNumber('supplier_payments', devicePrefix() + 'SPAY-');
      const branchId = input.branchId ? branchRow(input.branchId).id : null;
      db.run('INSERT INTO supplier_payments(id, number, at, supplier, branch_id, method, amount_cents, ref, note, user_id) VALUES (?,?,?,?,?,?,?,?,?,?)',
        [id, number, now(), name, branchId, method, amount, clean(input.ref, 60) || null, clean(input.note, 200) || null, actor.id]);
      audit(actor, 'supplier.pay', id, { number, supplier: name, amount });
      return { id, number, owedCents: owed - amount };
    });
  }

  /* ---------- stock ---------- */
  /* Batches of one product at one branch that still have stock, oldest first. */
  function openBatches(code, branchId) {
    return db.all(
      `SELECT b.id, b.received_at, b.unit_cost_cents, b.supplier, b.source, b.expires_on, ROUND(SUM(m.qty), 3) AS remaining
       FROM batches b JOIN movements m ON m.batch_id = b.id
       WHERE b.product_code=? AND b.branch_id=?
       GROUP BY b.id HAVING SUM(m.qty) > ${EPS}
       ORDER BY (b.expires_on IS NULL), b.expires_on, b.received_at, b.created_at, b.rowid, b.id`, [code, branchId]);
  }
  /* Stock set aside on open lay-bys at a branch (all of them, or all but one). */
  function reservedQty(code, branchId, exceptQuoteId) {
    return db.get(`SELECT ROUND(COALESCE(SUM(l.qty),0),3) AS q FROM quote_lines l JOIN quotes q ON q.id=l.quote_id
      WHERE q.layby=1 AND q.status='open' AND q.branch_id=? AND l.product_code=? AND q.id IS NOT ?`, [branchId, code, exceptQuoteId || null]).q;
  }
  /* Goods set aside on a lay-by may not be sold, sent or moved by anything else. lines: [{ code, qty }] in base units. */
  function mustBeFree(lines, branchId, exceptQuoteId, strict) {
    const want = {};
    lines.forEach(l => { want[l.code] = round3((want[l.code] || 0) + l.qty); });
    Object.keys(want).forEach(code => {
      const held = reservedQty(code, branchId, exceptQuoteId);
      if (held <= EPS && !strict) return;     // nothing set aside: the stock check of the sale or move itself applies
      const free = round3(onHand(code, branchId) - held), p = productRow(code);
      if (want[code] > free + EPS && held <= EPS) fail('Not enough ' + p.name + ' in stock here: ' + Math.max(0, free) + ' ' + p.unit + ' available, ' + want[code] + ' needed.');
      if (want[code] > free + EPS) {
        const who = db.all(`SELECT DISTINCT q.number, q.customer FROM quote_lines l JOIN quotes q ON q.id=l.quote_id WHERE q.layby=1 AND q.status='open' AND q.branch_id=? AND l.product_code=? AND q.id IS NOT ? LIMIT 3`, [branchId, code, exceptQuoteId || null]);
        fail('Only ' + Math.max(0, free) + ' ' + p.unit + ' of ' + p.name + ' is free here. Set aside on lay-by: ' + held + ' ' + p.unit + ' (' + who.map(w => w.number + ' for ' + w.customer).join(', ') + ').');
      }
    });
  }
  function onHand(code, branchId) {
    const r = db.get('SELECT ROUND(COALESCE(SUM(qty),0),3) AS q FROM movements WHERE product_code=? AND branch_id=?', [code, branchId]);
    return r.q;
  }
  /* Take qty out of batches: the one expiring first, then the oldest (or one chosen batch).
   * Expired batches are never sold or sent; a stock count ('adjust') removes expired stock first.
   * Returns [{batch_id, qty, unit_cost_cents}]. */
  function allocate(code, branchId, qty, batchId, purpose) {
    let left = qty; const parts = [];
    let batches = openBatches(code, branchId);
    const t = today();
    const expired = batches.filter(b => b.expires_on && b.expires_on < t);
    if (purpose === 'adjust') batches = expired.concat(batches.filter(b => expired.indexOf(b) < 0));
    else batches = batches.filter(b => expired.indexOf(b) < 0);
    if (batchId) {
      if (!batches.some(b => b.id === batchId) && expired.some(b => b.id === batchId)) fail('That batch has expired and cannot be sold.');
      batches = batches.filter(b => b.id === batchId);
      if (!batches.length) fail('The chosen batch has no stock left at this branch.');
    }
    for (const b of batches) {
      if (left <= EPS) break;
      const take = round3(Math.min(left, b.remaining));
      parts.push({ batch_id: b.id, qty: take, unit_cost_cents: b.unit_cost_cents, received_at: b.received_at });
      left = round3(left - take);
    }
    if (left > EPS) {
      const p = productRow(code);
      const have = round3(qty - left);
      const exp = purpose === 'adjust' ? 0 : round3(expired.reduce((a, b) => a + b.remaining, 0));
      fail('Not enough ' + p.name + ' in stock' + (batchId ? ' in that batch' : '') + ': ' + have + ' ' + p.unit + ' available, ' + qty + ' needed' + (exp > EPS ? ' (' + exp + ' more have expired)' : '') + '.');
    }
    return parts;
  }

  function listProducts(filter) {
    const f = filter || {};
    // f.codes: only these products (the till refreshes just what it sold, so a year of sales never slows it).
    const codes = Array.isArray(f.codes) ? f.codes.map(String).slice(0, 500) : null;
    if (codes && !codes.length) return [];
    const inCodes = col => codes ? ' ' + col + ' IN (' + codes.map(() => '?').join(',') + ')' : '';
    const where = [f.includeInactive ? '' : 'active=1', inCodes('code')].filter(Boolean);
    const products = db.all('SELECT * FROM products' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY category, name', codes || []);
    const stock = {};
    db.all('SELECT product_code, branch_id, ROUND(SUM(qty),3) AS q FROM movements' + (codes ? ' WHERE' + inCodes('product_code') : '') + ' GROUP BY product_code, branch_id', codes || []).forEach(r => {
      (stock[r.product_code] = stock[r.product_code] || {})[r.branch_id] = r.q;
    });
    const batchCount = {};
    db.all(`SELECT product_code, branch_id, COUNT(*) AS n FROM (SELECT b.product_code, b.branch_id FROM batches b JOIN movements m ON m.batch_id=b.id${codes ? ' WHERE' + inCodes('b.product_code') : ''} GROUP BY b.id HAVING SUM(m.qty) > ${EPS}) GROUP BY product_code, branch_id`, codes || []).forEach(r => {
      (batchCount[r.product_code] = batchCount[r.product_code] || {})[r.branch_id] = r.n;
    });
    const reserved = {};
    db.all("SELECT l.product_code, q.branch_id, ROUND(SUM(l.qty),3) AS q FROM quote_lines l JOIN quotes q ON q.id=l.quote_id WHERE q.layby=1 AND q.status='open'" + (codes ? ' AND' + inCodes('l.product_code') : '') + ' GROUP BY l.product_code, q.branch_id', codes || []).forEach(r => {
      (reserved[r.product_code] = reserved[r.product_code] || {})[r.branch_id] = r.q;
    });
    const packs = {};
    db.all('SELECT * FROM product_packs WHERE active=1 ORDER BY factor, name').forEach(k => {
      (packs[k.product_code] = packs[k.product_code] || []).push({ name: k.name, factor: k.factor, priceCents: k.price_cents, barcode: k.barcode || '' });
    });
    return products.map(p => ({
      packs: packs[p.code] || [],
      code: p.code, name: p.name, variant: p.variant, category: p.category, unit: p.unit, barcode: p.barcode,
      price: p.price_cents / 100, priceCents: p.price_cents, wholesalePriceCents: p.wholesale_price_cents || 0, vatClass: p.vat_class, reorderLevel: p.reorder_level, reorderQty: p.reorder_qty,
      supplier: p.supplier, img: p.img, active: !!p.active, stock: stock[p.code] || {}, reserved: reserved[p.code] || {}, batches: batchCount[p.code] || {}
    }));
  }

  /* ---------- the full story of one product: every movement, who, when, before and after ---------- */
  const KIND_NAME = { opening: 'Opening stock', receive: 'Delivery received', sale: 'Sold', void: 'Sale voided, stock back', adjust: 'Stock count', transfer_out: 'Sent to another branch',
    transfer_in: 'Received from another branch', transfer_return: 'Missing transfer stock put back', import: 'Imported', return: 'Returned by customer', job_out: 'Sent to a job', job_back: 'Brought back from a job', supplier_return: 'Sent back to supplier' };
  function productHistory(code, opts) {
    const p = productRow(code);
    const o = opts || {};
    const moves = db.all(`SELECT m.seq, m.at, m.kind, m.qty, m.ref_type, m.ref_id, m.branch_id, m.user_id, br.name AS branch, b.unit_cost_cents, u.name AS user
      FROM movements m JOIN branches br ON br.id=m.branch_id JOIN batches b ON b.id=m.batch_id LEFT JOIN users u ON u.id=m.user_id
      WHERE m.product_code=? ORDER BY m.seq`, [code]);
    // One event per action: a sale that took two deliveries is still one sale.
    const events = [];
    moves.forEach(m => {
      const last = events[events.length - 1];
      if (last && last.kind === m.kind && last.refType === m.ref_type && last.refId === m.ref_id && last.branchId === m.branch_id && last.userId === m.user_id && last.at === m.at) {
        last.change = round3(last.change + m.qty); last.costCents += Math.round(m.qty * m.unit_cost_cents); return;
      }
      events.push({ at: m.at, kind: m.kind, what: KIND_NAME[m.kind] || m.kind, change: round3(m.qty), refType: m.ref_type, refId: m.ref_id, branchId: m.branch_id, branch: m.branch, userId: m.user_id, user: m.user || '', costCents: Math.round(m.qty * m.unit_cost_cents) });
    });
    const bal = {}, shiftsBy = {};
    const shiftAt = (branchId, at) => {
      if (!shiftsBy[branchId]) shiftsBy[branchId] = db.all('SELECT s.number, s.opened_at, s.closed_at, u.name AS who FROM shifts s LEFT JOIN users u ON u.id=s.opened_by WHERE s.branch_id=? ORDER BY s.opened_at', [branchId]);
      const sh = shiftsBy[branchId].filter(x => x.opened_at <= at && (!x.closed_at || x.closed_at > at)).pop();
      return sh ? sh.number + ' (' + (sh.who || '') + ')' : '';
    };
    const num = (tbl, id) => { const r = id && db.get('SELECT number FROM ' + tbl + ' WHERE id=?', [id]); return r ? r.number : ''; };
    events.forEach(e => {
      e.before = bal[e.branchId] || 0;
      e.after = bal[e.branchId] = round3(e.before + e.change);
      e.total = round3(Object.keys(bal).reduce((t, k) => t + bal[k], 0));
      e.shift = shiftAt(e.branchId, e.at);
      if (e.refType === 'sale') {
        const sl = db.all('SELECT l.qty, l.price_cents, l.total_cents, l.pack_name, l.pack_qty FROM sale_lines l WHERE l.sale_id=? AND l.product_code=?', [e.refId, code]);
        e.ref = num('sales', e.refId);
        if (e.kind === 'sale') e.detail = sl.map(l => (l.pack_name ? l.pack_qty + ' x ' + l.pack_name : l.qty + ' ' + p.unit) + ' for ' + M.format(l.total_cents)).join(', ');
      } else if (e.refType === 'receipt') {
        const r = db.get('SELECT number, supplier FROM receipts WHERE id=?', [e.refId]);
        e.ref = r ? r.number : ''; e.detail = (r && r.supplier ? 'From ' + r.supplier : '') + (o.showCost === false ? '' : (r && r.supplier ? ', ' : '') + 'cost ' + M.format(Math.round(e.costCents / (e.change || 1))) + ' each');
      } else if (e.refType === 'transfer') {
        const t = db.get('SELECT t.number, fb.name AS f, tb.name AS tt FROM transfers t JOIN branches fb ON fb.id=t.from_branch JOIN branches tb ON tb.id=t.to_branch WHERE t.id=?', [e.refId]);
        e.ref = t ? t.number : ''; e.detail = t ? t.f + ' to ' + t.tt : '';
      } else if (e.refType === 'supplier_return') {
        const r = db.get('SELECT sr.number, sr.supplier, sr.reason, sr.settle, g.number AS grn FROM supplier_returns sr JOIN receipts g ON g.id=sr.receipt_id WHERE sr.id=?', [e.refId]);
        e.ref = r ? r.number : ''; e.detail = r ? 'To ' + r.supplier + ' from delivery ' + r.grn + (r.settle === 'credit' ? ', taken off the bill' : ', money paid back') + '. Reason: ' + r.reason : '';
      } else if (e.refType === 'job') {
        const r = db.get('SELECT jm.number, j.name, j.number AS job FROM job_moves jm JOIN jobs j ON j.id=jm.job_id WHERE jm.id=?', [e.refId]);
        e.ref = r ? r.number : ''; e.detail = r ? 'Job ' + r.job + ': ' + r.name : '';
      } else if (e.refType === 'request') {
        const r = db.get('SELECT r.number, r.reason, r.lines, u.name AS asker FROM requests r LEFT JOIN users u ON u.id=r.requested_by WHERE r.id=?', [e.refId]);
        if (r) {
          const l = (JSON.parse(r.lines || '[]') || []).find(x => x.code === code);
          e.ref = r.number;
          e.detail = (l && l.to !== undefined ? 'Counted ' + l.to + ' when the system said ' + l.from + '. ' : '') + (r.asker && r.asker !== e.user ? 'Asked by ' + r.asker + '. ' : '') + (r.reason ? 'Reason: ' + r.reason : '');
        }
      }
      delete e.refId; delete e.userId; delete e.branchId; delete e.costCents;
    });
    // Changes to the product itself (price, name, packs...), from the activity record.
    const FIELD = { name: 'Name', category: 'Category', unit: 'Unit', barcode: 'Barcode', price_cents: 'Price', wholesale_price_cents: 'Wholesale price', vat_class: 'VAT', reorder_level: 'Reorder level', supplier: 'Supplier', active: 'Available' };
    const show = (k, v) => /_cents$/.test(k) ? M.format(v || 0) : k === 'active' ? (v ? 'yes' : 'no') : (v == null || v === '' ? 'none' : String(v));
    const changes = db.all("SELECT a.at, a.action, a.detail, u.name AS user FROM audit a LEFT JOIN users u ON u.id=a.user_id WHERE a.ref=? AND a.action LIKE 'product.%' ORDER BY a.seq", [code]).map(a => {
      const d = a.detail ? JSON.parse(a.detail) : {};
      let detail = '';
      if (a.action === 'product.add') detail = 'Product added at ' + M.format(d.price || 0);
      else if (a.action === 'product.packs') detail = 'Packs set to ' + ((d.packs || []).join(', ') || 'none');
      else detail = Object.keys(d).filter(k => FIELD[k]).map(k => FIELD[k] + ': ' + show(k, d[k][0]) + ' to ' + show(k, d[k][1])).join('; ') || 'Saved, nothing changed';
      return { at: a.at, kind: 'change', what: 'Product details changed', user: a.user || '', detail };
    });
    let all = events.concat(changes).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
    if (o.branchId) all = all.filter(e => e.kind === 'change' || e.branch === (db.get('SELECT name FROM branches WHERE id=?', [o.branchId]) || {}).name);
    return { code: p.code, name: p.name, unit: p.unit, onHand: Object.assign({}, bal), events: all.reverse() };
  }

  /* ---------- number check: every stored figure is compared with the records it comes from ---------- */
  function checkNumbers() {
    const problems = [];
    const add = (what, rows) => rows.forEach(r => problems.push(what + ': ' + JSON.stringify(r)));
    add('Movement on the wrong product or branch', db.all('SELECT m.id, m.product_code, b.product_code AS batch_product FROM movements m JOIN batches b ON b.id=m.batch_id WHERE m.product_code<>b.product_code OR m.branch_id<>b.branch_id LIMIT 20'));
    add('Batch below zero', db.all(`SELECT batch_id, ROUND(SUM(qty),3) AS q FROM movements GROUP BY batch_id HAVING SUM(qty) < -${EPS} LIMIT 20`));
    add('Sale lines and stock taken differ', db.all(`SELECT s.number, l.product_code, l.q AS sold, COALESCE(m.q,0) AS taken FROM sales s
      JOIN (SELECT sale_id, product_code, ROUND(SUM(qty),3) AS q FROM sale_lines GROUP BY sale_id, product_code) l ON l.sale_id=s.id
      LEFT JOIN (SELECT ref_id, product_code, ROUND(-SUM(qty),3) AS q FROM movements WHERE ref_type='sale' AND kind='sale' GROUP BY ref_id, product_code) m ON m.ref_id=s.id AND m.product_code=l.product_code
      WHERE ABS(l.q - COALESCE(m.q,0)) > ${EPS} LIMIT 20`));
    add('Stock taken for a product not on the sale', db.all(`SELECT m.ref_id, m.product_code FROM movements m WHERE m.ref_type='sale' AND m.kind='sale'
      AND NOT EXISTS (SELECT 1 FROM sale_lines l WHERE l.sale_id=m.ref_id AND l.product_code=m.product_code) LIMIT 20`));
    add('Voided sale not fully put back', db.all(`SELECT s.number, ROUND(SUM(m.qty),3) AS net FROM sales s JOIN movements m ON m.ref_type='sale' AND m.ref_id=s.id AND m.kind IN ('sale','void')
      WHERE s.status='voided' GROUP BY s.id HAVING ABS(SUM(m.qty)) > ${EPS} LIMIT 20`));
    add('Sale voided after a return', db.all("SELECT s.number FROM sales s WHERE s.status='voided' AND EXISTS (SELECT 1 FROM returns r WHERE r.sale_id=s.id) LIMIT 20"));
    add('Returned items and stock back differ', db.all(`SELECT r.sale_id, r.product_code, r.q AS returned, COALESCE(m.q,0) AS back FROM
      (SELECT rt.sale_id, rl.product_code, ROUND(SUM(rl.qty),3) AS q FROM return_lines rl JOIN returns rt ON rt.id=rl.return_id GROUP BY rt.sale_id, rl.product_code) r
      LEFT JOIN (SELECT ref_id, product_code, ROUND(SUM(qty),3) AS q FROM movements WHERE ref_type='sale' AND kind='return' GROUP BY ref_id, product_code) m ON m.ref_id=r.sale_id AND m.product_code=r.product_code
      WHERE ABS(r.q - COALESCE(m.q,0)) > ${EPS} LIMIT 20`));
    add('More returned than sold', db.all(`SELECT l.sale_id, l.line_no FROM sale_lines l JOIN (SELECT rt.sale_id, rl.sale_line_no, SUM(rl.qty) AS q FROM return_lines rl JOIN returns rt ON rt.id=rl.return_id GROUP BY rt.sale_id, rl.sale_line_no) x
      ON x.sale_id=l.sale_id AND x.sale_line_no=l.line_no WHERE x.q > l.qty + ${EPS} LIMIT 20`));
    add('Sale total is not the sum of its lines', db.all(`SELECT s.number, s.total_cents, x.t FROM sales s JOIN (SELECT sale_id, SUM(total_cents) AS t, SUM(discount_cents) AS d FROM sale_lines GROUP BY sale_id) x ON x.sale_id=s.id
      WHERE s.total_cents<>x.t OR s.discount_cents<>x.d LIMIT 20`));
    add('Payments do not add up to the sale total', db.all(`SELECT s.number, s.total_cents, x.p FROM sales s JOIN (SELECT sale_id, SUM(amount_cents) AS p FROM sale_payments GROUP BY sale_id) x ON x.sale_id=s.id
      WHERE s.total_cents<>x.p AND s.total_cents>0 LIMIT 20`));
    add('Transfer sent and stock taken differ', db.all(`SELECT t.number, tl.product_code FROM transfer_lines tl JOIN transfers t ON t.id=tl.transfer_id
      WHERE ABS(tl.qty_sent + COALESCE((SELECT SUM(m.qty) FROM movements m WHERE m.ref_type='transfer' AND m.ref_id=t.id AND m.kind='transfer_out' AND m.batch_id=tl.source_batch_id),0)) > ${EPS}
      AND (SELECT COUNT(*) FROM transfer_lines t2 WHERE t2.transfer_id=tl.transfer_id AND t2.source_batch_id=tl.source_batch_id)=1 LIMIT 20`));
    add('Transfer received and stock added differ', db.all(`SELECT t.number, x.got, COALESCE(m.q,0) AS added FROM transfers t
      JOIN (SELECT transfer_id, ROUND(SUM(COALESCE(qty_received,0)),3) AS got FROM transfer_lines GROUP BY transfer_id) x ON x.transfer_id=t.id
      LEFT JOIN (SELECT ref_id, ROUND(SUM(qty),3) AS q FROM movements WHERE ref_type='transfer' AND kind='transfer_in' GROUP BY ref_id) m ON m.ref_id=t.id
      WHERE t.status<>'in_transit' AND ABS(x.got - COALESCE(m.q,0)) > ${EPS} LIMIT 20`));
    add('Job lines and stock moved differ', db.all(`SELECT jm.number, jl.product_code, jl.qty, COALESCE(m.q,0) AS moved FROM job_lines jl JOIN job_moves jm ON jm.id=jl.move_id
      LEFT JOIN (SELECT ref_id, product_code, ROUND(SUM(ABS(qty)),3) AS q, COUNT(DISTINCT kind) AS k, MIN(kind) AS kind FROM movements WHERE ref_type='job' GROUP BY ref_id, product_code) m ON m.ref_id=jm.id AND m.product_code=jl.product_code
      WHERE ABS(jl.qty - COALESCE(m.q,0)) > ${EPS} OR m.k <> 1 OR m.kind <> CASE jm.kind WHEN 'out' THEN 'job_out' ELSE 'job_back' END LIMIT 20`));
    add('More brought back from a job than was sent', db.all(`SELECT jm.job_id, m.batch_id, ROUND(SUM(m.qty),3) AS net FROM movements m JOIN job_moves jm ON jm.id=m.ref_id
      WHERE m.ref_type='job' GROUP BY jm.job_id, m.batch_id HAVING SUM(m.qty) > ${EPS} LIMIT 20`));
    add('Job cost and batch values differ', db.all(`SELECT jm.number, jl.product_code, jl.cost_cents, x.c FROM job_lines jl JOIN job_moves jm ON jm.id=jl.move_id
      JOIN (SELECT m.ref_id, m.product_code, SUM(ABS(m.qty) * b.unit_cost_cents) AS c, COUNT(*) AS n FROM movements m JOIN batches b ON b.id=m.batch_id WHERE m.ref_type='job' GROUP BY m.ref_id, m.product_code) x
      ON x.ref_id=jm.id AND x.product_code=jl.product_code WHERE ABS(jl.cost_cents - x.c) > x.n * 0.5 + 0.001 LIMIT 20`));
    add('Points spent worth more than the sale\'s discounts', db.all("SELECT s.number, SUM(l.value_cents) AS v, MAX(s.discount_cents) AS d FROM loyalty l JOIN sales s ON s.id=l.sale_id WHERE l.kind='spend' GROUP BY s.id HAVING SUM(l.value_cents) > MAX(s.discount_cents) LIMIT 20"));
    add('Points discount on the lines differs from points spent', db.all("SELECT s.number, COALESCE(x.v,0) AS spent, COALESCE(y.p,0) AS lines FROM sales s LEFT JOIN (SELECT sale_id, SUM(value_cents) AS v FROM loyalty WHERE kind='spend' GROUP BY sale_id) x ON x.sale_id=s.id LEFT JOIN (SELECT sale_id, SUM(points_cents) AS p FROM sale_lines GROUP BY sale_id) y ON y.sale_id=s.id WHERE COALESCE(x.v,0) <> COALESCE(y.p,0) LIMIT 20"));
    add('Voided sale still moves points', db.all("SELECT s.number, SUM(l.points) AS p FROM loyalty l JOIN sales s ON s.id=l.sale_id WHERE s.status='voided' GROUP BY s.id HAVING SUM(l.points) <> 0 LIMIT 20"));
    add('Points on a sale for someone else', db.all("SELECT s.number FROM loyalty l JOIN sales s ON s.id=l.sale_id WHERE l.customer_id IS NOT s.customer_id LIMIT 20"));
    add('Points spent with the wrong sign', db.all("SELECT l.id FROM loyalty l WHERE (l.kind='spend' AND (l.points >= 0 OR l.value_cents <= 0)) OR (l.kind='earn' AND l.points <= 0) OR (l.kind='return' AND l.points >= 0) LIMIT 20"));
    add('More points taken back than earned', db.all("SELECT s.number FROM loyalty l JOIN sales s ON s.id=l.sale_id WHERE l.kind IN ('earn','return') GROUP BY s.id HAVING SUM(l.points) < 0 LIMIT 20"));
    add('Lay-by paid more than its total', db.all(`SELECT q.number, q.total_cents, x.p FROM quotes q JOIN (SELECT quote_id, SUM(CASE WHEN kind='refund' THEN -amount_cents ELSE amount_cents END) AS p FROM customer_payments WHERE quote_id IS NOT NULL GROUP BY quote_id) x
      ON x.quote_id=q.id WHERE x.p > q.total_cents OR q.layby<>1 LIMIT 20`));
    add('Lay-by collected with different goods', db.all(`SELECT q.number FROM quotes q JOIN sales s ON s.id=q.sale_id WHERE q.layby=1 AND q.status='sold' AND (
      (SELECT COUNT(*) FROM quote_lines WHERE quote_id=q.id) <> (SELECT COUNT(*) FROM sale_lines WHERE sale_id=s.id)
      OR EXISTS (SELECT 1 FROM quote_lines l LEFT JOIN sale_lines sl ON sl.sale_id=s.id AND sl.line_no=l.line_no WHERE l.quote_id=q.id AND (sl.product_code IS NOT l.product_code OR ABS(sl.qty - l.qty) > ${EPS}))) LIMIT 20`));
    add('Goods sent back to a supplier and stock taken differ', db.all(`SELECT sr.number, l.batch_id, l.qty, COALESCE(m.q,0) AS taken FROM supplier_return_lines l JOIN supplier_returns sr ON sr.id=l.return_id
      LEFT JOIN (SELECT ref_id, batch_id, ROUND(-SUM(qty),3) AS q FROM movements WHERE ref_type='supplier_return' AND kind='supplier_return' GROUP BY ref_id, batch_id) m ON m.ref_id=l.return_id AND m.batch_id=l.batch_id
      WHERE ABS(l.qty - COALESCE(m.q,0)) > ${EPS} LIMIT 20`));
    add('Stock sent back to a supplier with no record', db.all(`SELECT m.ref_id, m.batch_id FROM movements m WHERE m.kind='supplier_return'
      AND NOT EXISTS (SELECT 1 FROM supplier_return_lines l WHERE l.return_id=m.ref_id AND l.batch_id=m.batch_id) LIMIT 20`));
    add('Goods sent back: value is not their buying price', db.all(`SELECT sr.number, sr.total_cents, x.t, x.bad FROM supplier_returns sr JOIN (SELECT l.return_id, SUM(l.total_cents) AS t,
      SUM(CASE WHEN l.unit_cost_cents<>b.unit_cost_cents THEN 1 ELSE 0 END) AS bad FROM supplier_return_lines l JOIN batches b ON b.id=l.batch_id GROUP BY l.return_id) x ON x.return_id=sr.id
      WHERE sr.total_cents<>x.t OR x.bad>0 LIMIT 20`));
    add('Goods sent back from a delivery they did not come in on', db.all(`SELECT sr.number, l.batch_id FROM supplier_return_lines l JOIN supplier_returns sr ON sr.id=l.return_id JOIN batches b ON b.id=l.batch_id
      WHERE b.source<>'receipt' OR b.source_id<>sr.receipt_id OR b.branch_id<>sr.branch_id LIMIT 20`));
    add('More sent back than was delivered', db.all(`SELECT l.batch_id, ROUND(SUM(l.qty),3) AS back, (SELECT ROUND(SUM(qty),3) FROM movements WHERE batch_id=l.batch_id AND kind='receive') AS came
      FROM supplier_return_lines l GROUP BY l.batch_id HAVING SUM(l.qty) > came + ${EPS} LIMIT 20`));
    add('Commission on a sale is more than the sale', db.all(`SELECT s.number, s.total_cents, x.c FROM sales s JOIN (SELECT sale_id, SUM(amount_cents) AS c FROM commissions WHERE status<>'cancelled' GROUP BY sale_id) x ON x.sale_id=s.id
      WHERE x.c > s.total_cents LIMIT 20`));
    add('Commission paid and its expense differ', db.all(`SELECT e.number, e.amount_cents, e.status, x.c FROM expenses e JOIN (SELECT expense_id, SUM(amount_cents) AS c FROM commissions WHERE status='paid' GROUP BY expense_id) x ON x.expense_id=e.id
      WHERE e.amount_cents<>x.c OR e.status<>'paid' LIMIT 20`));
    add('Commission marked paid with no payment', db.all("SELECT number FROM commissions WHERE status='paid' AND (expense_id IS NULL OR expense_id NOT IN (SELECT id FROM expenses)) LIMIT 20"));
    const counts = db.get('SELECT (SELECT COUNT(*) FROM movements) AS movements, (SELECT COUNT(*) FROM sales) AS sales, (SELECT COUNT(*) FROM products) AS products');
    return { ok: problems.length === 0, problems, checkedAt: now(), counts };
  }

  function productDetail(code) {
    const p = productRow(code);
    const batches = db.all(
      `SELECT b.id, b.branch_id, br.name AS branch, b.received_at, b.unit_cost_cents, b.supplier, b.source, b.expires_on,
              ROUND(SUM(m.qty),3) AS remaining
       FROM batches b JOIN movements m ON m.batch_id=b.id JOIN branches br ON br.id=b.branch_id
       WHERE b.product_code=? GROUP BY b.id HAVING SUM(m.qty) > ${EPS} ORDER BY br.name, b.received_at, b.created_at`, [code]);
    const history = db.all(
      `SELECT m.at, m.kind, m.qty, m.ref_type, m.ref_id, br.name AS branch, b.unit_cost_cents, b.received_at, u.name AS user
       FROM movements m JOIN branches br ON br.id=m.branch_id JOIN batches b ON b.id=m.batch_id LEFT JOIN users u ON u.id=m.user_id
       WHERE m.product_code=? ORDER BY m.seq DESC LIMIT 200`, [code]);
    return { product: listProducts({ includeInactive: true }).find(x => x.code === code), batches, history, priceCents: p.price_cents };
  }

  /* Opening stock is how a new shop records what is already on its shelves. Owner or admin only. */
  function addOpeningStock(actor, input) {
    need(actor, APPROVERS, 'enter opening stock');
    const branch = branchRow(input.branchId);
    const lines = (input.lines || []);
    if (!lines.length) fail('Add at least one product.');
    return db.tx(() => {
      lines.forEach(l => {
        const prod = productRow(l.code);
        const q = positiveQty(l.qty);
        const at = l.date ? new Date(l.date).toISOString() : now();
        const batch = newBatch({ product_code: l.code, branch_id: branch.id, received_at: at, unit_cost_cents: M.toCents(l.unitCost), source: 'opening', expires_on: expiryDate(l.expiry, prod.name) });
        addMovement({ branch_id: branch.id, product_code: l.code, batch_id: batch, qty: q, kind: 'opening', ref_type: 'opening', user_id: actor.id });
      });
      audit(actor, 'stock.opening', branch.id, { lines: lines.length });
      return true;
    });
  }

  /* ---------- purchase orders and goods received ---------- */
  function createPO(actor, input) {
    need(actor, MANAGERS, 'create purchase orders');
    const branch = branchRow(input.branchId);
    const lines = (input.lines || []).filter(l => l && l.code);
    if (!lines.length) fail('Add at least one product to the order.');
    return db.tx(() => {
      const id = uuid();
      const number = nextNumber('purchase_orders', devicePrefix() + 'PO-');
      db.run('INSERT INTO purchase_orders(id, number, at, supplier, branch_id, status, note, user_id) VALUES (?,?,?,?,?,?,?,?)',
        [id, number, now(), clean(input.supplier, 80) || null, branch.id, 'open', clean(input.note, 300) || null, actor.id]);
      lines.forEach((l, i) => {
        productRow(l.code);
        // Ordered in packs: the order keeps the product's own unit and the price of one unit.
        const u = inUnits(l.code, l.pack, positiveQty(l.qty), Math.max(0, M.toCents(l.unitCost)));
        db.run('INSERT INTO po_lines(po_id, line_no, product_code, qty, unit_cost_cents, received_qty) VALUES (?,?,?,?,?,0)',
          [id, i + 1, l.code, u.qty, u.cost]);
      });
      audit(actor, 'po.create', id, { number, lines: lines.length });
      return { id, number };
    });
  }
  /* ---------- deliveries received, and goods sent back to the supplier ---------- */
  // Each line of a delivery is its own batch at the delivery's branch; "left" is what is still on the shelf from it.
  function receiptLines(receiptId) {
    return db.all(`SELECT b.id AS batchId, b.product_code AS code, p.name, p.unit, b.unit_cost_cents AS unitCostCents,
        (SELECT ROUND(COALESCE(SUM(qty),0),3) FROM movements WHERE batch_id=b.id AND kind='receive') AS received,
        (SELECT ROUND(COALESCE(SUM(qty),0),3) FROM movements WHERE batch_id=b.id) AS left,
        (SELECT ROUND(COALESCE(SUM(qty),0),3) FROM supplier_return_lines WHERE batch_id=b.id) AS sentBack
      FROM batches b JOIN products p ON p.code=b.product_code WHERE b.source='receipt' AND b.source_id=? ORDER BY b.rowid`, [receiptId]);
  }
  function listReceipts(actor, filter) {
    need(actor, MANAGERS, 'see deliveries');
    const f = filter || {}, w = [], a = [];
    if (f.branchId) { w.push('r.branch_id=?'); a.push(f.branchId); }
    if (f.supplier) { w.push('lower(r.supplier)=lower(?)'); a.push(clean(f.supplier, 80)); }
    if (f.q) { w.push('(r.number LIKE ? OR r.supplier LIKE ? OR r.invoice_no LIKE ?)'); const q = '%' + clean(f.q, 60) + '%'; a.push(q, q, q); }
    const rows = db.all(`SELECT r.id, r.number, r.at, r.supplier, r.branch_id AS branchId, br.name AS branch, r.total_cents AS totalCents, r.on_credit AS onCredit, r.due_on AS dueOn,
        r.invoice_no AS invoiceNo, u.name AS user FROM receipts r JOIN branches br ON br.id=r.branch_id LEFT JOIN users u ON u.id=r.user_id`
      + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY r.at DESC, r.number DESC LIMIT ?', a.concat([Math.min(500, +f.limit || 200)]));
    rows.forEach(r => {
      r.onCredit = !!r.onCredit;
      r.lines = receiptLines(r.id);
      r.returns = db.all('SELECT sr.number, sr.at, sr.total_cents AS totalCents, sr.settle, sr.method, sr.ref, sr.reason, u.name AS user FROM supplier_returns sr LEFT JOIN users u ON u.id=sr.user_id WHERE sr.receipt_id=? ORDER BY sr.at', [r.id]);
      r.sentBackCents = r.returns.reduce((t, x) => t + x.totalCents, 0);
    });
    return rows;
  }
  /* Goods go back from the batches of the delivery they came in on, at that delivery's buying price. A delivery taken
   * on credit is always settled by taking the value off the bill; a paid one either the same way (credit kept with the
   * supplier) or by the supplier paying the money back. Owner or admin only: stock leaves the business. */
  function returnToSupplier(actor, input) {
    need(actor, APPROVERS, 'send goods back to a supplier');
    const x = input || {};
    const g = x.receiptId && db.get('SELECT * FROM receipts WHERE id=?', [x.receiptId]);
    if (!g) fail('Choose the delivery the goods came in on.');
    if (!g.supplier) fail('Delivery ' + g.number + ' has no supplier name, so Liquid cannot say who the goods go back to.');
    const reason = clean(x.reason, 300);
    if (!reason) fail('Please say why the goods are going back (for example: damaged, wrong size, not ordered).');
    const settle = g.on_credit ? 'credit' : (x.settle === 'refund' ? 'refund' : 'credit');
    let method = null, ref = null;
    if (settle === 'refund') {
      method = x.method;
      if (['cash', 'mpesa', 'bank', 'cheque'].indexOf(method) < 0) fail('Say how the supplier paid the money back.');
      ref = clean(x.ref, 60) || null;
    }
    const have = receiptLines(g.id), seen = {};
    const lines = (x.lines || []).filter(l => l && M.qty(l.qty || 0) > 0).map(l => {
      const b = have.find(h => h.batchId === l.batchId);
      if (!b) fail('That line is not on delivery ' + g.number + '.');
      if (seen[b.batchId]) fail(b.name + ' is listed twice.');
      seen[b.batchId] = true;
      const q = positiveQty(l.qty);
      if (q > b.left + EPS) fail('Only ' + b.left + ' ' + b.unit + ' of ' + b.name + ' from delivery ' + g.number + ' is still in stock at this branch.');
      return { b, q, cents: M.lineCents(b.unitCostCents, q) };
    });
    if (!lines.length) fail('Type how many go back for at least one line.');
    mustBeFree(lines.map(l => ({ code: l.b.code, qty: l.q })), g.branch_id);
    const total = lines.reduce((t, l) => t + l.cents, 0);
    return db.tx(() => {
      const id = uuid(), number = nextNumber('supplier_returns', devicePrefix() + 'RTS-'), at = now();
      db.run('INSERT INTO supplier_returns(id, number, at, receipt_id, supplier, branch_id, user_id, reason, settle, method, ref, total_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, number, at, g.id, g.supplier, g.branch_id, actor.id, reason, settle, method, ref, total]);
      lines.forEach((l, i) => {
        addMovement({ at, branch_id: g.branch_id, product_code: l.b.code, batch_id: l.b.batchId, qty: -l.q, kind: 'supplier_return', ref_type: 'supplier_return', ref_id: id, user_id: actor.id });
        db.run('INSERT INTO supplier_return_lines(return_id, line_no, product_code, batch_id, qty, unit_cost_cents, total_cents) VALUES (?,?,?,?,?,?,?)',
          [id, i + 1, l.b.code, l.b.batchId, round3(l.q), l.b.unitCostCents, l.cents]);
      });
      audit(actor, 'supplier.return', id, { number, delivery: g.number, supplier: g.supplier, settle, method, totalCents: total, lines: lines.map(l => ({ code: l.b.code, qty: round3(l.q) })) });
      return { id, number, totalCents: total, settle };
    });
  }

  function listPOs() {
    const pos = db.all('SELECT po.*, br.name AS branch FROM purchase_orders po JOIN branches br ON br.id=po.branch_id ORDER BY po.at DESC LIMIT 300');
    pos.forEach(po => { po.lines = db.all('SELECT l.*, p.name, p.unit FROM po_lines l JOIN products p ON p.code=l.product_code WHERE po_id=? ORDER BY line_no', [po.id]); });
    return pos;
  }
  /* What to order for one branch, worked out from what it really used: sales (less voids and returns) and
   * materials sent to jobs, over the last `days` days. Enough is suggested to last `coverDays` more days,
   * never less than the product's reorder level, counting what is on hand and what is already ordered and
   * not yet delivered. Products that sold nothing and have no reorder level are left out (no evidence), and so
   * are products this branch has never stocked.
   * Quantities are whole units, rounded up. Nothing changes: this only reads. */
  function whatToOrder(actor, input) {
    need(actor, MANAGERS, 'see what to order');
    const x = input || {};
    const branch = branchRow(x.branchId);
    const days = Math.min(Math.max(parseInt(x.days, 10) || 30, 7), 365);
    const cover = Math.min(Math.max(parseInt(x.coverDays, 10) || 14, 1), 180);
    const since = new Date(Date.parse(now()) - days * 86400000).toISOString();
    const used = {}, have = {}, coming = {}, cost = {}, supplier = {};
    db.all("SELECT product_code AS c, -SUM(qty) AS q FROM movements WHERE branch_id=? AND at>=? AND kind IN ('sale','void','return','job_out','job_back') GROUP BY product_code", [branch.id, since])
      .forEach(r => { used[r.c] = Math.max(0, round3(r.q)); });
    db.all('SELECT product_code AS c, ROUND(SUM(qty),3) AS q FROM movements WHERE branch_id=? GROUP BY product_code', [branch.id]).forEach(r => { have[r.c] = r.q; });
    db.all("SELECT l.product_code AS c, SUM(l.qty - l.received_qty) AS q FROM po_lines l JOIN purchase_orders po ON po.id=l.po_id WHERE po.branch_id=? AND po.status IN ('open','partial') GROUP BY l.product_code", [branch.id])
      .forEach(r => { coming[r.c] = Math.max(0, round3(r.q)); });
    // The last buying price and supplier, from the newest delivery of each product (any branch).
    db.all("SELECT product_code AS c, unit_cost_cents AS u, supplier FROM batches WHERE source='receipt' ORDER BY received_at, created_at").forEach(r => { cost[r.c] = r.u; if (r.supplier) supplier[r.c] = r.supplier; });
    const packs = {};
    db.all('SELECT product_code, name, factor FROM product_packs WHERE active=1 ORDER BY factor DESC').forEach(k => { if (!packs[k.product_code]) packs[k.product_code] = { name: k.name, factor: k.factor }; });
    const lines = [];
    db.all('SELECT * FROM products WHERE active=1').forEach(p => {
      const u = used[p.code] || 0, level = p.reorder_level || 0, rq = p.reorder_qty || 0;
      if (!u && !level) return;
      if (have[p.code] === undefined) return; // never stocked at this branch: its reorder level is for the branches that keep it
      const onHand = have[p.code] || 0, onOrder = coming[p.code] || 0;
      const perDay = u / days;
      const want = Math.max(perDay * cover, level);
      let qty = Math.ceil(round3(want - onHand - onOrder));
      if (qty <= 0) return;
      if (rq > qty) qty = Math.ceil(rq);
      const daysLeft = perDay > 0 ? Math.max(0, onHand) / perDay : null;
      const unitCostCents = cost[p.code] || 0;
      const pk = packs[p.code];
      lines.push({ code: p.code, name: p.name, unit: p.unit, category: p.category, supplier: p.supplier || supplier[p.code] || '',
        usedQty: round3(u), perDay: Math.round(perDay * 100) / 100, onHand, onOrder, reorderLevel: level, reorderQty: rq,
        daysLeft: daysLeft === null ? null : Math.floor(daysLeft * 10) / 10, qty, unitCostCents, costCents: Math.round(qty * unitCostCents),
        pack: pk ? { name: pk.name, factor: pk.factor, count: Math.round(qty / pk.factor * 100) / 100 } : null,
        urgency: onHand <= 0 ? 'out' : (daysLeft !== null && daysLeft < 7) || (level && onHand <= level) ? 'soon' : 'later' });
    });
    const rank = { out: 0, soon: 1, later: 2 };
    lines.sort((a, b) => rank[a.urgency] - rank[b.urgency] || (a.daysLeft === null ? 1e9 : a.daysLeft) - (b.daysLeft === null ? 1e9 : b.daysLeft) || a.name.localeCompare(b.name));
    return { branchId: branch.id, branch: branch.name, days, coverDays: cover, since, lines, totalCents: lines.reduce((t, l) => t + l.costCents, 0) };
  }
  /* For Liquid HQ, kept cheap so a year of data never slows the till: a mark that changes whenever anything
   * is recorded, and stock moved since a movement number (movements are append-only, so adding these to the
   * earlier totals gives exactly today's totals). */
  function changeMark() {
    const r = db.get("SELECT (SELECT COALESCE(MAX(seq),0) FROM movements) AS m, (SELECT COALESCE(MAX(seq),0) FROM audit) AS a, (SELECT COUNT(*) FROM sales) AS s, (SELECT COUNT(*) FROM sales WHERE status<>'complete') AS v");
    return [r.m, r.a, r.s, r.v, localDay(new Date(now()))].join('|');
  }
  /* Liquid HQ's live feed: everything recorded after an activity number, with what the phone needs to say it
   * in words (branch, amounts, names). Read-only, a page at a time. */
  function activitySince(seq, limit) {
    const from = Math.max(0, parseInt(seq, 10) || 0);
    const maxSeq = db.get('SELECT COALESCE(MAX(seq),0) AS m FROM audit').m;
    const rows = db.all('SELECT a.seq, a.at, a.action, a.ref, a.detail, a.user_id, u.name AS user FROM audit a LEFT JOIN users u ON u.id=a.user_id WHERE a.seq>? ORDER BY a.seq LIMIT ?', [from, Math.min(+limit || 200, 500)]);
    const one = (sql, args) => db.get(sql, args) || null;
    return { maxSeq, rows: rows.map(r => {
      let d = null; try { d = r.detail ? JSON.parse(r.detail) : null; } catch (e) { d = null; }
      const a = r.action, ref = r.ref || '';
      let x = null;
      if (a === 'sale') {
        x = one("SELECT s.number, s.total_cents AS cents, s.payment, s.customer, s.status, br.name AS branch, br.id AS branchId FROM sales s JOIN branches br ON br.id=s.branch_id WHERE s.id=?", [ref]);
        if (x) { x.items = db.all('SELECT name, qty, pack_name AS pack, pack_qty AS packQty FROM sale_lines WHERE sale_id=? ORDER BY line_no LIMIT 4', [ref]); x.lineCount = db.get('SELECT COUNT(*) AS n FROM sale_lines WHERE sale_id=?', [ref]).n; }
      } else if (a.indexOf('request.') === 0) {
        x = one('SELECT r.number, r.kind, r.status, r.reason, r.lines, b.name AS branch, b.id AS branchId, tb.name AS toBranch FROM requests r JOIN branches b ON b.id=r.branch_id LEFT JOIN branches tb ON tb.id=r.to_branch_id WHERE r.id=?', [ref]);
        if (x) { let ls = []; try { ls = JSON.parse(x.lines) || []; } catch (e) { ls = []; } x.lines = ls.slice(0, 4); x.lineCount = ls.length; }
      } else if (a.indexOf('transfer.') === 0) {
        x = one('SELECT t.number, t.status, fb.name AS fromBranch, tb.name AS branch, tb.id AS branchId FROM transfers t JOIN branches fb ON fb.id=t.from_branch JOIN branches tb ON tb.id=t.to_branch WHERE t.id=?', [ref]);
      } else if (a.indexOf('expense.') === 0) {
        x = one('SELECT e.number, e.category, e.payee, e.site, e.amount_cents AS cents, e.method, e.status, b.name AS branch, b.id AS branchId FROM expenses e LEFT JOIN branches b ON b.id=e.branch_id WHERE e.id=?', [ref]);
      } else if (a.indexOf('shift.') === 0) {
        x = one('SELECT s.number, s.counted_cents AS counted, s.expected_cents AS expected, b.name AS branch, b.id AS branchId FROM shifts s JOIN branches b ON b.id=s.branch_id WHERE s.id=?', [ref]);
      } else if (a === 'goods.receive') {
        x = one('SELECT r.number, r.supplier, b.name AS branch, b.id AS branchId FROM receipts r JOIN branches b ON b.id=r.branch_id WHERE r.id=?', [ref]);
      } else if (a.indexOf('product.') === 0) {
        x = one('SELECT name, unit, price_cents AS priceCents FROM products WHERE code=?', [ref]);
      } else if (a.indexOf('quote') === 0) {
        x = one('SELECT q.number, q.customer, q.total_cents AS cents, b.name AS branch, b.id AS branchId FROM quotes q JOIN branches b ON b.id=q.branch_id WHERE q.id=?', [ref]);
      } else if (/^customer\.(payment|deposit|refund)$/.test(a)) {
        x = one('SELECT p.number, p.method, b.name AS branch, b.id AS branchId FROM customer_payments p JOIN branches b ON b.id=p.branch_id WHERE p.id=?', [ref]);
      } else if (a === 'stock.opening' || a === 'branch.add') {
        x = one('SELECT name AS branch, id AS branchId FROM branches WHERE id=?', [ref]);
      }
      return { seq: r.seq, at: r.at, action: a, ref, user: r.user || '', userId: r.user_id || null, d, x };
    }) };
  }
  /* Liquid HQ's price list for selling from the phone: no stock figures here (those travel in the update), so
   * it only changes when a product, pack or customer does. */
  function hqCatalogue() {
    const packs = {};
    db.all('SELECT product_code, name, factor, price_cents, barcode FROM product_packs WHERE active=1 ORDER BY factor, name').forEach(k => { (packs[k.product_code] = packs[k.product_code] || []).push([k.name, k.factor, k.price_cents, k.barcode || '']); });
    return {
      products: db.all('SELECT code, name, variant, category, unit, barcode, price_cents, wholesale_price_cents, vat_class FROM products WHERE active=1 ORDER BY name')
        .map(p => ({ c: p.code, n: p.name + (p.variant ? ' ' + p.variant : ''), u: p.unit, p: p.price_cents, w: p.wholesale_price_cents || 0, g: p.category || '', b: p.barcode || '', k: packs[p.code] || [] })),
      customers: db.all('SELECT id, name, phone, price_list, credit_limit_cents FROM customers WHERE active=1 ORDER BY name')
        .map(c => ({ id: c.id, n: c.name, ph: c.phone || '', w: c.price_list === 'wholesale' ? 1 : 0, l: c.credit_limit_cents || 0 }))
    };
  }
  function stockSince(seq) {
    const from = Math.max(0, parseInt(seq, 10) || 0);
    const maxSeq = db.get('SELECT COALESCE(MAX(seq),0) AS m FROM movements').m;
    const out = { maxSeq, levels: [], values: [],
      products: db.all('SELECT code, name, unit, reorder_level AS level FROM products WHERE active=1'),
      lastSale: db.all('SELECT branch_id AS b, MAX(at) AS at FROM sales GROUP BY branch_id') };
    if (maxSeq > from) {
      out.levels = db.all('SELECT product_code AS code, branch_id AS b, SUM(qty) AS q FROM movements WHERE seq>? AND seq<=? GROUP BY product_code, branch_id', [from, maxSeq]);
      out.values = db.all('SELECT m.branch_id AS b, SUM(m.qty * bt.unit_cost_cents) AS v FROM movements m JOIN batches bt ON bt.id=m.batch_id WHERE m.seq>? AND m.seq<=? GROUP BY m.branch_id', [from, maxSeq]);
    }
    return out;
  }
  function cancelPO(actor, poId) {
    need(actor, MANAGERS, 'cancel purchase orders');
    return db.tx(() => {
      const po = db.get('SELECT * FROM purchase_orders WHERE id=?', [poId]);
      if (!po) fail('Unknown order.');
      if (po.status !== 'open') fail('Only an order with nothing received can be cancelled.');
      db.run("UPDATE purchase_orders SET status='cancelled' WHERE id=?", [poId]);
      audit(actor, 'po.cancel', poId, null);
      return true;
    });
  }

  /* Each line becomes its own batch at its own buying price. */
  function receiveGoods(actor, input) {
    need(actor, MANAGERS, 'receive goods');
    const lines = (input.lines || []).filter(l => l && M.qty(l.qty || 0) > 0);
    if (!lines.length) fail('Enter the quantity received for at least one product.');
    return db.tx(() => {
      let po = null, branchId = input.branchId, supplier = clean(input.supplier, 80) || null;
      if (input.poId) {
        po = db.get('SELECT * FROM purchase_orders WHERE id=?', [input.poId]);
        if (!po) fail('Unknown order.');
        if (po.status === 'received' || po.status === 'cancelled') fail('This order is already ' + po.status + '.');
        branchId = po.branch_id; supplier = po.supplier;
      }
      const branch = branchRow(branchId);
      const at = input.date ? new Date(input.date).toISOString() : now();
      const id = uuid();
      const number = nextNumber('receipts', devicePrefix() + 'GRN-');
      // Taken on credit: the supplier is owed the delivery's value until it is paid.
      const onCredit = !!input.onCredit;
      if (onCredit && !supplier) fail('A delivery on credit needs the supplier\'s name.');
      const dueOn = onCredit && input.dueOn ? dayOnly(input.dueOn, 'The due date') : null;
      let totalCents = 0;
      db.run('INSERT INTO receipts(id, number, at, po_id, supplier, branch_id, user_id, note) VALUES (?,?,?,?,?,?,?,?)',
        [id, number, at, po ? po.id : null, supplier, branch.id, actor.id, clean(input.note, 300) || null]);
      lines.forEach(l => {
        let q = positiveQty(l.qty);
        if (!po && (l.unitCost === undefined || l.unitCost === null || String(l.unitCost).trim() === '')) fail('Please enter the buying price for every product received.');
        let code = l.code, cost = M.toCents(l.unitCost);
        if (cost < 0) fail('Buying price cannot be negative.');
        if (po) {
          const pl = db.get('SELECT * FROM po_lines WHERE po_id=? AND line_no=?', [po.id, l.lineNo]);
          if (!pl) fail('That line is not on the order.');
          code = pl.product_code;
          const typed = !(l.unitCost === undefined || l.unitCost === '');
          if (l.pack) { const u = inUnits(code, l.pack, q, typed ? cost : undefined); q = u.qty; if (typed) cost = u.cost; }
          if (!typed) cost = pl.unit_cost_cents;
          const after = round3(pl.received_qty + q);
          if (after > pl.qty + EPS) fail('Receiving ' + q + ' would be more than was ordered for ' + productRow(code).name + ' (' + round3(pl.qty - pl.received_qty) + ' still due).');
          db.run('UPDATE po_lines SET received_qty=? WHERE po_id=? AND line_no=?', [after, po.id, pl.line_no]);
        }
        if (!po && l.pack) { const u = inUnits(code, l.pack, q, cost); q = u.qty; cost = u.cost; }
        const prod = productRow(code);
        totalCents += M.lineCents(cost, q);
        const batch = newBatch({ product_code: code, branch_id: branch.id, received_at: at, unit_cost_cents: cost, source: 'receipt', source_id: id, supplier, expires_on: expiryDate(l.expiry, prod.name) });
        addMovement({ at, branch_id: branch.id, product_code: code, batch_id: batch, qty: q, kind: 'receive', ref_type: 'receipt', ref_id: id, user_id: actor.id });
      });
      if (po) {
        const left = db.get('SELECT COUNT(*) AS n FROM po_lines WHERE po_id=? AND received_qty < qty - ?', [po.id, EPS]).n;
        db.run('UPDATE purchase_orders SET status=? WHERE id=?', [left ? 'partial' : 'received', po.id]);
      }
      // The supplier's invoice: when its total is typed, the lines must add up to it to the cent,
      // so a wrong quantity or price is caught at the door and not by the accountant a month later.
      const invoiceNo = clean(input.invoiceNo, 40) || null;
      // The same supplier invoice entered twice would count the goods (and the bill) twice.
      const twice = invoiceNo && supplier && db.get('SELECT number FROM receipts WHERE id<>? AND lower(supplier)=lower(?) AND lower(invoice_no)=lower(?)', [id, supplier, invoiceNo]);
      if (twice) fail('Invoice ' + invoiceNo + ' from ' + supplier + ' was already received as ' + twice.number + '. If this is a different invoice, check its number.');
      let invoiceCents = null;
      if (input.invoiceTotal !== undefined && input.invoiceTotal !== null && String(input.invoiceTotal).trim() !== '') {
        invoiceCents = M.toCents(input.invoiceTotal);
        if (invoiceCents !== totalCents) fail('The invoice total is ' + M.format(invoiceCents) + ' but the lines add up to ' + M.format(totalCents) + '. Check the quantities and buying prices against the invoice.');
      }
      db.run('UPDATE receipts SET total_cents=?, on_credit=?, due_on=?, invoice_no=?, invoice_cents=? WHERE id=?', [totalCents, onCredit ? 1 : 0, dueOn, invoiceNo, invoiceCents, id]);
      audit(actor, 'goods.receive', id, { number, po: po && po.number, lines: lines.length, totalCents, onCredit });
      return { id, number, totalCents, onCredit };
    });
  }

  /* ---------- sales ---------- */
  function vatRateFor(product, settings) {
    if (!settings.tax.vatRegistered) return 0;
    return product.vat_class === 'standard' ? Number(settings.tax.vatRate) : 0;
  }

  /* Works out the totals of a cart exactly as completeSale will. Used by the till to show totals. */
  function quote(lines, opts) {
    const settings = getSettings();
    const cust = opts && opts.customerId ? customerRow(opts.customerId) : null;
    const wholesale = !!(cust && cust.price_list === 'wholesale');
    // Selling from a quotation that is still valid: the quoted prices are kept, even if prices went up since.
    const held = {};
    const qt = opts && opts.quoteId ? db.get('SELECT * FROM quotes WHERE id=?', [opts.quoteId]) : null;
    if (qt && qt.status === 'open' && (qt.layby || qt.valid_until >= localDay())) {
      db.all('SELECT product_code, pack_name, price_cents FROM quote_lines WHERE quote_id=?', [qt.id]).forEach(r => { held[r.product_code + '|' + (r.pack_name || '').toLowerCase()] = r.price_cents; });
    }
    let subtotal = 0, discount = 0, vat = 0;
    const out = (lines || []).map(l => {
      const p = productRow(l.code);
      const n = positiveQty(l.qty);
      const pk = packRow(p.code, l.pack);
      // A wholesale customer pays the wholesale price where one is set, otherwise the normal price.
      const base = wholesale && p.wholesale_price_cents > 0 ? p.wholesale_price_cents : p.price_cents;
      // A pack has its own price where one is set; otherwise it costs its units at the unit price.
      let unit = pk ? (pk.price_cents > 0 ? pk.price_cents : M.lineCents(base, pk.factor)) : base;
      const hk = p.code + '|' + (pk ? pk.name.toLowerCase() : '');
      const quoted = held[hk] !== undefined;
      if (quoted) unit = held[hk];
      const q = pk ? round3(n * pk.factor) : n;
      const gross = M.lineCents(unit, n);
      const disc = Math.max(0, M.toCents(l.discount || 0));
      if (disc > gross) fail('The discount on ' + p.name + ' is more than the line total.');
      const total = gross - disc;
      const rate = vatRateFor(p, settings);
      const v = M.vatInclusive(total, rate);
      subtotal += gross; discount += disc; vat += v;
      return { code: p.code, name: p.name, unit: p.unit, qty: q, packName: pk ? pk.name : null, packQty: pk ? n : null, packFactor: pk ? pk.factor : null,
        priceCents: unit, wholesale: !quoted && !(pk && pk.price_cents > 0) && base !== p.price_cents, quoted, discountCents: disc, vatRate: rate, vatCents: v, totalCents: total, batchId: l.batchId || null };
    });
    // Points spent at the till: a discount worth points x pointCents, spread over the lines by their size. The cents
    // left over by rounding go to the lines with the biggest remainders, so the parts add up to the value exactly.
    const pts = opts && opts.points ? Number(opts.points) : 0;
    let pointsCents = 0;
    if (pts) {
      if (!(Number.isInteger(pts) && pts > 0)) fail('Points must be a whole number.');
      const per = settings.loyalty.pointCents;
      pointsCents = pts * per;
      const tot = out.reduce((t, l) => t + l.totalCents, 0);
      if (pointsCents > tot) fail(pts + ' points are worth ' + M.format(pointsCents) + ', more than this sale. Use at most ' + Math.floor(tot / per) + ' points.');
      const T = BigInt(tot), X = BigInt(pointsCents);
      let given = 0;
      const share = out.map((l, i) => { const a = X * BigInt(l.totalCents); const x = Number(a / T); given += x; return { i, x, r: a % T }; });
      share.slice().sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i)).forEach(sh => { if (given < pointsCents && sh.r > 0n) { sh.x++; given++; } });
      if (given !== pointsCents) fail('Could not spread the points over the sale.');
      vat = 0;
      share.forEach(sh => {
        const l = out[sh.i];
        l.discountCents += sh.x; l.totalCents -= sh.x; l.pointsCents = sh.x;
        l.vatCents = M.vatInclusive(l.totalCents, l.vatRate);
        vat += l.vatCents;
      });
      discount += pointsCents;
    }
    return { lines: out, subtotalCents: subtotal, discountCents: discount, vatCents: vat, totalCents: subtotal - discount, priceList: wholesale ? 'wholesale' : 'retail', points: pts, pointsCents };
  }
  /* A customer's loyalty points: the sum of their rows. */
  function pointsOf(customerId) { return db.get('SELECT COALESCE(SUM(points),0) AS p FROM loyalty WHERE customer_id=?', [customerId]).p || 0; }
  function addPoints(r) {
    db.run('INSERT INTO loyalty(id, at, customer_id, kind, points, value_cents, sale_id, return_id, user_id, note) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [uuid(), r.at || now(), r.customerId, r.kind, r.points, r.valueCents || 0, r.saleId || null, r.returnId || null, r.userId || null, r.note || null]);
  }
  function customerPoints(actor, input) {
    need(actor, ROLES, 'see points');
    const c = customerRow(input && input.id);
    const L = getSettings().loyalty;
    const rows = db.all('SELECT l.at, l.kind, l.points, l.value_cents, l.note, s.number AS sale, r.number AS ret, u.name AS user FROM loyalty l LEFT JOIN sales s ON s.id=l.sale_id LEFT JOIN returns r ON r.id=l.return_id LEFT JOIN users u ON u.id=l.user_id WHERE l.customer_id=? ORDER BY l.at, l.rowid', [c.id]);
    let run = 0;
    rows.forEach(r => { run += r.points; r.balance = run; });
    const have = pointsOf(c.id);
    return { customer: c.name, points: have, worthCents: Math.max(0, have) * L.pointCents, minPoints: L.minPoints, on: L.on, rows: rows.reverse() };
  }
  /* A manager puts a customer's points right (cards from an old system, a goodwill gift, a mistake), always with a reason. */
  function adjustPoints(actor, input) {
    need(actor, APPROVERS, 'change points');
    const c = customerRow(input.customerId);
    const n = Number(input.points);
    if (!(Number.isInteger(n) && n !== 0 && Math.abs(n) <= 10000000)) fail('Type the points to add, or minus points to take off, as a whole number.');
    const note = clean(input.note, 200);
    if (!note) fail('Please say why the points change.');
    return db.tx(() => {
      if (pointsOf(c.id) + n < 0) fail(c.name + ' has ' + pointsOf(c.id) + ' points; you cannot take off more than that.');
      addPoints({ customerId: c.id, kind: 'adjust', points: n, userId: actor.id, note });
      audit(actor, 'points.adjust', c.id, { points: n, note });
      return customerPoints(actor, { id: c.id });
    });
  }

  function completeSale(actor, input, how) {
    need(actor, ROLES, 'sell');
    const branch = branchRow(input.branchId);
    // how.hq: a sale made on the owner's Liquid HQ phone (never reachable from a screen). The owner is not
    // at the till, so it does not need their own shift; it still counts in that branch's day and open shift.
    const remote = !!(how && how.hq && APPROVERS.indexOf(actor.role) >= 0);
    if (!input.lines || !input.lines.length) fail('The sale is empty.');
    const METHODS = ['cash', 'mpesa', 'card', 'bank', 'credit'];
    const cust = input.customerId ? customerRow(input.customerId) : null;
    if (cust && !cust.active) fail(cust.name + ' is switched off.');
    if (getSettings().sales.requireShift && shiftsOn() && !remote) {
      // Every sale belongs to the person whose shift is open, so each person's takings are clear.
      const sh = currentShift(branch.id);
      if (!sh) fail('Start your shift first: press Start shift at the top.');
      if (sh.opened_by !== actor.id) fail(((userById(sh.opened_by) || {}).name || 'Someone else') + '\'s shift is open. Press their shift at the top and take over first.');
    }
    return db.tx(() => {
      const fromQuote = input.quoteId ? db.get('SELECT * FROM quotes WHERE id=?', [input.quoteId]) : null;
      if (input.quoteId && !fromQuote) fail('Unknown quotation.');
      if (fromQuote && fromQuote.status !== 'open') fail('Quotation ' + fromQuote.number + ' is already ' + (fromQuote.status === 'sold' ? 'sold' : 'cancelled') + '.');
      if (fromQuote && fromQuote.layby && !(how && how.layby)) fail(fromQuote.number + ' is a lay-by. Collect it from Quotations > Lay-by, so its payments count.');
      const L = getSettings().loyalty;
      const usePts = input.points ? Number(input.points) : 0;
      if (usePts) {
        if (!L.on) fail('Loyalty points are switched off in Settings.');
        if (!cust) fail('Points belong to a saved customer. Choose the customer first.');
        if (!(Number.isInteger(usePts) && usePts > 0)) fail('Points must be a whole number.');
        if (usePts < L.minPoints) fail('Points can be used from ' + L.minPoints + ' points.');
        const have = pointsOf(cust.id);
        if (usePts > have) fail(cust.name + ' has ' + have + ' points.');
      }
      const q = quote(input.lines, { customerId: cust && cust.id, quoteId: fromQuote && fromQuote.id, points: usePts });
      mustBeFree(q.lines.map(l => ({ code: l.code, qty: l.qty })), branch.id, fromQuote && fromQuote.layby ? fromQuote.id : null);
      // One payment, or several that add up to the total exactly (a split payment).
      let pays;
      if (Array.isArray(input.payments) && input.payments.length) {
        pays = input.payments.map(p => ({ method: p.method, amount: M.toCents(p.amount), ref: clean(p.ref, 60) || null })).filter(p => p.amount !== 0);
        pays.forEach(p => { if (METHODS.indexOf(p.method) < 0) fail('Unknown payment type.'); if (p.amount < 0) fail('A payment cannot be negative.'); });
        const sum = pays.reduce((t, p) => t + p.amount, 0);
        if (sum !== q.totalCents) fail('The payments add up to ' + M.format(sum) + ' but the total is ' + M.format(q.totalCents) + '.');
      } else {
        const method = input.payment || 'cash';
        if (METHODS.indexOf(method) < 0) fail('Unknown payment type.');
        pays = [{ method, amount: q.totalCents, ref: clean(input.paymentRef, 60) || null }];
      }
      if (!pays.length) pays = [{ method: 'cash', amount: 0, ref: null }];
      const payment = pays.length > 1 ? 'split' : pays[0].method;
      const creditPart = pays.filter(p => p.method === 'credit').reduce((t, p) => t + p.amount, 0);
      if (creditPart > 0) {
        if (!cust && !clean(input.customer)) fail('A credit sale needs the customer.');
        if (cust && cust.credit_limit_cents > 0 && customerBalance(cust.id) + creditPart > cust.credit_limit_cents)
          fail(cust.name + ' would owe ' + M.format(customerBalance(cust.id) + creditPart) + ', above their credit limit of ' + M.format(cust.credit_limit_cents) + '.');
      }
      const cashPart = pays.filter(p => p.method === 'cash').reduce((t, p) => t + p.amount, 0);
      q.lines.forEach(l => {
        const p = productRow(l.code);
        if (!p.active) fail(p.name + ' is switched off.');
        if (p.price_cents <= 0) fail(p.name + ' has no selling price yet. Ask an admin to set one.');
        if (l.batchId && APPROVERS.indexOf(actor.role) < 0) fail('Only an admin can sell from a batch other than the oldest.');
      });
      let tendered = null, change = null;
      if (cashPart > 0 && input.tendered !== undefined && input.tendered !== null && input.tendered !== '') {
        tendered = M.toCents(input.tendered);
        if (tendered < cashPart) fail('Cash given is less than the cash to pay.');
        change = tendered - cashPart;
      }
      const id = uuid();
      const at = now();
      const number = nextNumber('sales', branch.code + '-');
      db.run('INSERT INTO sales(id, number, at, branch_id, user_id, payment, payment_ref, customer, subtotal_cents, discount_cents, vat_cents, total_cents, tendered_cents, change_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, number, at, branch.id, actor.id, payment, pays.length === 1 ? pays[0].ref : null, cust ? cust.name : (clean(input.customer, 80) || null),
          q.subtotalCents, q.discountCents, q.vatCents, q.totalCents, tendered, change]);
      if (cust) db.run('UPDATE sales SET customer_id=? WHERE id=?', [cust.id, id]);
      pays.filter(p => p.amount > 0).forEach((p, i) => db.run('INSERT INTO sale_payments(sale_id, line_no, method, amount_cents, ref) VALUES (?,?,?,?,?)', [id, i + 1, p.method, p.amount, p.ref]));
      q.lines.forEach((l, i) => {
        const parts = allocate(l.code, branch.id, l.qty, l.batchId);
        let cost = 0;
        parts.forEach(pt => {
          cost += M.lineCents(pt.unit_cost_cents, pt.qty);
          addMovement({ at, branch_id: branch.id, product_code: l.code, batch_id: pt.batch_id, qty: -pt.qty, kind: 'sale', ref_type: 'sale', ref_id: id, user_id: actor.id });
        });
        db.run('INSERT INTO sale_lines(sale_id, line_no, product_code, name, qty, price_cents, discount_cents, vat_rate, vat_cents, total_cents, cost_cents, batch_chosen_by, pack_name, pack_qty, points_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [id, i + 1, l.code, l.name, l.qty, l.priceCents, l.discountCents, l.vatRate, l.vatCents, l.totalCents, cost, l.batchId ? actor.id : null, l.packName, l.packQty, l.pointsCents || 0]);
      });
      if (usePts) addPoints({ at, customerId: cust.id, kind: 'spend', points: -usePts, valueCents: q.pointsCents, saleId: id, userId: actor.id });
      if (cust && L.on) {
        const earn = Math.floor(q.totalCents / L.spendPerCents);
        if (earn > 0) addPoints({ at, customerId: cust.id, kind: 'earn', points: earn, saleId: id, userId: actor.id });
      }
      if (input.commission && (input.commission.agentId || clean(input.commission.agentName))) addCommissionRow(actor, Object.assign({}, input.commission, { saleId: id }));
      if (fromQuote) {
        db.run("UPDATE quotes SET status='sold', sale_id=?, closed_at=?, closed_by=? WHERE id=?", [id, at, actor.id, fromQuote.id]);
        audit(actor, 'quote.sold', fromQuote.id, { number: fromQuote.number, sale: number });
      }
      // A sale paid by an M-Pesa prompt uses that payment exactly once, for exactly this total.
      if (input.mpesaCheckoutId) {
        const mp = pays.filter(p => p.method === 'mpesa');
        if (mp.length !== 1 || !(opts && opts.useMpesa)) fail('That payment cannot be used here.');
        opts.useMpesa(input.mpesaCheckoutId, mp[0].amount, id);
        if (!clean(input.paymentRef)) db.run('UPDATE sales SET payment_ref=? WHERE id=?', ['STK ' + String(input.mpesaCheckoutId).slice(0, 56), id]);
      }
      audit(actor, 'sale', id, remote ? { number, total: q.totalCents, payment, via: clean(how.hq, 80) } : { number, total: q.totalCents, payment });
      return getSale(id);
    });
  }

  /* ---------- quotations: prices written down for a customer; no stock moves ---------- */
  function localDay(d) {
    const x = d || new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }
  function saveQuote(actor, input) {
    need(actor, ROLES, 'make quotations');
    const branch = branchRow(input.branchId);
    if (!input.lines || !input.lines.length) fail('The quotation is empty. Add products first.');
    const cust = input.customerId ? customerRow(input.customerId) : null;
    const name = cust ? cust.name : clean(input.customer, 80);
    if (!name) fail('Who is the quotation for? Type the customer\'s name.');
    const days = Number(input.validDays);
    const layby = !!input.layby;
    if (!(Number.isInteger(days) && days >= 1 && days <= 365)) fail((layby ? 'Hold for' : 'Valid for') + ' must be a whole number of days, from 1 to 365.');
    if (layby && !cust) fail('A lay-by needs a saved customer, so their payments are kept. Add the customer first.');
    if (layby && !cust.active) fail(cust.name + ' is switched off.');
    return db.tx(() => {
      const q = quote(input.lines, { customerId: cust && cust.id });
      if (layby) mustBeFree(q.lines.map(l => ({ code: l.code, qty: l.qty })), branch.id, null, true);
      q.lines.forEach(l => {
        const p = productRow(l.code);
        if (!p.active) fail(p.name + ' is switched off.');
        if (p.price_cents <= 0) fail(p.name + ' has no selling price yet. Ask an admin to set one.');
      });
      const until = new Date(); until.setDate(until.getDate() + days);
      const id = uuid(), at = now();
      const number = nextNumber('quotes', branch.code + (layby ? '-LB-' : '-QT-'));
      db.run('INSERT INTO quotes(id, number, at, branch_id, user_id, customer_id, customer, phone, valid_until, note, subtotal_cents, discount_cents, vat_cents, total_cents, status) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, number, at, branch.id, actor.id, cust ? cust.id : null, name, clean(input.phone, 30) || (cust && cust.phone) || null, localDay(until), clean(input.note, 300) || null,
          q.subtotalCents, q.discountCents, q.vatCents, q.totalCents, 'open']);
      q.lines.forEach((l, i) => db.run('INSERT INTO quote_lines(quote_id, line_no, product_code, name, qty, pack_name, pack_qty, price_cents, discount_cents, vat_rate, vat_cents, total_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, i + 1, l.code, l.name, l.qty, l.packName, l.packQty, l.priceCents, l.discountCents, l.vatRate, l.vatCents, l.totalCents]));
      if (layby) {
        db.run('UPDATE quotes SET layby=1 WHERE id=?', [id]);
        if (M.toCents(input.deposit || 0) > 0) payLaybyRow(actor, { quoteId: id, amount: input.deposit, method: input.method, ref: input.ref });
      }
      audit(actor, layby ? 'layby' : 'quote', id, { number, total: q.totalCents });
      return getQuote(id);
    });
  }
  // A lay-by does not expire on its own: past its date it is overdue, and still holds the goods until cancelled or collected.
  function quoteState(r) { return r.status === 'open' && r.valid_until < localDay() ? (r.layby ? 'overdue' : 'expired') : r.status; }
  function laybyPaid(quoteId) {
    return db.get("SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount_cents ELSE amount_cents END),0) AS c FROM customer_payments WHERE quote_id=?", [quoteId]).c;
  }
  function laybyRow(id) {
    const q = id && db.get('SELECT * FROM quotes WHERE id=?', [id]);
    if (!q || !q.layby) fail('Unknown lay-by.');
    return q;
  }
  /* A part payment towards a lay-by: a deposit on the customer's account that names the lay-by. Never more than is left. */
  function payLaybyRow(actor, x) {
    const q = laybyRow(x.quoteId);
    if (q.status !== 'open') fail('Lay-by ' + q.number + ' is already ' + (q.status === 'sold' ? 'collected' : 'cancelled') + '.');
    const amount = M.toCents(x.amount);
    if (!(amount > 0)) fail('Type the amount paid.');
    if (['cash', 'mpesa', 'card', 'bank'].indexOf(x.method) < 0) fail('Choose how they paid.');
    const left = q.total_cents - laybyPaid(q.id);
    if (amount > left) fail(left > 0 ? 'Only ' + M.format(left) + ' is left to pay on ' + q.number + '.' : q.number + ' is fully paid. Collect it.');
    const c = customerRow(q.customer_id);
    const id = uuid(), number = nextNumber('customer_payments', branchRow(q.branch_id).code + '-PAY-');
    db.run("INSERT INTO customer_payments(id, number, at, customer_id, branch_id, method, amount_cents, ref, user_id, kind, note, quote_id) VALUES (?,?,?,?,?,?,?,?,?,'deposit',?,?)",
      [id, number, now(), c.id, q.branch_id, x.method, amount, clean(x.ref, 60) || null, actor.id, 'Lay-by ' + q.number, q.id]);
    audit(actor, 'layby.pay', q.id, { number: q.number, payment: number, amount });
    return { id, number, paidCents: laybyPaid(q.id), leftCents: q.total_cents - laybyPaid(q.id) };
  }
  function payLayby(actor, input) {
    need(actor, ROLES, 'take lay-by payments');
    return db.tx(() => payLaybyRow(actor, input || {}));
  }
  /* Collecting: an ordinary sale of exactly the lay-by's goods at its prices. What was paid comes off the
   * customer's account (the deposits); anything still left is paid now by the method given. */
  function collectLayby(actor, input) {
    need(actor, ROLES, 'hand over lay-bys');
    const x = input || {};
    const q = laybyRow(x.quoteId);
    if (q.status !== 'open') fail('Lay-by ' + q.number + ' is already ' + (q.status === 'sold' ? 'collected' : 'cancelled') + '.');
    const lines = db.all('SELECT * FROM quote_lines WHERE quote_id=? ORDER BY line_no', [q.id])
      .map(l => ({ code: l.product_code, qty: l.pack_name ? l.pack_qty : l.qty, pack: l.pack_name || undefined, discount: l.discount_cents ? l.discount_cents / 100 : 0 }));
    const total = quote(lines, { customerId: q.customer_id, quoteId: q.id }).totalCents;
    const held = Math.max(0, -customerBalance(q.customer_id));
    const fromAccount = Math.min(total, laybyPaid(q.id), held);
    const rest = total - fromAccount;
    const payments = [];
    if (fromAccount > 0) payments.push({ method: 'credit', amount: fromAccount / 100 });
    if (rest > 0) {
      if (['cash', 'mpesa', 'card', 'bank'].indexOf(x.method) < 0) fail(M.format(rest) + ' is still to pay on ' + q.number + '. Choose how they pay it.');
      payments.push({ method: x.method, amount: rest / 100, ref: x.ref });
    }
    if (!payments.length) payments.push({ method: 'cash', amount: 0 });
    return completeSale(actor, { branchId: q.branch_id, customerId: q.customer_id, quoteId: q.id, lines, payments, tendered: x.tendered }, { layby: true });
  }
  function getQuote(id) {
    const r = db.get('SELECT q.*, br.name AS branch, u.name AS cashier FROM quotes q JOIN branches br ON br.id=q.branch_id LEFT JOIN users u ON u.id=q.user_id WHERE q.id=? OR q.number=?', [id, id]);
    if (!r) fail('Unknown quotation.');
    r.lines = db.all('SELECT * FROM quote_lines WHERE quote_id=? ORDER BY line_no', [r.id]);
    r.state = quoteState(r);
    r.customer_info = customerInfo(r.customer_id);
    if (r.sale_id) { const s = db.get('SELECT number FROM sales WHERE id=?', [r.sale_id]); r.sale_number = s ? s.number : null; }
    if (r.layby) {
      r.paid_cents = laybyPaid(r.id);
      r.payments = db.all('SELECT p.number, p.at, p.method, p.ref, p.amount_cents, p.kind, u.name AS user FROM customer_payments p LEFT JOIN users u ON u.id=p.user_id WHERE p.quote_id=? ORDER BY p.at', [r.id]);
    }
    return r;
  }
  function listQuotes(filter) {
    const f = filter || {};
    const where = [], args = [];
    if (f.branchId) { where.push('q.branch_id=?'); args.push(f.branchId); }
    return db.all('SELECT q.layby, (SELECT COALESCE(SUM(CASE WHEN p.kind=\'refund\' THEN -p.amount_cents ELSE p.amount_cents END),0) FROM customer_payments p WHERE p.quote_id=q.id) AS paid_cents, q.id, q.number, q.at, q.customer, q.phone, q.valid_until, q.status, q.total_cents, q.sale_id, br.name AS branch, u.name AS cashier, (SELECT COUNT(*) FROM quote_lines l WHERE l.quote_id=q.id) AS items FROM quotes q JOIN branches br ON br.id=q.branch_id LEFT JOIN users u ON u.id=q.user_id' +
      (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY q.at DESC LIMIT ' + Math.min(+f.limit || 300, 2000), args)
      .map(r => Object.assign(r, { state: quoteState(r) }));
  }
  function cancelQuote(actor, id) {
    need(actor, ROLES, 'cancel quotations');
    return db.tx(() => {
      const r = db.get('SELECT * FROM quotes WHERE id=?', [id]);
      if (!r) fail('Unknown quotation.');
      if (r.status !== 'open') fail('Quotation ' + r.number + ' is already ' + (r.status === 'sold' ? 'sold' : 'cancelled') + '.');
      db.run("UPDATE quotes SET status='cancelled', closed_at=?, closed_by=? WHERE id=?", [now(), actor.id, id]);
      audit(actor, 'quote.cancel', id, { number: r.number });
      return getQuote(id);
    });
  }

  function getSale(id) {
    const s = db.get('SELECT s.*, br.name AS branch, u.name AS cashier FROM sales s JOIN branches br ON br.id=s.branch_id LEFT JOIN users u ON u.id=s.user_id WHERE s.id=? OR s.number=?', [id, id]);
    if (!s) fail('Unknown sale.');
    s.lines = db.all('SELECT * FROM sale_lines WHERE sale_id=? ORDER BY line_no', [s.id]);
    s.batches = db.all(`SELECT m.product_code, -m.qty AS qty, b.received_at, b.unit_cost_cents FROM movements m JOIN batches b ON b.id=m.batch_id
                        WHERE m.ref_type='sale' AND m.ref_id=? AND m.kind='sale' ORDER BY m.seq`, [s.id]);
    s.payments = db.all('SELECT method, amount_cents, ref FROM sale_payments WHERE sale_id=? ORDER BY line_no', [s.id]);
    if (!s.payments.length) s.payments = [{ method: s.payment, amount_cents: s.total_cents, ref: s.payment_ref }];
    s.returns = db.all('SELECT id, number, at, refund_method, refund_cents FROM returns WHERE sale_id=? ORDER BY at', [s.id]);
    // A sale handed over from a lay-by: its account part was paid earlier, towards the lay-by.
    const lb = db.get('SELECT number FROM quotes WHERE sale_id=? AND layby=1', [s.id]);
    s.layby = lb ? lb.number : null;
    s.customer_info = customerInfo(s.customer_id);
    s.commissions = db.all('SELECT c.id, c.number, c.amount_cents, c.status, a.name AS agent FROM commissions c JOIN agents a ON a.id=c.agent_id WHERE c.sale_id=? ORDER BY c.number', [s.id]);
    const pr = db.all('SELECT kind, points, value_cents FROM loyalty WHERE sale_id=?', [s.id]);
    if (pr.length) {
      const sp = pr.filter(r => r.kind === 'spend'), er = pr.filter(r => r.kind === 'earn');
      s.loyalty = { used: -sp.reduce((t, r) => t + r.points, 0), usedCents: sp.reduce((t, r) => t + r.value_cents, 0), earned: er.reduce((t, r) => t + r.points, 0),
        balance: s.customer_id ? pointsOf(s.customer_id) : 0 };
    }
    s.returned = {};
    db.all('SELECT rl.sale_line_no, SUM(rl.qty) AS q FROM return_lines rl JOIN returns r ON r.id=rl.return_id WHERE r.sale_id=? GROUP BY rl.sale_line_no', [s.id]).forEach(r => { s.returned[r.sale_line_no] = round3(r.q); });
    return s;
  }
  function listSales(filter) {
    const f = filter || {};
    const where = [], args = [];
    if (f.branchId) { where.push('s.branch_id=?'); args.push(f.branchId); }
    if (f.from) { where.push('s.at>=?'); args.push(f.from); }
    if (f.to) { where.push('s.at<?'); args.push(f.to); }
    return db.all('SELECT s.id, s.number, s.at, s.payment, s.customer, s.total_cents, s.status, br.name AS branch, u.name AS cashier FROM sales s JOIN branches br ON br.id=s.branch_id LEFT JOIN users u ON u.id=s.user_id' +
      (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY s.at DESC LIMIT ' + (Math.min(+f.limit || 200, 2000)), args);
  }

  /* The accountant's sales book for a period: every sale (voided ones shown but not counted) and every
   * return as a minus line, with VAT, before-VAT amount, discount and (for managers) cost of goods.
   * No row limit. The totals are worked out from the same rows, so they equal the profit report. */
  function salesBook(filter, opts) {
    const f = filter || {}, showCost = !!(opts && opts.showCost);
    const sw = [], sa = [], rw = [], ra = [];
    if (f.branchId) { sw.push('s.branch_id=?'); sa.push(f.branchId); rw.push('r.branch_id=?'); ra.push(f.branchId); }
    if (f.from) { sw.push('s.at>=?'); sa.push(f.from); rw.push('r.at>=?'); ra.push(f.from); }
    if (f.to) { sw.push('s.at<?'); sa.push(f.to); rw.push('r.at<?'); ra.push(f.to); }
    const pays = {};
    db.all('SELECT p.sale_id, p.method, p.amount_cents FROM sale_payments p JOIN sales s ON s.id=p.sale_id' + (sw.length ? ' WHERE ' + sw.join(' AND ') : ''), sa)
      .forEach(p => { (pays[p.sale_id] = pays[p.sale_id] || {})[p.method] = ((pays[p.sale_id] || {})[p.method] || 0) + p.amount_cents; });
    const rows = db.all(`SELECT s.id, s.number, s.at, s.status, s.payment, s.customer, br.name AS branch, u.name AS cashier, s.total_cents, s.discount_cents,
        COALESCE(SUM(l.vat_cents),0) AS vat_cents, COALESCE(SUM(l.cost_cents),0) AS cost_cents
      FROM sales s JOIN branches br ON br.id=s.branch_id LEFT JOIN users u ON u.id=s.user_id LEFT JOIN sale_lines l ON l.sale_id=s.id` +
      (sw.length ? ' WHERE ' + sw.join(' AND ') : '') + ' GROUP BY s.id', sa).map(s => ({
      kind: 'sale', number: s.number, at: s.at, branch: s.branch, cashier: s.cashier, customer: s.customer, status: s.status, payment: s.payment,
      totalCents: s.total_cents, vatCents: s.vat_cents, netCents: s.total_cents - s.vat_cents, discountCents: s.discount_cents,
      costCents: showCost ? s.cost_cents : null, byMethod: pays[s.id] || (s.total_cents ? { [s.payment]: s.total_cents } : {})
    })).concat(db.all(`SELECT r.number, r.at, r.refund_method, r.refund_cents, r.vat_cents, r.cost_cents, s.number AS sale_number, s.customer, br.name AS branch, u.name AS cashier
      FROM returns r JOIN sales s ON s.id=r.sale_id JOIN branches br ON br.id=r.branch_id LEFT JOIN users u ON u.id=r.user_id` + (rw.length ? ' WHERE ' + rw.join(' AND ') : ''), ra).map(r => ({
      kind: 'return', number: r.number, at: r.at, branch: r.branch, cashier: r.cashier, customer: r.customer, status: 'return of ' + r.sale_number, payment: r.refund_method,
      totalCents: -r.refund_cents, vatCents: -r.vat_cents, netCents: -(r.refund_cents - r.vat_cents), discountCents: 0, costCents: showCost ? -r.cost_cents : null, byMethod: { [r.refund_method]: -r.refund_cents }
    }))).sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
    const counted = rows.filter(r => r.status !== 'voided');
    const sum = k => counted.reduce((t, r) => t + (r[k] || 0), 0);
    return { rows, totals: { totalCents: sum('totalCents'), vatCents: sum('vatCents'), netCents: sum('netCents'), discountCents: counted.filter(r => r.kind === 'sale').reduce((t, r) => t + r.discountCents, 0), costCents: showCost ? sum('costCents') : null } };
  }

  /* ---------- requests that need an admin's yes ---------- */
  function createRequest(actor, kind, branchId, toBranchId, reason, lines) {
    const id = uuid();
    const number = nextNumber('requests', devicePrefix() + 'REQ-');
    db.run('INSERT INTO requests(id, number, at, kind, branch_id, to_branch_id, reason, lines, requested_by, status) VALUES (?,?,?,?,?,?,?,?,?,?)',
      [id, number, now(), kind, branchId, toBranchId || null, reason, JSON.stringify(lines), actor.id, 'pending']);
    audit(actor, 'request.' + kind, id, { number });
    return { id, number };
  }

  /* A stock count. lines: [{code, counted}]. The difference found at the time of counting is
   * what gets applied on approval, so sales made while waiting are not lost. */
  function requestAdjustment(actor, input) {
    need(actor, ROLES, 'request stock changes');
    const branch = branchRow(input.branchId);
    const reason = clean(input.reason, 300);
    if (!reason) fail('Please say why the stock is changing.');
    const lines = (input.lines || []).map(l => {
      const p = productRow(l.code);
      const counted = M.qty(l.counted);
      if (counted < 0) fail('A count cannot be negative.');
      const was = onHand(p.code, branch.id);
      return { code: p.code, name: p.name, unit: p.unit, from: was, to: counted, change: round3(counted - was) };
    }).filter(l => Math.abs(l.change) > EPS);
    if (!lines.length) fail('The counts match the system. Nothing to change.');
    return db.tx(() => {
      const r = createRequest(actor, 'adjust', branch.id, null, reason, lines);
      if (APPROVERS.indexOf(actor.role) >= 0) decide(actor, { requestId: r.id, approve: true, note: 'Made by an admin' });
      return getRequest(r.id);
    });
  }

  function requestTransfer(actor, input) {
    need(actor, ROLES, 'request transfers');
    const from = branchRow(input.fromBranchId), to = branchRow(input.toBranchId);
    if (from.id === to.id) fail('Choose two different branches.');
    const reason = clean(input.reason, 300) || 'Stock transfer';
    const lines = (input.lines || []).map(l => {
      const p = productRow(l.code);
      const q = positiveQty(l.qty);
      const have = onHand(p.code, from.id);
      if (have + EPS < q) fail('Only ' + have + ' ' + p.unit + ' of ' + p.name + ' at ' + from.name + '.');
      return { code: p.code, name: p.name, unit: p.unit, qty: q, available: have };
    });
    if (!lines.length) fail('Add at least one product to send.');
    return db.tx(() => {
      const r = createRequest(actor, 'transfer', from.id, to.id, reason, lines);
      if (APPROVERS.indexOf(actor.role) >= 0) decide(actor, { requestId: r.id, approve: true, note: 'Made by an admin' });
      return getRequest(r.id);
    });
  }

  /* A closed shift's Z report is final: its sales are not voided afterwards (a return is used instead). */
  function inClosedShift(sale) {
    return !!db.get('SELECT 1 AS x FROM shifts WHERE branch_id=? AND closed_at IS NOT NULL AND opened_at<=? AND closed_at>?', [sale.branch_id, sale.at, sale.at]);
  }
  function requestVoid(actor, input) {
    need(actor, ROLES, 'ask to void a sale');
    const sale = db.get('SELECT * FROM sales WHERE id=?', [input.saleId]);
    if (!sale) fail('Unknown sale.');
    if (sale.status === 'voided') fail('This sale is already voided.');
    if (db.get("SELECT 1 AS x FROM requests WHERE kind='void' AND status='pending' AND lines LIKE ?", ['%"' + sale.id + '"%'])) fail('A void for this sale is already waiting for approval.');
    if (db.get('SELECT 1 AS x FROM returns WHERE sale_id=?', [sale.id]) || db.get("SELECT 1 AS x FROM requests WHERE kind='return' AND status='pending' AND lines LIKE ?", ['%"' + sale.id + '"%']))
      fail('Items on this sale were already returned (or a return is waiting), so it cannot be voided. Return the other items instead.');
    if (inClosedShift(sale)) fail('This sale is in a shift that is already closed, and its Z report is final. Use Return instead, so the money going back is counted in today\'s shift.');
    const reason = clean(input.reason, 300);
    if (!reason) fail('Please say why the sale is being voided.');
    return db.tx(() => {
      const r = createRequest(actor, 'void', sale.branch_id, null, reason, [{ saleId: sale.id, number: sale.number, totalCents: sale.total_cents }]);
      if (APPROVERS.indexOf(actor.role) >= 0) decide(actor, { requestId: r.id, approve: true, note: 'Made by an admin' });
      return getRequest(r.id);
    });
  }

  function getRequest(id) {
    const r = db.get(`SELECT r.*, b.name AS branch, tb.name AS to_branch, u.name AS requested_by_name, d.name AS decided_by_name
      FROM requests r JOIN branches b ON b.id=r.branch_id LEFT JOIN branches tb ON tb.id=r.to_branch_id
      LEFT JOIN users u ON u.id=r.requested_by LEFT JOIN users d ON d.id=r.decided_by WHERE r.id=?`, [id]);
    if (!r) fail('Unknown request.');
    r.lines = JSON.parse(r.lines);
    return r;
  }
  function listRequests(filter) {
    const f = filter || {};
    return db.all('SELECT id FROM requests' + (f.status ? ' WHERE status=?' : '') + ' ORDER BY at DESC LIMIT 300', f.status ? [f.status] : []).map(r => getRequest(r.id));
  }

  function decide(actor, input) {
    need(actor, APPROVERS, 'approve or reject requests');
    return db.tx(() => {
      const r = getRequest(input.requestId);
      if (r.status !== 'pending') fail('This request was already ' + r.status + '.');
      const at = now();
      if (!input.approve) {
        db.run("UPDATE requests SET status='rejected', decided_by=?, decided_at=?, decision_note=? WHERE id=?", [actor.id, at, clean(input.note, 300) || null, r.id]);
        audit(actor, 'request.reject', r.id, { number: r.number });
        return getRequest(r.id);
      }
      db.run("UPDATE requests SET status='approved', decided_by=?, decided_at=?, decision_note=? WHERE id=?", [actor.id, at, clean(input.note, 300) || null, r.id]);
      audit(actor, 'request.approve', r.id, { number: r.number, kind: r.kind });
      // On the branch's own computer the change happens now, and if it cannot, nothing is approved.
      // Anywhere else, that computer carries it out when it next syncs (applyPending).
      if (ownsBranch(r.branch_id)) carryOut(actor, r, at);
      return getRequest(r.id);
    });
  }
  function carryOut(actor, r, at) {
    let result = null;
    if (r.kind === 'adjust') result = applyAdjustment(actor, r, at);
    else if (r.kind === 'transfer') result = sendTransfer(actor, r, at);
    else if (r.kind === 'void') result = applyVoid(actor, r, at);
    else if (r.kind === 'return') result = applyReturn(actor, r, at);
    db.run('UPDATE requests SET applied_at=?, result_ref=? WHERE id=?', [at, result, r.id]);
  }
  /* Carries out requests that were approved elsewhere (on another computer or the website) and
   * belong to this computer's branch. If one can no longer be done, for example because the stock
   * was sold in the meantime, it is marked rejected with the reason, and nothing changes. */
  function applyPending() {
    const done = [];
    db.all("SELECT id, branch_id FROM requests WHERE status='approved' AND applied_at IS NULL ORDER BY decided_at, at").forEach(row => {
      if (!ownsBranch(row.branch_id)) return;
      const r = getRequest(row.id);
      const approver = userById(r.decided_by) || { id: r.decided_by };
      try {
        db.tx(() => { carryOut(approver, r, now()); audit(approver, 'request.carried_out', r.id, { number: r.number }); });
        done.push({ ok: true, id: r.id, number: r.number });
      } catch (e) {
        if (!e.userError) console.error('[adaptable] could not carry out ' + r.number, e);
        const msg = String(e.message || e).slice(0, 300);
        db.tx(() => {
          db.run("UPDATE requests SET status='rejected', apply_error=?, decision_note=? WHERE id=?", [msg, 'Approved, but could not be done: ' + msg, r.id]);
          audit(null, 'request.failed', r.id, { number: r.number, error: msg });
        });
        done.push({ ok: false, id: r.id, number: r.number, error: msg });
      }
    });
    return done;
  }
  function cancelRequest(actor, requestId) {
    return db.tx(() => {
      const r = getRequest(requestId);
      if (r.status !== 'pending') fail('This request was already ' + r.status + '.');
      if (r.requested_by !== actor.id && APPROVERS.indexOf(actor.role) < 0) fail('Only the person who asked, or an admin, can cancel it.');
      db.run("UPDATE requests SET status='cancelled', decided_by=?, decided_at=? WHERE id=?", [actor.id, now(), r.id]);
      audit(actor, 'request.cancel', r.id, null);
      return getRequest(r.id);
    });
  }

  function applyAdjustment(actor, r, at) {
    r.lines.forEach(l => {
      if (l.change < 0) {
        allocate(l.code, r.branch_id, -l.change, null, 'adjust').forEach(pt =>
          addMovement({ at, branch_id: r.branch_id, product_code: l.code, batch_id: pt.batch_id, qty: -pt.qty, kind: 'adjust', ref_type: 'request', ref_id: r.id, user_id: actor.id }));
      } else {
        // Found stock is valued at the most recent buying price for this product at this branch.
        const last = db.get('SELECT unit_cost_cents FROM batches WHERE product_code=? AND branch_id=? ORDER BY received_at DESC, created_at DESC LIMIT 1', [l.code, r.branch_id])
          || db.get('SELECT unit_cost_cents FROM batches WHERE product_code=? ORDER BY received_at DESC, created_at DESC LIMIT 1', [l.code]);
        const batch = newBatch({ product_code: l.code, branch_id: r.branch_id, received_at: at, unit_cost_cents: last ? last.unit_cost_cents : 0, source: 'adjustment', source_id: r.id });
        addMovement({ at, branch_id: r.branch_id, product_code: l.code, batch_id: batch, qty: l.change, kind: 'adjust', ref_type: 'request', ref_id: r.id, user_id: actor.id });
      }
    });
    return r.id;
  }

  function applyVoid(actor, r, at) {
    const saleId = r.lines[0].saleId;
    const sale = db.get('SELECT * FROM sales WHERE id=?', [saleId]);
    if (!sale || sale.status === 'voided') fail('This sale is already voided.');
    if (db.get('SELECT 1 AS x FROM returns WHERE sale_id=?', [saleId])) fail('Items on this sale were already returned, so it cannot be voided.');
    if (inClosedShift(sale)) fail('This sale is in a shift that was closed since, so it cannot be voided. Use Return instead.');
    db.all("SELECT * FROM movements WHERE ref_type='sale' AND ref_id=? AND kind='sale'", [saleId]).forEach(m =>
      addMovement({ at, branch_id: m.branch_id, product_code: m.product_code, batch_id: m.batch_id, qty: -m.qty, kind: 'void', ref_type: 'sale', ref_id: saleId, user_id: actor.id }));
    db.run("UPDATE sales SET status='voided', voided_at=?, voided_by=?, void_request_id=? WHERE id=?", [at, actor.id, r.id, saleId]);
    // Points earned on it are taken back and points spent on it are given back.
    db.all('SELECT customer_id, SUM(points) AS p FROM loyalty WHERE sale_id=? GROUP BY customer_id', [saleId]).forEach(x => {
      if (x.p) addPoints({ at, customerId: x.customer_id, kind: 'void', points: -x.p, saleId, userId: actor.id, note: 'Sale voided' });
    });
    // Commission not paid yet falls away with the sale. Paid commission stays and shows on the Commission screen.
    db.run("UPDATE commissions SET status='cancelled', changed_by=?, changed_at=?, reason='Sale voided' WHERE sale_id=? AND status='owed'", [actor.id, at, saleId]);
    return saleId;
  }

  /* ---------- transfers between branches ---------- */
  function sendTransfer(actor, r, at) {
    const id = uuid();
    const number = nextNumber('transfers', devicePrefix() + 'TRF-');
    db.run('INSERT INTO transfers(id, number, request_id, from_branch, to_branch, status, sent_at, sent_by, note) VALUES (?,?,?,?,?,?,?,?,?)',
      [id, number, r.id, r.branch_id, r.to_branch_id, 'in_transit', at, actor.id, r.reason]);
    let n = 0;
    mustBeFree(r.lines.map(l => ({ code: l.code, qty: l.qty })), r.branch_id);
    r.lines.forEach(l => {
      allocate(l.code, r.branch_id, l.qty).forEach(pt => {
        n++;
        addMovement({ at, branch_id: r.branch_id, product_code: l.code, batch_id: pt.batch_id, qty: -pt.qty, kind: 'transfer_out', ref_type: 'transfer', ref_id: id, user_id: actor.id });
        db.run('INSERT INTO transfer_lines(transfer_id, line_no, product_code, source_batch_id, qty_sent) VALUES (?,?,?,?,?)', [id, n, l.code, pt.batch_id, pt.qty]);
      });
    });
    return id;
  }

  function getTransfer(id) {
    const t = db.get(`SELECT t.*, fb.name AS from_name, tb.name AS to_name, su.name AS sent_by_name, ru.name AS received_by_name
      FROM transfers t JOIN branches fb ON fb.id=t.from_branch JOIN branches tb ON tb.id=t.to_branch
      LEFT JOIN users su ON su.id=t.sent_by LEFT JOIN users ru ON ru.id=t.received_by WHERE t.id=?`, [id]);
    if (!t) fail('Unknown transfer.');
    t.lines = db.all(`SELECT tl.*, p.name, p.unit, b.received_at, b.unit_cost_cents FROM transfer_lines tl JOIN products p ON p.code=tl.product_code
      JOIN batches b ON b.id=tl.source_batch_id WHERE transfer_id=? ORDER BY line_no`, [id]);
    return t;
  }
  function listTransfers(filter) {
    const f = filter || {};
    const where = [], args = [];
    if (f.branchId) { where.push('(from_branch=? OR to_branch=?)'); args.push(f.branchId, f.branchId); }
    if (f.status) { where.push('status=?'); args.push(f.status); }
    return db.all('SELECT id FROM transfers' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY sent_at DESC LIMIT 300', args).map(t => getTransfer(t.id));
  }

  /* The receiving branch counts what arrived. lines: [{lineNo, qtyReceived}]. Missing lines count as fully received. */
  function receiveTransfer(actor, input) {
    need(actor, ROLES, 'receive transfers');
    return db.tx(() => {
      const t = getTransfer(input.transferId);
      if (t.status !== 'in_transit') fail('This transfer was already received.');
      mustOwn(t.to_branch);
      const given = {};
      (input.lines || []).forEach(l => { given[l.lineNo] = M.qty(l.qtyReceived); });
      const at = now();
      let short = false;
      t.lines.forEach(l => {
        const got = given[l.line_no] === undefined ? l.qty_sent : given[l.line_no];
        if (got < 0) fail('A received count cannot be negative.');
        if (got > l.qty_sent + EPS) fail('More ' + l.name + ' arrived than was sent. Receive what was sent, then record the extra as a stock count.');
        if (got > EPS) {
          const src = db.get('SELECT * FROM batches WHERE id=?', [l.source_batch_id]);
          const batch = newBatch({ product_code: l.product_code, branch_id: t.to_branch, received_at: src.received_at, unit_cost_cents: src.unit_cost_cents,
            source: 'transfer', source_id: t.id, supplier: src.supplier, origin_batch_id: src.origin_batch_id || src.id, expires_on: src.expires_on });
          addMovement({ at, branch_id: t.to_branch, product_code: l.product_code, batch_id: batch, qty: got, kind: 'transfer_in', ref_type: 'transfer', ref_id: t.id, user_id: actor.id });
        }
        const isShort = got < l.qty_sent - EPS;
        if (isShort) short = true;
        db.run('UPDATE transfer_lines SET qty_received=?, shortfall_status=? WHERE transfer_id=? AND line_no=?', [got, isShort ? 'open' : 'none', t.id, l.line_no]);
      });
      db.run('UPDATE transfers SET status=?, received_at=?, received_by=? WHERE id=?', [short ? 'received_short' : 'received', at, actor.id, t.id]);
      audit(actor, 'transfer.receive', t.id, { number: t.number, short });
      return getTransfer(t.id);
    });
  }

  /* An admin decides what happens to goods that were sent but did not arrive:
   * 'return' puts them back at the sending branch, 'write_off' records them as lost. */
  function resolveShortfall(actor, input) {
    need(actor, APPROVERS, 'resolve missing transfer stock');
    if (['return', 'write_off'].indexOf(input.action) < 0) fail('Choose return or write off.');
    return db.tx(() => {
      const t = getTransfer(input.transferId);
      mustOwn(t.from_branch);
      const l = t.lines.find(x => x.line_no === input.lineNo);
      if (!l || l.shortfall_status !== 'open') fail('Nothing open to resolve on that line.');
      const missing = round3(l.qty_sent - l.qty_received);
      if (input.action === 'return') {
        addMovement({ branch_id: t.from_branch, product_code: l.product_code, batch_id: l.source_batch_id, qty: missing, kind: 'transfer_return', ref_type: 'transfer', ref_id: t.id, user_id: actor.id });
      }
      db.run('UPDATE transfer_lines SET shortfall_status=?, shortfall_decided_by=?, shortfall_decided_at=? WHERE transfer_id=? AND line_no=?',
        [input.action === 'return' ? 'returned' : 'written_off', actor.id, now(), t.id, l.line_no]);
      audit(actor, 'transfer.shortfall.' + input.action, t.id, { line: l.line_no, qty: missing });
      return getTransfer(t.id);
    });
  }

  /* ---------- expenses ----------
   * A paid expense is final: it is never edited or deleted (the database refuses), only cancelled
   * with a reason. Staff can ask for a payment ("lunch for Kamakis 450, till 6670052"); a manager
   * pays it and types how and the M-Pesa code. Cash taken from the shop drawer is counted against
   * that branch's open shift, so the drawer still balances at the Z report. */
  const EXPENSE_METHODS = { till_cash: 'Cash from the shop drawer', cash: 'Cash (not from the drawer)', mpesa: 'M-Pesa', bank: 'Bank', cheque: 'Cheque' };
  function expenseSettings() { return getSettings().expenses; }
  function expensesOn() { if (expenseSettings().on === false) fail('Expenses are switched off. An owner or admin can switch them on in Settings > Expenses.'); }
  function expenseRow(id) { const e = db.get('SELECT * FROM expenses WHERE id=?', [id]); if (!e) fail('Unknown expense.'); return e; }
  /* Same M-Pesa or bank code twice is almost always the same payment typed twice. */
  function refTaken(ref, exceptId) {
    if (!ref) return;
    const d = db.get("SELECT number FROM expenses WHERE upper(ref)=upper(?) AND status='paid' AND id<>?", [ref, exceptId || '']);
    if (d) fail('The code ' + ref + ' is already on expense ' + (d.number || '') + '. The same payment cannot be recorded twice.');
  }
  /* How it was paid. Drawer cash is always "now" at a branch this computer serves, so it lands in the right shift. */
  function paidHow(input, branchId) {
    const method = input.method || 'cash';
    if (!EXPENSE_METHODS[method]) fail('Choose how it was paid.');
    const ref = clean(input.ref, 40).toUpperCase() || null;
    if (method === 'till_cash') {
      if (!branchId) fail('Cash from the drawer needs the branch whose drawer it came from.');
      mustOwn(branchId);
    }
    return { method, ref };
  }
  function expenseText(input) {
    const category = clean(input.category, 60);
    if (!category) fail('Please choose a category.');
    return { category, payee: clean(input.payee, 80) || null, site: clean(input.site, 60) || null, note: clean(input.note, 200) || null };
  }
  function expenseAmount(v) {
    if (v === undefined || v === null || String(v).trim() === '') fail('Type the amount.');
    const amount = M.toCents(v);
    if (amount <= 0) fail('The amount must be more than zero.');
    return amount;
  }
  function expenseBranch(id) { return id ? branchRow(id).id : null; }
  function addExpense(actor, input) {
    need(actor, MANAGERS, 'record expenses');
    expensesOn();
    const x = input || {};
    const amount = expenseAmount(x.amount), t = expenseText(x), branchId = expenseBranch(x.branchId);
    const how = paidHow(x, branchId);
    // An expense typed in later keeps its own day (midday, so it sits inside that day everywhere).
    let at = now();
    if (how.method !== 'till_cash' && x.date) {
      const d = dayOnly(x.date, 'The date'), td = localDay(new Date(at));
      if (d > td) fail('The date cannot be in the future.');
      if (d < td) at = new Date(d + 'T12:00:00').toISOString();
    }
    const job = expenseJob(x);
    return db.tx(() => {
      refTaken(how.ref);
      const id = uuid(), number = nextNumber('expenses', devicePrefix() + 'EXP-');
      db.run(`INSERT INTO expenses(id, number, at, branch_id, category, amount_cents, note, user_id, status, method, ref, payee, site, job_id)
        VALUES (?,?,?,?,?,?,?,?,'paid',?,?,?,?,?)`, [id, number, at, branchId, t.category, amount, t.note, actor.id, how.method, how.ref, t.payee, job ? job.name : t.site, job ? job.id : null]);
      audit(actor, 'expense.add', id, { number, amount, category: t.category, method: how.method, ref: how.ref });
      return id;
    });
  }
  /* Anyone can ask for a payment. Nothing counts until a manager pays it. */
  function askExpense(actor, input) {
    need(actor, ROLES, 'ask for a payment');
    expensesOn();
    const x = input || {};
    const amount = expenseAmount(x.amount), t = expenseText(x), branchId = expenseBranch(x.branchId);
    const job = expenseJob(x);
    return db.tx(() => {
      const id = uuid(), number = nextNumber('expenses', devicePrefix() + 'EXP-'), at = now();
      db.run(`INSERT INTO expenses(id, number, at, branch_id, category, amount_cents, note, user_id, status, payee, site, asked_by, asked_at, job_id)
        VALUES (?,?,?,?,?,?,?,?,'asked',?,?,?,?,?)`, [id, number, at, branchId, t.category, amount, t.note, actor.id, t.payee, job ? job.name : t.site, actor.id, at, job ? job.id : null]);
      audit(actor, 'expense.ask', id, { number, amount, category: t.category });
      return id;
    });
  }
  function payExpense(actor, input) {
    need(actor, MANAGERS, 'pay expenses');
    expensesOn();
    const x = input || {};
    const e = expenseRow(x.id);
    if (e.status !== 'asked') fail('This one is already ' + e.status + '.');
    const amount = x.amount === undefined || x.amount === null || String(x.amount).trim() === '' ? e.amount_cents : expenseAmount(x.amount);
    const branchId = x.branchId === undefined ? e.branch_id : expenseBranch(x.branchId);
    const how = paidHow(x, branchId);
    return db.tx(() => {
      refTaken(how.ref, e.id);
      const at = now();
      db.run("UPDATE expenses SET status='paid', at=?, amount_cents=?, branch_id=?, method=?, ref=?, decided_by=?, decided_at=?, user_id=? WHERE id=?",
        [at, amount, branchId, how.method, how.ref, actor.id, at, actor.id, e.id]);
      audit(actor, 'expense.pay', e.id, { number: e.number, asked: e.amount_cents, paid: amount, method: how.method, ref: how.ref });
      return e.id;
    });
  }
  function declineExpense(actor, input) {
    need(actor, APPROVERS, 'decline a payment');
    const e = expenseRow(input && input.id);
    if (e.status !== 'asked') fail('This one is already ' + e.status + '.');
    return db.tx(() => {
      const at = now();
      db.run("UPDATE expenses SET status='declined', decided_by=?, decided_at=?, reason=? WHERE id=?", [actor.id, at, clean(input.reason, 200) || null, e.id]);
      audit(actor, 'expense.decline', e.id, { number: e.number });
      return e.id;
    });
  }
  /* A wrong expense is cancelled, never deleted. Drawer cash in a shift that is closed stays,
   * because that Z report is final; record the correction as a new expense instead. */
  function cancelExpense(actor, input) {
    need(actor, APPROVERS, 'cancel an expense');
    const e = expenseRow(input && input.id);
    if (e.status !== 'paid') fail('Only a paid expense can be cancelled.');
    const reason = clean(input.reason, 200);
    if (!reason) fail('Say why it is being cancelled.');
    if (e.method === 'till_cash' && db.get('SELECT 1 AS x FROM shifts WHERE branch_id=? AND opened_at<=? AND closed_at IS NOT NULL AND closed_at>?', [e.branch_id, e.at, e.at])) {
      fail('This cash left the drawer in a shift that is already closed, so its Z report is final.');
    }
    return db.tx(() => {
      const at = now();
      db.run("UPDATE expenses SET status='cancelled', decided_by=?, decided_at=?, reason=? WHERE id=?", [actor.id, at, reason, e.id]);
      // Commission this expense paid is owed again (unless its sale was voided meanwhile).
      db.all("SELECT c.id, s.status AS sale_status FROM commissions c JOIN sales s ON s.id=c.sale_id WHERE c.expense_id=? AND c.status='paid'", [e.id]).forEach(c =>
        db.run('UPDATE commissions SET status=?, expense_id=NULL, changed_by=?, changed_at=?, reason=? WHERE id=?',
          [c.sale_status === 'voided' ? 'cancelled' : 'owed', actor.id, at, c.sale_status === 'voided' ? 'Payment cancelled and the sale was voided' : 'Payment ' + (e.number || '') + ' cancelled', c.id]));
      audit(actor, 'expense.cancel', e.id, { number: e.number, amount: e.amount_cents, reason });
      return e.id;
    });
  }
  function expenseWhere(f, alias) {
    const a = alias ? alias + '.' : '';
    const w = [], args = [];
    if (f.status) { w.push(a + 'status=?'); args.push(f.status); }
    if (f.branchId) { w.push(a + 'branch_id=?'); args.push(f.branchId); }
    if (f.from) { w.push(a + 'at>=?'); args.push(f.from); }
    if (f.to) { w.push(a + 'at<?'); args.push(f.to); }
    if (f.category) { w.push(a + 'category=?'); args.push(f.category); }
    return { sql: w.length ? ' WHERE ' + w.join(' AND ') : '', args };
  }
  /* Managers see everything; anyone else sees only what they asked for themselves. */
  function listExpenses(actor, filter) {
    const f = Object.assign({}, filter || {});
    const w = expenseWhere(f, 'e');
    if (MANAGERS.indexOf(actor.role) < 0) { w.sql += (w.sql ? ' AND ' : ' WHERE ') + 'e.asked_by=?'; w.args.push(actor.id); }
    const lim = Math.min(Math.max(parseInt(f.limit, 10) || 500, 1), 5000);
    return db.all(`SELECT e.*, b.name AS branch, u.name AS recorded_by, q.name AS asked_by_name, d.name AS decided_by_name
      FROM expenses e LEFT JOIN branches b ON b.id=e.branch_id LEFT JOIN users u ON u.id=e.user_id
      LEFT JOIN users q ON q.id=e.asked_by LEFT JOIN users d ON d.id=e.decided_by` + w.sql + ' ORDER BY e.at DESC, e.number DESC LIMIT ' + lim, w.args);
  }
  /* Totals of paid expenses for a period: by category, branch, how paid, and site. */
  function expenseSummary(actor, filter) {
    need(actor, MANAGERS, 'see expense totals');
    const f = Object.assign({}, filter || {}, { status: 'paid' });
    const w = expenseWhere(f, 'e');
    const group = col => db.all('SELECT ' + col + ' AS k, COUNT(*) AS n, SUM(e.amount_cents) AS cents FROM expenses e LEFT JOIN branches b ON b.id=e.branch_id' + w.sql + ' GROUP BY ' + col + ' ORDER BY cents DESC', w.args);
    const t = db.get('SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS cents FROM expenses e' + w.sql, w.args);
    const aw = expenseWhere(Object.assign({}, filter || {}, { status: 'asked', from: null, to: null }), 'e');
    const asked = db.get('SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS cents FROM expenses e' + aw.sql, aw.args);
    return { count: t.n, totalCents: t.cents, byCategory: group('e.category'), byBranch: group('b.name'), byMethod: group('e.method'), bySite: group('e.site'), asked };
  }
  function expensesWaiting() { return db.get("SELECT COUNT(*) AS n FROM expenses WHERE status='asked'").n; }
  /* Drawer cash paid out at a branch between two moments (for the shift's expected cash). */
  function drawerPayouts(branchId, from, to) {
    return db.get("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS c FROM expenses WHERE branch_id=? AND status='paid' AND method='till_cash' AND at>=? AND at<?", [branchId, from, to]);
  }


  /* ---------- commission: agents, fundis and staff who bring in a sale ----------
   * An agent is anyone who earns commission: a fundi who brings a customer, a sales rep, or a member of staff.
   * Commission is written against one sale: typed in, or worked out from the agent's rate (% of the sale
   * before VAT). It is owed until a manager pays it; paying makes one expense (category Commission) with the
   * M-Pesa code, so the profit report counts it once, on the day it is paid. Nothing is deleted. */
  function agentRow(id) { const a = db.get('SELECT * FROM agents WHERE id=?', [id]); if (!a) fail('Unknown agent.'); return a; }
  function publicAgent(a) {
    const owed = db.get("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS c FROM commissions WHERE agent_id=? AND status='owed'", [a.id]);
    const u = a.user_id ? userById(a.user_id) : null;
    return { id: a.id, name: a.name, phone: a.phone || '', rate: a.rate, note: a.note || '', active: !!a.active, userId: a.user_id || '', userName: u ? u.name : '', owedCents: owed.c, owedCount: owed.n };
  }
  function listAgents(filter) {
    const f = filter || {};
    return db.all('SELECT * FROM agents' + (f.includeInactive ? '' : ' WHERE active=1') + ' ORDER BY name').map(publicAgent);
  }
  function agentRate(v) {
    if (v === undefined || v === null || String(v).trim() === '') return 0;
    const r = Number(String(v).replace('%', '').trim());
    if (!(r >= 0 && r <= 100)) fail('The rate is a percentage from 0 to 100.');
    return Math.round(r * 1000) / 1000;
  }
  function insertAgent(actor, name, phone) {
    const n = clean(name, 80);
    if (!n) fail('Type the agent\'s name.');
    if (db.get('SELECT 1 AS x FROM agents WHERE name=?', [n])) fail('There is already an agent called ' + n + '.');
    const id = uuid();
    db.run('INSERT INTO agents(id, name, phone, rate, active, created_at) VALUES (?,?,?,0,1,?)', [id, n, clean(phone, 30) || null, now()]);
    audit(actor, 'agent.add', id, { name: n });
    return id;
  }
  function saveAgent(actor, input) {
    need(actor, MANAGERS, 'manage agents');
    const x = input || {};
    const name = clean(x.name, 80);
    if (!name) fail('Type the agent\'s name.');
    const rate = agentRate(x.rate), userId = x.userId ? (userById(x.userId) || fail('Unknown staff member.')).id : null;
    return db.tx(() => {
      const clash = db.get('SELECT id FROM agents WHERE name=?', [name]);
      if (clash && clash.id !== x.id) fail('There is already an agent called ' + name + '.');
      if (x.id) {
        const old = agentRow(x.id);
        db.run('UPDATE agents SET name=?, phone=?, rate=?, note=?, user_id=?, active=? WHERE id=?', [name, clean(x.phone, 30) || null, rate, clean(x.note, 200) || null, userId, x.active === false ? 0 : 1, old.id]);
        audit(actor, 'agent.update', old.id, { name, rate });
        return publicAgent(agentRow(old.id));
      }
      const id = insertAgent(actor, name, x.phone);
      db.run('UPDATE agents SET rate=?, note=?, user_id=? WHERE id=?', [rate, clean(x.note, 200) || null, userId, id]);
      return publicAgent(agentRow(id));
    });
  }
  /* What commission on a sale can still be at most: the sale total, less refunds, less commission already on it. */
  function commissionRoom(sale, exceptId) {
    const refunds = db.get('SELECT COALESCE(SUM(refund_cents),0) AS c FROM returns WHERE sale_id=?', [sale.id]).c;
    const taken = db.get("SELECT COALESCE(SUM(amount_cents),0) AS c FROM commissions WHERE sale_id=? AND status<>'cancelled' AND id<>?", [sale.id, exceptId || '']).c;
    return sale.total_cents - refunds - taken;
  }
  /* Commission worked out from a rate: % of the sale before VAT (after discounts, less refunds before VAT). */
  function commissionFromRate(sale, rate) {
    const vat = db.get('SELECT COALESCE(SUM(vat_cents),0) AS c FROM sale_lines WHERE sale_id=?', [sale.id]).c;
    const r = db.get('SELECT COALESCE(SUM(refund_cents - vat_cents),0) AS c FROM returns WHERE sale_id=?', [sale.id]).c;
    return M.half((sale.total_cents - vat - r) * rate / 100);
  }
  /* Inside a transaction. Cashiers may add commission only to their own sales of today; managers to any sale. */
  function addCommissionRow(actor, x) {
    const sale = db.get('SELECT * FROM sales WHERE id=? OR number=?', [x.saleId, x.saleId]);
    if (!sale) fail('Unknown sale.');
    if (sale.status !== 'complete') fail('Sale ' + sale.number + ' was voided, so it earns no commission.');
    if (MANAGERS.indexOf(actor.role) < 0 && (sale.user_id !== actor.id || localDay(new Date(sale.at)) !== localDay(new Date(now())))) fail('Only a manager can add commission to an earlier sale or someone else\'s sale.');
    let agentId = x.agentId;
    if (agentId) { const a = agentRow(agentId); if (!a.active) fail(a.name + ' is switched off.'); }
    else {
      const ex = db.get('SELECT id, active FROM agents WHERE name=?', [clean(x.agentName, 80)]);
      if (ex && !ex.active) fail(clean(x.agentName, 80) + ' is switched off.');
      agentId = ex ? ex.id : insertAgent(actor, x.agentName, x.phone);
    }
    const a = agentRow(agentId);
    const typed = !(x.amount === undefined || x.amount === null || String(x.amount).trim() === '');
    if (!typed && !(a.rate > 0)) fail('Type the commission amount for ' + a.name + '.');
    const amount = typed ? M.toCents(x.amount) : commissionFromRate(sale, a.rate);
    if (amount <= 0) fail('The commission must be more than zero.');
    const room = commissionRoom(sale);
    if (amount > room) fail('Commission of ' + M.format(amount) + ' is more than ' + (room === sale.total_cents ? 'the sale total of ' : 'what is left on the sale, ') + M.format(Math.max(room, 0)) + '. Check the amount.');
    const id = uuid(), number = nextNumber('commissions', devicePrefix() + 'COM-');
    db.run("INSERT INTO commissions(id, number, at, sale_id, agent_id, amount_cents, note, user_id, status) VALUES (?,?,?,?,?,?,?,?,'owed')",
      [id, number, now(), sale.id, a.id, amount, clean(x.note, 200) || (typed ? null : a.rate + '% of the sale before VAT'), actor.id]);
    audit(actor, 'commission.add', id, { number, sale: sale.number, agent: a.name, amount });
    return id;
  }
  function addCommission(actor, input) {
    need(actor, ROLES, 'add commission');
    return db.tx(() => getCommission(addCommissionRow(actor, input || {})));
  }
  function commissionSelect() {
    return `SELECT c.*, a.name AS agent, a.phone AS agent_phone, s.number AS sale_number, s.at AS sale_at, s.status AS sale_status, s.total_cents AS sale_total_cents, s.customer,
      s.branch_id, br.name AS branch, u.name AS added_by, e.number AS expense_number, e.method AS paid_method, e.ref AS paid_ref, e.at AS paid_at,
      (SELECT COUNT(*) FROM returns r WHERE r.sale_id=c.sale_id) AS returns
      FROM commissions c JOIN agents a ON a.id=c.agent_id JOIN sales s ON s.id=c.sale_id JOIN branches br ON br.id=s.branch_id
      LEFT JOIN users u ON u.id=c.user_id LEFT JOIN expenses e ON e.id=c.expense_id`;
  }
  function getCommission(id) { const c = db.get(commissionSelect() + ' WHERE c.id=?', [id]); if (!c) fail('Unknown commission.'); return c; }
  function listCommissions(actor, filter) {
    const f = filter || {};
    const w = [], a = [];
    if (MANAGERS.indexOf(actor.role) < 0) { w.push('c.user_id=?'); a.push(actor.id); }
    if (f.agentId) { w.push('c.agent_id=?'); a.push(f.agentId); }
    if (f.saleId) { w.push('c.sale_id=?'); a.push(f.saleId); }
    if (f.status) { w.push('c.status=?'); a.push(f.status); }
    if (f.branchId) { w.push('s.branch_id=?'); a.push(f.branchId); }
    if (f.from) { w.push('s.at>=?'); a.push(f.from); }
    if (f.to) { w.push('s.at<?'); a.push(f.to); }
    const lim = Math.min(Math.max(parseInt(f.limit, 10) || 500, 1), 5000);
    return db.all(commissionSelect() + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY s.at DESC, c.number DESC LIMIT ' + lim, a);
  }
  /* A manager can correct commission that is still owed, with a reason. */
  function changeCommission(actor, input) {
    need(actor, MANAGERS, 'change commission');
    const x = input || {};
    const reason = clean(x.reason, 200);
    if (!reason) fail('Say why it is changing.');
    return db.tx(() => {
      const c = db.get('SELECT * FROM commissions WHERE id=?', [x.id]);
      if (!c) fail('Unknown commission.');
      if (c.status !== 'owed') fail('This commission is already ' + c.status + '.');
      const at = now();
      if (x.cancel) {
        db.run("UPDATE commissions SET status='cancelled', changed_by=?, changed_at=?, reason=? WHERE id=?", [actor.id, at, reason, c.id]);
        audit(actor, 'commission.cancel', c.id, { number: c.number, amount: c.amount_cents, reason });
      } else {
        const amount = M.toCents(x.amount);
        if (amount <= 0) fail('The commission must be more than zero.');
        const room = commissionRoom(db.get('SELECT * FROM sales WHERE id=?', [c.sale_id]), c.id);
        if (amount > room) fail('Commission of ' + M.format(amount) + ' is more than what is left on the sale, ' + M.format(Math.max(room, 0)) + '.');
        db.run('UPDATE commissions SET amount_cents=?, changed_by=?, changed_at=?, reason=? WHERE id=?', [amount, actor.id, at, reason, c.id]);
        audit(actor, 'commission.change', c.id, { number: c.number, from: c.amount_cents, to: amount, reason });
      }
      return getCommission(c.id);
    });
  }
  /* Pays chosen owed commission of one agent as one expense, with the M-Pesa or bank code. */
  function payCommission(actor, input) {
    need(actor, MANAGERS, 'pay commission');
    const x = input || {};
    const a = agentRow(x.agentId);
    const ids = Array.isArray(x.ids) ? x.ids.filter((v, i, l) => v && l.indexOf(v) === i) : [];
    if (!ids.length) fail('Tick the commission to pay.');
    const branchId = expenseBranch(x.branchId);
    const how = paidHow(x, branchId);
    return db.tx(() => {
      const rows = ids.map(id => {
        const c = db.get('SELECT c.*, s.number AS sale_number, s.status AS sale_status FROM commissions c JOIN sales s ON s.id=c.sale_id WHERE c.id=?', [id]);
        if (!c || c.agent_id !== a.id) fail('That commission is not ' + a.name + '\'s.');
        if (c.status !== 'owed') fail('Commission ' + c.number + ' is already ' + c.status + '.');
        if (c.sale_status !== 'complete') fail('Sale ' + c.sale_number + ' was voided.');
        return c;
      });
      const total = rows.reduce((t, c) => t + c.amount_cents, 0);
      if (x.expectCents !== undefined && Number(x.expectCents) !== total) fail('The amount changed while you were paying. Open it again.');
      refTaken(how.ref);
      const id = uuid(), number = nextNumber('expenses', devicePrefix() + 'EXP-'), at = now();
      const sales = rows.map(c => c.sale_number);
      const note = ('Commission on ' + sales.join(', ')).slice(0, 200);
      db.run(`INSERT INTO expenses(id, number, at, branch_id, category, amount_cents, note, user_id, status, method, ref, payee, decided_by, decided_at)
        VALUES (?,?,?,?,?,?,?,?,'paid',?,?,?,?,?)`, [id, number, at, branchId, 'Commission', total, note, actor.id, how.method, how.ref, (a.name + (a.phone ? ' ' + a.phone : '')).slice(0, 80), actor.id, at]);
      rows.forEach(c => db.run("UPDATE commissions SET status='paid', expense_id=?, changed_by=?, changed_at=? WHERE id=?", [id, actor.id, at, c.id]));
      audit(actor, 'commission.pay', id, { number, agent: a.name, amount: total, commissions: rows.map(c => c.number), method: how.method, ref: how.ref });
      return { expenseId: id, expenseNumber: number, totalCents: total, count: rows.length };
    });
  }
  /* For a period (by sale date): each agent's sales, commission earned, paid and still owed (all time),
   * and each member of staff's own selling (sales less returns, and profit for managers). */
  function commissionReport(actor, filter) {
    need(actor, MANAGERS, 'see commission');
    const f = filter || {};
    const sw = [], sa = [];
    if (f.branchId) { sw.push('s.branch_id=?'); sa.push(f.branchId); }
    if (f.from) { sw.push('s.at>=?'); sa.push(f.from); }
    if (f.to) { sw.push('s.at<?'); sa.push(f.to); }
    const W = sw.length ? ' AND ' + sw.join(' AND ') : '';
    const agents = db.all(`SELECT a.id, a.name, a.phone, a.rate, a.active,
        COUNT(DISTINCT CASE WHEN c.status<>'cancelled' THEN c.sale_id END) AS sales,
        (SELECT COALESCE(SUM(x.total_cents),0) FROM sales x WHERE x.id IN (SELECT c2.sale_id FROM commissions c2 JOIN sales s ON s.id=c2.sale_id WHERE c2.agent_id=a.id AND c2.status<>'cancelled'${W})) AS sales_cents,
        COALESCE(SUM(CASE WHEN c.status<>'cancelled' THEN c.amount_cents END),0) AS earned_cents,
        COALESCE(SUM(CASE WHEN c.status='paid' THEN c.amount_cents END),0) AS paid_cents,
        COALESCE(SUM(CASE WHEN c.status='owed' THEN c.amount_cents END),0) AS owed_cents
      FROM agents a JOIN commissions c ON c.agent_id=a.id JOIN sales s ON s.id=c.sale_id WHERE 1=1` + W + ' GROUP BY a.id ORDER BY earned_cents DESC', sa.concat(sa));
    const owedAll = db.get("SELECT COUNT(*) AS n, COALESCE(SUM(c.amount_cents),0) AS c FROM commissions c JOIN sales s ON s.id=c.sale_id WHERE c.status='owed'" + (f.branchId ? ' AND s.branch_id=?' : ''), f.branchId ? [f.branchId] : []);
    // Commission paid on a sale that was voided afterwards: money to recover from the agent.
    const paidOnVoided = db.all(commissionSelect() + " WHERE c.status='paid' AND s.status='voided'" + (f.branchId ? ' AND s.branch_id=?' : ''), f.branchId ? [f.branchId] : []);
    const rw = [], ra = [];
    if (f.branchId) { rw.push('r.branch_id=?'); ra.push(f.branchId); }
    if (f.from) { rw.push('r.at>=?'); ra.push(f.from); }
    if (f.to) { rw.push('r.at<?'); ra.push(f.to); }
    const showProfit = APPROVERS.indexOf(actor.role) >= 0 || actor.role === 'accountant';
    const staff = {};
    db.all(`SELECT s.user_id, u.name, COUNT(DISTINCT s.id) AS sales, COALESCE(SUM(l.total_cents),0) AS total, COALESCE(SUM(l.vat_cents),0) AS vat, COALESCE(SUM(l.cost_cents),0) AS cost
      FROM sales s JOIN sale_lines l ON l.sale_id=s.id LEFT JOIN users u ON u.id=s.user_id WHERE s.status='complete'` + W + ' GROUP BY s.user_id', sa)
      .forEach(r => { staff[r.user_id || ''] = { userId: r.user_id, name: r.name || 'Unknown', sales: r.sales, totalCents: r.total, netCents: r.total - r.vat, costCents: r.cost, returnsCents: 0 }; });
    // Returns count against whoever made the sale, on the day of the return (as in the profit report).
    db.all('SELECT s.user_id, u.name, COALESCE(SUM(r.refund_cents),0) AS refund, COALESCE(SUM(r.vat_cents),0) AS vat, COALESCE(SUM(r.cost_cents),0) AS cost FROM returns r JOIN sales s ON s.id=r.sale_id LEFT JOIN users u ON u.id=s.user_id' +
      (rw.length ? ' WHERE ' + rw.join(' AND ') : '') + ' GROUP BY s.user_id', ra).forEach(r => {
      const k = r.user_id || '';
      const x = staff[k] = staff[k] || { userId: r.user_id, name: r.name || 'Unknown', sales: 0, totalCents: 0, netCents: 0, costCents: 0, returnsCents: 0 };
      x.returnsCents += r.refund; x.totalCents -= r.refund; x.netCents -= r.refund - r.vat; x.costCents -= r.cost;
    });
    const staffRows = Object.keys(staff).map(k => staff[k]).map(x => ({ userId: x.userId, name: x.name, sales: x.sales, totalCents: x.totalCents, returnsCents: x.returnsCents, netCents: x.netCents,
      profitCents: showProfit ? x.netCents - x.costCents : null })).sort((a, b) => b.totalCents - a.totalCents);
    return {
      agents: agents.map(r => ({ id: r.id, name: r.name, phone: r.phone || '', rate: r.rate, active: !!r.active, sales: r.sales, salesCents: r.sales_cents, earnedCents: r.earned_cents, paidCents: r.paid_cents, owedCents: r.owed_cents })),
      totals: { earnedCents: agents.reduce((t, r) => t + r.earned_cents, 0), paidCents: agents.reduce((t, r) => t + r.paid_cents, 0), owedCents: agents.reduce((t, r) => t + r.owed_cents, 0) },
      owedAll: { count: owedAll.n, cents: owedAll.c }, paidOnVoided, staff: staffRows
    };
  }

  /* ---------- reports ---------- */
  /* Stock value at buying price, batch by batch. */
  /* Stock that has expired or expires within `days` days, by batch, soonest first. */
  function expiryReport(filter) {
    const days = Math.max(0, Math.min(3650, parseInt(filter && filter.days, 10) || 90));
    const until = new Date(Date.parse(today() + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
    const t = today();
    return db.all(`SELECT b.id, b.product_code AS code, p.name, p.unit, b.branch_id, br.name AS branch, b.expires_on, b.supplier, b.unit_cost_cents,
        ROUND(SUM(m.qty),3) AS qty FROM batches b JOIN movements m ON m.batch_id=b.id JOIN products p ON p.code=b.product_code JOIN branches br ON br.id=b.branch_id
      WHERE b.expires_on IS NOT NULL AND b.expires_on <= ? GROUP BY b.id HAVING SUM(m.qty) > ${EPS} ORDER BY b.expires_on, p.name`, [until])
      .map(r => Object.assign(r, { expired: r.expires_on < t, value_cents: Math.round(r.qty * r.unit_cost_cents) }));
  }

  /* What the company website shows: prices and whether each product is in stock. No quantities or costs. */
  function websiteFeed() {
    const s = getSettings();
    const where = s.website.branchId ? ' AND m.branch_id=?' : '';
    const stock = {};
    db.all('SELECT m.product_code AS code, ROUND(SUM(m.qty),3) AS q FROM movements m WHERE 1=1' + where + ' GROUP BY m.product_code', s.website.branchId ? [s.website.branchId] : [])
      .forEach(r => { stock[r.code] = r.q; });
    return {
      company: s.company.name, currency: s.currency, updatedAt: now(),
      products: db.all('SELECT code, name, variant, category, unit, price_cents FROM products WHERE active=1 AND price_cents>0 ORDER BY category, name')
        .map(p => ({ code: p.code, name: p.name, variant: p.variant || '', category: p.category || '', unit: p.unit, price: p.price_cents / 100, inStock: (stock[p.code] || 0) > EPS }))
    };
  }

  function stockValuation() {
    return db.all(`SELECT b.product_code AS code, p.name, b.branch_id, br.name AS branch, ROUND(SUM(m.qty),3) AS qty,
        SUM(m.qty * b.unit_cost_cents) AS value_cents
      FROM movements m JOIN batches b ON b.id=m.batch_id JOIN products p ON p.code=b.product_code JOIN branches br ON br.id=b.branch_id
      GROUP BY b.product_code, b.branch_id HAVING SUM(m.qty) > ${EPS} ORDER BY p.name, br.name`).map(r => Object.assign(r, { value_cents: Math.round(r.value_cents) }));
  }
  function inTransit() {
    return db.all(`SELECT t.number, t.sent_at, fb.name AS from_name, tb.name AS to_name, tl.product_code, p.name, tl.qty_sent, b.unit_cost_cents
      FROM transfer_lines tl JOIN transfers t ON t.id=tl.transfer_id JOIN products p ON p.code=tl.product_code JOIN batches b ON b.id=tl.source_batch_id
      JOIN branches fb ON fb.id=t.from_branch JOIN branches tb ON tb.id=t.to_branch WHERE t.status='in_transit' ORDER BY t.sent_at`);
  }
  /* Profit for a period. Cost of goods comes from the real batch prices of what was sold. */
  function profitAndLoss(filter) {
    const f = filter || {};
    const where = ["s.status='complete'"], args = [];
    if (f.branchId) { where.push('s.branch_id=?'); args.push(f.branchId); }
    if (f.from) { where.push('s.at>=?'); args.push(f.from); }
    if (f.to) { where.push('s.at<?'); args.push(f.to); }
    const t = db.get(`SELECT COUNT(DISTINCT s.id) AS sales, COALESCE(SUM(l.total_cents),0) AS revenue, COALESCE(SUM(l.vat_cents),0) AS vat,
        COALESCE(SUM(l.cost_cents),0) AS cost, COALESCE(SUM(l.discount_cents),0) AS discounts
      FROM sales s JOIN sale_lines l ON l.sale_id=s.id WHERE ` + where.join(' AND '), args);
    const ew = [], ea = [];
    if (f.branchId) { ew.push('branch_id=?'); ea.push(f.branchId); }
    if (f.from) { ew.push('at>=?'); ea.push(f.from); }
    if (f.to) { ew.push('at<?'); ea.push(f.to); }
    ew.push("status='paid'");
    const expenses = db.get('SELECT COALESCE(SUM(amount_cents),0) AS e FROM expenses WHERE ' + ew.join(' AND '), ea).e;
    const rw = [], ra = [];
    if (f.branchId) { rw.push('branch_id=?'); ra.push(f.branchId); }
    if (f.from) { rw.push('at>=?'); ra.push(f.from); }
    if (f.to) { rw.push('at<?'); ra.push(f.to); }
    const ret = db.get('SELECT COUNT(*) AS n, COALESCE(SUM(refund_cents),0) AS refund, COALESCE(SUM(vat_cents),0) AS vat, COALESCE(SUM(cost_cents),0) AS cost FROM returns' + (rw.length ? ' WHERE ' + rw.join(' AND ') : ''), ra);
    // Returns are counted on the day of the return, like a negative sale.
    const revenue = t.revenue - ret.refund, vat = t.vat - ret.vat, cost = t.cost - ret.cost;
    const netSales = revenue - vat;
    const gross = netSales - cost;
    // Stock counts: what was missing (lost) and what turned up (found), at the buying price of the batches.
    let lost = 0, found = 0;
    const mw = ["m.kind='adjust'"], ma = [];
    if (f.branchId) { mw.push('m.branch_id=?'); ma.push(f.branchId); }
    if (f.from) { mw.push('m.at>=?'); ma.push(f.from); }
    if (f.to) { mw.push('m.at<?'); ma.push(f.to); }
    db.all('SELECT m.qty, b.unit_cost_cents FROM movements m JOIN batches b ON b.id=m.batch_id WHERE ' + mw.join(' AND '), ma).forEach(m => {
      const v = M.lineCents(m.unit_cost_cents, Math.abs(m.qty));
      if (m.qty < 0) lost += v; else found += v;
    });
    // Goods sent between branches that never arrived and were written off.
    const ww = ["tl.shortfall_status='written_off'"], wa = [];
    if (f.branchId) { ww.push('t.from_branch=?'); wa.push(f.branchId); }
    if (f.from) { ww.push('tl.shortfall_decided_at>=?'); wa.push(f.from); }
    if (f.to) { ww.push('tl.shortfall_decided_at<?'); wa.push(f.to); }
    db.all('SELECT tl.qty_sent, tl.qty_received, b.unit_cost_cents FROM transfer_lines tl JOIN transfers t ON t.id=tl.transfer_id JOIN batches b ON b.id=tl.source_batch_id WHERE ' + ww.join(' AND '), wa)
      .forEach(l => { lost += M.lineCents(l.unit_cost_cents, round3(l.qty_sent - l.qty_received)); });
    // Materials used on PGF's own jobs: sent less brought back, at buying price, on the day each moved.
    const jw = [], ja = [];
    if (f.branchId) { jw.push('jm.branch_id=?'); ja.push(f.branchId); }
    if (f.from) { jw.push('jm.at>=?'); ja.push(f.from); }
    if (f.to) { jw.push('jm.at<?'); ja.push(f.to); }
    const jobMaterials = db.get("SELECT COALESCE(SUM(CASE WHEN jm.kind='out' THEN jl.cost_cents ELSE -jl.cost_cents END),0) AS c FROM job_lines jl JOIN job_moves jm ON jm.id=jl.move_id" + (jw.length ? ' WHERE ' + jw.join(' AND ') : ''), ja).c;
    return { sales: t.sales, revenueCents: revenue, vatCents: vat, netSalesCents: netSales, costCents: cost, grossProfitCents: gross,
      discountCents: t.discounts, expensesCents: expenses, stockLostCents: lost, stockFoundCents: found, jobMaterialsCents: jobMaterials,
      netProfitCents: gross - expenses - lost + found - jobMaterials, returns: ret.n, returnsCents: ret.refund };
  }

  /* ---------- job sites: PGF's own work ----------
   * A job (a gate fitted at Mwihoko) takes stock from one branch. What is sent leaves the shelf at the buying
   * price of its batches, oldest first like a sale. Leftovers brought back go into the very batches the job
   * took them from, newest first, so the cost taken off the job is exactly the value back on the shelf.
   * What stays at the job is its materials cost; expenses that name the job (labour, food, fare) are added. */
  function jobRow(id) { const j = db.get('SELECT * FROM jobs WHERE id=? OR number=?', [id, id]); if (!j) fail('Unknown job.'); return j; }
  function openJob(actor, input) {
    need(actor, MANAGERS, 'open a job');
    const x = input || {};
    const name = clean(x.name, 80);
    if (!name) fail('Give the job a name, for example "Mwihoko gate".');
    const b = branchRow(x.branchId);
    if (db.get("SELECT 1 AS x FROM jobs WHERE status='open' AND name=? COLLATE NOCASE", [name])) fail('An open job is already called "' + name + '".');
    return db.tx(() => {
      const id = uuid(), number = nextNumber('jobs', devicePrefix() + 'JOB-');
      db.run('INSERT INTO jobs(id, number, name, branch_id, status, note, opened_by, opened_at) VALUES (?,?,?,?,?,?,?,?)', [id, number, name, b.id, 'open', clean(x.note, 200) || null, actor.id, now()]);
      audit(actor, 'job.open', id, { number, name, branch: b.name });
      return { id, number };
    });
  }
  function jobLines(input, label) {
    const lines = (input || []).filter(l => l && String(l.code || '').trim() && String(l.qty == null ? '' : l.qty).trim() !== '');
    if (!lines.length) fail('Add at least one product ' + label + '.');
    const seen = {};
    return lines.map(l => {
      const p = productRow(String(l.code).trim());
      const qty = positiveQty(l.qty, 'Quantity of ' + p.name);
      if (seen[p.code]) fail(p.name + ' is on the list twice.');
      seen[p.code] = true;
      return { p, qty };
    });
  }
  function sendToJob(actor, input) {
    need(actor, MANAGERS, 'send stock to a job');
    const x = input || {}, j = jobRow(x.jobId);
    if (j.status !== 'open') fail('This job is closed.');
    mustOwn(j.branch_id);
    const lines = jobLines(x.lines, 'to send');
    return db.tx(() => {
      const id = uuid(), number = nextNumber('job_moves', devicePrefix() + 'JS-'), at = now();
      db.run('INSERT INTO job_moves(id, number, job_id, at, kind, branch_id, user_id, note) VALUES (?,?,?,?,?,?,?,?)', [id, number, j.id, at, 'out', j.branch_id, actor.id, clean(x.note, 200) || null]);
      let total = 0;
      mustBeFree(lines.map(l => ({ code: l.p.code, qty: l.qty })), j.branch_id);
      lines.forEach((l, i) => {
        const parts = allocate(l.p.code, j.branch_id, l.qty, null, 'job');
        let cost = 0;
        parts.forEach(pt => {
          addMovement({ at, branch_id: j.branch_id, product_code: l.p.code, batch_id: pt.batch_id, qty: -pt.qty, kind: 'job_out', ref_type: 'job', ref_id: id, user_id: actor.id });
          cost += M.lineCents(pt.unit_cost_cents, pt.qty);
        });
        db.run('INSERT INTO job_lines(move_id, line_no, product_code, qty, cost_cents) VALUES (?,?,?,?,?)', [id, i + 1, l.p.code, round3(l.qty), cost]);
        total += cost;
      });
      audit(actor, 'job.send', j.id, { number, job: j.number, lines: lines.map(l => ({ code: l.p.code, qty: l.qty })), costCents: total });
      return { id, number, costCents: total };
    });
  }
  /* What of each product is still at the job, per batch, newest sent first. */
  function jobOut(jobId, code) {
    return db.all(`SELECT m.batch_id, b.unit_cost_cents, ROUND(-SUM(m.qty),3) AS out, MAX(m.seq) AS last FROM movements m
      JOIN job_moves jm ON jm.id=m.ref_id JOIN batches b ON b.id=m.batch_id
      WHERE m.ref_type='job' AND jm.job_id=? AND m.product_code=? GROUP BY m.batch_id HAVING -SUM(m.qty) > ${EPS} ORDER BY last DESC`, [jobId, code]);
  }
  function bringBackFromJob(actor, input) {
    need(actor, MANAGERS, 'bring stock back from a job');
    const x = input || {}, j = jobRow(x.jobId);
    if (j.status !== 'open') fail('This job is closed.');
    mustOwn(j.branch_id);
    const lines = jobLines(x.lines, 'to bring back');
    return db.tx(() => {
      const id = uuid(), number = nextNumber('job_moves', devicePrefix() + 'JB-'), at = now();
      db.run('INSERT INTO job_moves(id, number, job_id, at, kind, branch_id, user_id, note) VALUES (?,?,?,?,?,?,?,?)', [id, number, j.id, at, 'back', j.branch_id, actor.id, clean(x.note, 200) || null]);
      let total = 0;
      lines.forEach((l, i) => {
        const out = jobOut(j.id, l.p.code);
        const atJob = round3(out.reduce((a, b) => a + b.out, 0));
        if (l.qty > atJob + EPS) fail('Only ' + atJob + ' ' + l.p.unit + ' of ' + l.p.name + ' went to this job and has not come back.');
        let left = l.qty, cost = 0;
        for (const b of out) {
          if (left <= EPS) break;
          const q = round3(Math.min(left, b.out));
          addMovement({ at, branch_id: j.branch_id, product_code: l.p.code, batch_id: b.batch_id, qty: q, kind: 'job_back', ref_type: 'job', ref_id: id, user_id: actor.id });
          cost += M.lineCents(b.unit_cost_cents, q);
          left = round3(left - q);
        }
        db.run('INSERT INTO job_lines(move_id, line_no, product_code, qty, cost_cents) VALUES (?,?,?,?,?)', [id, i + 1, l.p.code, round3(l.qty), cost]);
        total += cost;
      });
      audit(actor, 'job.back', j.id, { number, job: j.number, lines: lines.map(l => ({ code: l.p.code, qty: l.qty })), costCents: total });
      return { id, number, costCents: total };
    });
  }
  function closeJob(actor, input) {
    need(actor, MANAGERS, 'close a job');
    const j = jobRow((input || {}).jobId);
    if (j.status !== 'open') fail('This job is already closed.');
    return db.tx(() => {
      db.run("UPDATE jobs SET status='closed', closed_by=?, closed_at=? WHERE id=?", [actor.id, now(), j.id]);
      audit(actor, 'job.close', j.id, { number: j.number });
      return true;
    });
  }
  function jobTotals(jobId) {
    const m = db.get(`SELECT COALESCE(SUM(CASE WHEN jm.kind='out' THEN jl.cost_cents ELSE -jl.cost_cents END),0) AS c FROM job_lines jl JOIN job_moves jm ON jm.id=jl.move_id WHERE jm.job_id=?`, [jobId]).c;
    const e = db.get("SELECT COALESCE(SUM(amount_cents),0) AS c FROM expenses WHERE job_id=? AND status='paid'", [jobId]).c;
    return { materialsCents: m, expensesCents: e, totalCents: m + e };
  }
  function listJobs(actor, filter) {
    need(actor, MANAGERS, 'see jobs');
    const f = filter || {};
    const rows = db.all('SELECT j.*, br.name AS branch FROM jobs j JOIN branches br ON br.id=j.branch_id' + (f.status ? ' WHERE j.status=?' : '') + " ORDER BY CASE j.status WHEN 'open' THEN 0 ELSE 1 END, j.opened_at DESC", f.status ? [f.status] : []);
    return rows.map(j => Object.assign({ id: j.id, number: j.number, name: j.name, branchId: j.branch_id, branch: j.branch, status: j.status, note: j.note, openedAt: j.opened_at, closedAt: j.closed_at }, jobTotals(j.id)));
  }
  function getJob(actor, id) {
    need(actor, MANAGERS, 'see jobs');
    const j = jobRow(id);
    const br = db.get('SELECT name FROM branches WHERE id=?', [j.branch_id]);
    const per = {};
    db.all(`SELECT jm.kind, jl.product_code, jl.qty, jl.cost_cents, p.name, p.unit FROM job_lines jl JOIN job_moves jm ON jm.id=jl.move_id JOIN products p ON p.code=jl.product_code WHERE jm.job_id=?`, [j.id]).forEach(r => {
      const x = per[r.product_code] = per[r.product_code] || { code: r.product_code, name: r.name, unit: r.unit, sent: 0, back: 0, costCents: 0 };
      if (r.kind === 'out') { x.sent = round3(x.sent + r.qty); x.costCents += r.cost_cents; } else { x.back = round3(x.back + r.qty); x.costCents -= r.cost_cents; }
    });
    const materials = Object.values(per).map(x => Object.assign(x, { used: round3(x.sent - x.back) })).sort((a, b) => a.name.localeCompare(b.name));
    const moves = db.all(`SELECT jm.id, jm.number, jm.at, jm.kind, jm.note, u.name AS user, (SELECT SUM(cost_cents) FROM job_lines WHERE move_id=jm.id) AS cost_cents,
      (SELECT COUNT(*) FROM job_lines WHERE move_id=jm.id) AS lines FROM job_moves jm LEFT JOIN users u ON u.id=jm.user_id WHERE jm.job_id=? ORDER BY jm.at DESC`, [j.id]);
    const expenses = db.all("SELECT number, at, category, payee, method, ref, amount_cents, status FROM expenses WHERE job_id=? AND status IN ('paid','asked') ORDER BY at DESC", [j.id]);
    return Object.assign({ id: j.id, number: j.number, name: j.name, branchId: j.branch_id, branch: br && br.name, status: j.status, note: j.note, openedAt: j.opened_at, closedAt: j.closed_at,
      materials, moves, expenses }, jobTotals(j.id));
  }
  /* An expense can name an open job; the job's name is kept as the site too. */
  function expenseJob(x) {
    // Typing an open job's exact name as the site links the expense to that job too.
    if (!x.jobId) return (x.site && db.get("SELECT * FROM jobs WHERE status='open' AND name=? COLLATE NOCASE", [clean(x.site, 80)])) || null;
    const j = jobRow(x.jobId);
    if (j.status !== 'open') fail('That job is closed.');
    return j;
  }

  /* ---------- customers and credit ---------- */
  /* Contact details printed on an A4 invoice, quotation or delivery note. */
  function customerInfo(id) { const c = id && db.get('SELECT phone, email, kra_pin, address FROM customers WHERE id=?', [id]); return c ? { phone: c.phone || '', email: c.email || '', kraPin: c.kra_pin || '', address: c.address || '' } : null; }
  function customerRow(id) { const c = db.get('SELECT * FROM customers WHERE id=?', [id]); if (!c) fail('Unknown customer.'); return c; }
  /* What a customer owes: credit taken on sales, less returns credited back, less what they paid. */
  function customerBalance(id) {
    const credit = db.get("SELECT COALESCE(SUM(p.amount_cents),0) AS c FROM sale_payments p JOIN sales s ON s.id=p.sale_id WHERE s.customer_id=? AND s.status='complete' AND p.method='credit'", [id]).c;
    const returned = db.get("SELECT COALESCE(SUM(r.refund_cents),0) AS c FROM returns r JOIN sales s ON s.id=r.sale_id WHERE s.customer_id=? AND r.refund_method='credit'", [id]).c;
    const paid = db.get("SELECT COALESCE(SUM(CASE WHEN kind='refund' THEN -amount_cents ELSE amount_cents END),0) AS c FROM customer_payments WHERE customer_id=?", [id]).c;
    return credit - returned - paid;
  }
  function publicCustomer(c) {
    return { id: c.id, name: c.name, phone: c.phone, email: c.email, note: c.note, kraPin: c.kra_pin || '', address: c.address || '', priceList: c.price_list, creditLimitCents: c.credit_limit_cents, active: !!c.active, balanceCents: customerBalance(c.id) };
  }
  function listCustomers(filter) {
    const f = filter || {};
    const pts = {};
    db.all('SELECT customer_id, SUM(points) AS p FROM loyalty GROUP BY customer_id').forEach(r => { pts[r.customer_id] = r.p; });
    return db.all('SELECT * FROM customers' + (f.includeInactive ? '' : ' WHERE active=1') + ' ORDER BY name').map(c => Object.assign(publicCustomer(c), { points: pts[c.id] || 0 }));
  }
  function saveCustomer(actor, input) {
    need(actor, ROLES, 'add customers');
    const name = clean(input.name, 80);
    if (!name) fail('Type the customer name.');
    const list = input.priceList || 'retail';
    if (['retail', 'wholesale'].indexOf(list) < 0) fail('Unknown price list.');
    const limit = input.creditLimit === undefined || input.creditLimit === '' ? 0 : M.toCents(input.creditLimit);
    if (limit < 0) fail('Credit limit cannot be negative.');
    const kraPin = clean(input.kraPin, 20).toUpperCase() || null, address = clean(input.address, 200) || null;
    if (kraPin && !/^[A-Z]\d{9}[A-Z]$/.test(kraPin)) fail('A KRA PIN is a letter, 9 digits and a letter, like P051234567X.');
    return db.tx(() => {
      const clash = db.get('SELECT id FROM customers WHERE name=?', [name]);
      if (clash && clash.id !== input.id) fail('There is already a customer called ' + name + '.');
      if (input.id) {
        const old = customerRow(input.id);
        if (APPROVERS.indexOf(actor.role) < 0 && (old.price_list !== list || old.credit_limit_cents !== limit)) fail('Only an admin can change price lists and credit limits.');
        db.run('UPDATE customers SET name=?, phone=?, email=?, note=?, price_list=?, credit_limit_cents=?, active=?, kra_pin=?, address=? WHERE id=?',
          [name, clean(input.phone, 30) || null, clean(input.email, 120) || null, clean(input.note, 300) || null, list, limit, input.active === false ? 0 : 1, kraPin, address, old.id]);
        audit(actor, 'customer.update', old.id, { name });
        return publicCustomer(customerRow(old.id));
      }
      if (APPROVERS.indexOf(actor.role) < 0 && (list !== 'retail' || limit !== 0)) fail('Only an admin can give wholesale prices or a credit limit.');
      const id = uuid();
      db.run('INSERT INTO customers(id, name, phone, email, note, price_list, credit_limit_cents, active, created_at, kra_pin, address) VALUES (?,?,?,?,?,?,?,1,?,?,?)',
        [id, name, clean(input.phone, 30) || null, clean(input.email, 120) || null, clean(input.note, 300) || null, list, limit, now(), kraPin, address]);
      audit(actor, 'customer.add', id, { name });
      return publicCustomer(customerRow(id));
    });
  }
  /* Everything that moved a customer's balance, oldest first, with the running balance. */
  function customerStatement(id) {
    const c = customerRow(id);
    const rows = [];
    db.all("SELECT s.number, s.at, p.amount_cents FROM sale_payments p JOIN sales s ON s.id=p.sale_id WHERE s.customer_id=? AND s.status='complete' AND p.method='credit'", [id])
      .forEach(r => rows.push({ at: r.at, what: 'Sale ' + r.number + ' on credit', cents: r.amount_cents }));
    db.all("SELECT r.number, r.at, r.refund_cents FROM returns r JOIN sales s ON s.id=r.sale_id WHERE s.customer_id=? AND r.refund_method='credit'", [id])
      .forEach(r => rows.push({ at: r.at, what: 'Return ' + r.number, cents: -r.refund_cents }));
    db.all('SELECT number, at, amount_cents, method, kind, note FROM customer_payments WHERE customer_id=?', [id])
      .forEach(r => rows.push({ at: r.at, what: ({ deposit: 'Deposit ', refund: 'Deposit given back ', payment: 'Paid ' }[r.kind] || 'Paid ') + r.number + ' (' + r.method + ')' + (r.note ? ', ' + r.note : ''), cents: r.kind === 'refund' ? r.amount_cents : -r.amount_cents }));
    rows.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
    let bal = 0; rows.forEach(r => { bal += r.cents; r.balanceCents = bal; });
    return { customer: publicCustomer(c), rows };
  }
  function receiveCustomerPayment(actor, input) {
    need(actor, ROLES, 'take customer payments');
    const c = customerRow(input.customerId);
    const branch = branchRow(input.branchId);
    const amount = M.toCents(input.amount);
    if (!(amount > 0)) fail('Type the amount paid.');
    if (['cash', 'mpesa', 'card', 'bank'].indexOf(input.method) < 0) fail('Choose how they paid.');
    // A deposit is money paid before buying, so it may be more than what is owed; the account then holds it.
    const kind = input.deposit ? 'deposit' : 'payment';
    if (!c.active) fail(c.name + ' is switched off.');
    return db.tx(() => {
      const owed = customerBalance(c.id);
      if (kind === 'payment' && amount > owed) fail(owed > 0 ? c.name + ' owes ' + M.format(owed) + '. The payment cannot be more than that. If they are paying ahead, take a deposit instead.' : c.name + ' owes nothing. If they are paying ahead, take a deposit instead.');
      const id = uuid(), number = nextNumber('customer_payments', branch.code + '-PAY-');
      db.run('INSERT INTO customer_payments(id, number, at, customer_id, branch_id, method, amount_cents, ref, user_id, kind, note) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [id, number, now(), c.id, branch.id, input.method, amount, clean(input.ref, 60) || null, actor.id, kind, clean(input.note, 120) || null]);
      audit(actor, 'customer.' + kind, id, { number, customer: c.name, amount });
      return { id, number, balanceCents: customerBalance(c.id) };
    });
  }

  /* A deposit the customer will not use is given back, never more than the account holds for them. Managers only. */
  function refundDeposit(actor, input) {
    need(actor, MANAGERS, 'give a deposit back');
    const x = input || {};
    const c = customerRow(x.customerId);
    const branch = branchRow(x.branchId);
    const amount = M.toCents(x.amount);
    if (!(amount > 0)) fail('Type the amount given back.');
    if (['cash', 'mpesa', 'card', 'bank'].indexOf(x.method) < 0) fail('Choose how it was given back.');
    const why = clean(x.reason, 120);
    if (!why) fail('Say why the deposit is given back.');
    if (x.method === 'cash') mustOwn(branch.id);
    return db.tx(() => {
      const held = -customerBalance(c.id);
      if (amount > held) fail(held > 0 ? c.name + ' has ' + M.format(held) + ' on their account. You cannot give back more than that.' : c.name + ' has no deposit on their account.');
      const id = uuid(), number = nextNumber('customer_payments', branch.code + '-PAY-');
      db.run("INSERT INTO customer_payments(id, number, at, customer_id, branch_id, method, amount_cents, ref, user_id, kind, note) VALUES (?,?,?,?,?,?,?,?,?,'refund',?)",
        [id, number, now(), c.id, branch.id, x.method, amount, clean(x.ref, 60) || null, actor.id, why]);
      audit(actor, 'customer.refund', id, { number, customer: c.name, amount, reason: why });
      return { id, number, balanceCents: customerBalance(c.id) };
    });
  }

  /* ---------- held sales: park a sale and pick it up later, on this computer ---------- */
  function holdSale(actor, input) {
    need(actor, ROLES, 'hold sales');
    const branch = branchRow(input.branchId);
    if (!input.cart || !input.cart.length) fail('There is nothing to hold.');
    const id = uuid();
    db.tx(() => db.run('INSERT INTO held_sales(id, at, branch_id, user_id, label, data) VALUES (?,?,?,?,?,?)',
      [id, now(), branch.id, actor.id, clean(input.label, 60) || null, JSON.stringify({ cart: input.cart, customerId: input.customerId || null, commission: input.commission && (input.commission.agentId || input.commission.agentName) ? input.commission : null })]));
    return { id };
  }
  function listHeld(branchId) {
    return db.all('SELECT h.id, h.at, h.label, h.data, u.name AS user FROM held_sales h LEFT JOIN users u ON u.id=h.user_id WHERE h.branch_id=? ORDER BY h.at', [branchId])
      .map(h => { const d = JSON.parse(h.data); return { id: h.id, at: h.at, label: h.label, user: h.user, items: d.cart.length, cart: d.cart, customerId: d.customerId }; });
  }
  function takeHeld(actor, id) {
    need(actor, ROLES, 'take held sales');
    const h = db.get('SELECT * FROM held_sales WHERE id=?', [id]);
    if (!h) fail('That held sale was already taken.');
    db.tx(() => db.run('DELETE FROM held_sales WHERE id=?', [id]));
    return JSON.parse(h.data);
  }

  /* ---------- returns and refunds (an admin approves, like every stock change) ---------- */
  function requestReturn(actor, input) {
    need(actor, ROLES, 'ask for a return');
    const sale = getSale(input.saleId);
    if (sale.status !== 'complete') fail('This sale was voided.');
    if (db.get("SELECT 1 AS x FROM requests WHERE kind='void' AND status='pending' AND lines LIKE ?", ['%"' + sale.id + '"%'])) fail('A void for this sale is waiting for approval. Settle that first.');
    const method = input.refundMethod || 'cash';
    if (['cash', 'mpesa', 'card', 'bank', 'credit'].indexOf(method) < 0) fail('Choose how the money goes back.');
    if (method === 'credit' && !sale.customer_id) fail('Only a sale to a saved customer can be refunded to their account.');
    const reason = clean(input.reason, 300);
    if (!reason) fail('Please say why the items are coming back.');
    const pending = {};
    db.all("SELECT lines FROM requests WHERE kind='return' AND status='pending'").forEach(r => JSON.parse(r.lines).forEach(l => {
      if (l.saleId === sale.id) pending[l.lineNo] = (pending[l.lineNo] || 0) + l.qty;
    }));
    const items = (input.lines || []).filter(l => Number(l.qty) > 0).map(l => {
      const sl = sale.lines.find(x => x.line_no === Number(l.lineNo));
      if (!sl) fail('That item is not on the sale.');
      const qty = positiveQty(l.qty);
      const left = round3(sl.qty - (sale.returned[sl.line_no] || 0) - (pending[sl.line_no] || 0));
      if (qty > left + EPS) fail('Only ' + left + ' of ' + sl.name + ' can still come back on this sale.');
      return { saleId: sale.id, number: sale.number, lineNo: sl.line_no, code: sl.product_code, name: sl.name, qty, refundCents: refundFor(sale, sl, qty).refund, refundMethod: method };
    });
    if (!items.length) fail('Choose what is coming back.');
    return db.tx(() => {
      const r = createRequest(actor, 'return', sale.branch_id, null, reason, items);
      if (APPROVERS.indexOf(actor.role) >= 0) decide(actor, { requestId: r.id, approve: true, note: 'Made by an admin' });
      return getRequest(r.id);
    });
  }
  /* Money, VAT and cost for part of a sale line. The last units back take whatever is left, so
   * returning everything always gives back exactly what was paid, to the cent. */
  function refundFor(sale, sl, qty) {
    const done = db.get('SELECT COALESCE(SUM(rl.qty),0) AS q, COALESCE(SUM(rl.refund_cents),0) AS m, COALESCE(SUM(rl.vat_cents),0) AS v, COALESCE(SUM(rl.cost_cents),0) AS c FROM return_lines rl JOIN returns r ON r.id=rl.return_id WHERE r.sale_id=? AND rl.sale_line_no=?', [sale.id, sl.line_no]);
    const all = round3(done.q + qty) >= sl.qty - EPS;
    const part = v => M.half(v * qty / sl.qty);
    return all ? { all, refund: sl.total_cents - done.m, vat: sl.vat_cents - done.v, cost: sl.cost_cents - done.c }
      : { all, refund: part(sl.total_cents), vat: part(sl.vat_cents), cost: part(sl.cost_cents) };
  }
  /* What one sale line still has out, batch by batch, newest first. A sale takes each line's stock in
   * line order, so the line's own batches are read back from the sale's movements in the order they were
   * written; what earlier returns of this line put back is taken off the newest end. */
  function lineParts(sale, sl) {
    const mv = db.all("SELECT m.batch_id, -m.qty AS q, b.unit_cost_cents FROM movements m JOIN batches b ON b.id=m.batch_id WHERE m.ref_type='sale' AND m.ref_id=? AND m.product_code=? AND m.kind='sale' ORDER BY m.seq", [sale.id, sl.product_code]);
    let i = 0;
    for (const x of sale.lines.filter(y => y.product_code === sl.product_code).sort((a, b) => a.line_no - b.line_no)) {
      const mine = []; let left = x.qty;
      while (left > EPS && i < mv.length) { const q = round3(Math.min(left, mv[i].q)); mine.push({ batch_id: mv[i].batch_id, unit_cost_cents: mv[i].unit_cost_cents, out: q }); left = round3(left - q); if (q >= mv[i].q - EPS) i++; else mv[i].q = round3(mv[i].q - q); }
      if (x.line_no !== sl.line_no) continue;
      let ret = round3(sale.returned[sl.line_no] || 0);
      const out = mine.reverse();
      out.forEach(p => { const q = Math.min(ret, p.out); p.out = round3(p.out - q); ret = round3(ret - q); });
      return out.filter(p => p.out > EPS);
    }
    return [];
  }
  function applyReturn(actor, r, at) {
    const sale = getSale(r.lines[0].saleId);
    if (sale.status !== 'complete') fail('This sale was voided.');
    const id = uuid(), number = nextNumber('returns', devicePrefix() + 'RET-');
    let refund = 0, vat = 0, cost = 0;
    const used = {};
    const lines = r.lines.map((l, i) => {
      const sl = sale.lines.find(x => x.line_no === l.lineNo);
      const left = round3(sl.qty - (sale.returned[sl.line_no] || 0));
      if (l.qty > left + EPS) fail('Only ' + left + ' of ' + sl.name + ' can still come back on this sale.');
      const m = refundFor(sale, sl, l.qty);
      // Where the stock goes back: the batches this very line took it from, newest first, so the cost
      // taken off cost of goods is exactly the value that goes back on the shelf.
      const back = [];
      let need = l.qty;
      const saleOut = {};
      db.all(`SELECT m.batch_id, -SUM(m.qty) AS out FROM movements m WHERE m.ref_type='sale' AND m.ref_id=? AND m.product_code=? AND m.kind IN ('sale','return') GROUP BY m.batch_id`, [sale.id, sl.product_code])
        .forEach(b => { saleOut[b.batch_id] = round3(b.out - (used[b.batch_id] || 0)); });
      const takeFrom = (batchId, cost, most) => {
        const q = round3(Math.min(need, most, saleOut[batchId] || 0));
        if (q <= EPS) return;
        back.push({ batch_id: batchId, qty: q, unit_cost_cents: cost });
        saleOut[batchId] = round3(saleOut[batchId] - q); used[batchId] = round3((used[batchId] || 0) + q);
        need = round3(need - q);
      };
      lineParts(sale, sl).forEach(pt => { if (need > EPS) takeFrom(pt.batch_id, pt.unit_cost_cents, pt.out); });
      // Safety net for older sales: any batch this sale still has out for the product.
      if (need > EPS) db.all(`SELECT m.batch_id, b.unit_cost_cents FROM movements m JOIN batches b ON b.id=m.batch_id WHERE m.ref_type='sale' AND m.ref_id=? AND m.product_code=? AND m.kind='sale' GROUP BY m.batch_id ORDER BY MAX(m.seq) DESC`, [sale.id, sl.product_code])
        .forEach(b => { if (need > EPS) takeFrom(b.batch_id, b.unit_cost_cents, Infinity); });
      if (need > EPS) fail('Could not find where ' + sl.name + ' came from.');
      if (!m.all) m.cost = back.reduce((t, b) => t + M.lineCents(b.unit_cost_cents, b.qty), 0);
      refund += m.refund; vat += m.vat; cost += m.cost;
      return { n: i + 1, sl, qty: l.qty, m, back };
    });
    db.run('INSERT INTO returns(id, number, at, sale_id, branch_id, request_id, refund_method, refund_cents, vat_cents, cost_cents, user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      [id, number, at, sale.id, sale.branch_id, r.id, r.lines[0].refundMethod || 'cash', refund, vat, cost, actor.id]);
    lines.forEach(x => {
      db.run('INSERT INTO return_lines(return_id, line_no, sale_line_no, product_code, qty, refund_cents, vat_cents, cost_cents) VALUES (?,?,?,?,?,?,?,?)',
        [id, x.n, x.sl.line_no, x.sl.product_code, x.qty, x.m.refund, x.m.vat, x.m.cost]);
      x.back.forEach(b => addMovement({ at, branch_id: sale.branch_id, product_code: x.sl.product_code, batch_id: b.batch_id, qty: b.qty, kind: 'return', ref_type: 'sale', ref_id: sale.id, user_id: actor.id }));
    });
    // Points earned on the sale shrink with what came back: the customer keeps the points of what they kept.
    const earned = db.get("SELECT customer_id, COALESCE(SUM(points),0) AS p FROM loyalty WHERE sale_id=? AND kind='earn'", [sale.id]);
    if (earned && earned.p > 0) {
      const takenBack = -db.get("SELECT COALESCE(SUM(points),0) AS p FROM loyalty WHERE sale_id=? AND kind='return'", [sale.id]).p;
      const refunded = db.get('SELECT COALESCE(SUM(refund_cents),0) AS c FROM returns WHERE sale_id=?', [sale.id]).c;
      const keep = sale.total_cents > 0 ? Number(BigInt(earned.p) * BigInt(Math.max(0, sale.total_cents - refunded)) / BigInt(sale.total_cents)) : 0;
      const back = earned.p - takenBack - keep;
      if (back > 0) addPoints({ at, customerId: earned.customer_id, kind: 'return', points: -back, saleId: sale.id, returnId: id, userId: actor.id });
    }
    return id;
  }

  /* ---------- shifts and the end-of-day (Z) report ---------- */
  function currentShift(branchId) { return db.get('SELECT * FROM shifts WHERE branch_id=? AND closed_at IS NULL ORDER BY opened_at DESC', [branchId]); }
  function openShift(actor, input) {
    need(actor, ROLES, 'open a shift');
    const branch = branchRow(input.branchId);
    mustOwn(branch.id);
    if (currentShift(branch.id)) fail('A shift is already open at ' + branch.name + '.');
    const float = input.float === undefined || input.float === '' ? 0 : M.toCents(input.float);
    if (float < 0) fail('The float cannot be negative.');
    return db.tx(() => {
      const id = uuid(), number = nextNumber('shifts', branch.code + '-SHIFT-');
      db.run('INSERT INTO shifts(id, number, branch_id, opened_at, opened_by, float_cents) VALUES (?,?,?,?,?,?)', [id, number, branch.id, now(), actor.id, float]);
      audit(actor, 'shift.open', id, { number, float });
      return db.get('SELECT * FROM shifts WHERE id=?', [id]);
    });
  }
  /* The figures for a branch between two moments. Used live and frozen when the shift closes. */
  function shiftFigures(branchId, from, to, floatCents) {
    const by = { cash: 0, mpesa: 0, card: 0, bank: 0, credit: 0 };
    const sales = db.all("SELECT id, payment, total_cents FROM sales WHERE branch_id=? AND status='complete' AND at>=? AND at<?", [branchId, from, to]);
    sales.forEach(s => {
      const ps = db.all('SELECT method, amount_cents FROM sale_payments WHERE sale_id=?', [s.id]);
      if (ps.length) ps.forEach(p => { by[p.method] += p.amount_cents; }); else by[s.payment] += s.total_cents;
    });
    const refunds = { cash: 0, mpesa: 0, card: 0, bank: 0, credit: 0 };
    db.all('SELECT refund_method, refund_cents FROM returns WHERE branch_id=? AND at>=? AND at<?', [branchId, from, to]).forEach(r => { refunds[r.refund_method] += r.refund_cents; });
    const collected = { cash: 0, mpesa: 0, card: 0, bank: 0 };
    db.all('SELECT method, amount_cents, kind FROM customer_payments WHERE branch_id=? AND at>=? AND at<?', [branchId, from, to]).forEach(p => { collected[p.method] += p.kind === 'refund' ? -p.amount_cents : p.amount_cents; });
    const voided = db.get("SELECT COUNT(*) AS n, COALESCE(SUM(total_cents),0) AS c FROM sales WHERE branch_id=? AND status='voided' AND at>=? AND at<?", [branchId, from, to]);
    const byPerson = db.all("SELECT COALESCE(u.name,'?') AS name, COUNT(*) AS sales, SUM(s.total_cents) AS totalCents FROM sales s LEFT JOIN users u ON u.id=s.user_id WHERE s.branch_id=? AND s.status='complete' AND s.at>=? AND s.at<? GROUP BY s.user_id ORDER BY totalCents DESC", [branchId, from, to]);
    const total = Object.values(by).reduce((a, b) => a + b, 0);
    const paidOut = drawerPayouts(branchId, from, to);
    const expectedCash = floatCents + by.cash + collected.cash - refunds.cash - paidOut.c;
    return { paidOutCents: paidOut.c, paidOutCount: paidOut.n, from, to, byPerson, sales: sales.length, totalCents: total, byMethod: by, refunds, refundsCents: Object.values(refunds).reduce((a, b) => a + b, 0), collected, voided: voided.n, voidedCents: voided.c, floatCents, expectedCashCents: expectedCash };
  }
  /* One day at each branch, the way the accountant reports it every evening: money in by how it
   * was paid, who took goods on credit, debts paid back, refunds, expenses, cash that left the
   * drawer, and the cash that should go to the bank. Branches with no sales say so. */
  function daySheet(actor, input) {
    need(actor, MANAGERS, 'see the day sheet');
    const x = input || {};
    const day = x.date ? dayOnly(x.date, 'The date') : localDay(new Date(now()));
    const start = new Date(day + 'T00:00:00'), end = new Date(start); end.setDate(end.getDate() + 1);
    const from = start.toISOString(), to = end.toISOString();
    const branches = x.branchId ? [branchRow(x.branchId)] : db.all('SELECT * FROM branches ORDER BY name');
    const list = (sql, args) => db.all(sql, args);
    const out = branches.map(b => {
      const fig = shiftFigures(b.id, from, to, 0);
      // What each customer took on credit today (the credit part of each sale).
      const credit = {};
      list("SELECT s.id, s.payment, s.total_cents, COALESCE(c.name, s.customer_id) AS who FROM sales s LEFT JOIN customers c ON c.id=s.customer_id WHERE s.branch_id=? AND s.status='complete' AND s.at>=? AND s.at<?", [b.id, from, to]).forEach(sl => {
        const ps = db.all("SELECT amount_cents FROM sale_payments WHERE sale_id=? AND method='credit'", [sl.id]);
        const part = ps.length ? ps.reduce((t, p) => t + p.amount_cents, 0) : (sl.payment === 'credit' ? sl.total_cents : 0);
        if (part) credit[sl.who || '?'] = (credit[sl.who || '?'] || 0) + part;
      });
      // Debts paid back, deposits taken (paid before buying) and deposits given back, each on its own line.
      const paidBack = list("SELECT c.name AS who, p.method, p.kind, SUM(CASE WHEN p.kind='refund' THEN -p.amount_cents ELSE p.amount_cents END) AS cents FROM customer_payments p LEFT JOIN customers c ON c.id=p.customer_id WHERE p.branch_id=? AND p.at>=? AND p.at<? GROUP BY p.customer_id, p.method, p.kind ORDER BY c.name", [b.id, from, to]);
      const expenses = list("SELECT number, category, payee, site, method, ref, amount_cents FROM expenses WHERE branch_id=? AND status='paid' AND at>=? AND at<? ORDER BY at", [b.id, from, to]);
      const shifts = list('SELECT number, counted_cents, expected_cents FROM shifts WHERE branch_id=? AND closed_at>=? AND closed_at<? ORDER BY closed_at', [b.id, from, to])
        .map(z => ({ number: z.number, countedCents: z.counted_cents, expectedCents: z.expected_cents, varianceCents: z.counted_cents - z.expected_cents }));
      const cashIn = fig.byMethod.cash + fig.collected.cash - fig.refunds.cash - fig.paidOutCents;
      // The day's takings split the way Jane and Charles split them: the buying price of what was sold
      // (money to set aside to restock), VAT, and the profit left before expenses. Returns are taken off.
      const pl = profitAndLoss({ branchId: b.id, from, to });
      const split = { takenCents: pl.revenueCents, goodsCents: pl.costCents, vatCents: pl.vatCents, profitCents: pl.grossProfitCents };
      return { split, branchId: b.id, branch: b.name, sales: fig.sales, totalCents: fig.totalCents, byMethod: fig.byMethod, refunds: fig.refunds, refundsCents: fig.refundsCents,
        collected: fig.collected, voided: fig.voided, paidOutCents: fig.paidOutCents, cashToBankCents: cashIn,
        credit: Object.keys(credit).sort().map(k => ({ who: k, cents: credit[k] })), paidBack, expenses,
        expensesCents: expenses.reduce((t, e) => t + e.amount_cents, 0), shifts };
    });
    const shared = x.branchId ? [] : list("SELECT number, category, payee, site, method, ref, amount_cents FROM expenses WHERE branch_id IS NULL AND status='paid' AND at>=? AND at<? ORDER BY at", [from, to]);
    return { date: day, branches: out, shared, sharedCents: shared.reduce((t, e) => t + e.amount_cents, 0) };
  }
  function shiftStatus(branchId) {
    const s = currentShift(branchId);
    if (!s) return null;
    return Object.assign({ id: s.id, number: s.number, openedAt: s.opened_at, openedById: s.opened_by, openedBy: (userById(s.opened_by) || {}).name }, shiftFigures(branchId, s.opened_at, '9999', s.float_cents));
  }
  function closeShift(actor, input) {
    need(actor, ROLES, 'close a shift');
    const s = db.get('SELECT * FROM shifts WHERE id=?', [input.shiftId]);
    if (!s || s.closed_at) fail('That shift is already closed.');
    mustOwn(s.branch_id);
    if (input.counted === undefined || input.counted === null || String(input.counted).trim() === '') fail('Count the cash in the drawer and type the amount.');
    const counted = M.toCents(input.counted);
    if (counted < 0) fail('Counted cash cannot be negative.');
    return db.tx(() => {
      const at = now();
      const fig = shiftFigures(s.branch_id, s.opened_at, at, s.float_cents);
      const report = Object.assign({ number: s.number, branch: branchRow(s.branch_id).name, openedBy: (userById(s.opened_by) || {}).name, closedBy: actor.name, countedCashCents: counted, varianceCents: counted - fig.expectedCashCents, note: clean(input.note, 300) || null }, fig);
      db.run('UPDATE shifts SET closed_at=?, closed_by=?, counted_cents=?, expected_cents=?, note=?, report=? WHERE id=?',
        [at, actor.id, counted, fig.expectedCashCents, report.note, JSON.stringify(report), s.id]);
      audit(actor, 'shift.close', s.id, { number: s.number, counted, expected: fig.expectedCashCents });
      return report;
    });
  }
  /* Handover: the next person counts the drawer with the person leaving, the old shift closes on
   * that count, and a new shift opens for the next person with the same cash as its float. */
  function takeOverShift(actor, input) {
    need(actor, ROLES, 'take over a shift');
    const s = db.get('SELECT * FROM shifts WHERE id=?', [input.shiftId]);
    if (!s || s.closed_at) fail('That shift is already closed.');
    if (s.opened_by === actor.id) fail('This is already your shift.');
    return db.tx(() => {
      const report = closeShift(actor, { shiftId: s.id, counted: input.counted, note: input.note });
      const next = openShift(actor, { branchId: s.branch_id, float: report.countedCashCents / 100 });
      report.handedTo = actor.name;
      db.run('UPDATE shifts SET report=? WHERE id=?', [JSON.stringify(report), s.id]);
      return { report, shift: next };
    });
  }
  /* What the admin sees about every person: role, what they did this month, their open shift. */
  function staffOverview(actor) {
    need(actor, APPROVERS, 'see staff');
    const from = new Date(now()); from.setDate(1); from.setHours(0, 0, 0, 0);
    const since = from.toISOString();
    return db.all('SELECT * FROM users ORDER BY active DESC, name').map(u => {
      const s = db.get("SELECT COUNT(*) AS n, COALESCE(SUM(total_cents),0) AS c FROM sales WHERE user_id=? AND status='complete' AND at>=?", [u.id, since]);
      const last = db.get("SELECT MAX(at) AS at FROM audit WHERE user_id=? AND action='login'", [u.id]);
      const open = db.get('SELECT s.number, b.name AS branch FROM shifts s JOIN branches b ON b.id=s.branch_id WHERE s.opened_by=? AND s.closed_at IS NULL', [u.id]);
      return Object.assign(publicUser(u), { salesMonth: s.n, salesMonthCents: s.c, lastLogin: last && last.at, openShift: open || null,
        shiftsMonth: db.get('SELECT COUNT(*) AS n FROM shifts WHERE opened_by=? AND opened_at>=?', [u.id, since]).n });
    });
  }
  function listShifts(filter) {
    const f = filter || {};
    // The screen shows the newest 100; a printed report asks for a period and up to 2,000.
    const w = [], a = [];
    if (f.branchId) { w.push('branch_id=?'); a.push(f.branchId); }
    if (f.from) { w.push('opened_at>=?'); a.push(f.from); }
    if (f.to) { w.push('opened_at<?'); a.push(f.to); }
    const lim = Math.min(Math.max(parseInt(f.limit, 10) || 100, 1), 2000);
    return db.all('SELECT id, number, branch_id, opened_at, closed_at, report FROM shifts' + (w.length ? ' WHERE ' + w.join(' AND ') : '') + ' ORDER BY opened_at DESC LIMIT ' + lim, a)
      .map(s => Object.assign({ id: s.id, number: s.number, openedAt: s.opened_at, closedAt: s.closed_at }, s.report ? { report: JSON.parse(s.report) } : {}));
  }

  function auditLog(actor, limit) {
    need(actor, APPROVERS, 'see the activity log');
    return db.all('SELECT a.*, u.name AS user FROM audit a LEFT JOIN users u ON u.id=a.user_id ORDER BY seq DESC LIMIT ?', [Math.min(+limit || 300, 5000)]);
  }

  return {
    BUSINESS_TYPES, UserError,
    isSetUp, setup, publicSettings, updateSettings,
    listBranches, addBranch,
    listUsersForLogin, listUsers, addUser, updateUser, login, setMyPrefs, meInfo, requestAccount, listAccountRequests, decideAccount, approverByPin, userById, markTourDone, resetTour,
    upsertProduct, listProducts, productDetail, addSupplier, listSuppliers,
    openBatches, onHand, addOpeningStock,
    createPO, listPOs, cancelPO, receiveGoods, listReceipts, returnToSupplier, payLayby, collectLayby, reservedQty, customerPoints, adjustPoints, whatToOrder, changeMark, stockSince, activitySince, hqCatalogue,
    productHistory, checkNumbers, supplierBalances, supplierStatement, paySupplier,
    quote, completeSale, getSale, listSales, salesBook, saveQuote, getQuote, listQuotes, cancelQuote, packsOf,
    takeOverShift, staffOverview,
    listCustomers, saveCustomer, customerStatement, receiveCustomerPayment, refundDeposit, customerBalance,
    holdSale, listHeld, takeHeld, requestReturn, openShift, closeShift, shiftStatus, listShifts,
    requestAdjustment, requestTransfer, requestVoid, listRequests, getRequest, decide, cancelRequest,
    listTransfers, getTransfer, receiveTransfer, resolveShortfall, applyPending, ownsBranch, setWebPassword, webLogin,
    openJob, sendToJob, bringBackFromJob, closeJob, listJobs, getJob,
    listAgents, saveAgent, addCommission, listCommissions, getCommission, changeCommission, payCommission, commissionReport,
    addExpense, askExpense, payExpense, declineExpense, cancelExpense, listExpenses, expenseSummary, expensesWaiting, daySheet, EXPENSE_METHODS, stockValuation, websiteFeed, getSettings, expiryReport,
    setLicence, licenceStatus,
    auditNote: (actor, action, ref, detail) => db.tx(() => audit(actor, action, ref, detail)), inTransit, profitAndLoss, auditLog
  };
}

module.exports = { createService, BUSINESS_TYPES, UserError };
