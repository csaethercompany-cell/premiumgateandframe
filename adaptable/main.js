'use strict';
/* Adaptable desktop app (Electron main process).
 * Holds the database, the signed-in user, printing, backups and cloud sync.
 *
 * Options, for trying several branches and the cloud on one computer:
 *   --profile=NAME   keep this copy's data apart (one profile acts as one shop computer)
 *   --cloud          run Adaptable Cloud on this computer (http://127.0.0.1:8787) instead of a shop */
const { app, BrowserWindow, ipcMain, dialog, Menu, Notification, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { openDb } = require('./core/db');
const { createApi } = require('./core/api');
const { createPhoneAccess, cleanAddress } = require('./core/phone');
const { createHq } = require('./core/hq');

let win = null, api = null, db = null;

const argValue = name => {
  const a = process.argv.find(x => x === '--' + name || x.startsWith('--' + name + '='));
  return a === undefined ? null : a.slice(name.length + 3);
};
const profile = (argValue('profile') || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30);
const cloudMode = argValue('cloud') !== null;
// --smoke-test=FILE: start with empty data in a temporary folder, check the screens load, write PASS or FAIL to FILE, quit.
// Used by the Windows build check so every installer is proven to start on a real Windows machine.
const smokeFile = argValue('smoke-test');
// Must happen before anything reads userData; the single-instance lock is per folder too.
// The product is now called Liquid, but its data stays in the Adaptable folder so nothing is lost on upgrade.
if (smokeFile) app.setPath('userData', path.join(app.getPath('temp'), 'Adaptable-smoke-' + process.pid));
else if (cloudMode) app.setPath('userData', path.join(app.getPath('appData'), 'Adaptable-Cloud'));
else if (profile) app.setPath('userData', path.join(app.getPath('appData'), 'Adaptable-' + profile));
else app.setPath('userData', path.join(app.getPath('appData'), 'Adaptable'));
app.setAppUserModelId('com.csaethervision.adaptable');

/* If anything goes wrong while starting, say so in a window and keep a log, instead of closing silently. */
function logError(where, e) {
  const msg = new Date().toISOString() + ' ' + where + ': ' + (e && e.stack || e) + '\n';
  try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.appendFileSync(path.join(app.getPath('userData'), 'adaptable-errors.log'), msg); } catch (x) { /* nothing more to do */ }
  return msg;
}
function startupFailed(e) {
  logError('startup', e);
  if (smokeFile) { try { fs.writeFileSync(smokeFile, 'FAIL ' + (e && e.stack || e)); } catch (x) { /* ignore */ } app.exit(1); return; }
  dialog.showErrorBox('Liquid could not start',
    'Something stopped Liquid from starting:\n\n' + (e && e.message || e) +
    '\n\nA note of this was saved in:\n' + path.join(app.getPath('userData'), 'adaptable-errors.log') +
    '\n\nPlease send that file, or a photo of this message, to Csaether Vision.');
  app.exit(1);
}
process.on('uncaughtException', e => logError('uncaught', e));

function dataDir() { return path.join(app.getPath('userData'), 'data'); }

/* The key that locks the data file on disk. It is made once, at random, and stored wrapped by Windows
 * for this Windows account (safeStorage uses DPAPI), so a copied data file is unreadable elsewhere.
 * Where the system offers no protected storage, the file stays unencrypted rather than unopenable. */
function dataKey() {
  const { safeStorage } = require('electron');
  const kf = path.join(dataDir(), 'data.key');
  if (!safeStorage.isEncryptionAvailable()) return null;
  if (fs.existsSync(kf)) return Buffer.from(safeStorage.decryptString(fs.readFileSync(kf)), 'base64');
  const key = require('crypto').randomBytes(32);
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(kf, safeStorage.encryptString(key.toString('base64')));
  return key;
}
function backupDir() { return path.join(app.getPath('userData'), 'backups'); }

