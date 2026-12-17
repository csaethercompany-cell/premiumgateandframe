'use strict';
/* The only door between the screens and the business rules.
 * The screen sends a method name and arguments; this file keeps who is signed in, so a screen
 * can never act as someone else. Methods not listed here cannot be called at all. */
const { createService } = require('./service');
const { createImporter } = require('./importer');
const { createSyncClient } = require('./sync');
const { createMpesa } = require('./mpesa');
const APP_VERSION = require('../package.json').version;

/* Methods anyone may call before signing in. */
const PUBLIC = {
  publicSettings: s => s.publicSettings(),
  listUsersForLogin: s => s.listUsersForLogin(),
  requestAccount: (s, x) => s.requestAccount(x || {}),
  listBranches: s => s.listBranches()
};
const APPROVER_ROLES = ['owner', 'admin'];
function needRole(a, roles, what) { if (roles.indexOf(a.role) < 0) { const e = new Error('Only ' + roles.join(' or ') + ' users can ' + what + '.'); e.userError = true; throw e; } }

/* Methods that need a signed-in user: fn(service, actor, args). */
const SIGNED_IN = {
  me: (s, a) => s.meInfo(a),
  setMyPrefs: (s, a, x) => s.setMyPrefs(a, x || {}),
  listAccountRequests: (s, a) => s.listAccountRequests(a),
  decideAccount: (s, a, x) => s.decideAccount(a, x || {}),
  updateSettings: (s, a, x) => s.updateSettings(a, x),
  addBranch: (s, a, x) => s.addBranch(a, x),
  listUsers: (s, a) => s.listUsers(a),
  addUser: (s, a, x) => s.addUser(a, x),
  updateUser: (s, a, x) => s.updateUser(a, x),
  markTourDone: (s, a) => s.markTourDone(a),
  resetTour: (s, a) => s.resetTour(a),
  listProducts: (s, a, x) => s.listProducts(x),
  productDetail: (s, a, x) => s.productDetail(x && x.code),
  productHistory: (s, a, x) => s.productHistory(x && x.code, { showCost: ['owner', 'admin', 'accountant'].indexOf(a.role) >= 0 }),
  checkNumbers: (s, a) => { needRole(a, ['owner', 'admin', 'accountant'], 'run the number check'); return s.checkNumbers(); },
  upsertProduct: (s, a, x) => s.upsertProduct(a, x),
  listSuppliers: s => s.listSuppliers(),
  supplierBalances: (s, a) => { needRole(a, ['owner', 'admin', 'accountant'], 'see what is owed to suppliers'); return s.supplierBalances(); },
  supplierStatement: (s, a, x) => { needRole(a, ['owner', 'admin', 'accountant'], 'see supplier statements'); return s.supplierStatement(x && x.supplier); },
  paySupplier: (s, a, x) => s.paySupplier(a, x || {}),
  addSupplier: (s, a, x) => s.addSupplier(a, x),
  openBatches: (s, a, x) => s.openBatches(x.code, x.branchId),
  addOpeningStock: (s, a, x) => s.addOpeningStock(a, x),
  createPO: (s, a, x) => s.createPO(a, x),
  listPOs: s => s.listPOs(),
  whatToOrder: (s, a, x) => s.whatToOrder(a, x || {}),
  cancelPO: (s, a, x) => s.cancelPO(a, x && x.id),
  receiveGoods: (s, a, x) => s.receiveGoods(a, x),
  listReceipts: (s, a, x) => s.listReceipts(a, x),
  returnToSupplier: (s, a, x) => s.returnToSupplier(a, x),
  payLayby: (s, a, x) => s.payLayby(a, x),
  collectLayby: (s, a, x) => s.collectLayby(a, x),
  quote: (s, a, x) => s.quote(x && x.lines, { customerId: x && x.customerId, quoteId: x && x.quoteId, points: x && x.points }),
  customerPoints: (s, a, x) => s.customerPoints(a, x || {}),
  adjustPoints: (s, a, x) => s.adjustPoints(a, x || {}),
  saveQuote: (s, a, x) => s.saveQuote(a, x || {}),
  getQuote: (s, a, x) => s.getQuote(x && x.id),
  listQuotes: (s, a, x) => s.listQuotes(x),
  cancelQuote: (s, a, x) => s.cancelQuote(a, x && x.id),
  listCustomers: (s, a, x) => s.listCustomers(x),
  saveCustomer: (s, a, x) => s.saveCustomer(a, x || {}),
  customerStatement: (s, a, x) => s.customerStatement(x && x.id),
  receiveCustomerPayment: (s, a, x) => s.receiveCustomerPayment(a, x || {}),
  refundDeposit: (s, a, x) => s.refundDeposit(a, x || {}),
  holdSale: (s, a, x) => s.holdSale(a, x || {}),
  listHeld: (s, a, x) => s.listHeld(x && x.branchId),
  takeHeld: (s, a, x) => s.takeHeld(a, x && x.id),
  requestReturn: (s, a, x) => s.requestReturn(a, x || {}),
  openShift: (s, a, x) => s.openShift(a, x || {}),
  closeShift: (s, a, x) => s.closeShift(a, x || {}),
  shiftStatus: (s, a, x) => s.shiftStatus(x && x.branchId),
  listShifts: (s, a, x) => s.listShifts(x),
  takeOverShift: (s, a, x) => s.takeOverShift(a, x || {}),
  staffOverview: (s, a) => s.staffOverview(a),
  completeSale: (s, a, x) => s.completeSale(a, x),
  getSale: (s, a, x) => s.getSale(x && x.id),
  listSales: (s, a, x) => s.listSales(x),
  salesBook: (s, a, x) => { needRole(a, ['owner', 'admin', 'accountant'], 'download the sales book'); return s.salesBook(x, { showCost: true }); },
  requestAdjustment: (s, a, x) => s.requestAdjustment(a, x),
  requestTransfer: (s, a, x) => s.requestTransfer(a, x),
  requestVoid: (s, a, x) => s.requestVoid(a, x),
  listRequests: (s, a, x) => s.listRequests(x),
  decide: (s, a, x) => s.decide(a, x),
  cancelRequest: (s, a, x) => s.cancelRequest(a, x && x.id),
  listTransfers: (s, a, x) => s.listTransfers(x),
  receiveTransfer: (s, a, x) => s.receiveTransfer(a, x),
  resolveShortfall: (s, a, x) => s.resolveShortfall(a, x),
  addExpense: (s, a, x) => s.addExpense(a, x || {}),
  askExpense: (s, a, x) => s.askExpense(a, x || {}),
  payExpense: (s, a, x) => s.payExpense(a, x || {}),
  listAgents: (s, a, x) => s.listAgents(x),
  saveAgent: (s, a, x) => s.saveAgent(a, x || {}),
  addCommission: (s, a, x) => s.addCommission(a, x || {}),
  listCommissions: (s, a, x) => s.listCommissions(a, x || {}),
  changeCommission: (s, a, x) => s.changeCommission(a, x || {}),
  payCommission: (s, a, x) => s.payCommission(a, x || {}),
  commissionReport: (s, a, x) => s.commissionReport(a, x || {}),
  declineExpense: (s, a, x) => s.declineExpense(a, x || {}),
  cancelExpense: (s, a, x) => s.cancelExpense(a, x || {}),
  listExpenses: (s, a, x) => s.listExpenses(a, x),
  expenseSummary: (s, a, x) => s.expenseSummary(a, x),
  expensesWaiting: (s, a) => (['owner', 'admin', 'accountant'].indexOf(a.role) >= 0 ? s.expensesWaiting() : 0),
  daySheet: (s, a, x) => s.daySheet(a, x),
  openJob: (s, a, x) => s.openJob(a, x || {}),
  sendToJob: (s, a, x) => s.sendToJob(a, x || {}),
  bringBackFromJob: (s, a, x) => s.bringBackFromJob(a, x || {}),
  closeJob: (s, a, x) => s.closeJob(a, x || {}),
  listJobs: (s, a, x) => s.listJobs(a, x || {}),
  getJob: (s, a, x) => s.getJob(a, x && x.id),
  /* A problem someone reported from the Help desk is kept in the activity record, so the owner can see it too. */
  reportProblem: (s, a, x) => { const t = String((x && x.text) || '').trim().slice(0, 1000); if (!t) throw new s.UserError('Write what went wrong.'); s.auditNote(a, 'support.problem', null, { text: t, screen: String((x && x.screen) || '').slice(0, 40) }); return true; },
  stockValuation: s => s.stockValuation(),
  expiryReport: (s, a, x) => s.expiryReport(x),
  inTransit: s => s.inTransit(),
  profitAndLoss: (s, a, x) => s.profitAndLoss(x),
  auditLog: (s, a, x) => s.auditLog(a, x && x.limit),
  setWebPassword: (s, a, x) => s.setWebPassword(a, x),
  setLicence: (s, a, x) => s.setLicence(a, x)
};

