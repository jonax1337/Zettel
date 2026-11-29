-- Kleinunternehmer status (§ 19 UStG) over time (roadmap 1.7). Each row says
-- which status applies from valid_from (local midnight, unix seconds) until the
-- next row; valid_from = 0 is the status from the beginning. Reports read the
-- status at a document's date, so recording a change no longer rewrites the
-- figures of earlier years. Invoices keep their own sealed flag.
CREATE TABLE kleinunternehmer_periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  valid_from INTEGER NOT NULL UNIQUE CHECK (valid_from >= 0),
  is_kleinunternehmer INTEGER NOT NULL CHECK (is_kleinunternehmer IN (0, 1)),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

-- settings.is_kleinunternehmer stays the current status that new documents take.
-- These triggers keep it equal to the latest period, so no writer can let the two
-- drift apart (the app records no period that starts in the future).
CREATE TRIGGER sync_kleinunternehmer_status_insert AFTER INSERT ON kleinunternehmer_periods
BEGIN
  UPDATE settings SET is_kleinunternehmer =
    (SELECT is_kleinunternehmer FROM kleinunternehmer_periods ORDER BY valid_from DESC LIMIT 1)
  WHERE id = 1;
END;

CREATE TRIGGER sync_kleinunternehmer_status_update AFTER UPDATE ON kleinunternehmer_periods
BEGIN
  UPDATE settings SET is_kleinunternehmer =
    (SELECT is_kleinunternehmer FROM kleinunternehmer_periods ORDER BY valid_from DESC LIMIT 1)
  WHERE id = 1;
END;

CREATE TRIGGER sync_kleinunternehmer_status_delete AFTER DELETE ON kleinunternehmer_periods
BEGIN
  UPDATE settings SET is_kleinunternehmer =
    (SELECT is_kleinunternehmer FROM kleinunternehmer_periods ORDER BY valid_from DESC LIMIT 1)
  WHERE id = 1;
END;

-- Audited like the settings it belongs to (output of
-- `python tools/gen_audit_triggers.py kleinunternehmer_periods`).
CREATE TRIGGER audit_kleinunternehmer_periods_insert AFTER INSERT ON kleinunternehmer_periods
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'kleinunternehmer_periods', NEW.id, NULL, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'valid_from', NEW.valid_from
      UNION ALL SELECT 'is_kleinunternehmer', NEW.is_kleinunternehmer
      UNION ALL SELECT 'created_at', NEW.created_at
  );
END;

CREATE TRIGGER audit_kleinunternehmer_periods_update AFTER UPDATE ON kleinunternehmer_periods
WHEN OLD.id IS NOT NEW.id
   OR OLD.valid_from IS NOT NEW.valid_from
   OR OLD.is_kleinunternehmer IS NOT NEW.is_kleinunternehmer
   OR OLD.created_at IS NOT NEW.created_at
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'kleinunternehmer_periods', NEW.id, NULL, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'valid_from', OLD.valid_from, NEW.valid_from
      UNION ALL SELECT 'is_kleinunternehmer', OLD.is_kleinunternehmer, NEW.is_kleinunternehmer
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_kleinunternehmer_periods_delete AFTER DELETE ON kleinunternehmer_periods
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'kleinunternehmer_periods', OLD.id, NULL, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'valid_from', OLD.valid_from
      UNION ALL SELECT 'is_kleinunternehmer', OLD.is_kleinunternehmer
      UNION ALL SELECT 'created_at', OLD.created_at
  );
END;

-- Until now the status had no date, so the current one is all there is to go on.
-- Without a settings row yet, the column default of settings.is_kleinunternehmer (1).
INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer)
VALUES (0, COALESCE((SELECT is_kleinunternehmer FROM settings WHERE id = 1), 1));

PRAGMA user_version = 34;
