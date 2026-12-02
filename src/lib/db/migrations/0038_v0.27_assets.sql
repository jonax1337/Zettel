-- Roadmap 1.1: Anlagevermögen, AfA and the Anlage AVEÜR.
--
-- assets is the Anlageverzeichnis (§ 4 Abs. 3 Satz 5 EStG). The depreciation is computed from
-- these columns each time, nothing of it is stored. cost_cent is the Anschaffungs-/
-- Herstellungskosten or the Einlagewert (contributed = 1); included_vat_cent is VAT that is
-- part of the cost because it was not deductible, the GWG and Sammelposten limits leave it out.
-- special_depreciation holds § 7g amounts as a JSON array of {"year", "amountCent"}.
-- expense_id points at the supplier invoice the asset was bought with, if any.
CREATE TABLE assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL CHECK (trim(name) <> ''),
  asset_group TEXT NOT NULL CHECK (asset_group IN (
    'land', 'building', 'office_land', 'office_building', 'intangible', 'vehicle', 'office', 'other'
  )),
  method TEXT NOT NULL CHECK (method IN (
    'none', 'building', 'linear', 'degressive', 'electric', 'immediate', 'gwg', 'pool'
  )),
  acquired_on INTEGER NOT NULL,
  contributed INTEGER NOT NULL DEFAULT 0 CHECK (contributed IN (0, 1)),
  cost_cent INTEGER NOT NULL CHECK (cost_cent > 0),
  included_vat_cent INTEGER NOT NULL DEFAULT 0 CHECK (included_vat_cent >= 0 AND included_vat_cent < cost_cent),
  useful_life_years INTEGER CHECK (useful_life_years BETWEEN 1 AND 100),
  -- Gebäude: AfA rate in basis points, 300 = 3 % (§ 7 Abs. 4 EStG).
  building_rate_bp INTEGER CHECK (building_rate_bp BETWEEN 1 AND 10000),
  drive TEXT CHECK (drive IN ('combustion', 'hybrid', 'electric')),
  special_depreciation TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(special_depreciation)),
  expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
  disposed_on INTEGER,
  disposal_kind TEXT CHECK (disposal_kind IN ('sale', 'withdrawal', 'scrapped')),
  -- Net sale price, or the Teilwert of a withdrawal.
  disposal_proceeds_cent INTEGER CHECK (disposal_proceeds_cent >= 0),
  disposal_vat_rate INTEGER CHECK (disposal_vat_rate IN (0, 19)),
  notes TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((method IN ('linear', 'degressive')) = (useful_life_years IS NOT NULL)),
  CHECK ((method = 'building') = (building_rate_bp IS NOT NULL)),
  CHECK ((asset_group = 'vehicle') = (drive IS NOT NULL)),
  CHECK ((disposed_on IS NULL) = (disposal_kind IS NULL)),
  CHECK ((disposal_kind IN ('sale', 'withdrawal')) = (disposal_proceeds_cent IS NOT NULL)),
  CHECK ((disposal_proceeds_cent IS NULL) = (disposal_vat_rate IS NULL))
);

CREATE INDEX idx_assets_acquired_on ON assets(acquired_on);
CREATE INDEX idx_assets_expense_id ON assets(expense_id);

-- Purchases of fixed assets get their own category: its positions are not expenses, their
-- cost reaches the EÜR through the AfA. 'AV' is not a Kennzahl but this marker.
INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, builtin, sort_order)
SELECT 'Anlagegut (wird abgeschrieben)', '0490', '0690', 'AV', 1, next_sort_order
FROM (SELECT COALESCE(MAX(sort_order), 0) + 10 AS next_sort_order FROM expense_categories)
WHERE NOT EXISTS (SELECT 1 FROM expense_categories WHERE lower(name) = lower('Anlagegut (wird abgeschrieben)'));

-- GoBD: changes to the Anlageverzeichnis go into the audit log (tools/gen_audit_triggers.py).
CREATE TRIGGER audit_assets_insert AFTER INSERT ON assets
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'assets', NEW.id, NULL, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'name', NEW.name
      UNION ALL SELECT 'asset_group', NEW.asset_group
      UNION ALL SELECT 'method', NEW.method
      UNION ALL SELECT 'acquired_on', NEW.acquired_on
      UNION ALL SELECT 'contributed', NEW.contributed
      UNION ALL SELECT 'cost_cent', NEW.cost_cent
      UNION ALL SELECT 'included_vat_cent', NEW.included_vat_cent
      UNION ALL SELECT 'useful_life_years', NEW.useful_life_years
      UNION ALL SELECT 'building_rate_bp', NEW.building_rate_bp
      UNION ALL SELECT 'drive', NEW.drive
      UNION ALL SELECT 'special_depreciation', NEW.special_depreciation
      UNION ALL SELECT 'expense_id', NEW.expense_id
      UNION ALL SELECT 'disposed_on', NEW.disposed_on
      UNION ALL SELECT 'disposal_kind', NEW.disposal_kind
      UNION ALL SELECT 'disposal_proceeds_cent', NEW.disposal_proceeds_cent
      UNION ALL SELECT 'disposal_vat_rate', NEW.disposal_vat_rate
      UNION ALL SELECT 'notes', NEW.notes
      UNION ALL SELECT 'created_at', NEW.created_at
  );
