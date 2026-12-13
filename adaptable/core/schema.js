'use strict';
/* Adaptable database schema.
 *
 * Rules that keep stock correct:
 *  - Stock is never stored as a number. It is the sum of `movements` rows.
 *  - Every stock movement belongs to one batch. A batch is one delivery of one product
 *    to one branch at one buying price, so profit always uses the real buying price.
 *  - Rows in movements, sales, receipts and audit are only ever added, never edited,
 *    except a sale's status when it is voided (the stock is returned by new movements).
 *  - Ids are random UUIDs so records made on different computers never clash when
 *    the cloud sync arrives in Phase 2. Human numbers (receipt numbers) are separate.
 *  - Money is whole cents. Quantities are REAL rounded to 3 decimals.
 */
const SCHEMA_VERSION = 5;

const SCHEMA = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);

CREATE TABLE branches (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, code TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','accountant','cashier')),
  email TEXT, pin_salt TEXT NOT NULL, pin_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, tour_done INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT, created_at TEXT NOT NULL
);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT, note TEXT
);

CREATE TABLE products (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, variant TEXT, category TEXT, unit TEXT NOT NULL DEFAULT 'pcs',
  barcode TEXT, price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  vat_class TEXT NOT NULL DEFAULT 'standard' CHECK (vat_class IN ('standard','zero','exempt')),
  reorder_level REAL NOT NULL DEFAULT 0, reorder_qty REAL NOT NULL DEFAULT 0,
  supplier TEXT, img TEXT, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX products_barcode ON products(barcode);

CREATE TABLE batches (
  id TEXT PRIMARY KEY,
  product_code TEXT NOT NULL REFERENCES products(code),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  received_at TEXT NOT NULL,               -- date the goods first arrived (kept through transfers)
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents >= 0),
  source TEXT NOT NULL CHECK (source IN ('opening','receipt','transfer','adjustment','import')),
  source_id TEXT, supplier TEXT, origin_batch_id TEXT, created_at TEXT NOT NULL
);
CREATE INDEX batches_lookup ON batches(product_code, branch_id, received_at);

CREATE TABLE movements (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  product_code TEXT NOT NULL REFERENCES products(code),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  qty REAL NOT NULL CHECK (qty <> 0),
  kind TEXT NOT NULL CHECK (kind IN ('opening','receive','sale','void','adjust','transfer_out','transfer_in','transfer_return','import')),
  ref_type TEXT, ref_id TEXT, user_id TEXT
);
CREATE INDEX movements_batch ON movements(batch_id);
CREATE INDEX movements_product ON movements(product_code, branch_id);
CREATE INDEX movements_ref ON movements(ref_type, ref_id);

CREATE TABLE purchase_orders (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL, supplier TEXT,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  status TEXT NOT NULL CHECK (status IN ('open','partial','received','cancelled')),
  note TEXT, user_id TEXT
);
CREATE TABLE po_lines (
  po_id TEXT NOT NULL REFERENCES purchase_orders(id), line_no INTEGER NOT NULL,
  product_code TEXT NOT NULL REFERENCES products(code), qty REAL NOT NULL CHECK (qty > 0),
  unit_cost_cents INTEGER NOT NULL CHECK (unit_cost_cents >= 0), received_qty REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (po_id, line_no)
);

CREATE TABLE receipts (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL, po_id TEXT, supplier TEXT,
  branch_id TEXT NOT NULL REFERENCES branches(id), user_id TEXT, note TEXT
);

CREATE TABLE sales (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id), user_id TEXT NOT NULL,
  payment TEXT NOT NULL CHECK (payment IN ('cash','mpesa','card','bank','credit')),
  payment_ref TEXT, customer TEXT,
  subtotal_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL, vat_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL, tendered_cents INTEGER, change_cents INTEGER,
  status TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('complete','voided')),
  voided_at TEXT, voided_by TEXT, void_request_id TEXT
);
CREATE INDEX sales_at ON sales(at);
CREATE TABLE sale_lines (
  sale_id TEXT NOT NULL REFERENCES sales(id), line_no INTEGER NOT NULL,
  product_code TEXT NOT NULL REFERENCES products(code), name TEXT NOT NULL,
  qty REAL NOT NULL CHECK (qty > 0), price_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0,
  vat_rate REAL NOT NULL DEFAULT 0, vat_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL,
  cost_cents INTEGER NOT NULL,            -- real buying cost of the units sold, from their batches
  batch_chosen_by TEXT,                   -- set when an admin chose a batch other than oldest first
  PRIMARY KEY (sale_id, line_no)
);

CREATE TABLE requests (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('adjust','transfer','void')),
  branch_id TEXT NOT NULL REFERENCES branches(id), to_branch_id TEXT REFERENCES branches(id),
  reason TEXT NOT NULL, lines TEXT NOT NULL,          -- JSON
  requested_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  decided_by TEXT, decided_at TEXT, decision_note TEXT, result_ref TEXT
);

