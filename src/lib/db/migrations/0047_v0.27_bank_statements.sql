-- Roadmap 2.1, Saldenprüfung: the balances of the imported bank statements.
--
-- A statement file states an opening and a closing balance next to its bookings.
-- Storing them lets the app notice a missing statement: the closing balance of one
-- statement has to be the opening balance of the next, and a statement's balances
-- have to add up with its own bookings (bookings_sum_cent, as parsed from the file).
--
-- Balances are signed cents (a debit balance is negative), dates local midnight like
-- bank_transactions.booked_on. statement_ref is the bank's statement id and sequence
-- number for display only: many banks reuse the id on every statement, so it takes no
-- part in the unique key. The same statement imported twice is stored once.

CREATE TABLE bank_statements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES bank_accounts(id),
  source TEXT NOT NULL CHECK (source IN ('camt053', 'mt940')),
  currency TEXT NOT NULL DEFAULT 'EUR',
  statement_ref TEXT NOT NULL DEFAULT '',
  opening_date INTEGER NOT NULL,
  opening_cent INTEGER NOT NULL,
  closing_date INTEGER NOT NULL,
  closing_cent INTEGER NOT NULL,
  bookings_sum_cent INTEGER NOT NULL,
  imported_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (account_id, currency, opening_date, opening_cent, closing_date, closing_cent)
);

CREATE TRIGGER audit_bank_statements_insert AFTER INSERT ON bank_statements
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'bank_statements', NEW.id, NULL, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'account_id', NEW.account_id
      UNION ALL SELECT 'source', NEW.source
      UNION ALL SELECT 'currency', NEW.currency
      UNION ALL SELECT 'statement_ref', NEW.statement_ref
      UNION ALL SELECT 'opening_date', NEW.opening_date
      UNION ALL SELECT 'opening_cent', NEW.opening_cent
      UNION ALL SELECT 'closing_date', NEW.closing_date
      UNION ALL SELECT 'closing_cent', NEW.closing_cent
      UNION ALL SELECT 'bookings_sum_cent', NEW.bookings_sum_cent
      UNION ALL SELECT 'imported_at', NEW.imported_at
  );
END;

CREATE TRIGGER audit_bank_statements_update AFTER UPDATE ON bank_statements
WHEN OLD.id IS NOT NEW.id
   OR OLD.account_id IS NOT NEW.account_id
   OR OLD.source IS NOT NEW.source
   OR OLD.currency IS NOT NEW.currency
   OR OLD.statement_ref IS NOT NEW.statement_ref
   OR OLD.opening_date IS NOT NEW.opening_date
   OR OLD.opening_cent IS NOT NEW.opening_cent
   OR OLD.closing_date IS NOT NEW.closing_date
   OR OLD.closing_cent IS NOT NEW.closing_cent
   OR OLD.bookings_sum_cent IS NOT NEW.bookings_sum_cent
   OR OLD.imported_at IS NOT NEW.imported_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'bank_statements', NEW.id, NULL, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'account_id', OLD.account_id, NEW.account_id
      UNION ALL SELECT 'source', OLD.source, NEW.source
      UNION ALL SELECT 'currency', OLD.currency, NEW.currency
      UNION ALL SELECT 'statement_ref', OLD.statement_ref, NEW.statement_ref
      UNION ALL SELECT 'opening_date', OLD.opening_date, NEW.opening_date
      UNION ALL SELECT 'opening_cent', OLD.opening_cent, NEW.opening_cent
      UNION ALL SELECT 'closing_date', OLD.closing_date, NEW.closing_date
      UNION ALL SELECT 'closing_cent', OLD.closing_cent, NEW.closing_cent
      UNION ALL SELECT 'bookings_sum_cent', OLD.bookings_sum_cent, NEW.bookings_sum_cent
      UNION ALL SELECT 'imported_at', OLD.imported_at, NEW.imported_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_bank_statements_delete AFTER DELETE ON bank_statements
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'bank_statements', OLD.id, NULL, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'account_id', OLD.account_id
      UNION ALL SELECT 'source', OLD.source
      UNION ALL SELECT 'currency', OLD.currency
      UNION ALL SELECT 'statement_ref', OLD.statement_ref
      UNION ALL SELECT 'opening_date', OLD.opening_date
      UNION ALL SELECT 'opening_cent', OLD.opening_cent
      UNION ALL SELECT 'closing_date', OLD.closing_date
      UNION ALL SELECT 'closing_cent', OLD.closing_cent
      UNION ALL SELECT 'bookings_sum_cent', OLD.bookings_sum_cent
      UNION ALL SELECT 'imported_at', OLD.imported_at
  );
END;

PRAGMA user_version = 48;
