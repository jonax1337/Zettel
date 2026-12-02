-- The built-in categories from migration 0025 carried accounts that the DATEV charts
-- of accounts 2026 (Art.-Nr. 11174 SKR03, 11175 SKR04) give otherwise or not at all:
--   Software / SaaS   SKR04 6815 (Bürobedarf)               -> 6495 Wartungskosten für Hard- und Software
--   Reisekosten       4660/6660 (Reisekosten Arbeitnehmer)  -> 4676/6680 Reisekosten Unternehmer
--                     Übernachtungsaufwand und Reisenebenkosten (EÜR Kz 221)
--   Fortbildung       SKR03 4946 (Freiwillige Sozialleistungen) -> 4945 Fortbildungskosten
--   Honorare / Subunternehmer 4783/6300 (no such SKR03 account; Sonstige betriebliche
--                     Aufwendungen) -> 3100/5900 Fremdleistungen (EÜR Kz 110)
--   Werbung / Marketing SKR03 4610 (no such account) -> 4600 Werbekosten
-- Only accounts still at their old default change; an account the user entered stays.
-- A category keeps its sort_order from 0025 (the app never changes it), which identifies
-- Software / SaaS (10) and Honorare (70) even after a rename.
--
-- Expenses captured with v0.22 carry a copy of the category's SKR03 account on their
-- positions; the copy of an old default would win over the corrected account in the
-- export, so it is removed first, like a change of the account in the app does.
UPDATE expense_items SET datev_account = NULL
WHERE (datev_account = '4660' AND category_id IN (SELECT id FROM expense_categories WHERE builtin = 1 AND datev_account_skr03 = '4660'))
   OR (datev_account = '4946' AND category_id IN (SELECT id FROM expense_categories WHERE builtin = 1 AND datev_account_skr03 = '4946'))
   OR (datev_account = '4783' AND category_id IN (SELECT id FROM expense_categories WHERE builtin = 1 AND datev_account_skr03 = '4783'))
   OR (datev_account = '4610' AND category_id IN (SELECT id FROM expense_categories WHERE builtin = 1 AND datev_account_skr03 = '4610'));

UPDATE expense_categories SET datev_account_skr04 = '6495' WHERE builtin = 1 AND sort_order = 10 AND datev_account_skr04 = '6815';
UPDATE expense_categories SET datev_account_skr03 = '4676' WHERE builtin = 1 AND datev_account_skr03 = '4660';
UPDATE expense_categories SET datev_account_skr04 = '6680' WHERE builtin = 1 AND datev_account_skr04 = '6660';
UPDATE expense_categories SET datev_account_skr03 = '4945' WHERE builtin = 1 AND datev_account_skr03 = '4946';
UPDATE expense_categories SET datev_account_skr03 = '3100' WHERE builtin = 1 AND datev_account_skr03 = '4783';
UPDATE expense_categories SET datev_account_skr04 = '5900' WHERE builtin = 1 AND sort_order = 70 AND datev_account_skr04 = '6300';
UPDATE expense_categories SET datev_account_skr03 = '4600' WHERE builtin = 1 AND datev_account_skr03 = '4610';

PRAGMA user_version = 38;
