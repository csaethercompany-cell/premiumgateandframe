'use strict';
/* Liquid HQ's live feed in words. Each activity row (service.activitySince) becomes one short line for the
 * owner's phone: a sale at Kamakis, a price changed, a stock count waiting for approval.
 *   cat:   which alert switch on the phone it belongs to
 *   title: the line on the lock screen; body: the detail under it
 *   tone:  good | warn | bad | '' (colour on the phone)
 * Rows that say nothing useful to an owner (sign-ins, HQ's own housekeeping) give null. */
const M = require('./money');

const CATS = {
  sale: 'Every sale', refund: 'Voids and returns', ask: 'Waiting for your approval', stock: 'Stock counts, transfers and deliveries',
  price: 'Price and product changes', money: 'Money paid and received', shift: 'Shifts opened and closed', quote: 'Quotations', people: 'Staff, settings and security'
};
const METHOD = { cash: 'Cash', mpesa: 'M-Pesa', card: 'Card', bank: 'Bank', credit: 'On account', split: 'Split payment', cheque: 'Cheque', other: 'Other' };
const KIND = { adjust: 'stock count', transfer: 'transfer', void: 'void', 'return': 'return' };
const SKIP = /^(login$|hq\.|phone\.|anywhere\.|user\.web_password|support\.)/;

function qtyText(q) { return String(Math.round(q * 1000) / 1000); }
function itemsText(items, n) {
  const list = (items || []).map(i => (i.pack ? i.name + ' ' + qtyText(i.packQty) + ' ' + i.pack : i.name + (i.qty !== 1 ? ' x' + qtyText(i.qty) : ''))).slice(0, 3);
  const more = (n || 0) - list.length;
  return list.join(', ') + (more > 0 ? ' and ' + more + ' more' : '');
}

