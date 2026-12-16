'use strict';
/* All money is held as whole cents (integers) so totals never drift.
 * KSh 1,250.50 is stored as 125050. Quantities may be fractional (e.g. 2.5 metres)
 * but are rounded to 3 decimals. */

function toCents(value) {
  if (value === null || value === undefined || value === '') return 0;
  const n = typeof value === 'number' ? value : parseFloat(String(value).replace(/[, ]/g, ''));
  if (!Number.isFinite(n)) throw new Error('Not a valid amount: ' + value);
  return half(n * 100);
}

/* Round to whole cents, half away from zero, after cleaning off floating point dust (6 decimals). */
function half(v) {
  const c = Number(v.toFixed(6));
  return c < 0 ? -Math.round(-c) : Math.round(c);
}

function fromCents(cents) { return cents / 100; }

function qty(value) {
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  if (!Number.isFinite(n)) throw new Error('Not a valid quantity: ' + value);
  return Math.round(n * 1000) / 1000;
}

/* cents * quantity, rounded half away from zero to whole cents */
function lineCents(unitCents, q) {
  return half(unitCents * q);
}

/* VAT contained in a VAT-inclusive amount: amount * rate / (100 + rate) */
function vatInclusive(amountCents, ratePct) {
  if (!ratePct) return 0;
  return half(amountCents * ratePct / (100 + ratePct));
}

function format(cents, currency) {
  // Cents, when there are any, always print as two digits (KSh 410.50).
  const v = (cents / 100).toLocaleString('en-KE', { minimumFractionDigits: Math.round(cents) % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return (currency || 'KSh') + ' ' + v;
}

module.exports = { toCents, fromCents, qty, lineCents, vatInclusive, format, half };