/* One automatic copy per day, the last 30 days kept. */
function dailyBackup() {
  try {
    fs.mkdirSync(backupDir(), { recursive: true });
    const file = path.join(backupDir(), 'adaptable-' + new Date().toISOString().slice(0, 10) + '.sqlite');
    if (!fs.existsSync(file)) fs.writeFileSync(file, db.fileBytes());
    const all = fs.readdirSync(backupDir()).filter(f => /^adaptable-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
    all.slice(0, Math.max(0, all.length - 30)).forEach(f => fs.unlinkSync(path.join(backupDir(), f)));
  } catch (e) { console.error('[adaptable] daily backup failed', e); }
}

// Right-click gives the usual Cut, Copy, Paste and Select all, as in any Windows program. The app has no menu bar,
// and Electron shows no right-click menu of its own, so without this nothing happens on a right-click.
// Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A and Ctrl+Z already work in every box without it.
function editMenu(wc) {
  wc.on('context-menu', (e, p) => {
    const f = p.editFlags || {}, hasText = !!(p.selectionText && p.selectionText.trim());
    const items = [];
    if (p.isEditable) {
      items.push({ label: 'Undo', role: 'undo', enabled: f.canUndo }, { label: 'Redo', role: 'redo', enabled: f.canRedo }, { type: 'separator' },
        { label: 'Cut', role: 'cut', enabled: f.canCut }, { label: 'Copy', role: 'copy', enabled: f.canCopy },
        { label: 'Paste', role: 'paste', enabled: f.canPaste }, { type: 'separator' }, { label: 'Select all', role: 'selectAll' });
    } else if (hasText) {
      items.push({ label: 'Copy', role: 'copy' }, { type: 'separator' }, { label: 'Select all', role: 'selectAll' });
    } else return;
    Menu.buildFromTemplate(items).popup({ window: BrowserWindow.fromWebContents(wc) || undefined });
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 820, minWidth: 1024, minHeight: 640, show: false, backgroundColor: '#f6f7f9',
    title: 'Liquid' + (profile ? ' - ' + profile : ''), icon: path.join(__dirname, 'ui', 'brand', 'fall', 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.removeMenu();
  editMenu(win.webContents);
  // Keep the profile name in the title bar so test windows are easy to tell apart.
  if (profile) win.on('page-title-updated', e => e.preventDefault());
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Screens may not open other sites or windows.
  // Only two kinds of link leave the app: an email to support and a WhatsApp chat. They open in the
  // computer's own email app or browser; nothing else can open a window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^mailto:/i.test(url) || /^https:\/\/wa\.me\/\d+/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  if (smokeFile) {
    const finish = (ok, detail) => { try { fs.writeFileSync(smokeFile, (ok ? 'PASS ' : 'FAIL ') + detail); } catch (x) { /* ignore */ } app.exit(ok ? 0 : 1); };
    win.webContents.on('did-fail-load', (e, code, desc) => finish(false, 'load ' + code + ' ' + desc));
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      try {
        const r = await win.webContents.executeJavaScript("(async () => JSON.stringify({ shell: typeof A === 'object', setup: !!document.querySelector('.wizard'), info: await A.call('deviceInfo') }))()");
        const o = JSON.parse(r);
        // Reports whether the data file on disk is encrypted (it starts with LQENC1) and whether it reopens with the stored key.
        await db.flush();
        const f = path.join(dataDir(), 'adaptable.sqlite');
        const head = fs.existsSync(f) ? fs.readFileSync(f).subarray(0, 6).toString('latin1') : 'none';
        let reopen = 'skipped';
        try { const again = await openDb(f, undefined, { key: dataKey() }); reopen = again.get("SELECT value FROM meta WHERE key='schema_version'").value; again.close(); } catch (e) { reopen = 'FAILED ' + e.message; }
        finish(o.shell && o.setup && !/^FAILED/.test(reopen), r.slice(0, -1) + ',"encrypted":' + JSON.stringify(db.encrypted) + ',"fileStarts":' + JSON.stringify(head) + ',"reopenSchema":' + JSON.stringify(reopen) + ',"saver":' + JSON.stringify(db.bg ? { worker: !!db.bg.worker, failures: db.bg.failures, error: db.bg.lastError } : 'none') + '}');
      } catch (e) { finish(false, String(e && e.stack || e)); }
    }, 4000));
    setTimeout(() => finish(false, 'timed out'), 60000);
  }
}

ipcMain.handle('api', (e, method, args) => api.call(String(method), args));

ipcMain.handle('printers', async () => (await win.webContents.getPrintersAsync()).map(p => ({ name: p.name, isDefault: p.isDefault })));

/* Prints a receipt. widthMm is 58 or 80. With a printer name it prints straight away;
 * without one Windows asks which printer to use.
 * Answers { ok, reason }: reason 'not-found' when the chosen printer is not installed or not connected,
 * 'cancelled' when the person closed the Windows print window, otherwise the printer's own message. */
