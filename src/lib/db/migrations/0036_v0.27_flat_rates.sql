-- Roadmap 1.4: beschränkt abziehbare Ausgaben, Pauschalen und der Firmenwagen.
--
-- flat_rates holds amounts without a receipt and without a payment from the business
-- account: the Homeoffice-Tagespauschale, the Jahrespauschale for a study, Verpflegungs-
-- mehraufwand, trips with a private car, the Entfernungspauschale, and for a company car
-- the private use (1 %-Regel) and the reduction for trips to the first place of business
-- (0,03 %). quantity counts days, kilometres or, for the study and the company car, months.
-- The Entfernungspauschale ('commute') is for trips at private cost. amount_cent
-- is computed when saving with the rates of the entry's year and stays as it was saved.
CREATE TABLE flat_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN (
    'home_office_day', 'study_annual', 'meals_partial', 'meals_full',
    'private_car_trips', 'commute', 'company_car_private_use', 'company_car_commute'
  )),
  entry_date INTEGER NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  distance_km INTEGER CHECK (distance_km > 0),
  list_price_cent INTEGER CHECK (list_price_cent > 0),
  -- Share of the gross list price the rules apply to: 50 % for some plug-in hybrids,
  -- 25 % for some electric cars (§ 6 Abs. 1 Nr. 4 Satz 2 EStG).
  list_price_percent INTEGER CHECK (list_price_percent IN (100, 50, 25)),
  amount_cent INTEGER NOT NULL CHECK (amount_cent > 0),
  -- Trips with the company car: the days at the place of business and the
  -- Entfernungspauschale for them, which the form adds back (Kz 176) after the
  -- 0,03 % reduction (Kz 142) in amount_cent.
  work_days INTEGER CHECK (work_days > 0),
  allowance_cent INTEGER CHECK (allowance_cent > 0),
  description TEXT,
  notes TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((type IN ('commute', 'company_car_commute')) = (distance_km IS NOT NULL)),
  CHECK ((type IN ('company_car_private_use', 'company_car_commute')) = (list_price_cent IS NOT NULL)),
  CHECK ((list_price_cent IS NULL) = (list_price_percent IS NULL)),
  CHECK ((type = 'company_car_commute') = (work_days IS NOT NULL AND allowance_cent IS NOT NULL))
);

CREATE INDEX idx_flat_rates_entry_date ON flat_rates(entry_date);

-- Categories for the restricted lines and the car costs. A name the user already has,
-- in any case and archived or not, is left alone. The aggregate sits in a subquery:
-- on its own it would return a row even when NOT EXISTS filters everything out.
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Bewirtung', '4650', '6640', '175', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Bewirtung'));
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Geschenke bis 50 €', '4630', '6610', '174', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Geschenke bis 50 €'));
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Geschenke über 50 €', '4635', '6620', '164', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Geschenke über 50 €'));
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Kfz-Leasing', '4570', '6560', '144', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Kfz-Leasing'));
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Kfz-Steuer', '4510', '7685', '145', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Kfz-Steuer'));
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Kfz-Versicherung', '4520', '6520', '145', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Kfz-Versicherung'));
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Kfz-Betriebskosten und Reparaturen', '4530', '6530', '146', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Kfz-Betriebskosten und Reparaturen'));

-- Generated by tools/gen_audit_triggers.py.
CREATE TRIGGER audit_flat_rates_insert AFTER INSERT ON flat_rates
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'flat_rates', NEW.id, NULL, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'type', NEW.type
      UNION ALL SELECT 'entry_date', NEW.entry_date
      UNION ALL SELECT 'quantity', NEW.quantity
      UNION ALL SELECT 'distance_km', NEW.distance_km
      UNION ALL SELECT 'list_price_cent', NEW.list_price_cent
      UNION ALL SELECT 'list_price_percent', NEW.list_price_percent
      UNION ALL SELECT 'amount_cent', NEW.amount_cent
      UNION ALL SELECT 'work_days', NEW.work_days
      UNION ALL SELECT 'allowance_cent', NEW.allowance_cent
      UNION ALL SELECT 'description', NEW.description
      UNION ALL SELECT 'notes', NEW.notes
      UNION ALL SELECT 'created_at', NEW.created_at
  );
END;

CREATE TRIGGER audit_flat_rates_update AFTER UPDATE ON flat_rates
WHEN OLD.id IS NOT NEW.id
   OR OLD.type IS NOT NEW.type
   OR OLD.entry_date IS NOT NEW.entry_date
   OR OLD.quantity IS NOT NEW.quantity
   OR OLD.distance_km IS NOT NEW.distance_km
   OR OLD.list_price_cent IS NOT NEW.list_price_cent
   OR OLD.list_price_percent IS NOT NEW.list_price_percent
   OR OLD.amount_cent IS NOT NEW.amount_cent
   OR OLD.work_days IS NOT NEW.work_days
   OR OLD.allowance_cent IS NOT NEW.allowance_cent
   OR OLD.description IS NOT NEW.description
   OR OLD.notes IS NOT NEW.notes
   OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'flat_rates', NEW.id, NULL, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'type', OLD.type, NEW.type
      UNION ALL SELECT 'entry_date', OLD.entry_date, NEW.entry_date
      UNION ALL SELECT 'quantity', OLD.quantity, NEW.quantity
      UNION ALL SELECT 'distance_km', OLD.distance_km, NEW.distance_km
      UNION ALL SELECT 'list_price_cent', OLD.list_price_cent, NEW.list_price_cent
      UNION ALL SELECT 'list_price_percent', OLD.list_price_percent, NEW.list_price_percent
      UNION ALL SELECT 'amount_cent', OLD.amount_cent, NEW.amount_cent
      UNION ALL SELECT 'work_days', OLD.work_days, NEW.work_days
      UNION ALL SELECT 'allowance_cent', OLD.allowance_cent, NEW.allowance_cent
      UNION ALL SELECT 'description', OLD.description, NEW.description
      UNION ALL SELECT 'notes', OLD.notes, NEW.notes
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_flat_rates_delete AFTER DELETE ON flat_rates
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'flat_rates', OLD.id, NULL, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'type', OLD.type
      UNION ALL SELECT 'entry_date', OLD.entry_date
      UNION ALL SELECT 'quantity', OLD.quantity
      UNION ALL SELECT 'distance_km', OLD.distance_km
      UNION ALL SELECT 'list_price_cent', OLD.list_price_cent
      UNION ALL SELECT 'list_price_percent', OLD.list_price_percent
      UNION ALL SELECT 'amount_cent', OLD.amount_cent
      UNION ALL SELECT 'work_days', OLD.work_days
      UNION ALL SELECT 'allowance_cent', OLD.allowance_cent
      UNION ALL SELECT 'description', OLD.description
      UNION ALL SELECT 'notes', OLD.notes
      UNION ALL SELECT 'created_at', OLD.created_at
  );
END;

PRAGMA user_version = 37;