function describe(row, currency) {
  const a = row.action, d = row.d || {}, x = row.x || {}, who = row.user || 'Someone';
  const money = c => M.format(c || 0, currency || 'KSh');
  if (SKIP.test(a)) return null;
  const at = x.branch ? ' at ' + x.branch : '';
  const base = { seq: row.seq, at: row.at, action: a, branch: x.branch || null, branchId: x.branchId || null, who, cents: null, tone: '', ref: row.ref || null };
  const out = o => Object.assign(base, o);
  switch (a) {
    case 'sale': {
      if (!x.number) return null;
      const via = d.via ? ' · from ' + d.via : '';
      return out({ cat: 'sale', cents: x.cents, tone: 'good', number: x.number,
        title: money(x.cents) + ' sale' + at,
        body: [who, METHOD[x.payment] || x.payment, x.customer || ''].filter(Boolean).join(' · ') + via + (x.items && x.items.length ? '\n' + itemsText(x.items, x.lineCount) : '') });
    }
    case 'request.adjust': case 'request.transfer': case 'request.void': case 'request.return': {
      if (!x.number || x.status !== 'pending') return null; // made by an admin: it was approved at once, the approval says it
      const k = KIND[x.kind] || x.kind;
      return out({ cat: 'ask', tone: 'warn', number: x.number, title: who + ' asks for a ' + k + at,
        body: (x.toBranch ? 'To ' + x.toBranch + ' · ' : '') + (x.lineCount ? x.lineCount + (x.lineCount === 1 ? ' line' : ' lines') + ' · ' : '') + (x.reason || '') });
    }
    case 'request.approve': {
      const k = KIND[x.kind || d.kind] || 'request';
      const cat = (x.kind || d.kind) === 'void' || (x.kind || d.kind) === 'return' ? 'refund' : 'stock';
      let body = who + ' approved ' + (d.number || x.number || '');
      if (x.kind === 'adjust') body = (x.lines || []).map(l => l.name + ' ' + qtyText(l.from) + ' to ' + qtyText(l.to)).join(', ') + (x.lineCount > 3 ? ' and more' : '') + ' · ' + who;
      if (x.kind === 'transfer') body = 'To ' + (x.toBranch || '?') + ' · ' + (x.lines || []).map(l => l.name + ' x' + qtyText(l.qty)).join(', ') + (x.lineCount > 3 ? ' and more' : '') + ' · ' + who;
      if (x.kind === 'void') body = 'Sale ' + ((x.lines[0] || {}).number || '') + ' · ' + money((x.lines[0] || {}).totalCents) + ' · ' + who + (x.reason ? ': ' + x.reason : '');
      return out({ cat, tone: cat === 'refund' ? 'bad' : '', title: (k.charAt(0).toUpperCase() + k.slice(1)) + ' done' + at, body });
    }
    case 'request.reject': return out({ cat: 'ask', title: 'Request ' + (d.number || x.number || '') + ' rejected' + at, body: 'By ' + who });
    case 'request.cancel': return out({ cat: 'ask', title: 'Request ' + (x.number || '') + ' cancelled' + at, body: 'By ' + who });
    case 'request.failed': return out({ cat: 'ask', tone: 'bad', title: 'Request ' + (x.number || '') + ' could not be done' + at, body: (d && d.reason) || '' });
    case 'transfer.receive': return out({ cat: 'stock', tone: d.short ? 'warn' : '', title: (x.branch || 'A branch') + ' received transfer ' + (x.number || d.number || ''),
      body: 'From ' + (x.fromBranch || '?') + ' · ' + who + (d.short ? ' · some items missing' : '') });
    case 'goods.receive': return out({ cat: 'stock', title: 'Delivery received' + at, body: [x.supplier || '', d.lines ? d.lines + ' lines' : '', d.totalCents ? money(d.totalCents) : '', d.onCredit ? 'on credit' : '', who].filter(Boolean).join(' · ') });
    case 'stock.opening': return out({ cat: 'stock', title: 'Opening stock entered' + at, body: (d.lines || 0) + ' lines · ' + who });
    case 'job.send': return out({ cat: 'stock', title: 'Materials sent to job ' + (d.job || ''), body: money(d.costCents) + ' at cost · ' + who });
    case 'job.back': return out({ cat: 'stock', title: 'Materials back from job ' + (d.job || ''), body: money(d.costCents) + ' at cost · ' + who });
    case 'job.open': return out({ cat: 'stock', title: 'Job opened: ' + (d.name || d.number || ''), body: (d.branch || '') + ' · ' + who });
    case 'job.close': return out({ cat: 'stock', title: 'Job closed: ' + (d.number || ''), body: who });
    case 'product.update': {
      if (d.priceFrom !== undefined) return out({ cat: 'price', tone: 'warn', title: 'Price changed: ' + (x.name || row.ref), body: money(d.priceFrom) + ' to ' + money(d.priceTo) + ' · ' + who });
      if (d.wholesale_price_cents) return out({ cat: 'price', tone: 'warn', title: 'Wholesale price changed: ' + (x.name || row.ref), body: money(d.wholesale_price_cents[0]) + ' to ' + money(d.wholesale_price_cents[1]) + ' · ' + who });
      const keys = Object.keys(d).filter(k => k !== 'priceFrom' && k !== 'priceTo');
      if (!keys.length) return null;
      const NAMES = { name: 'name', category: 'category', unit: 'unit', barcode: 'barcode', vat_class: 'VAT', reorder_level: 'reorder level', supplier: 'supplier', active: 'on/off' };
      return out({ cat: 'price', title: 'Product changed: ' + (x.name || row.ref), body: keys.map(k => NAMES[k] || k).join(', ') + ' · ' + who });
    }
    case 'product.add': return out({ cat: 'price', title: 'New product: ' + (x.name || row.ref), body: money(d.price) + ' · ' + who });
    case 'product.packs': return out({ cat: 'price', title: 'Packs changed: ' + (x.name || row.ref), body: (d.packs || []).join(', ') + ' · ' + who });
    case 'expense.ask': return out({ cat: 'ask', tone: 'warn', cents: x.cents || d.amount, title: who + ' asks you to pay ' + money(x.cents || d.amount), body: [x.category || d.category, x.payee, x.site, x.branch].filter(Boolean).join(' · ') });
    case 'expense.pay': return out({ cat: 'money', cents: d.paid, title: 'Paid ' + money(d.paid) + ' · ' + (x.category || ''), body: [x.payee, METHOD[d.method] || d.method, d.ref, x.branch, who].filter(Boolean).join(' · ') });
    case 'expense.add': return out({ cat: 'money', cents: d.amount, title: 'Expense ' + money(d.amount) + ' · ' + (d.category || x.category || ''), body: [x.payee, METHOD[d.method] || d.method, d.ref, x.branch, who].filter(Boolean).join(' · ') });
    case 'expense.decline': return out({ cat: 'money', title: 'Payment declined: ' + (x.category || '') + ' ' + money(x.cents), body: who });
    case 'expense.cancel': return out({ cat: 'money', tone: 'bad', title: 'Expense cancelled: ' + money(d.amount), body: (d.reason || '') + ' · ' + who });
    case 'supplier.pay': return out({ cat: 'money', cents: d.amount, title: 'Paid supplier ' + (d.supplier || '') + ' ' + money(d.amount), body: who });
    case 'customer.payment': return out({ cat: 'money', cents: d.amount, tone: 'good', title: (d.customer || 'A customer') + ' paid ' + money(d.amount), body: [METHOD[x.method] || x.method, x.branch, who].filter(Boolean).join(' · ') });
    case 'customer.deposit': return out({ cat: 'money', cents: d.amount, tone: 'good', title: (d.customer || 'A customer') + ' left a deposit of ' + money(d.amount), body: [METHOD[x.method] || x.method, x.branch, who].filter(Boolean).join(' · ') });
    case 'customer.refund': return out({ cat: 'refund', cents: d.amount, tone: 'bad', title: 'Deposit given back to ' + (d.customer || 'a customer') + ': ' + money(d.amount), body: (d.reason || '') + ' · ' + who });
    case 'customer.add': return out({ cat: 'people', title: 'New customer: ' + (d.name || ''), body: who });
    case 'commission.add': return out({ cat: 'money', title: 'Commission ' + money(d.amount) + ' for ' + (d.agent || ''), body: 'Sale ' + (d.sale || '') + ' · ' + who });
    case 'commission.pay': return out({ cat: 'money', cents: d.amount, title: 'Commission paid to ' + (d.agent || '') + ': ' + money(d.amount), body: [METHOD[d.method] || d.method, d.ref, who].filter(Boolean).join(' · ') });
    case 'commission.cancel': case 'commission.change': return out({ cat: 'money', tone: 'warn', title: 'Commission ' + (a === 'commission.cancel' ? 'cancelled' : 'changed') + ' ' + (d.number || ''), body: (d.reason || '') + ' · ' + who });
    case 'shift.open': return out({ cat: 'shift', title: who + ' started a shift' + at, body: 'Float ' + money(d.float) });
    case 'shift.close': {
      const v = (d.counted || 0) - (d.expected || 0);
      return out({ cat: 'shift', tone: v < 0 ? 'bad' : v > 0 ? 'warn' : 'good', title: 'Shift closed' + at,
        body: 'Cash counted ' + money(d.counted) + (v ? (v < 0 ? ', short by ' : ', over by ') + money(Math.abs(v)) : ', exact') + ' · ' + who });
    }
    case 'quote': return out({ cat: 'quote', cents: d.total, title: 'Quotation ' + money(d.total) + at, body: [x.customer, x.number, who].filter(Boolean).join(' · ') });
    case 'quote.sold': return out({ cat: 'quote', tone: 'good', title: 'Quotation ' + (d.number || '') + ' sold', body: 'Sale ' + (d.sale || '') + ' · ' + who });
    case 'quote.cancel': return out({ cat: 'quote', title: 'Quotation ' + (d.number || '') + ' cancelled', body: who });
    case 'po.create': return out({ cat: 'stock', title: 'Order ' + (d.number || '') + ' made', body: (d.lines || 0) + ' lines · ' + who });
    case 'po.cancel': return out({ cat: 'stock', title: 'Order cancelled', body: who });
    case 'login.failed': return out({ cat: 'people', tone: 'bad', title: 'Wrong PIN typed for ' + who, body: 'On a shop computer' });
    case 'user.add': return out({ cat: 'people', title: 'New staff account: ' + (d.name || ''), body: (d.role || '') + ' · added by ' + who });
    case 'user.update': return out({ cat: 'people', title: 'Staff account changed', body: [d.role ? 'role ' + d.role : '', d.active === false ? 'switched off' : '', d.pinChanged ? 'PIN changed' : '', 'by ' + who].filter(Boolean).join(' · ') });
    case 'user.requested': return out({ cat: 'ask', tone: 'warn', title: 'Someone asked for a staff account', body: 'Open Liquid on a computer to approve it' });
    case 'settings.update': return out({ cat: 'people', title: 'Settings changed', body: (Array.isArray(d) ? d.join(', ') : '') + ' · ' + who });
    case 'branch.add': return out({ cat: 'people', title: 'New branch: ' + (d.name || ''), body: who });
    case 'backup.restored': return out({ cat: 'people', tone: 'bad', title: 'A backup was put back', body: who });
    case 'licence.set': return out({ cat: 'people', title: 'Licence changed', body: who });
    case 'mpesa.settings': return out({ cat: 'people', tone: 'warn', title: 'M-Pesa settings changed', body: who });
    default:
      if (/^transfer\.shortfall\./.test(a)) return out({ cat: 'stock', tone: 'warn', title: 'Missing transfer stock settled (' + a.slice(19).replace(/_/g, ' ') + ')', body: who });
      return null;
  }
}

/* Does this phone want an alert for it? prefs: { cats: {sale: true, ...}, minSaleCents, quiet: [fromHour, toHour] } */
function wants(prefs, ev, hourNow) {
  if (!prefs || !ev) return false;
  const cats = prefs.cats || {};
  if (cats[ev.cat] === false) return false;
  if (ev.cat === 'sale' && prefs.minSaleCents > 0 && (ev.cents || 0) < prefs.minSaleCents) return false;
  if (Array.isArray(prefs.quiet) && prefs.quiet.length === 2 && ev.tone !== 'bad' && ev.cat !== 'ask') {
    const [f, t] = prefs.quiet.map(Number), h = hourNow;
    if (f !== t && (f < t ? h >= f && h < t : h >= f || h < t)) return false;
  }
  return true;
}

module.exports = { describe, wants, CATS };
