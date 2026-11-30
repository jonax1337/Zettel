-- Roadmap 2.1 and 2.2: payments per expense and stored bank bookings.
--
-- expense_payments replaces the single paid_date of an expense: an expense is
-- open, partly paid or paid by the sum of its payments, and the Anlage EÜR
-- counts each payment on its own day. paid_date stays as the day of the payment
-- that settled the expense, like invoices.paid_at. Every paid expense gets one
-- payment of its total on its paid_date (the issue date where none was kept),
-- an expense of 0,00 € a payment of 0, so that every paid expense has one.
--
-- bank_transactions keeps every imported booking. booking_key is the dedupe key
-- that invoice_payments, expense_payments and transactions already carry as
-- bank_transaction_id; whether a booking is assigned follows from those rows,
-- so removing a payment reopens its booking. One booking may pay several
-- invoices or expenses, hence the unique index on invoice_payments goes; the
-- bank_transactions key takes over the dedupe of re-imported statements.

CREATE TABLE expense_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER NOT NULL REFERENCES expenses(id),
  paid_at INTEGER NOT NULL,
  -- 0 only for an expense of 0,00 €, whose one payment marks it paid.
  amount_cent INTEGER NOT NULL,
  payment_method TEXT NOT NULL DEFAULT 'bank' CHECK (payment_method IN ('bank', 'cash')),
  notes TEXT,
  bank_transaction_id TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_expense_payments_expense ON expense_payments(expense_id);
CREATE INDEX idx_expense_payments_paid_at ON expense_payments(paid_at);
CREATE INDEX idx_expense_payments_bank_transaction
  ON expense_payments(bank_transaction_id) WHERE bank_transaction_id IS NOT NULL;

CREATE TABLE bank_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  -- IBAN (or the account number an MT940 file gives), upper case without spaces.
  iban TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE bank_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_key TEXT NOT NULL UNIQUE,
  account_id INTEGER REFERENCES bank_accounts(id),
  booked_on INTEGER NOT NULL,
  amount_cent INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EUR',
  party_name TEXT NOT NULL DEFAULT '',
  party_iban TEXT,
  purpose TEXT NOT NULL DEFAULT '',
  bank_reference TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('camt053', 'mt940')),
  -- Kein Betriebsvorgang, e.g. a transfer between own accounts.
  ignored INTEGER NOT NULL DEFAULT 0 CHECK (ignored IN (0, 1)),
  note TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_bank_transactions_booked_on ON bank_transactions(booked_on);
CREATE INDEX idx_bank_transactions_account ON bank_transactions(account_id);

DROP INDEX idx_invoice_payments_bank_transaction;
CREATE INDEX idx_invoice_payments_bank_transaction
  ON invoice_payments(bank_transaction_id) WHERE bank_transaction_id IS NOT NULL;

CREATE TRIGGER audit_expense_payments_insert AFTER INSERT ON expense_payments
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'expense_payments', NEW.id, NEW.expense_id, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'expense_id', NEW.expense_id
      UNION ALL SELECT 'paid_at', NEW.paid_at
      UNION ALL SELECT 'amount_cent', NEW.amount_cent
      UNION ALL SELECT 'payment_method', NEW.payment_method
      UNION ALL SELECT 'notes', NEW.notes
      UNION ALL SELECT 'bank_transaction_id', NEW.bank_transaction_id
      UNION ALL SELECT 'created_at', NEW.created_at
  );
END;

CREATE TRIGGER audit_expense_payments_update AFTER UPDATE ON expense_payments
WHEN OLD.id IS NOT NEW.id
   OR OLD.expense_id IS NOT NEW.expense_id
   OR OLD.paid_at IS NOT NEW.paid_at
   OR OLD.amount_cent IS NOT NEW.amount_cent
   OR OLD.payment_method IS NOT NEW.payment_method
   OR OLD.notes IS NOT NEW.notes
   OR OLD.bank_transaction_id IS NOT NEW.bank_transaction_id
   OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'expense_payments', NEW.id, NEW.expense_id, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'expense_id', OLD.expense_id, NEW.expense_id
      UNION ALL SELECT 'paid_at', OLD.paid_at, NEW.paid_at
      UNION ALL SELECT 'amount_cent', OLD.amount_cent, NEW.amount_cent
      UNION ALL SELECT 'payment_method', OLD.payment_method, NEW.payment_method
      UNION ALL SELECT 'notes', OLD.notes, NEW.notes
      UNION ALL SELECT 'bank_transaction_id', OLD.bank_transaction_id, NEW.bank_transaction_id
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_expense_payments_delete AFTER DELETE ON expense_payments
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'expense_payments', OLD.id, OLD.expense_id, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'expense_id', OLD.expense_id
      UNION ALL SELECT 'paid_at', OLD.paid_at
      UNION ALL SELECT 'amount_cent', OLD.amount_cent
      UNION ALL SELECT 'payment_method', OLD.payment_method
      UNION ALL SELECT 'notes', OLD.notes
      UNION ALL SELECT 'bank_transaction_id', OLD.bank_transaction_id
      UNION ALL SELECT 'created_at', OLD.created_at
  );
END;

