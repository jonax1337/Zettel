-- Roadmap 2.3: recurring expenses (rent, subscriptions).
--
-- A template stands for an expense that comes back every month, quarter or year. Like
-- recurring_invoices it creates nothing by itself: the user generates the expense per due date
-- (or from the bank reconciliation), and each generation advances next_due_date by one interval.
-- The vendor snapshot is taken then, not stored here. pdf_path is the Dauerrechnung or contract
-- that serves as the Beleg of every generated expense; it is an absolute path like
-- expenses.pdf_path, so backups carry and repoint it the same way. payment_terms_days NULL leaves
-- the generated expense without a due date. Not audited, as recurring_invoices.

CREATE TABLE recurring_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  vendor_id INTEGER NOT NULL,
  interval TEXT NOT NULL CHECK (interval IN ('monthly', 'quarterly', 'yearly')),
  start_date INTEGER NOT NULL,
  next_due_date INTEGER NOT NULL,
  last_generated_at INTEGER,
  payment_terms_days INTEGER,
  reverse_charge_type TEXT NOT NULL DEFAULT 'none' CHECK (reverse_charge_type IN ('none', 'intra_eu', 'third_country')),
  supply_kind TEXT NOT NULL DEFAULT 'services' CHECK (supply_kind IN ('goods', 'services')),
  notes TEXT,
  pdf_path TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_recurring_expenses_next_due ON recurring_expenses (active, next_due_date);

CREATE TABLE recurring_expense_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recurring_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT,
  category_id INTEGER,
  datev_account TEXT,
  quantity REAL NOT NULL DEFAULT 1,
  unit TEXT NOT NULL DEFAULT 'Stk',
  unit_price INTEGER NOT NULL DEFAULT 0,
  vat_rate INTEGER NOT NULL DEFAULT 19,
  FOREIGN KEY (recurring_id) REFERENCES recurring_expenses (id) ON DELETE CASCADE
);

CREATE INDEX idx_recurring_expense_items_recurring ON recurring_expense_items (recurring_id);

PRAGMA user_version = 46;
