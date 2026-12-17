'use strict';
/* Liquid on the owner's phone while the shop computer is off.
 *
 * While this computer is on, the phone (through Liquid HQ, core/hq-app.js) takes two things from it and keeps them:
 *   1. Liquid's own core, the very files that keep the books here (service.js, api.js, db.js, ...), put together
 *      into one script for the phone (offline/core.js), with SQLite for the phone (offline/sql-wasm.*). They come
 *      with the screens, once per version.
 *   2. A copy of the shop's data (copy()), refreshed whenever something changed, without secrets (copy-worker.js).
 * When this computer cannot be reached, the phone opens that copy with that core, so every page, report and
 * search shows exactly what this computer showed when the copy was taken, worked out by the same code. Nothing
 * in the copy is ever sent back: what the phone may do offline goes to this computer as ordinary actions when it
 * is back (hq-app.js, ops), and the next copy replaces the old one. */
const fs = require('fs');
const path = require('path');

// The core files the phone needs, in no particular order (each is loaded when first required).
const MODULES = ['api', 'service', 'importer', 'sync', 'mpesa', 'license', 'money', 'schema', 'zip', 'db'];

function buildPack(appVersion) {
  const dir = __dirname;
  let out = '/* Liquid ' + appVersion + ': the core of the shop computer, for the phone while the computer is off. Made by core/offline-pack.js. */\n';
  out += '(function () {\n\'use strict\';\n' + fs.readFileSync(path.join(dir, 'offline-shims.js'), 'utf8') + '\n';
  out += 'const defs = {}, cache = {};\n';
  MODULES.forEach(m => {
    out += 'defs[' + JSON.stringify('./' + m) + '] = function (module, exports, require) {\n' + fs.readFileSync(path.join(dir, m + '.js'), 'utf8') + '\n};\n';
  });
  out += 'const builtins = { crypto, fs, path, zlib, worker_threads: {}, \'../package.json\': { version: ' + JSON.stringify(String(appVersion || '')) + ' } };\n';
  out += 'function req(name) {\n' +
    '  if (Object.prototype.hasOwnProperty.call(builtins, name)) return builtins[name];\n' +
    '  if (cache[name]) return cache[name].exports;\n' +
    '  if (!defs[name]) throw new Error("Not on a phone: " + name);\n' +
    '  const module = cache[name] = { exports: {} };\n' +
    '  defs[name](module, module.exports, req);\n' +
    '  return module.exports;\n' +
    '}\n';
  out += 'window.lqCore = { version: ' + JSON.stringify(String(appVersion || '')) + ', createApi: req("./api").createApi, Db: req("./db").Db, schema: req("./schema"), sha256: crypto._sha256,\n' +
    '  open: (SQL, bytes) => { const Db = req("./db").Db; return new Db(SQL, null, req("./schema"), { bytes: Buffer.from(bytes) }); } };\n';
  out += '})();\n';
  return Buffer.from(out);
}

/* The extra files sent to the phone with the screens (core/hq-app.js), read when first asked for. */
function extraFiles(appVersion) {
  let made = null;
  return () => {
    if (made) return made;
    const dist = path.dirname(require.resolve('sql.js/dist/sql-wasm.js'));
    made = {
      'offline/core.js': buildPack(appVersion),
      'offline/sql-wasm.js': fs.readFileSync(path.join(dist, 'sql-wasm.js')),
      'offline/sql-wasm.wasm': fs.readFileSync(path.join(dist, 'sql-wasm.wasm'))
    };
    return made;
  };
}

/* copy(keepPinFor, have): the phone's copy of the data, made on a worker thread.
 * Resolves to { same: true, mark } when the phone's copy (have) is still current, else { mark, at, gz, size }.
 * A copy made in the last 30 seconds is handed out again rather than made anew. */
function createCopier(db, service, appVersion) {
  let worker = null, seq = 0;
  const waiting = {};
  let last = null, busy = null;
  function work(bytes, keepPinFor) {
    if (!worker) {
      const { Worker } = require('worker_threads');
      worker = new Worker(path.join(__dirname, 'copy-worker.js'));
      worker.unref();
      // Let go as soon as it is done: copies are seldom, and its memory is better used by the till.
      worker.on('message', m => { const w = waiting[m.id]; delete waiting[m.id]; if (!Object.keys(waiting).length) stop(); if (w) w(m); });
      worker.on('error', e => { worker = null; Object.keys(waiting).forEach(k => { const w = waiting[k]; delete waiting[k]; w({ ok: false, error: String(e && e.message || e) }); }); });
    }
    return new Promise(res => { const id = ++seq; waiting[id] = res; worker.postMessage({ id, bytes, keepPinFor }, [bytes.buffer]); });
  }
  async function copy(keepPinFor, have) {
    const mark = [service.changeMark(), keepPinFor || '-', appVersion].join('|');
    if (have && have === mark) return { same: true, mark };
    if (last && (last.mark === mark || Date.now() - last.at < 30000) && last.keep === (keepPinFor || null)) return last.value;
    if (busy) { await busy.catch(() => {}); return copy(keepPinFor, have); }
    busy = (async () => {
      const snap = db.exportBytes(); // a moment's snapshot, the same step the background saver takes
      const bytes = new Uint8Array(snap.buffer, snap.byteOffset, snap.byteLength).slice();
      const r = await work(bytes, keepPinFor || null);
      if (!r.ok) throw new Error('The copy for the phone could not be made: ' + r.error);
      const value = { mark, at: new Date().toISOString(), u: keepPinFor || null, gz: r.gz, size: r.size };
      last = { mark, at: Date.now(), keep: keepPinFor || null, value };
      return value;
    })();
    try { return await busy; } finally { busy = null; }
  }
  function stop() { if (worker) { worker.terminate(); worker = null; } }
  return { copy, stop };
}

module.exports = { buildPack, extraFiles, createCopier, MODULES };
