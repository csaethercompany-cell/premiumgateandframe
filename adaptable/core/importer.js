'use strict';
const { writeZip, readZip } = require('./zip');
/* Bringing products and stock in from elsewhere, so nobody retypes them:
 *  - a backup file from the browser prototype (pos/ "Download backup", key pgf-pos-v1)
 *  - a product spreadsheet saved as CSV
 * Products are added or updated by code. Stock is only brought in while the database has no
 * stock movements yet, so it can never be counted twice. */

function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = String(text).replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x.trim() !== '')) rows.push(row);
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] || '').trim()])));
}

function createImporter(service, db) {
  function hasStock() { return !!db.get('SELECT 1 AS x FROM movements LIMIT 1'); }

  function upsertMany(actor, products) {
    let added = 0, updated = 0;
    const existing = new Set(service.listProducts({ includeInactive: true }).map(p => p.code));
    products.forEach(p => {
      service.upsertProduct(actor, p);
      if (existing.has(p.code)) updated++; else { added++; existing.add(p.code); }
    });
    return { added, updated };
  }

  /* Preview what a file would do, without changing anything. */
  function previewProducts(products) {
    const existing = new Set(service.listProducts({ includeInactive: true }).map(p => p.code));
    return { total: products.length, added: products.filter(p => !existing.has(p.code)).length,
      updated: products.filter(p => existing.has(p.code)).length, sample: products.slice(0, 8) };
  }

  function fromCsv(text) {
    return parseCsv(text).map(r => ({
      code: r.code || r.sku || r.item_code, name: r.name || r.product || r.description, variant: r.variant || r.size || '',
      category: r.category || '', unit: r.unit || 'pcs', price: r.price || r.selling_price || 0, barcode: r.barcode || '',
      reorderLevel: r.reorder_level || 0, reorderQty: r.reorder_qty || 0, supplier: r.supplier || '',
      vatClass: ['standard', 'zero', 'exempt'].indexOf((r.vat || '').toLowerCase()) >= 0 ? r.vat.toLowerCase() : 'standard'
    })).filter(p => p.code && p.name);
  }

  function importCsv(actor, text) {
    const products = fromCsv(text);
    if (!products.length) throw new service.UserError('No products found. The first row must name the columns, with at least code and name.');
    return db.tx(() => upsertMany(actor, products));
  }

  /* The prototype keeps one JSON object. Products come over with prices; the stock on hand at
   * each branch comes over as one opening batch per product, valued at the prototype's
   * average cost (the prototype did not keep separate batches). */
  function legacyProducts(data) {
    return (data.products || []).map(p => ({
      code: p.code, name: p.name, variant: p.variant, category: p.category, unit: p.unit || 'pcs', price: p.price || 0,
      reorderLevel: p.reorderLevel || 0, reorderQty: p.reorderQty || 0, supplier: p.supplier || '', img: p.img || '', active: p.active !== false
    })).filter(p => p.code && p.name);
  }
  function legacyStock(data) {
    const t = {};
    const add = (code, branch, q) => { const k = code + '\u0000' + branch; t[k] = (t[k] || 0) + Number(q || 0); };
    (data.openingStock || []).forEach(o => add(o.code, o.branch, o.qty));
    (data.purchases || []).forEach(p => (p.items || []).forEach(i => add(i.code, p.branch, i.qty)));
    (data.sales || []).forEach(s => { if (!s.voided) (s.items || []).forEach(i => add(i.code, s.branch, -i.qty)); });
    (data.adjustments || []).forEach(a => add(a.code, a.branch, a.qty));
    const cost = Object.fromEntries((data.products || []).map(p => [p.code, p.cost || 0]));
    return Object.keys(t).map(k => { const [code, branch] = k.split('\u0000'); return { code, branch, qty: Math.round(t[k] * 1000) / 1000, unitCost: cost[code] || 0 }; })
      .filter(r => r.qty > 0);
  }

  function previewLegacy(data) {
    if (!data || !Array.isArray(data.products)) throw new service.UserError('This is not a backup file from the earlier POS.');
    const stock = legacyStock(data);
    const branches = Array.from(new Set(stock.map(s => s.branch)));
    return Object.assign(previewProducts(legacyProducts(data)), { stockLines: stock.length, branches, stockBlocked: hasStock() });
  }

  function importLegacy(actor, data) {
    previewLegacy(data);
    return db.tx(() => {
      const res = upsertMany(actor, legacyProducts(data));
      (data.suppliers || []).forEach(s => {
        if (s && s.name && !service.listSuppliers().some(x => x.name.toLowerCase() === String(s.name).toLowerCase())) service.addSupplier(actor, s);
      });
      const stock = legacyStock(data);
      res.stockLines = 0;
      if (stock.length) {
        if (hasStock()) throw new service.UserError('This computer already has stock recorded, so stock from the old file was not imported. Products were not changed either. Import products only, or start from a fresh computer.');
        const branches = service.listBranches();
        const byBranch = {};
        stock.forEach(s => {
          let b = branches.find(x => x.name.toLowerCase() === String(s.branch || '').toLowerCase());
          if (!b) { service.addBranch(actor, { name: s.branch }); b = service.listBranches().find(x => x.name.toLowerCase() === String(s.branch).toLowerCase()); branches.push(b); }
          (byBranch[b.id] = byBranch[b.id] || []).push({ code: s.code, qty: s.qty, unitCost: s.unitCost });
        });
        Object.keys(byBranch).forEach(id => service.addOpeningStock(actor, { branchId: id, lines: byBranch[id] }));
        res.stockLines = stock.length;
      }
      return res;
    });
  }

  /* ---------- catalogue zip: products, suppliers and the company's look, for a new branch or business ---------- */
  const CSV_COLS = ['code', 'name', 'variant', 'category', 'unit', 'price', 'barcode', 'reorder_level', 'reorder_qty', 'supplier', 'vat'];
  const csvCell = v => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };

  function exportCatalogue() {
    const settings = service.publicSettings();
    const products = service.listProducts({ includeInactive: true }).map(p => ({
      code: p.code, name: p.name, variant: p.variant || '', category: p.category || '', unit: p.unit, price: p.price, barcode: p.barcode || '',
      reorderLevel: p.reorderLevel, reorderQty: p.reorderQty, supplier: p.supplier || '', vatClass: p.vatClass, img: p.img || '', active: p.active,
      packs: (p.packs || []).map(k => ({ name: k.name, factor: k.factor, price: k.priceCents / 100, barcode: k.barcode || '' }))
    }));
    const catalogue = {
      format: 'adaptable-catalogue', version: 1, exportedAt: new Date().toISOString(),
      company: { name: settings.company.name, tagline: settings.company.tagline, logo: settings.company.logo, logoInfo: settings.company.logoInfo || null },
      look: settings.look, receipt: settings.receipt, currency: settings.currency,
      products, suppliers: service.listSuppliers().map(x => ({ name: x.name, phone: x.phone || '', note: x.note || '' }))
    };
    const csv = [CSV_COLS.join(',')].concat(products.map(p => [p.code, p.name, p.variant, p.category, p.unit, p.price, p.barcode, p.reorderLevel, p.reorderQty, p.supplier, p.vatClass].map(csvCell).join(','))).join('\r\n');
    const bytes = writeZip([
      { name: 'catalogue.json', data: JSON.stringify(catalogue, null, 1) },
      { name: 'products.csv', data: '\ufeff' + csv },
      { name: 'README.txt', data: 'Adaptable catalogue from ' + settings.company.name + ', ' + catalogue.exportedAt.slice(0, 10) + '.\r\nImport it in Adaptable: Products, Import catalogue. products.csv opens in Excel.\r\n' }
    ]);
    const safe = (settings.company.name || 'catalogue').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'catalogue';
    return { name: safe + '-catalogue-' + catalogue.exportedAt.slice(0, 10) + '.zip', base64: bytes.toString('base64'), products: products.length };
  }

  function readCatalogue(base64) {
    let files;
    try { files = readZip(Buffer.from(String(base64 || ''), 'base64')); } catch (e) { if (e.userError) throw e; throw new service.UserError('This is not a valid catalogue file.'); }
    let c = null;
    try { c = files['catalogue.json'] && JSON.parse(files['catalogue.json'].toString('utf8')); } catch (e) { c = null; }
    if (!c || c.format !== 'adaptable-catalogue' || !Array.isArray(c.products)) throw new service.UserError('This zip is not an Adaptable catalogue.');
    if (c.version > 1) throw new service.UserError('This catalogue comes from a newer Adaptable. Update this computer first.');
    const products = c.products.filter(p => p && p.code && p.name).map(p => ({
      code: String(p.code), name: String(p.name), variant: p.variant || '', category: p.category || '', unit: p.unit || 'pcs', price: Number(p.price) || 0,
      barcode: p.barcode || '', reorderLevel: p.reorderLevel || 0, reorderQty: p.reorderQty || 0, supplier: p.supplier || '',
      vatClass: ['standard', 'zero', 'exempt'].indexOf(p.vatClass) >= 0 ? p.vatClass : 'standard', img: typeof p.img === 'string' ? p.img : '', active: p.active !== false,
      // Packs travel with the catalogue; an older catalogue without them leaves packs as they are.
      packs: Array.isArray(p.packs) ? p.packs.filter(k => k && k.name).map(k => ({ name: String(k.name), factor: Number(k.factor) || 0, price: Number(k.price) || 0, barcode: k.barcode ? String(k.barcode) : '' })) : undefined
    }));
    return { c, products };
  }

  function previewCatalogue(base64) {
    const { c, products } = readCatalogue(base64);
    return Object.assign(previewProducts(products), { from: c.company && c.company.name || '', exportedAt: c.exportedAt || '', suppliers: (c.suppliers || []).length, hasLook: !!c.look });
  }

  /* opts.look: also take the colours, logo and receipt design. */
  function importCatalogue(actor, base64, opts) {
    const { c, products } = readCatalogue(base64);
    return db.tx(() => {
      const res = upsertMany(actor, products);
      res.suppliers = 0;
      (c.suppliers || []).forEach(x => {
        if (x && x.name && !service.listSuppliers().some(y => y.name.toLowerCase() === String(x.name).toLowerCase())) { service.addSupplier(actor, x); res.suppliers++; }
      });
      if (opts && opts.look && c.look) {
        const patch = { look: c.look };
        if (c.receipt) patch.receipt = c.receipt;
        if (c.company && c.company.logo && c.company.logoInfo) patch.company = { logo: c.company.logo, logoInfo: c.company.logoInfo };
        service.updateSettings(actor, patch);
        res.look = true;
      }
      return res;
    });
  }

  return { parseCsv, fromCsv, previewProducts, importCsv, previewLegacy, importLegacy, exportCatalogue, previewCatalogue, importCatalogue };
}

module.exports = { createImporter, parseCsv };
