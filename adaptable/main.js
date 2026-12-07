'use strict';
/* Adaptable desktop app (Electron main process).
 * Holds the database, the signed-in user, printing and backups. */
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { openDb } = require('./core/db');
const { createApi } = require('./core/api');

let win = null, api = null, db = null;

function dataDir() { return path.join(app.getPath('userData'), 'data'); }
function backupDir() { return path.join(app.getPath('userData'), 'backups'); }

/* One automatic copy per day, the last 30 days kept. */
function dailyBackup() {
  try {
    fs.mkdirSync(backupDir(), { recursive: true });
    const file = path.join(backupDir(), 'adaptable-' + new Date().toISOString().slice(0, 10) + '.sqlite');
    if (!fs.existsSync(file)) fs.writeFileSync(file, db.exportBytes());
    const all = fs.readdirSync(backupDir()).filter(f => /^adaptable-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
    all.slice(0, Math.max(0, all.length - 30)).forEach(f => fs.unlinkSync(path.join(backupDir(), f)));
  } catch (e) { console.error('[adaptable] daily backup failed', e); }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1366, height: 820, minWidth: 1024, minHeight: 640, show: false, backgroundColor: '#f6f7f9',
    title: 'Adaptable', icon: path.join(__dirname, 'ui', 'liquid.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  win.removeMenu();
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  // Screens may not open other sites or windows.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}

ipcMain.handle('api', (e, method, args) => api.call(String(method), args));

ipcMain.handle('printers', async () => (await win.webContents.getPrintersAsync()).map(p => ({ name: p.name, isDefault: p.isDefault })));

/* Prints a receipt. widthMm is 58 or 80. With a printer name it prints straight away;
 * without one Windows asks which printer to use. */
ipcMain.handle('print', (e, html, opts) => new Promise(resolve => {
  const o = opts || {};
  const pw = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, javascript: false } });
  pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  pw.webContents.once('did-finish-load', () => {
    pw.webContents.print({
      silent: !!o.printer, deviceName: o.printer || undefined, printBackground: true,
      margins: { marginType: 'none' }, pageSize: { width: (o.widthMm || 80) * 1000, height: 297000 }
    }, (ok, reason) => { pw.destroy(); resolve({ ok, reason: ok ? null : reason }); });
  });
}));

ipcMain.handle('backup', async () => {
  const r = await dialog.showSaveDialog(win, { title: 'Save a backup copy', defaultPath: 'adaptable-backup-' + new Date().toISOString().slice(0, 10) + '.sqlite',
    filters: [{ name: 'Adaptable backup', extensions: ['sqlite'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  fs.writeFileSync(r.filePath, db.exportBytes());
  return { ok: true, path: r.filePath };
});

/* Lets the screen read a file the person picks: a product spreadsheet (CSV), an old backup (JSON) or a logo. */
ipcMain.handle('open-file', async (e, kind) => {
  const filters = { csv: [{ name: 'Spreadsheet (CSV)', extensions: ['csv'] }], json: [{ name: 'Old POS backup', extensions: ['json'] }],
    image: [{ name: 'Logo', extensions: ['png', 'jpg', 'jpeg', 'svg', 'webp'] }] }[kind];
  if (!filters) return null;
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (r.canceled || !r.filePaths[0]) return null;
  const file = r.filePaths[0];
  if (fs.statSync(file).size > 20 * 1024 * 1024) return { error: 'That file is larger than 20 MB.' };
  if (kind === 'image') {
    const ext = path.extname(file).slice(1).toLowerCase();
    const mime = ext === 'svg' ? 'image/svg+xml' : 'image/' + (ext === 'jpg' ? 'jpeg' : ext);
    return { name: path.basename(file), dataUrl: 'data:' + mime + ';base64,' + fs.readFileSync(file).toString('base64') };
  }
  return { name: path.basename(file), text: fs.readFileSync(file, 'utf8') };
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    db = await openDb(path.join(dataDir(), 'adaptable.sqlite'));
    api = createApi(db);
    dailyBackup();
    setInterval(dailyBackup, 60 * 60 * 1000);
    createWindow();
  });
  app.on('window-all-closed', () => { if (db) db.close(); app.quit(); });
}