function printOnce(html, o, withSize) {
  return new Promise(resolve => {
    const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
    let done = false;
    const finish = r => { if (done) return; done = true; clearTimeout(timer); if (!pw.isDestroyed()) pw.destroy(); resolve(r); };
    // A printer that never answers (switched off, cable out) must not leave the till waiting.
    const timer = setTimeout(() => finish({ ok: false, reason: 'The printer did not answer. Check that it is switched on and connected.' }), o.printer ? 45000 : 600000);
    pw.webContents.once('did-finish-load', () => {
      // A4 papers (invoices, quotations, delivery notes) use the printer's normal margins; receipts use none.
      // Label sheets (exact) and label rolls (pageMm) are laid out to the millimetre, so they print with no margins.
      const opt = { silent: !!o.printer, deviceName: o.printer || undefined, printBackground: true, margins: { marginType: o.a4 && !o.exact ? 'default' : 'none' } };
      // Wide reports (the sales book, transfers) are laid out across the page.
      if (o.a4 && o.landscape) opt.landscape = true;
      const mm = o.pageMm && +o.pageMm.w > 0 && +o.pageMm.h > 0 ? { width: Math.round(o.pageMm.w * 1000), height: Math.round(o.pageMm.h * 1000) } : null;
      if (withSize) opt.pageSize = mm || (o.a4 ? 'A4' : { width: (o.widthMm || 80) * 1000, height: 297000 });
      pw.webContents.print(opt, (ok, reason) => finish({ ok, reason: ok ? null : String(reason || 'failed').toLowerCase().indexOf('cancel') >= 0 ? 'cancelled' : reason }));
    });
    pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(err => finish({ ok: false, reason: err.message }));
  });
}
ipcMain.handle('print', async (e, html, opts) => {
  const o = opts || {};
  if (o.printer) {
    const list = await win.webContents.getPrintersAsync();
    if (!list.some(p => p.name === o.printer)) return { ok: false, reason: 'not-found' };
  }
  let r = await printOnce(html, o, true);
  // Some office printers refuse a receipt-sized page: print again on the printer's own paper size.
  if (!r.ok && r.reason !== 'cancelled' && !/did not answer/.test(r.reason || '')) r = await printOnce(html, o, false);
  return r;
});

/* Only an owner or admin who is signed in may take a readable copy of the whole business, or put one back. */
function signedInRole() { const id = api && api.signedInUserId(); const u = id && api.service.userById(id); return u && u.active ? u.role : null; }

/* Phone access (Settings > Phone): owner or admin only, off again whenever Liquid restarts. */
let phone = null;
ipcMain.handle('phone', async (e, action) => {
  const role = signedInRole();
  if (['owner', 'admin'].indexOf(role) < 0) return { ok: false, error: 'Only an owner or admin can turn phone access on or off.' };
  if (!phone) phone = createPhoneAccess(api, { uiDir: path.join(__dirname, 'ui') });
  try {
    const who = api.service.userById(api.signedInUserId());
    if (action === 'on') { const st = await phone.start(); api.service.auditNote(who, 'phone.on', null, { port: st.port }); return { ok: true, value: st }; }
    if (action === 'off') { const st = await phone.stop(); api.service.auditNote(who, 'phone.off', null, null); return { ok: true, value: st }; }
    return { ok: true, value: phone.status() };
  } catch (err) { return { ok: false, error: err.userError ? err.message : 'Phone access could not start: ' + err.message }; }
});

/* Phone from anywhere (Settings > Phone): owner or admin only. Unlike the Wi-Fi door it stays on across
 * restarts, with the same link, because a phone away from the shop cannot scan a new code. Kept in
 * anywhere.json beside the data: on/off, the secret part of the link and the https address. */