/* opts.autoSync: sync with the cloud every 20 seconds and soon after each change.
 * opts.onEvents(list): called with news from other computers (transfers on the way, decisions). */
function createApi(db, opts) {
  const o = opts || {};
  const mpesa = createMpesa(db, { fetch: o.mpesaFetch });
  const service = createService(db, Object.assign({}, o, { useMpesa: mpesa.useForSale }));
  const importer = createImporter(service, db);
  const cloud = createSyncClient(db, service);
  // Who is signed in. The computer's own window has one session; each phone on the shop Wi-Fi gets its own.
  const main = { userId: null };
  let cur = main;
  let events = [], soon = null;

  function syncAndReport() {
    return cloud.syncNow().then(r => {
      if (r && r.events && r.events.length) { events = events.concat(r.events).slice(-50); if (o.onEvents) o.onEvents(r.events); }
      return r;
    });
  }
  function syncSoon() {
    if (!o.autoSync || soon || !db.get('SELECT 1 AS x FROM sync_outbox LIMIT 1') || !cloud.status().linked) return;
    soon = setTimeout(() => { soon = null; syncAndReport().catch(() => { /* shown as the sync status */ }); }, 1500);
  }
  if (o.autoSync) setInterval(() => { if (cloud.status().linked) syncAndReport().catch(() => {}); }, 20000).unref();
  function status() {
    const st = cloud.status();
    if (st.linked) { const b = db.get('SELECT name FROM branches WHERE id=?', [st.branchId]); st.branchName = b ? b.name : ''; }
    return st;
  }

  function actor() {
    const u = cur.userId && service.userById(cur.userId);
    if (!u || !u.active) { cur.userId = null; throw new service.UserError('Please sign in.'); }
    return u;
  }

  const handlers = Object.assign({}, PUBLIC, {
    setup: (s, x) => { if (cur.phone) throw new s.UserError('Set up Liquid on the computer.'); const r = s.setup(x); cur.userId = r.ownerId; return r; },
    login: (s, x) => { const r = s.login(x.userId, x.pin); if (r.ok) { cur.userId = r.user.id; if (cur.phone) s.auditNote(r.user, 'phone.signin', null, { from: cur.phone }); } return r; },
    logout: () => { cur.userId = null; return true; },
    /* An admin at the till approves with their own PIN, without the cashier signing out. */
    approveWithPin: (s, x) => {
      const admin = s.approverByPin(String(x.pin || ''));
      if (!admin) throw new s.UserError('That PIN does not belong to an owner or admin.');
      return s.decide(admin, { requestId: x.requestId, approve: x.approve !== false, note: x.note });
    },
    previewCsv: (s, x) => { actor(); return importer.previewProducts(importer.fromCsv(x.text)); },
    importCsv: (s, x) => importer.importCsv(actor(), x.text),
    previewLegacy: (s, x) => { actor(); return importer.previewLegacy(x.data); },
    importLegacy: (s, x) => importer.importLegacy(actor(), x.data),
    exportCatalogue: () => { actor(); return importer.exportCatalogue(); },
    previewCatalogue: (s, x) => { actor(); return importer.previewCatalogue(x.base64); },
    importCatalogue: (s, x) => importer.importCatalogue(actor(), x.base64, { look: !!x.look }),
    /* Which branch this computer serves, if it is linked to the cloud. Needed before sign-in. */
    deviceInfo: () => { const st = cloud.status(); return { linked: st.linked, branchId: st.linked ? st.branchId : null, version: APP_VERSION }; },
    /* A fresh computer joins an existing business with a code. */
    cloudJoin: (s, x) => cloud.join({ cloudUrl: x.cloudUrl, code: x.code, deviceName: x.deviceName }).then(() => status()),
    syncStatus: () => { actor(); return status(); },
    syncNow: () => { actor(); return syncAndReport().then(() => status()); },
    /* News from other computers since the screen last asked. */
    takeEvents: () => { actor(); const e = events; events = []; return e; },
    cloudActivate: (s, x) => { const a = actor(); needRole(a, ['owner'], 'link the business to the cloud');
      return cloud.activate({ cloudUrl: x.cloudUrl, companyKey: x.companyKey, branchId: x.branchId, deviceName: x.deviceName }).then(() => status()); },
    mpesaConfig: () => { const a = actor(); needRole(a, APPROVER_ROLES, 'see payment settings');
      const c = mpesa.publicConfig(); const li = cloud.status();
      c.suggestedCallback = li.linked && /^https:/.test(li.cloudUrl) ? li.cloudUrl + '/mpesa/callback/' + li.companyId : ''; return c; },
    mpesaSave: (s, x) => { const a = actor(); needRole(a, APPROVER_ROLES, 'change payment settings'); const r = mpesa.saveConfig(x); s.auditNote(a, 'mpesa.settings', null); return r; },
    mpesaClear: () => { const a = actor(); needRole(a, APPROVER_ROLES, 'change payment settings'); return mpesa.clearConfig(); },
    mpesaReady: () => { actor(); return mpesa.publicConfig().configured; },
    mpesaPush: (s, x) => { actor(); return mpesa.push({ phone: x.phone, amountCents: x.amountCents, accountRef: x.accountRef }); },
    mpesaCheck: (s, x) => { actor(); return mpesa.check(x.checkoutId); },
    /* Paid prompts not yet used for a sale (for example the till was closed before finishing). */
    mpesaUnused: () => { actor(); return db.all("SELECT checkout_id AS checkoutId, amount_cents AS amountCents, phone, created_at AS at FROM mpesa_requests WHERE status='paid' AND sale_id IS NULL ORDER BY created_at DESC LIMIT 20"); },
    cloudJoinCode: (s, x) => { const a = actor(); needRole(a, APPROVER_ROLES, 'link computers'); return cloud.joinCode(x.branchId); }
  });

  /* Returns {ok:true, value} or {ok:false, error}, or a promise of that for actions that talk to
   * the cloud. Errors meant for people keep their message; anything unexpected is reported plainly and logged. */
  // Told after every call that went through (Liquid HQ sends what changed within a moment; it skips reads cheaply).
  let onChange = o.onChange || null;
  function changed(method) { if (onChange) { try { onChange(method); } catch (e) { /* never in the way of the till */ } } }
  function failed(method, e) {
    if (e && e.userError) return { ok: false, error: e.message };
    console.error('[adaptable] ' + method + ' failed:', e);
    return { ok: false, error: 'Something went wrong and nothing was saved. Details: ' + (e && e.message) };
  }
  // Linking or joining the cloud changes the whole computer, so it is only done at the computer itself.
  const COMPUTER_ONLY = ['cloudJoin', 'cloudActivate', 'cloudJoinCode', 'mpesaSave', 'mpesaClear', 'importLegacy', 'importCatalogue'];
  // The company design (look, colours, logo, name on receipts) is set on the shop computer only, so every
  // phone shows what the main computer chose. Each person still picks their own look (setMyPrefs).
  const DESIGN_KEYS = ['look', 'company', 'receipt', 'invoice'];
  function callAs(st, method, args) {
    cur = st;
    if (st.phone && COMPUTER_ONLY.indexOf(method) >= 0) return { ok: false, error: 'This can only be done on the computer itself, not on a phone.' };
    if (st.phone && method === 'updateSettings' && args && DESIGN_KEYS.some(k => args[k] !== undefined)) return { ok: false, error: 'The company design is changed on the main shop computer only. Your own look is under Design, My look.' };
    if (st.onlyUser) {
      // An employee's own phone: only that person signs in on it, and it cannot set Liquid up or change settings.
      if (method === 'login' && (args || {}).userId !== st.onlyUser) return { ok: false, error: 'This phone belongs to ' + ((service.userById(st.onlyUser) || {}).name || 'someone else') + '. Only they can sign in on it.' };
      if (method === 'setup' || method === 'updateSettings' || method === 'requestAccount') return { ok: false, error: 'This is done on the main shop computer.' };
      if (method === 'listUsersForLogin') { const r = call1(method, args); if (r.ok) r.value = r.value.filter(u => u.id === st.onlyUser); return r; }
    }
    return call1(method, args);
  }
  function call(method, args) { return callAs(main, method, args); }
  function call1(method, args) {
    try {
      let value;
      if (Object.prototype.hasOwnProperty.call(SIGNED_IN, method)) value = SIGNED_IN[method](service, actor(), args || {});
      else if (Object.prototype.hasOwnProperty.call(handlers, method)) value = handlers[method](service, args || {});
      else return { ok: false, error: 'Unknown action: ' + method };
      if (value && typeof value.then === 'function') return value.then(v => { changed(method); return { ok: true, value: v }; }, e => failed(method, e));
      syncSoon();
      changed(method);
      return { ok: true, value };
    } catch (e) {
      return failed(method, e);
    }
  }

  /* A separate sign-in for one phone. label says where it is from (shown in the activity record). */
  function phoneSession(label, userId, opts) {
    // userId: a phone that was signed in before this computer restarted (Liquid HQ keeps it), if still active.
    // opts.onlyUser: an employee's own phone, where only that person can sign in.
    const only = opts && opts.onlyUser ? String(opts.onlyUser) : null;
    const u = userId && (!only || userId === only) && service.userById(userId);
    const st = { userId: u && u.active ? u.id : null, phone: String(label || 'phone'), onlyUser: only };
    return { call: (m, a) => callAs(st, m, a), userId: () => st.userId };
  }
  return { call, phoneSession, service, importer, cloud, mpesa, signedInUserId: () => main.userId, setOnChange: fn => { onChange = fn; } };
}

module.exports = { createApi };
