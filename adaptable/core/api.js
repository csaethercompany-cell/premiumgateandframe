'use strict';
/* The only door between the screens and the business rules.
 * The screen sends a method name and arguments; this file keeps who is signed in, so a screen
 * can never act as someone else. Methods not listed here cannot be called at all. */
const { createService } = require('./service');
const { createImporter } = require('./importer');

/* Methods anyone may call before signing in. */
const PUBLIC = {
  publicSettings: s => s.publicSettings(),
  listUsersForLogin: s => s.listUsersForLogin(),
  listBranches: s => s.listBranches()
};

/* Methods that need a signed-in user: fn(service, actor, args). */
const SIGNED_IN = {
  me: (s, a) => ({ id: a.id, name: a.name, role: a.role, tourDone: !!a.tour_done }),
  updateSettings: (s, a, x) => s.updateSettings(a, x),
  addBranch: (s, a, x) => s.addBranch(a, x),
  listUsers: (s, a) => s.listUsers(a),
  addUser: (s, a, x) => s.addUser(a, x),
  updateUser: (s, a, x) => s.updateUser(a, x),
  markTourDone: (s, a) => s.markTourDone(a),
  resetTour: (s, a) => s.resetTour(a),
  listProducts: (s, a, x) => s.listProducts(x),
  productDetail: (s, a, x) => s.productDetail(x && x.code),
  upsertProduct: (s, a, x) => s.upsertProduct(a, x),
  listSuppliers: s => s.listSuppliers(),
  addSupplier: (s, a, x) => s.addSupplier(a, x),
  openBatches: (s, a, x) => s.openBatches(x.code, x.branchId),
  addOpeningStock: (s, a, x) => s.addOpeningStock(a, x),
  createPO: (s, a, x) => s.createPO(a, x),
  listPOs: s => s.listPOs(),
  cancelPO: (s, a, x) => s.cancelPO(a, x && x.id),
  receiveGoods: (s, a, x) => s.receiveGoods(a, x),
  quote: (s, a, x) => s.quote(x && x.lines),
  completeSale: (s, a, x) => s.completeSale(a, x),
  getSale: (s, a, x) => s.getSale(x && x.id),
  listSales: (s, a, x) => s.listSales(x),
  requestAdjustment: (s, a, x) => s.requestAdjustment(a, x),
  requestTransfer: (s, a, x) => s.requestTransfer(a, x),
  requestVoid: (s, a, x) => s.requestVoid(a, x),
  listRequests: (s, a, x) => s.listRequests(x),
  decide: (s, a, x) => s.decide(a, x),
  cancelRequest: (s, a, x) => s.cancelRequest(a, x && x.id),
  listTransfers: (s, a, x) => s.listTransfers(x),
  receiveTransfer: (s, a, x) => s.receiveTransfer(a, x),
  resolveShortfall: (s, a, x) => s.resolveShortfall(a, x),
  addExpense: (s, a, x) => s.addExpense(a, x),
  listExpenses: s => s.listExpenses(),
  stockValuation: s => s.stockValuation(),
  inTransit: s => s.inTransit(),
  profitAndLoss: (s, a, x) => s.profitAndLoss(x),
  auditLog: (s, a, x) => s.auditLog(a, x && x.limit)
};

function createApi(db, opts) {
  const service = createService(db, opts);
  const importer = createImporter(service, db);
  let sessionUserId = null;

  function actor() {
    const u = sessionUserId && service.userById(sessionUserId);
    if (!u || !u.active) { sessionUserId = null; throw new service.UserError('Please sign in.'); }
    return u;
  }

  const handlers = Object.assign({}, PUBLIC, {
    setup: (s, x) => { const r = s.setup(x); sessionUserId = r.ownerId; return r; },
    login: (s, x) => { const r = s.login(x.userId, x.pin); if (r.ok) sessionUserId = r.user.id; return r; },
    logout: () => { sessionUserId = null; return true; },
    /* An admin at the till approves with their own PIN, without the cashier signing out. */
    approveWithPin: (s, x) => {
      const admin = s.approverByPin(String(x.pin || ''));
      if (!admin) throw new s.UserError('That PIN does not belong to an owner or admin.');
      return s.decide(admin, { requestId: x.requestId, approve: x.approve !== false, note: x.note });
    },
    previewCsv: (s, x) => { actor(); return importer.previewProducts(importer.fromCsv(x.text)); },
    importCsv: (s, x) => importer.importCsv(actor(), x.text),
    previewLegacy: (s, x) => { actor(); return importer.previewLegacy(x.data); },
    importLegacy: (s, x) => importer.importLegacy(actor(), x.data)
  });

  /* Returns {ok:true, value} or {ok:false, error}. Errors meant for people keep their message;
   * anything unexpected is reported plainly and logged. */
  function call(method, args) {
    try {
      if (Object.prototype.hasOwnProperty.call(SIGNED_IN, method)) return { ok: true, value: SIGNED_IN[method](service, actor(), args || {}) };
      if (Object.prototype.hasOwnProperty.call(handlers, method)) return { ok: true, value: handlers[method](service, args || {}) };
      return { ok: false, error: 'Unknown action: ' + method };
    } catch (e) {
      if (e && e.userError) return { ok: false, error: e.message };
      console.error('[adaptable] ' + method + ' failed:', e);
      return { ok: false, error: 'Something went wrong and nothing was saved. Details: ' + (e && e.message) };
    }
  }

  return { call, service, importer, signedInUserId: () => sessionUserId };
}

module.exports = { createApi };
