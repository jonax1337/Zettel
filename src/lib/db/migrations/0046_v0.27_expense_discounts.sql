-- Roadmap 2.2: Skonto on expenses.
--
-- A supplier's cash discount closes the rest of a partly paid expense. It is no payment:
-- expense_payments keeps the money actually paid, so the Anlage EÜR, the bank matching and the
-- paid sums stay as they are. One discount per expense at most, the open amount (total less
-- payments) on the day it is booked, as a positive gross amount; discounted_at is the local
-- midnight of that day. Its Vorsteuer share lowers Kennzahl 66 in the period of discounted_at
-- (§ 17 UStG); the reports derive it from the expense's positions, so nothing else is stored.

CREATE TABLE expense_discounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_id INTEGER NOT NULL UNIQUE REFERENCES expenses(id),
  discounted_at INTEGER NOT NULL,
  amount_cent INTEGER NOT NULL CHECK (amount_cent > 0),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE INDEX idx_expense_discounts_discounted_at ON expense_discounts(discounted_at);

CREATE TRIGGER audit_expense_discounts_insert AFTER INSERT ON expense_discounts
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'expense_discounts', NEW.id, NEW.expense_id, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'expense_id', NEW.expense_id
      UNION ALL SELECT 'discounted_at', NEW.discounted_at
      UNION ALL SELECT 'amount_cent', NEW.amount_cent
      UNION ALL SELECT 'created_at', NEW.created_at
  );
END;

CREATE TRIGGER audit_expense_discounts_update AFTER UPDATE ON expense_discounts
WHEN OLD.id IS NOT NEW.id
   OR OLD.expense_id IS NOT NEW.expense_id
   OR OLD.discounted_at IS NOT NEW.discounted_at
   OR OLD.amount_cent IS NOT NEW.amount_cent
   OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'expense_discounts', NEW.id, NEW.expense_id, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'expense_id', OLD.expense_id, NEW.expense_id
      UNION ALL SELECT 'discounted_at', OLD.discounted_at, NEW.discounted_at
      UNION ALL SELECT 'amount_cent', OLD.amount_cent, NEW.amount_cent
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_expense_discounts_delete AFTER DELETE ON expense_discounts
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'expense_discounts', OLD.id, OLD.expense_id, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'expense_id', OLD.expense_id
      UNION ALL SELECT 'discounted_at', OLD.discounted_at
      UNION ALL SELECT 'amount_cent', OLD.amount_cent
      UNION ALL SELECT 'created_at', OLD.created_at
  );
END;

PRAGMA user_version = 47;
