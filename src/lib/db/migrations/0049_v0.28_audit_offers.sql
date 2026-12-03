-- Roadmap 5.2: the Änderungsprotokoll covers offers.
--
-- Sent offers are business letters (Handelsbriefe, § 147 Abs. 1 Nr. 2 and 3 AO) with a number
-- assigned right away (AN-…), so changes to them and to their positions are logged like those of
-- invoices. Not logged on purpose: recurring_invoices and recurring_invoice_items (templates, not
-- Belege; the invoice generated from one is logged) and time_entries (a preliminary stage; once
-- billed, the invoice and its seal fix the values, and releaseTimeEntriesOfReversedInvoice writes
-- its own audit rows).

CREATE TRIGGER audit_offers_insert AFTER INSERT ON offers
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'offers', NEW.id, NULL, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'number', NEW.number
      UNION ALL SELECT 'customer_id', NEW.customer_id
      UNION ALL SELECT 'customer_snapshot', NEW.customer_snapshot
      UNION ALL SELECT 'issue_date', NEW.issue_date
      UNION ALL SELECT 'valid_until', NEW.valid_until
      UNION ALL SELECT 'status', NEW.status
      UNION ALL SELECT 'subtotal', NEW.subtotal
      UNION ALL SELECT 'vat_amount', NEW.vat_amount
      UNION ALL SELECT 'total', NEW.total
      UNION ALL SELECT 'is_kleinunternehmer', NEW.is_kleinunternehmer
      UNION ALL SELECT 'is_reverse_charge', NEW.is_reverse_charge
      UNION ALL SELECT 'notes', NEW.notes
      UNION ALL SELECT 'intro_text', NEW.intro_text
      UNION ALL SELECT 'pdf_path', NEW.pdf_path
      UNION ALL SELECT 'converted_invoice_id', NEW.converted_invoice_id
      UNION ALL SELECT 'created_at', NEW.created_at
      UNION ALL SELECT 'sent_at', NEW.sent_at
      UNION ALL SELECT 'accepted_at', NEW.accepted_at
      UNION ALL SELECT 'rejected_at', NEW.rejected_at
      UNION ALL SELECT 'currency', NEW.currency
      UNION ALL SELECT 'exchange_rate', NEW.exchange_rate
      UNION ALL SELECT 'service_period_start', NEW.service_period_start
      UNION ALL SELECT 'service_period_end', NEW.service_period_end
      UNION ALL SELECT 'skonto_percent', NEW.skonto_percent
      UNION ALL SELECT 'skonto_days', NEW.skonto_days
      UNION ALL SELECT 'pdf_language', NEW.pdf_language
      UNION ALL SELECT 'supply_kind', NEW.supply_kind
      UNION ALL SELECT 'reverse_charge_type', NEW.reverse_charge_type
  );
END;