END;

CREATE TRIGGER audit_assets_update AFTER UPDATE ON assets
WHEN OLD.id IS NOT NEW.id
   OR OLD.name IS NOT NEW.name
   OR OLD.asset_group IS NOT NEW.asset_group
   OR OLD.method IS NOT NEW.method
   OR OLD.acquired_on IS NOT NEW.acquired_on
   OR OLD.contributed IS NOT NEW.contributed
   OR OLD.cost_cent IS NOT NEW.cost_cent
   OR OLD.included_vat_cent IS NOT NEW.included_vat_cent
   OR OLD.useful_life_years IS NOT NEW.useful_life_years
   OR OLD.building_rate_bp IS NOT NEW.building_rate_bp
   OR OLD.drive IS NOT NEW.drive
   OR OLD.special_depreciation IS NOT NEW.special_depreciation
   OR OLD.expense_id IS NOT NEW.expense_id
   OR OLD.disposed_on IS NOT NEW.disposed_on
   OR OLD.disposal_kind IS NOT NEW.disposal_kind
   OR OLD.disposal_proceeds_cent IS NOT NEW.disposal_proceeds_cent
   OR OLD.disposal_vat_rate IS NOT NEW.disposal_vat_rate
   OR OLD.notes IS NOT NEW.notes
   OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'assets', NEW.id, NULL, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'name', OLD.name, NEW.name
      UNION ALL SELECT 'asset_group', OLD.asset_group, NEW.asset_group
      UNION ALL SELECT 'method', OLD.method, NEW.method
      UNION ALL SELECT 'acquired_on', OLD.acquired_on, NEW.acquired_on
      UNION ALL SELECT 'contributed', OLD.contributed, NEW.contributed
      UNION ALL SELECT 'cost_cent', OLD.cost_cent, NEW.cost_cent
      UNION ALL SELECT 'included_vat_cent', OLD.included_vat_cent, NEW.included_vat_cent
      UNION ALL SELECT 'useful_life_years', OLD.useful_life_years, NEW.useful_life_years
      UNION ALL SELECT 'building_rate_bp', OLD.building_rate_bp, NEW.building_rate_bp
      UNION ALL SELECT 'drive', OLD.drive, NEW.drive
      UNION ALL SELECT 'special_depreciation', OLD.special_depreciation, NEW.special_depreciation
      UNION ALL SELECT 'expense_id', OLD.expense_id, NEW.expense_id
      UNION ALL SELECT 'disposed_on', OLD.disposed_on, NEW.disposed_on
      UNION ALL SELECT 'disposal_kind', OLD.disposal_kind, NEW.disposal_kind
      UNION ALL SELECT 'disposal_proceeds_cent', OLD.disposal_proceeds_cent, NEW.disposal_proceeds_cent
      UNION ALL SELECT 'disposal_vat_rate', OLD.disposal_vat_rate, NEW.disposal_vat_rate
      UNION ALL SELECT 'notes', OLD.notes, NEW.notes
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_assets_delete AFTER DELETE ON assets
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'assets', OLD.id, NULL, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'name', OLD.name
      UNION ALL SELECT 'asset_group', OLD.asset_group
      UNION ALL SELECT 'method', OLD.method
      UNION ALL SELECT 'acquired_on', OLD.acquired_on
      UNION ALL SELECT 'contributed', OLD.contributed
      UNION ALL SELECT 'cost_cent', OLD.cost_cent
      UNION ALL SELECT 'included_vat_cent', OLD.included_vat_cent
      UNION ALL SELECT 'useful_life_years', OLD.useful_life_years
      UNION ALL SELECT 'building_rate_bp', OLD.building_rate_bp
      UNION ALL SELECT 'drive', OLD.drive
      UNION ALL SELECT 'special_depreciation', OLD.special_depreciation
      UNION ALL SELECT 'expense_id', OLD.expense_id
      UNION ALL SELECT 'disposed_on', OLD.disposed_on
      UNION ALL SELECT 'disposal_kind', OLD.disposal_kind
      UNION ALL SELECT 'disposal_proceeds_cent', OLD.disposal_proceeds_cent
      UNION ALL SELECT 'disposal_vat_rate', OLD.disposal_vat_rate
      UNION ALL SELECT 'notes', OLD.notes
      UNION ALL SELECT 'created_at', OLD.created_at
  );
END;

PRAGMA user_version = 39;