CREATE TABLE transfers (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, request_id TEXT REFERENCES requests(id),
  from_branch TEXT NOT NULL REFERENCES branches(id), to_branch TEXT NOT NULL REFERENCES branches(id),
  status TEXT NOT NULL CHECK (status IN ('in_transit','received','received_short')),
  sent_at TEXT NOT NULL, sent_by TEXT, received_at TEXT, received_by TEXT, note TEXT
);
CREATE TABLE transfer_lines (
  transfer_id TEXT NOT NULL REFERENCES transfers(id), line_no INTEGER NOT NULL,
  product_code TEXT NOT NULL REFERENCES products(code), source_batch_id TEXT NOT NULL REFERENCES batches(id),
  qty_sent REAL NOT NULL CHECK (qty_sent > 0), qty_received REAL,
  shortfall_status TEXT NOT NULL DEFAULT 'none' CHECK (shortfall_status IN ('none','open','written_off','returned')),
  shortfall_decided_by TEXT, shortfall_decided_at TEXT,
  PRIMARY KEY (transfer_id, line_no)
);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, branch_id TEXT REFERENCES branches(id),
  category TEXT NOT NULL, amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), note TEXT, user_id TEXT
);

CREATE TABLE audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, user_id TEXT, action TEXT NOT NULL,
  ref TEXT, detail TEXT
);
`;

/* Version 2 (Phase 2, cloud sync):
 *  - sign-in lockouts move to login_state, which stays on this computer and is never synced
 *  - requests remember when the computer of the branch that owns the stock carried them out
 *  - a password for the owner website
 *  - sync bookkeeping (core/sync.js): sync_state, changes waiting to go up (sync_outbox),
 *    the version of each row this copy holds (row_versions), and on the cloud the list of
 *    changes every computer reads from (sync_feed). */
const V2 = `
ALTER TABLE users ADD COLUMN web_salt TEXT;
ALTER TABLE users ADD COLUMN web_hash TEXT;
ALTER TABLE requests ADD COLUMN applied_at TEXT;
ALTER TABLE requests ADD COLUMN apply_error TEXT;
UPDATE requests SET applied_at = decided_at WHERE status = 'approved';
CREATE TABLE login_state (user_id TEXT PRIMARY KEY, failed_attempts INTEGER NOT NULL DEFAULT 0, locked_until TEXT);
CREATE TABLE sync_state (key TEXT PRIMARY KEY, value TEXT);
INSERT INTO sync_state(key, value) VALUES ('capture', '0'), ('applying', '0'), ('clock', '0'), ('origin', '');
CREATE TABLE sync_outbox (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, pk TEXT NOT NULL, data TEXT NOT NULL, ver INTEGER NOT NULL, origin TEXT NOT NULL);
CREATE TABLE row_versions (tbl TEXT NOT NULL, pk TEXT NOT NULL, ver INTEGER NOT NULL, origin TEXT NOT NULL, PRIMARY KEY (tbl, pk));
CREATE TABLE sync_feed (seq INTEGER PRIMARY KEY AUTOINCREMENT, tbl TEXT NOT NULL, pk TEXT NOT NULL, data TEXT NOT NULL, ver INTEGER NOT NULL, origin TEXT NOT NULL);
`;
/* A brand-new database gets version 1 and then every migration, so both paths end the same. */
/* Version 3 (Phase 4, M-Pesa): settings that stay on this computer (M-Pesa keys) and the
 * payment prompts sent from it. Neither is synced. */
const V3 = `
CREATE TABLE local_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE mpesa_requests (checkout_id TEXT PRIMARY KEY, amount_cents INTEGER NOT NULL, phone TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','paid','failed')),
  result_code TEXT, result_desc TEXT, created_at TEXT NOT NULL, sale_id TEXT);
`;
/* Version 4 (Phase 5): expiry date per batch (YYYY-MM-DD), for pharmacies and food. */
const V4 = `ALTER TABLE batches ADD COLUMN expires_on TEXT;`;
/* V5: each person's own look (mode and animations), and staff who asked for an account themselves. */
const V5 = `ALTER TABLE users ADD COLUMN ui_prefs TEXT;
ALTER TABLE users ADD COLUMN signup_pending INTEGER NOT NULL DEFAULT 0;`;
const MIGRATIONS = { 2: V2, 3: V3, 4: V4, 5: V5 };

/* Runs after every open: (re)creates the triggers that record changes for the cloud. */
function prepare(db) { require('./sync').installTriggers(db); }

module.exports = { SCHEMA, SCHEMA_VERSION, MIGRATIONS, prepare };