CREATE TRIGGER audit_offers_update AFTER UPDATE ON offers
WHEN OLD.id IS NOT NEW.id
   OR OLD.number IS NOT NEW.number
   OR OLD.customer_id IS NOT NEW.customer_id
   OR OLD.customer_snapshot IS NOT NEW.customer_snapshot
   OR OLD.issue_date IS NOT NEW.issue_date
   OR OLD.valid_until IS NOT NEW.valid_until
   OR OLD.status IS NOT NEW.status
   OR OLD.subtotal IS NOT NEW.subtotal
   OR OLD.vat_amount IS NOT NEW.vat_amount
   OR OLD.total IS NOT NEW.total
   OR OLD.is_kleinunternehmer IS NOT NEW.is_kleinunternehmer
   OR OLD.is_reverse_charge IS NOT NEW.is_reverse_charge
   OR OLD.notes IS NOT NEW.notes
   OR OLD.intro_text IS NOT NEW.intro_text
   OR OLD.pdf_path IS NOT NEW.pdf_path
   OR OLD.converted_invoice_id IS NOT NEW.converted_invoice_id
   OR OLD.created_at IS NOT NEW.created_at
   OR OLD.sent_at IS NOT NEW.sent_at
   OR OLD.accepted_at IS NOT NEW.accepted_at
   OR OLD.rejected_at IS NOT NEW.rejected_at
   OR OLD.currency IS NOT NEW.currency
   OR OLD.exchange_rate IS NOT NEW.exchange_rate
   OR OLD.service_period_start IS NOT NEW.service_period_start
   OR OLD.service_period_end IS NOT NEW.service_period_end
   OR OLD.skonto_percent IS NOT NEW.skonto_percent
   OR OLD.skonto_days IS NOT NEW.skonto_days
   OR OLD.pdf_language IS NOT NEW.pdf_language
   OR OLD.supply_kind IS NOT NEW.supply_kind
   OR OLD.reverse_charge_type IS NOT NEW.reverse_charge_type
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'offers', NEW.id, NULL, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'number', OLD.number, NEW.number
      UNION ALL SELECT 'customer_id', OLD.customer_id, NEW.customer_id
      UNION ALL SELECT 'customer_snapshot', OLD.customer_snapshot, NEW.customer_snapshot
      UNION ALL SELECT 'issue_date', OLD.issue_date, NEW.issue_date
      UNION ALL SELECT 'valid_until', OLD.valid_until, NEW.valid_until
      UNION ALL SELECT 'status', OLD.status, NEW.status
      UNION ALL SELECT 'subtotal', OLD.subtotal, NEW.subtotal
      UNION ALL SELECT 'vat_amount', OLD.vat_amount, NEW.vat_amount
      UNION ALL SELECT 'total', OLD.total, NEW.total
      UNION ALL SELECT 'is_kleinunternehmer', OLD.is_kleinunternehmer, NEW.is_kleinunternehmer
      UNION ALL SELECT 'is_reverse_charge', OLD.is_reverse_charge, NEW.is_reverse_charge
      UNION ALL SELECT 'notes', OLD.notes, NEW.notes
      UNION ALL SELECT 'intro_text', OLD.intro_text, NEW.intro_text
      UNION ALL SELECT 'pdf_path', OLD.pdf_path, NEW.pdf_path
      UNION ALL SELECT 'converted_invoice_id', OLD.converted_invoice_id, NEW.converted_invoice_id
      UNION ALL SELECT 'created_at', OLD.created_at, NEW.created_at
      UNION ALL SELECT 'sent_at', OLD.sent_at, NEW.sent_at
      UNION ALL SELECT 'accepted_at', OLD.accepted_at, NEW.accepted_at
      UNION ALL SELECT 'rejected_at', OLD.rejected_at, NEW.rejected_at
      UNION ALL SELECT 'currency', OLD.currency, NEW.currency
      UNION ALL SELECT 'exchange_rate', OLD.exchange_rate, NEW.exchange_rate
      UNION ALL SELECT 'service_period_start', OLD.service_period_start, NEW.service_period_start
      UNION ALL SELECT 'service_period_end', OLD.service_period_end, NEW.service_period_end
      UNION ALL SELECT 'skonto_percent', OLD.skonto_percent, NEW.skonto_percent
      UNION ALL SELECT 'skonto_days', OLD.skonto_days, NEW.skonto_days
      UNION ALL SELECT 'pdf_language', OLD.pdf_language, NEW.pdf_language
      UNION ALL SELECT 'supply_kind', OLD.supply_kind, NEW.supply_kind
      UNION ALL SELECT 'reverse_charge_type', OLD.reverse_charge_type, NEW.reverse_charge_type
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_offers_delete AFTER DELETE ON offers
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'offers', OLD.id, NULL, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'number', OLD.number
      UNION ALL SELECT 'customer_id', OLD.customer_id
      UNION ALL SELECT 'customer_snapshot', OLD.customer_snapshot
      UNION ALL SELECT 'issue_date', OLD.issue_date
      UNION ALL SELECT 'valid_until', OLD.valid_until
      UNION ALL SELECT 'status', OLD.status
      UNION ALL SELECT 'subtotal', OLD.subtotal
      UNION ALL SELECT 'vat_amount', OLD.vat_amount
      UNION ALL SELECT 'total', OLD.total
      UNION ALL SELECT 'is_kleinunternehmer', OLD.is_kleinunternehmer
      UNION ALL SELECT 'is_reverse_charge', OLD.is_reverse_charge
      UNION ALL SELECT 'notes', OLD.notes
      UNION ALL SELECT 'intro_text', OLD.intro_text
      UNION ALL SELECT 'pdf_path', OLD.pdf_path
      UNION ALL SELECT 'converted_invoice_id', OLD.converted_invoice_id
      UNION ALL SELECT 'created_at', OLD.created_at
      UNION ALL SELECT 'sent_at', OLD.sent_at
      UNION ALL SELECT 'accepted_at', OLD.accepted_at
      UNION ALL SELECT 'rejected_at', OLD.rejected_at
      UNION ALL SELECT 'currency', OLD.currency
      UNION ALL SELECT 'exchange_rate', OLD.exchange_rate
      UNION ALL SELECT 'service_period_start', OLD.service_period_start
      UNION ALL SELECT 'service_period_end', OLD.service_period_end
      UNION ALL SELECT 'skonto_percent', OLD.skonto_percent
      UNION ALL SELECT 'skonto_days', OLD.skonto_days
      UNION ALL SELECT 'pdf_language', OLD.pdf_language
      UNION ALL SELECT 'supply_kind', OLD.supply_kind
      UNION ALL SELECT 'reverse_charge_type', OLD.reverse_charge_type
  );
