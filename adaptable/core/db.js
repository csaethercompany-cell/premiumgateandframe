'use strict';
/* SQLite database for one shop computer, using sql.js (SQLite compiled to WebAssembly,
 * so nothing native has to be built for Windows).
 * The whole database is one file. Every committed transaction is written to disk at once:
 * first to "<file>.tmp" (flushed to disk), then moved into place, so a power cut never leaves a
 * half-written database. The previous good copy is kept as "<file>.prev" and is used
 * automatically if the main file is missing. */
const fs = require('fs');
const path = require('path');
const DEVICE_SCHEMA = require('./schema');

let SQLPromise = null;
function loadSql() {
  if (!SQLPromise) {
    const initSqlJs = require('sql.js');
    const dist = path.dirname(require.resolve('sql.js/dist/sql-wasm.js'));
    SQLPromise = initSqlJs({ locateFile: f => path.join(dist, f) });
  }
  return SQLPromise;
}

class Db {
  constructor(SQL, file, schema) {
    this.file = file || null;
    this.schema = schema || DEVICE_SCHEMA;
    let bytes = null;
    // If the computer lost power between the two renames in persist(), the last good copy is .prev.
    if (this.file && !fs.existsSync(this.file) && fs.existsSync(this.file + '.prev')) fs.copyFileSync(this.file + '.prev', this.file);
    if (this.file && fs.existsSync(this.file)) bytes = fs.readFileSync(this.file);
    this.sql = bytes ? new SQL.Database(bytes) : new SQL.Database();
    this.sql.run('PRAGMA foreign_keys = ON');
    this.inTx = false;
    this.migrate();
  }

  migrate() {
    const { SCHEMA, SCHEMA_VERSION, MIGRATIONS } = this.schema;
    const has = this.get("SELECT name FROM sqlite_master WHERE type='table' AND name='meta'");
    if (!has) {
      // SCHEMA is always version 1; later versions come only from MIGRATIONS, so new and upgraded files match.
      this.sql.exec(SCHEMA);
      this.sql.run("INSERT INTO meta(key, value) VALUES ('schema_version', '1')");
      this.persist();
    }
    let v = parseInt(this.get("SELECT value FROM meta WHERE key='schema_version'").value, 10);
    while (v < SCHEMA_VERSION) {
      const step = MIGRATIONS[v + 1];
      if (!step) throw new Error('No migration to schema version ' + (v + 1));
      this.tx(() => {
        if (typeof step === 'function') step(this); else this.sql.exec(step);
        this.run("UPDATE meta SET value=? WHERE key='schema_version'", [String(v + 1)]);
      });
      v++;
    }
    if (this.schema.prepare) this.schema.prepare(this);
  }

  all(sql, params) {
    const st = this.sql.prepare(sql);
    try {
      st.bind(params || []);
      const rows = [];
      while (st.step()) rows.push(st.getAsObject());
      return rows;
    } finally { st.free(); }
  }

  get(sql, params) { return this.all(sql, params)[0] || null; }

  run(sql, params) { this.sql.run(sql, params || []); }

  /* Runs fn inside one transaction. Any thrown error rolls back everything. */
  tx(fn) {
    if (this.inTx) return fn();
    this.sql.run('BEGIN IMMEDIATE');
    this.inTx = true;
    let result;
    try {
      result = fn();
      this.sql.run('COMMIT');
    } catch (e) {
      try { this.sql.run('ROLLBACK'); } catch (_) { /* already rolled back */ }
      throw e;
    } finally { this.inTx = false; }
    this.persist();
    return result;
  }

  persist() {
    if (!this.file) return;
    const bytes = Buffer.from(this.sql.export());
    // sql.js export() ends the connection's settings; restore foreign keys.
    this.sql.run('PRAGMA foreign_keys = ON');
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    // Keep the last good copy as .prev, then move the new file into place.
    if (fs.existsSync(this.file)) fs.renameSync(this.file, this.file + '.prev');
    fs.renameSync(tmp, this.file);
  }

  exportBytes() { const b = Buffer.from(this.sql.export()); this.sql.run('PRAGMA foreign_keys = ON'); return b; }

  close() { this.sql.close(); }
}

/* schema: { SCHEMA, SCHEMA_VERSION, MIGRATIONS }; defaults to the shop computer's schema. */
async function openDb(file, schema) {
  const SQL = await loadSql();
  return new Db(SQL, file, schema);
}

module.exports = { openDb };