let anywhere = null;
function anywhereFile() { return path.join(app.getPath('userData'), 'anywhere.json'); }
function anywhereRead() {
  try { const x = JSON.parse(fs.readFileSync(anywhereFile(), 'utf8')); return { on: !!x.on, secret: /^[a-f0-9]{32}$/.test(x.secret || '') ? x.secret : null, address: cleanAddress(x.address) || '' }; }
  catch (e) { return { on: false, secret: null, address: '' }; }
}
function anywhereWrite(x) {
  const f = anywhereFile(), tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(x), { mode: 0o600 }); fs.renameSync(tmp, f);
}
async function anywhereStart(conf) {
  if (anywhere) await anywhere.stop();
  anywhere = createPhoneAccess(api, { uiDir: path.join(__dirname, 'ui'), anywhere: true, secret: conf.secret, address: conf.address });
  const st = await anywhere.start();
  if (conf.secret !== anywhere._secretForTest()) { conf.secret = anywhere._secretForTest(); anywhereWrite(conf); }
  return st;
}
function anywhereStatus(conf) {
  const st = anywhere ? anywhere.status() : { on: false, phones: 0, url: null };
  return Object.assign(st, { address: conf.address || null, wanted: conf.on });
}
ipcMain.handle('anywhere', async (e, action, arg) => {
  const role = signedInRole();
  if (['owner', 'admin'].indexOf(role) < 0) return { ok: false, error: 'Only an owner or admin can change phone access from anywhere.' };
  const who = api.service.userById(api.signedInUserId());
  const conf = anywhereRead();
  try {
    if (action === 'address') {
      const a = cleanAddress(arg);
      if (a === null) return { ok: false, error: 'Type the https address of your tunnel, for example liquid.premiumgateandframe.com' };
      conf.address = a; anywhereWrite(conf);
      if (anywhere) anywhere.setAddress(a);
      api.service.auditNote(who, 'anywhere.address', null, { address: a });
    } else if (action === 'on') {
      if (!conf.address) return { ok: false, error: 'Type the address first.' };
      conf.on = true; anywhereWrite(conf); await anywhereStart(conf);
      api.service.auditNote(who, 'anywhere.on', null, { address: conf.address });
    } else if (action === 'off') {
      conf.on = false; anywhereWrite(conf);
      if (anywhere) { await anywhere.stop(); anywhere = null; }
      api.service.auditNote(who, 'anywhere.off', null, null);
    } else if (action === 'renew') {
      conf.secret = null; anywhereWrite(conf);
      if (conf.on) await anywhereStart(conf);
      api.service.auditNote(who, 'anywhere.renew', null, null);
    }
    return { ok: true, value: anywhereStatus(anywhereRead()) };
  } catch (err) { return { ok: false, error: err.userError ? err.message : 'Phone access from anywhere could not start: ' + err.message }; }
});

/* Liquid HQ (Settings > HQ): owner or admin only. The HQ settings, including the company's HQ key, are kept
 * in hq.json beside the data, locked with this computer's data key, so a copied file cannot be read elsewhere. */
let hq = null;
function hqFile() { return path.join(app.getPath('userData'), 'hq.json'); }
function hqStore() {
  const crypto = require('crypto');
  return {
    load() {
      try {
        const raw = fs.readFileSync(hqFile());
        const k = dataKey();
        if (!k) return raw[0] === 0x7b ? JSON.parse(raw.toString('utf8')) : null; // no Windows data protection: kept as the data file is
        const d = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12)); d.setAuthTag(raw.subarray(raw.length - 16));
        return JSON.parse(Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString('utf8'));
      } catch (e) { return null; }
    },
    save(conf) {
      const f = hqFile();
      if (!conf) { try { fs.unlinkSync(f); } catch (e) { /* already gone */ } return; }
      const k = dataKey();
      if (!k) { fs.writeFileSync(f + '.tmp', JSON.stringify(conf), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); return; }
      const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k, iv);
      const ct = Buffer.concat([c.update(JSON.stringify(conf)), c.final()]);
      fs.writeFileSync(f + '.tmp', Buffer.concat([iv, ct, c.getAuthTag()]), { mode: 0o600 }); fs.renameSync(f + '.tmp', f);
    }
  };
}
/* Receipts for sales made on a phone, printed here on the receipt printer. The window (ui/app.js) renders the receipt
   exactly as for a sale made here, and checks this computer's own switch (Settings, Receipt) for automatic printing;
   asked by hand from the phone ("Print at the shop") it always prints. The phone asks how it went (printStatus). */