END;

CREATE TRIGGER audit_offer_items_insert AFTER INSERT ON offer_items
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, new_values)
  SELECT 'offer_items', NEW.id, NEW.offer_id, 'insert', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, NEW.id AS v
      UNION ALL SELECT 'offer_id', NEW.offer_id
      UNION ALL SELECT 'position', NEW.position
      UNION ALL SELECT 'description', NEW.description
      UNION ALL SELECT 'quantity', NEW.quantity
      UNION ALL SELECT 'unit', NEW.unit
      UNION ALL SELECT 'unit_price', NEW.unit_price
      UNION ALL SELECT 'vat_rate', NEW.vat_rate
      UNION ALL SELECT 'line_total', NEW.line_total
      UNION ALL SELECT 'long_description', NEW.long_description
      UNION ALL SELECT 'line_period_start', NEW.line_period_start
      UNION ALL SELECT 'line_period_end', NEW.line_period_end
  );
END;

CREATE TRIGGER audit_offer_items_update AFTER UPDATE ON offer_items
WHEN OLD.id IS NOT NEW.id
   OR OLD.offer_id IS NOT NEW.offer_id
   OR OLD.position IS NOT NEW.position
   OR OLD.description IS NOT NEW.description
   OR OLD.quantity IS NOT NEW.quantity
   OR OLD.unit IS NOT NEW.unit
   OR OLD.unit_price IS NOT NEW.unit_price
   OR OLD.vat_rate IS NOT NEW.vat_rate
   OR OLD.line_total IS NOT NEW.line_total
   OR OLD.long_description IS NOT NEW.long_description
   OR OLD.line_period_start IS NOT NEW.line_period_start
   OR OLD.line_period_end IS NOT NEW.line_period_end
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values, new_values)
  SELECT 'offer_items', NEW.id, NEW.offer_id, 'update', json_group_object(k, o), json_group_object(k, n)
  FROM (
      SELECT 'id' AS k, OLD.id AS o, NEW.id AS n
      UNION ALL SELECT 'offer_id', OLD.offer_id, NEW.offer_id
      UNION ALL SELECT 'position', OLD.position, NEW.position
      UNION ALL SELECT 'description', OLD.description, NEW.description
      UNION ALL SELECT 'quantity', OLD.quantity, NEW.quantity
      UNION ALL SELECT 'unit', OLD.unit, NEW.unit
      UNION ALL SELECT 'unit_price', OLD.unit_price, NEW.unit_price
      UNION ALL SELECT 'vat_rate', OLD.vat_rate, NEW.vat_rate
      UNION ALL SELECT 'line_total', OLD.line_total, NEW.line_total
      UNION ALL SELECT 'long_description', OLD.long_description, NEW.long_description
      UNION ALL SELECT 'line_period_start', OLD.line_period_start, NEW.line_period_start
      UNION ALL SELECT 'line_period_end', OLD.line_period_end, NEW.line_period_end
  )
  WHERE o IS NOT n;
END;

CREATE TRIGGER audit_offer_items_delete AFTER DELETE ON offer_items
BEGIN
  INSERT INTO audit_log (table_name, row_id, parent_id, action, old_values)
  SELECT 'offer_items', OLD.id, OLD.offer_id, 'delete', json_group_object(k, v)
  FROM (
      SELECT 'id' AS k, OLD.id AS v
      UNION ALL SELECT 'offer_id', OLD.offer_id
      UNION ALL SELECT 'position', OLD.position
      UNION ALL SELECT 'description', OLD.description
      UNION ALL SELECT 'quantity', OLD.quantity
      UNION ALL SELECT 'unit', OLD.unit
      UNION ALL SELECT 'unit_price', OLD.unit_price
      UNION ALL SELECT 'vat_rate', OLD.vat_rate
      UNION ALL SELECT 'line_total', OLD.line_total
      UNION ALL SELECT 'long_description', OLD.long_description
      UNION ALL SELECT 'line_period_start', OLD.line_period_start
      UNION ALL SELECT 'line_period_end', OLD.line_period_end
  );
END;

PRAGMA user_version = 50;