CREATE TRIGGER audit_bank_accounts_insert AFTER INSERT ON bank_accounts
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'bank_accounts', NEW.id, NULL, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'iban', NEW.iban
      UNION ALL SELECT 'name', NEW.name
      UNION ALL SELECT 'created_at', NEW.created_at
  );
END;

CREATE TRIGGER audit_bank_accounts_update AFTER UPDATE ON bank_accounts
WHEN OLD.id IS NOT NEW.id
   OR OLD.iban IS NOT NEW.iban
   OR OLD.name IS NOT NEW.name
   OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'bank_accounts', NEW.id, NULL, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'iban', OLD.iban, NEW.iban
      UNION ALL SELECT 'name', OLD.name, NEW.name
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_bank_accounts_delete AFTER DELETE ON bank_accounts
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'bank_accounts', OLD.id, NULL, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'iban', OLD.iban
      UNION ALL SELECT 'name', OLD.name
      UNION ALL SELECT 'created_at', OLD.created_at
  );
END;

CREATE TRIGGER audit_bank_transactions_insert AFTER INSERT ON bank_transactions
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'bank_transactions', NEW.id, NULL, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'booking_key', NEW.booking_key
      UNION ALL SELECT 'account_id', NEW.account_id
      UNION ALL SELECT 'booked_on', NEW.booked_on
      UNION ALL SELECT 'amount_cent', NEW.amount_cent
      UNION ALL SELECT 'currency', NEW.currency
      UNION ALL SELECT 'party_name', NEW.party_name
      UNION ALL SELECT 'party_iban', NEW.party_iban
      UNION ALL SELECT 'purpose', NEW.purpose
      UNION ALL SELECT 'bank_reference', NEW.bank_reference
      UNION ALL SELECT 'source', NEW.source
      UNION ALL SELECT 'ignored', NEW.ignored
      UNION ALL SELECT 'note', NEW.note
      UNION ALL SELECT 'created_at', NEW.created_at
  );
END;

CREATE TRIGGER audit_bank_transactions_update AFTER UPDATE ON bank_transactions
WHEN OLD.id IS NOT NEW.id
   OR OLD.booking_key IS NOT NEW.booking_key
   OR OLD.account_id IS NOT NEW.account_id
   OR OLD.booked_on IS NOT NEW.booked_on
   OR OLD.amount_cent IS NOT NEW.amount_cent
   OR OLD.currency IS NOT NEW.currency
   OR OLD.party_name IS NOT NEW.party_name
   OR OLD.party_iban IS NOT NEW.party_iban
   OR OLD.purpose IS NOT NEW.purpose
   OR OLD.bank_reference IS NOT NEW.bank_reference
   OR OLD.source IS NOT NEW.source
   OR OLD.ignored IS NOT NEW.ignored
   OR OLD.note IS NOT NEW.note
   OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'bank_transactions', NEW.id, NULL, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'booking_key', OLD.booking_key, NEW.booking_key
      UNION ALL SELECT 'account_id', OLD.account_id, NEW.account_id
      UNION ALL SELECT 'booked_on', OLD.booked_on, NEW.booked_on
      UNION ALL SELECT 'amount_cent', OLD.amount_cent, NEW.amount_cent
      UNION ALL SELECT 'currency', OLD.currency, NEW.currency
      UNION ALL SELECT 'party_name', OLD.party_name, NEW.party_name
      UNION ALL SELECT 'party_iban', OLD.party_iban, NEW.party_iban
      UNION ALL SELECT 'purpose', OLD.purpose, NEW.purpose
      UNION ALL SELECT 'bank_reference', OLD.bank_reference, NEW.bank_reference
      UNION ALL SELECT 'source', OLD.source, NEW.source
      UNION ALL SELECT 'ignored', OLD.ignored, NEW.ignored
      UNION ALL SELECT 'note', OLD.note, NEW.note
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_bank_transactions_delete AFTER DELETE ON bank_transactions
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'bank_transactions', OLD.id, NULL, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'booking_key', OLD.booking_key
      UNION ALL SELECT 'account_id', OLD.account_id
      UNION ALL SELECT 'booked_on', OLD.booked_on
      UNION ALL SELECT 'amount_cent', OLD.amount_cent
      UNION ALL SELECT 'currency', OLD.currency
      UNION ALL SELECT 'party_name', OLD.party_name
      UNION ALL SELECT 'party_iban', OLD.party_iban
      UNION ALL SELECT 'purpose', OLD.purpose
      UNION ALL SELECT 'bank_reference', OLD.bank_reference
      UNION ALL SELECT 'source', OLD.source
      UNION ALL SELECT 'ignored', OLD.ignored
      UNION ALL SELECT 'note', OLD.note
      UNION ALL SELECT 'created_at', OLD.created_at
  );
END;

INSERT INTO expense_payments (expense_id, paid_at, amount_cent, payment_method, created_at)
SELECT id, COALESCE(paid_date, issue_date), total, 'bank', updated_at
FROM expenses
WHERE status = 'paid';

UPDATE expenses SET paid_date = issue_date WHERE status = 'paid' AND paid_date IS NULL;

PRAGMA user_version = 40;