const printJobs = new Map(); // saleId -> { state: waiting|printed|failed|off|other, reason, at }
function shopPrint(saleId, how) {
  const h = how || {};
  const set = (state, reason) => { printJobs.set(saleId, { state, reason: reason || null, at: Date.now() }); if (printJobs.size > 200) printJobs.delete(printJobs.keys().next().value); return printJobs.get(saleId); };
  if (!win || win.isDestroyed()) return set('failed', 'Liquid is not open on the shop computer.');
  let sale;
  try { sale = api.service.getSale(saleId); } catch (e) { return set('failed', 'That sale was not found on the shop computer.'); }
  const job = set('waiting');
  win.webContents.send('phone-print', { saleId: sale.id, sale, auto: !!h.auto, copy: !!h.copy });
  setTimeout(() => { const j = printJobs.get(sale.id); if (j === job && j.state === 'waiting') set('failed', 'The shop computer did not finish printing in time. Check the receipt printer.'); }, 60000);
  return job;
}
function printStatus(saleId) { return printJobs.get(saleId) || { state: 'none' }; }
ipcMain.on('phone-print-done', (e, saleId, r) => {
  const x = r || {};
  printJobs.set(String(saleId), { state: x.skipped === 'off' ? 'off' : x.skipped === 'other' ? 'other' : x.ok ? 'printed' : 'failed', reason: x.reason || x.branch || null, at: Date.now() });
});
function startHq() {
  if (!hq && api) {
    hq = createHq(api.service, { store: hqStore(), appVersion: app.getVersion(), mpesa: api.mpesa, api, uiDir: path.join(__dirname, 'ui'), db: { exportBytes: () => db.exportBytes() }, shopPrint, printStatus });
    // Every sale or change made here reaches the owner's phone within a moment.
    api.setOnChange(() => hq.poke());
    hq.startLoop();
  }
  return hq;
}
ipcMain.handle('hq', async (e, action, arg) => {
  if (['owner', 'admin'].indexOf(signedInRole()) < 0) return { ok: false, error: 'Only an owner or admin can use Liquid HQ settings.' };
  const who = api.service.userById(api.signedInUserId());
  const h = startHq();
  try {
    const x = arg || {};
    if (action === 'create') return { ok: true, value: await h.create(who, { relay: x.relay, setupKey: x.setupKey, deviceName: x.deviceName || require('os').hostname() }) };
    if (action === 'join') return { ok: true, value: await h.join(who, { code: x.code, deviceName: x.deviceName || require('os').hostname() }) };
    if (action === 'phoneLink') { api.service.auditNote(who, 'hq.phone-link-shown', null, null); return { ok: true, value: h.phoneLink() }; }
    if (action === 'computerCode') { api.service.auditNote(who, 'hq.computer-code-shown', null, null); return { ok: true, value: h.computerCode() }; }
    if (action === 'renewPhone') return { ok: true, value: await h.renewPhone(who) };
    if (action === 'leave') return { ok: true, value: await h.leave(who) };
    if (action === 'staffLink') return { ok: true, value: await h.staffLink(who, { userId: x.userId, renew: !!x.renew }) };
    if (action === 'staffOff') return { ok: true, value: await h.staffOff(who, { userId: x.userId }) };
    if (action === 'sendNow') return { ok: true, value: await h.tick(true) };
    return { ok: true, value: h.status() };
  } catch (err) { return { ok: false, error: err.userError ? err.message : 'Liquid HQ: ' + err.message }; }
});

