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
const SCHEMA_VERSION = 17;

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
/* V6: customers and credit, split payments, returns, held sales, shifts (Z report), wholesale prices.
 * Three CHECK lists get one more allowed value each. SQLite cannot alter a CHECK in place, so the stored
 * table definition is edited in one transaction (the documented writable_schema procedure). Only lists
 * are widened, so every existing row still passes, and no data is rewritten. */
function widenCheck(db, table, before, after) {
  const row = db.get("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [table]);
  if (row.sql.indexOf(before) < 0) throw new Error('Unexpected definition of ' + table);
  const v = db.get('PRAGMA schema_version').schema_version;
  db.run('PRAGMA writable_schema=ON');
  db.run("UPDATE sqlite_master SET sql=? WHERE type='table' AND name=?", [row.sql.replace(before, after), table]);
  db.run('PRAGMA schema_version=' + (v + 1));
  db.run('PRAGMA writable_schema=OFF');
}
function V6(db) {
  widenCheck(db, 'movements', "'transfer_return','import')", "'transfer_return','import','return')");
  widenCheck(db, 'sales', "payment IN ('cash','mpesa','card','bank','credit')", "payment IN ('cash','mpesa','card','bank','credit','split')");
  widenCheck(db, 'requests', "kind IN ('adjust','transfer','void')", "kind IN ('adjust','transfer','void','return')");
  db.sql.exec(`
ALTER TABLE products ADD COLUMN wholesale_price_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN customer_id TEXT;
CREATE TABLE customers (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT, email TEXT, note TEXT,
  price_list TEXT NOT NULL DEFAULT 'retail' CHECK (price_list IN ('retail','wholesale')),
  credit_limit_cents INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE sale_payments (
  sale_id TEXT NOT NULL REFERENCES sales(id), line_no INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash','mpesa','card','bank','credit')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), ref TEXT,
  PRIMARY KEY (sale_id, line_no)
);
CREATE TABLE customer_payments (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id), branch_id TEXT NOT NULL REFERENCES branches(id),
  method TEXT NOT NULL CHECK (method IN ('cash','mpesa','card','bank')), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  ref TEXT, user_id TEXT
);
CREATE TABLE returns (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  sale_id TEXT NOT NULL REFERENCES sales(id), branch_id TEXT NOT NULL REFERENCES branches(id), request_id TEXT,
  refund_method TEXT NOT NULL CHECK (refund_method IN ('cash','mpesa','card','bank','credit')),
  refund_cents INTEGER NOT NULL, vat_cents INTEGER NOT NULL, cost_cents INTEGER NOT NULL, user_id TEXT
);
CREATE TABLE return_lines (
  return_id TEXT NOT NULL REFERENCES returns(id), line_no INTEGER NOT NULL, sale_line_no INTEGER NOT NULL,
  product_code TEXT NOT NULL, qty REAL NOT NULL CHECK (qty > 0),
  refund_cents INTEGER NOT NULL, vat_cents INTEGER NOT NULL, cost_cents INTEGER NOT NULL,
  PRIMARY KEY (return_id, line_no)
);
CREATE TABLE held_sales (id TEXT PRIMARY KEY, at TEXT NOT NULL, branch_id TEXT NOT NULL, user_id TEXT, label TEXT, data TEXT NOT NULL);
CREATE TABLE shifts (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, branch_id TEXT NOT NULL REFERENCES branches(id),
  opened_at TEXT NOT NULL, opened_by TEXT, float_cents INTEGER NOT NULL DEFAULT 0,
  closed_at TEXT, closed_by TEXT, counted_cents INTEGER, expected_cents INTEGER, note TEXT, report TEXT
);
CREATE INDEX returns_sale ON returns(sale_id);
CREATE INDEX sales_customer ON sales(customer_id);
`);
}
/* V7: selling and buying in packs (a box of 12, a roll of 50 m), and quotations.
 * Stock is always kept in the product's own unit; a pack only says how many of those it holds. */
const V7 = `
CREATE TABLE product_packs (
  product_code TEXT NOT NULL REFERENCES products(code), name TEXT NOT NULL,
  factor REAL NOT NULL CHECK (factor > 0), price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  barcode TEXT, active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (product_code, name)
);
CREATE INDEX product_packs_barcode ON product_packs(barcode);
ALTER TABLE sale_lines ADD COLUMN pack_name TEXT;
ALTER TABLE sale_lines ADD COLUMN pack_qty REAL;
CREATE TABLE quotes (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id), user_id TEXT,
  customer_id TEXT, customer TEXT, phone TEXT, valid_until TEXT NOT NULL, note TEXT,
  subtotal_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL, vat_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','sold','cancelled')),
  sale_id TEXT, closed_at TEXT, closed_by TEXT
);
CREATE TABLE quote_lines (
  quote_id TEXT NOT NULL REFERENCES quotes(id), line_no INTEGER NOT NULL,
  product_code TEXT NOT NULL, name TEXT NOT NULL, qty REAL NOT NULL CHECK (qty > 0),
  pack_name TEXT, pack_qty REAL, price_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0,
  vat_rate REAL NOT NULL DEFAULT 0, vat_cents INTEGER NOT NULL DEFAULT 0, total_cents INTEGER NOT NULL,
  PRIMARY KEY (quote_id, line_no)
);
CREATE INDEX quotes_at ON quotes(at);
`;
/* V8: guards inside the database itself, so no code path, old or new, can quietly change a count.
 * A stock movement can never be edited or deleted (a correction is always a new, visible movement),
 * it must name the same product and branch as its batch, and a batch keeps its product and branch.
 * Writing the same values again (as the cloud copy does) is allowed. */
const V8 = `
CREATE TRIGGER guard_movement_batch BEFORE INSERT ON movements
WHEN EXISTS (SELECT 1 FROM batches b WHERE b.id=NEW.batch_id AND (b.product_code<>NEW.product_code OR b.branch_id<>NEW.branch_id))
BEGIN SELECT RAISE(ABORT, 'Refused: a stock movement must match its batch product and branch'); END;
CREATE TRIGGER guard_movement_edit BEFORE UPDATE ON movements
WHEN NEW.id IS NOT OLD.id OR NEW.qty IS NOT OLD.qty OR NEW.product_code IS NOT OLD.product_code OR NEW.branch_id IS NOT OLD.branch_id
  OR NEW.batch_id IS NOT OLD.batch_id OR NEW.kind IS NOT OLD.kind OR NEW.at IS NOT OLD.at OR NEW.ref_id IS NOT OLD.ref_id OR NEW.user_id IS NOT OLD.user_id
BEGIN SELECT RAISE(ABORT, 'Refused: stock movements can never be changed'); END;
CREATE TRIGGER guard_movement_delete BEFORE DELETE ON movements
BEGIN SELECT RAISE(ABORT, 'Refused: stock movements can never be deleted'); END;
CREATE TRIGGER guard_batch_edit BEFORE UPDATE ON batches
WHEN NEW.product_code IS NOT OLD.product_code OR NEW.branch_id IS NOT OLD.branch_id OR NEW.unit_cost_cents IS NOT OLD.unit_cost_cents
BEGIN SELECT RAISE(ABORT, 'Refused: a delivery batch keeps its product, branch and cost'); END;
CREATE TRIGGER guard_sale_line_edit BEFORE UPDATE ON sale_lines
WHEN NEW.qty IS NOT OLD.qty OR NEW.product_code IS NOT OLD.product_code OR NEW.total_cents IS NOT OLD.total_cents OR NEW.price_cents IS NOT OLD.price_cents
BEGIN SELECT RAISE(ABORT, 'Refused: a sold line can never be changed'); END;
CREATE TRIGGER guard_sale_line_delete BEFORE DELETE ON sale_lines
BEGIN SELECT RAISE(ABORT, 'Refused: a sold line can never be deleted'); END;
`;
/* V9: the activity record (who did what) can only grow: no entry can be edited or deleted. */
const V9 = `
CREATE TRIGGER guard_audit_edit BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'Refused: the activity record can never be changed'); END;
CREATE TRIGGER guard_audit_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'Refused: the activity record can never be deleted'); END;
CREATE TRIGGER guard_return_line_edit BEFORE UPDATE ON return_lines
WHEN NEW.qty IS NOT OLD.qty OR NEW.product_code IS NOT OLD.product_code OR NEW.refund_cents IS NOT OLD.refund_cents
BEGIN SELECT RAISE(ABORT, 'Refused: a returned line can never be changed'); END;
CREATE TRIGGER guard_return_line_delete BEFORE DELETE ON return_lines BEGIN SELECT RAISE(ABORT, 'Refused: a returned line can never be deleted'); END;
`;
/* V10: what the business owes its suppliers. A delivery can be taken on credit; payments to suppliers are recorded. */
const V10 = `
ALTER TABLE receipts ADD COLUMN total_cents INTEGER;
ALTER TABLE receipts ADD COLUMN on_credit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE receipts ADD COLUMN due_on TEXT;
CREATE TABLE supplier_payments (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL, supplier TEXT NOT NULL,
  branch_id TEXT REFERENCES branches(id), method TEXT NOT NULL CHECK (method IN ('cash','mpesa','bank','cheque')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), ref TEXT, note TEXT, user_id TEXT
);
CREATE TRIGGER guard_supplier_payment_edit BEFORE UPDATE ON supplier_payments
WHEN NEW.amount_cents IS NOT OLD.amount_cents OR NEW.supplier IS NOT OLD.supplier
BEGIN SELECT RAISE(ABORT, 'Refused: a supplier payment can never be changed'); END;
CREATE TRIGGER guard_supplier_payment_delete BEFORE DELETE ON supplier_payments BEGIN SELECT RAISE(ABORT, 'Refused: a supplier payment can never be deleted'); END;
`;
/* V11: expenses as the business really pays them. Staff can ask for a payment; a manager pays it
 * (how, M-Pesa code, who was paid, which site); a wrong one is cancelled with a reason, never deleted.
 * Cash paid out of the shop drawer counts against that shift's expected cash.
 * Deliveries keep the supplier's invoice number and total, so the two can be compared. */
const V11 = `
ALTER TABLE expenses ADD COLUMN number TEXT;
ALTER TABLE expenses ADD COLUMN status TEXT NOT NULL DEFAULT 'paid';
ALTER TABLE expenses ADD COLUMN method TEXT;
ALTER TABLE expenses ADD COLUMN ref TEXT;
ALTER TABLE expenses ADD COLUMN payee TEXT;
ALTER TABLE expenses ADD COLUMN site TEXT;
ALTER TABLE expenses ADD COLUMN asked_by TEXT;
ALTER TABLE expenses ADD COLUMN asked_at TEXT;
ALTER TABLE expenses ADD COLUMN decided_by TEXT;
ALTER TABLE expenses ADD COLUMN decided_at TEXT;
ALTER TABLE expenses ADD COLUMN reason TEXT;
ALTER TABLE receipts ADD COLUMN invoice_no TEXT;
ALTER TABLE receipts ADD COLUMN invoice_cents INTEGER;
CREATE TRIGGER guard_expense_delete BEFORE DELETE ON expenses BEGIN SELECT RAISE(ABORT, 'Refused: an expense can never be deleted, only cancelled'); END;
CREATE TRIGGER guard_expense_edit BEFORE UPDATE ON expenses
WHEN OLD.status <> 'asked' AND (NEW.amount_cents IS NOT OLD.amount_cents OR NEW.at IS NOT OLD.at OR NEW.category IS NOT OLD.category
  OR NEW.branch_id IS NOT OLD.branch_id OR NEW.method IS NOT OLD.method OR NEW.ref IS NOT OLD.ref
  OR (OLD.status = 'paid' AND NEW.status NOT IN ('paid','cancelled')) OR (OLD.status IN ('cancelled','declined') AND NEW.status IS NOT OLD.status))
BEGIN SELECT RAISE(ABORT, 'Refused: a paid expense can never be changed, only cancelled'); END;
`;
/* V12: job sites (PGF's own work, such as a gate fitted at Mwihoko). Stock is sent from a branch to a job and
 * leftovers are brought back; what stays at the job is that job's cost, at the buying price of its batches.
 * Expenses can name the job (labour, food, fare). Sent and brought-back records are never changed or deleted. */
function V12(db) {
  widenCheck(db, 'movements', "'transfer_return','import','return')", "'transfer_return','import','return','job_out','job_back')");
  db.sql.exec(`
CREATE TABLE jobs (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, name TEXT NOT NULL, branch_id TEXT NOT NULL REFERENCES branches(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')), note TEXT,
  opened_by TEXT, opened_at TEXT NOT NULL, closed_by TEXT, closed_at TEXT
);
CREATE TABLE job_moves (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, job_id TEXT NOT NULL REFERENCES jobs(id), at TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('out','back')), branch_id TEXT NOT NULL REFERENCES branches(id), user_id TEXT, note TEXT
);
CREATE INDEX job_moves_job ON job_moves(job_id);
CREATE TABLE job_lines (
  move_id TEXT NOT NULL REFERENCES job_moves(id), line_no INTEGER NOT NULL, product_code TEXT NOT NULL REFERENCES products(code),
  qty REAL NOT NULL CHECK (qty > 0), cost_cents INTEGER NOT NULL,
  PRIMARY KEY (move_id, line_no)
);
ALTER TABLE expenses ADD COLUMN job_id TEXT;
CREATE TRIGGER guard_job_move_edit BEFORE UPDATE ON job_moves BEGIN SELECT RAISE(ABORT, 'Refused: stock sent to or brought back from a job can never be changed'); END;
CREATE TRIGGER guard_job_move_delete BEFORE DELETE ON job_moves BEGIN SELECT RAISE(ABORT, 'Refused: stock sent to or brought back from a job can never be deleted'); END;
CREATE TRIGGER guard_job_line_edit BEFORE UPDATE ON job_lines BEGIN SELECT RAISE(ABORT, 'Refused: a job line can never be changed'); END;
CREATE TRIGGER guard_job_line_delete BEFORE DELETE ON job_lines BEGIN SELECT RAISE(ABORT, 'Refused: a job line can never be deleted'); END;
CREATE TRIGGER guard_job_delete BEFORE DELETE ON jobs BEGIN SELECT RAISE(ABORT, 'Refused: a job can never be deleted, only closed'); END;
`);
}
/* V13: commission (agents and fundis who bring customers, and staff on a rate), and customer details for A4 invoices.
 * A commission is owed on one sale to one agent. It is paid through an expense (category Commission), so the
 * profit report counts it once, on the day it is paid. Paid commission never changes; cancelling the paying
 * expense puts it back to owed (or cancelled, if its sale was voided meanwhile). Nothing is ever deleted. */
const V13 = `
ALTER TABLE customers ADD COLUMN kra_pin TEXT;
ALTER TABLE customers ADD COLUMN address TEXT;
CREATE TABLE agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, phone TEXT, user_id TEXT,
  rate REAL NOT NULL DEFAULT 0 CHECK (rate >= 0 AND rate <= 100), note TEXT, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL
);
CREATE TABLE commissions (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  sale_id TEXT NOT NULL REFERENCES sales(id), agent_id TEXT NOT NULL REFERENCES agents(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0), note TEXT, user_id TEXT,
  status TEXT NOT NULL DEFAULT 'owed' CHECK (status IN ('owed','paid','cancelled')),
  expense_id TEXT, changed_by TEXT, changed_at TEXT, reason TEXT
);
CREATE INDEX commissions_agent ON commissions(agent_id, status);
CREATE INDEX commissions_sale ON commissions(sale_id);
CREATE INDEX commissions_status ON commissions(status);
CREATE TRIGGER guard_commission_delete BEFORE DELETE ON commissions BEGIN SELECT RAISE(ABORT, 'Refused: a commission can never be deleted, only cancelled'); END;
CREATE TRIGGER guard_commission_paid BEFORE UPDATE ON commissions
WHEN NEW.sale_id IS NOT OLD.sale_id OR NEW.agent_id IS NOT OLD.agent_id
  OR (OLD.status = 'paid' AND (NEW.amount_cents IS NOT OLD.amount_cents OR (NEW.status <> 'paid' AND NEW.expense_id IS NOT NULL)))
  OR (OLD.status = 'cancelled' AND (NEW.status IS NOT OLD.status OR NEW.amount_cents IS NOT OLD.amount_cents))
BEGIN SELECT RAISE(ABORT, 'Refused: paid or cancelled commission can never be changed'); END;
CREATE TRIGGER guard_agent_delete BEFORE DELETE ON agents BEGIN SELECT RAISE(ABORT, 'Refused: an agent can never be deleted, only switched off'); END;
`;
/* V14: deposits. A customer can pay before buying (a deposit for a gate being made); the account then holds
 * money for them, and a later sale "on account" takes it from there. A deposit can be given back (refund).
 * Customer payment rows are never changed or deleted. */
const V14 = `
ALTER TABLE customer_payments ADD COLUMN kind TEXT NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment','deposit','refund'));
ALTER TABLE customer_payments ADD COLUMN note TEXT;
CREATE TRIGGER guard_customer_payment_edit BEFORE UPDATE ON customer_payments BEGIN SELECT RAISE(ABORT, 'Refused: a customer payment can never be changed'); END;
CREATE TRIGGER guard_customer_payment_delete BEFORE DELETE ON customer_payments BEGIN SELECT RAISE(ABORT, 'Refused: a customer payment can never be deleted'); END;
`;
/* V15: goods sent back to a supplier. They leave from the very batches of the delivery they came in on, at that
 * delivery's buying price, so stock value drops by exactly what the goods cost. The supplier either takes it off what
 * the business owes (credit) or pays the money back (refund). Nothing here is ever changed or deleted. */
function V15(db) {
  widenCheck(db, 'movements', "'return','job_out','job_back')", "'return','job_out','job_back','supplier_return')");
  db.sql.exec(`
CREATE TABLE supplier_returns (
  id TEXT PRIMARY KEY, number TEXT NOT NULL UNIQUE, at TEXT NOT NULL,
  receipt_id TEXT NOT NULL REFERENCES receipts(id), supplier TEXT NOT NULL, branch_id TEXT NOT NULL REFERENCES branches(id),
  user_id TEXT, reason TEXT NOT NULL, settle TEXT NOT NULL CHECK (settle IN ('credit','refund')),
  method TEXT CHECK (method IS NULL OR method IN ('cash','mpesa','bank','cheque')), ref TEXT,
  total_cents INTEGER NOT NULL CHECK (total_cents >= 0)
);
CREATE INDEX supplier_returns_receipt ON supplier_returns(receipt_id);
CREATE TABLE supplier_return_lines (
  return_id TEXT NOT NULL REFERENCES supplier_returns(id), line_no INTEGER NOT NULL,
  product_code TEXT NOT NULL REFERENCES products(code), batch_id TEXT NOT NULL REFERENCES batches(id),
  qty REAL NOT NULL CHECK (qty > 0), unit_cost_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  PRIMARY KEY (return_id, line_no)
);
CREATE TRIGGER guard_supplier_return_edit BEFORE UPDATE ON supplier_returns BEGIN SELECT RAISE(ABORT, 'Refused: goods sent back to a supplier can never be changed'); END;
CREATE TRIGGER guard_supplier_return_delete BEFORE DELETE ON supplier_returns BEGIN SELECT RAISE(ABORT, 'Refused: goods sent back to a supplier can never be deleted'); END;
CREATE TRIGGER guard_supplier_return_line_edit BEFORE UPDATE ON supplier_return_lines BEGIN SELECT RAISE(ABORT, 'Refused: a line sent back to a supplier can never be changed'); END;
CREATE TRIGGER guard_supplier_return_line_delete BEFORE DELETE ON supplier_return_lines BEGIN SELECT RAISE(ABORT, 'Refused: a line sent back to a supplier can never be deleted'); END;
`);
}
/* V16: lay-by. A quotation for a saved customer can set its goods aside (layby=1): while it is open nobody else can
 * sell, send or move them, its prices are kept, and the customer pays towards it in parts (deposits that name it).
 * Collecting it is an ordinary sale (the paid part comes from the deposits); cancelling it leaves the money on the
 * customer's account to use or give back. */
const V16 = `
ALTER TABLE quotes ADD COLUMN layby INTEGER NOT NULL DEFAULT 0;
ALTER TABLE customer_payments ADD COLUMN quote_id TEXT;
CREATE INDEX customer_payments_quote ON customer_payments(quote_id);
CREATE INDEX quotes_layby ON quotes(layby, status, branch_id);
`;
/* V17: loyalty points. One row per change to a customer's points: earned on a sale, spent at the till (a discount
 * worth value_cents), taken back on a return, undone by a void, or put right by a manager with a reason.
 * A customer's points are the sum of their rows. Rows are never changed or deleted. Each sale line keeps its share of
 * the points discount (points_cents, part of its discount_cents), so papers show money off and points apart. */
const V17 = `
CREATE TABLE loyalty (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, customer_id TEXT NOT NULL REFERENCES customers(id),
  kind TEXT NOT NULL CHECK (kind IN ('earn','spend','return','void','adjust')),
  points INTEGER NOT NULL, value_cents INTEGER NOT NULL DEFAULT 0 CHECK (value_cents >= 0),
  sale_id TEXT, return_id TEXT, user_id TEXT, note TEXT
);
ALTER TABLE sale_lines ADD COLUMN points_cents INTEGER NOT NULL DEFAULT 0;
CREATE INDEX loyalty_customer ON loyalty(customer_id, at);
CREATE INDEX loyalty_sale ON loyalty(sale_id);
CREATE TRIGGER guard_loyalty_edit BEFORE UPDATE ON loyalty BEGIN SELECT RAISE(ABORT, 'Refused: loyalty points can never be changed'); END;
CREATE TRIGGER guard_loyalty_delete BEFORE DELETE ON loyalty BEGIN SELECT RAISE(ABORT, 'Refused: loyalty points can never be deleted'); END;
`;
const MIGRATIONS = { 2: V2, 3: V3, 4: V4, 5: V5, 6: V6, 7: V7, 8: V8, 9: V9, 10: V10, 11: V11, 12: V12, 13: V13, 14: V14, 15: V15, 16: V16, 17: V17 };

/* Runs after every open: (re)creates the triggers that record changes for the cloud. */
function prepare(db) { require('./sync').installTriggers(db); }

module.exports = { SCHEMA, SCHEMA_VERSION, MIGRATIONS, prepare };