ipcMain.handle('backup', async () => {
  if (['owner', 'admin'].indexOf(signedInRole()) < 0) return { ok: false, error: 'Only an owner or admin can save a backup copy.' };
  const r = await dialog.showSaveDialog(win, { title: 'Save a backup copy', defaultPath: 'adaptable-backup-' + new Date().toISOString().slice(0, 10) + '.sqlite',
    filters: [{ name: 'Adaptable backup', extensions: ['sqlite'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  fs.writeFileSync(r.filePath, db.exportBytes());
  api.service.auditNote(api.service.userById(api.signedInUserId()), 'backup.saved', null, { file: path.basename(r.filePath) });
  return { ok: true, path: r.filePath };
});

/* Putting a backup back. Step 1 reads the chosen copy and says what is in it; nothing changes.
 * Step 2 (after the owner confirms) keeps the current data as a dated copy first, then puts the backup in place and restarts. */
let restoreBytes = null;
ipcMain.handle('restore-pick', async () => {
  if (signedInRole() !== 'owner') return { ok: false, error: 'Only the owner can put a backup back.' };
  // A computer linked to the cloud would send old data back up as if it were new; that needs support, not this button.
  if (api.cloud.status().linked) return { ok: false, error: 'This computer is linked to the cloud. Putting a backup back here needs Liquid support, so the other branches are not affected.' };
  const r = await dialog.showOpenDialog(win, { title: 'Choose a backup copy to put back', defaultPath: backupDir(), properties: ['openFile'], filters: [{ name: 'Liquid backup', extensions: ['sqlite'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false };
  try {
    let bytes = fs.readFileSync(r.filePaths[0]);
    const { isEncrypted, unseal } = require('./core/db');
    if (isEncrypted(bytes)) bytes = unseal(dataKey(), bytes);
    const tmp = path.join(app.getPath('temp'), 'liquid-restore-' + process.pid + '.sqlite');
    fs.writeFileSync(tmp, bytes);
    const check = await openDb(tmp);
    const info = check.get("SELECT (SELECT value FROM meta WHERE key='schema_version') AS schema, (SELECT COUNT(*) FROM sales) AS sales, (SELECT MAX(at) FROM sales) AS lastSale, (SELECT COUNT(*) FROM products) AS products");
    const co = check.get("SELECT value FROM settings WHERE key='company'");
    check.close(); fs.rmSync(tmp, { force: true });
    restoreBytes = bytes;
    return { ok: true, file: path.basename(r.filePaths[0]), company: co ? (JSON.parse(co.value).name || '') : '', sales: info.sales, lastSale: info.lastSale, products: info.products };
  } catch (e) {
    restoreBytes = null;
    return { ok: false, error: 'That file is not a Liquid backup this computer can open. ' + (e && e.message || '') };
  }
});
ipcMain.handle('restore-apply', async () => {
  if (signedInRole() !== 'owner' || !restoreBytes) return { ok: false, error: 'Choose the backup again.' };
  const file = path.join(dataDir(), 'adaptable.sqlite');
  fs.mkdirSync(backupDir(), { recursive: true });
  const keep = path.join(backupDir(), 'before-restore-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sqlite');
  await db.flush();
  fs.writeFileSync(keep, db.fileBytes());
  const owner = api.service.userById(api.signedInUserId());
  if (hq) hq.stopLoop();
  db.close();
  // Write the backup in place (encrypted with this computer's key) and start again on it.
  const { seal } = require('./core/db');
  const key = dataKey();
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, key ? seal(key, restoreBytes) : restoreBytes);
  fs.renameSync(tmp, file);
  try {
    const re = await openDb(file, undefined, { key });
    require('./core/service').createService(re, {}).auditNote(owner, 'backup.restored', null, { keptCurrentAs: path.basename(keep) });
    re.close();
  } catch (e) { logError('restore note', e); }
  restoreBytes = null;
  app.relaunch(); app.exit(0);
  return { ok: true };
});

/* Lets the screen read a file the person picks: a product spreadsheet (CSV), an old backup (JSON) or a logo. */
ipcMain.handle('open-file', async (e, kind) => {
  const filters = { csv: [{ name: 'Spreadsheet (CSV)', extensions: ['csv'] }], json: [{ name: 'Old POS backup', extensions: ['json'] }],
    image: [{ name: 'Picture', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp'] }], logo: [{ name: 'Logo (PNG with a see-through background)', extensions: ['png'] }], zip: [{ name: 'Adaptable catalogue', extensions: ['zip'] }] }[kind];
  if (!filters) return null;
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  if (fs.statSync(file).size > 20 * 1024 * 1024) return { error: 'That file is larger than 20 MB.' };
  if (kind === 'image' || kind === 'logo') {
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
    return { name: path.basename(file), dataUrl: 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64') };
  }
  if (kind === 'zip') return { name: path.basename(file), base64: fs.readFileSync(file).toString('base64') };
  return { name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
});

/* Saves an A4 paper (invoice, quotation, delivery note, any report) as a PDF to send by WhatsApp or email.
 * The page is drawn with scripts off, exactly as it prints; the person picks where it goes.
 * Reports (opts.report) bring their own page size, margins, page numbers and footer. */
ipcMain.handle('save-pdf', async (e, html, name, opts) => {
  const o = opts || {};
  const safe = path.basename(String(name || 'document.pdf')).replace(/[^A-Za-z0-9._ -]/g, '_').replace(/(\.pdf)?$/i, '.pdf');
  const r = await dialog.showSaveDialog(win, { title: 'Save as PDF', defaultPath: path.join(app.getPath('documents'), safe), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled || !r.filePath) return { ok: false, reason: 'cancelled' };
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
  try {
    await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(String(html)));
    const pdf = await pw.webContents.printToPDF(o.report
      ? { pageSize: 'A4', landscape: !!o.landscape, printBackground: true, preferCSSPageSize: true }
      : { pageSize: 'A4', printBackground: true, margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 } });
    fs.writeFileSync(r.filePath, pdf);
    return { ok: true, path: r.filePath };
  } catch (err) {
    return { ok: false, reason: err.message };
  } finally { if (!pw.isDestroyed()) pw.destroy(); }
});

/* Saves a file the screen made: a catalogue zip or an Excel report. Only those two kinds, and the person picks where. */
ipcMain.handle('save-file', async (e, name, base64, opts) => {
  const safe = path.basename(String(name || 'adaptable.zip')).replace(/[^A-Za-z0-9._ -]/g, '_');
  const excel = /\.xlsx$/i.test(safe);
  if (!excel && !/\.zip$/i.test(safe)) return { ok: false };
  const r = await dialog.showSaveDialog(win, { title: 'Save', defaultPath: excel ? path.join(app.getPath('documents'), safe) : safe, filters: [excel ? { name: 'Excel workbook', extensions: ['xlsx'] } : { name: 'Zip', extensions: ['zip'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  fs.writeFileSync(r.filePath, Buffer.from(String(base64), 'base64'));
  // An Excel report opens straight away in Excel (or whatever opens .xlsx files on this computer) when asked.
  if (excel && opts && opts.open) shell.openPath(r.filePath).catch(() => {});
  return { ok: true, path: r.filePath };
});

function notify(events) {
  if (hq) hq.poke(); // changes from the cloud (other branches' approvals) also reach HQ at once
  if (!Notification.isSupported()) return;
  events.slice(0, 3).forEach(e => new Notification({ title: e.title, body: e.body, icon: path.join(__dirname, 'ui', 'brand', 'fall', 'icon-512.png') }).show());
}

async function startCloud() {
  const { createCloud } = require('./cloud/server');
  const cloud = await createCloud({ port: 8787, host: '127.0.0.1', dataDir: path.join(app.getPath('userData'), 'cloud-data') });
  let base;
  try { base = await cloud.start(); } catch (e) {
    dialog.showErrorBox('Liquid Cloud', 'Could not start on port 8787. Is Liquid Cloud already running?\n\n' + e.message);
    app.quit(); return;
  }
  win = new BrowserWindow({ width: 1100, height: 800, title: 'Liquid Cloud', icon: path.join(__dirname, 'ui', 'brand', 'fall', 'icon-512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
  win.removeMenu();
  editMenu(win.webContents);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(base + '/')) e.preventDefault(); });
  win.loadURL(base + '/operator');
  app.on('before-quit', () => cloud.stop());
}

if (!app.requestSingleInstanceLock()) app.quit();
else if (cloudMode) {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => { Menu.setApplicationMenu(null); return startCloud(); }).catch(startupFailed);
  app.on('window-all-closed', () => app.quit());
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    db = await openDb(path.join(dataDir(), 'adaptable.sqlite'), undefined, { key: dataKey(), background: true });
    if (db.encrypted) db.persist(); // an older unencrypted file is locked straight away
    api = createApi(db, { autoSync: !smokeFile, onEvents: notify });
    dailyBackup();
    setInterval(dailyBackup, 60 * 60 * 1000);
    createWindow();
    if (!smokeFile) startHq();
    if (!smokeFile) { const conf = anywhereRead(); if (conf.on && conf.address) anywhereStart(conf).catch(err => logError('phone from anywhere', err)); }
  }).catch(startupFailed);
  // Everything is written to disk before Liquid closes, however it is closed.
  let quitting = false;
  app.on('before-quit', e => {
    if (quitting || !db || !db.pendingSave) return;
    e.preventDefault(); quitting = true;
    db.flush().catch(err => logError('save on quit', err)).then(() => app.quit());
  });
  app.on('window-all-closed', async () => { if (phone) phone.stop(); if (anywhere) anywhere.stop(); if (hq) hq.stopLoop(); if (db) { try { await db.flush(); } catch (e) { logError('save on close', e); } db.close(); db = null; } app.quit(); });
}
