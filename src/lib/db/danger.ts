import { execute } from "./client";

export type WipeableTable =
  | "invoices"
  | "offers"
  | "expenses"
  | "reminders"
  | "customers"
  | "vendors"
  | "recurring_invoices"
  | "transactions"
  | "flat_rates"
  | "assets"
  | "bank";

export const WIPEABLE_TABLE_LABELS: Record<WipeableTable, string> = {
  invoices: "Rechnungen (inkl. Positionen)",
  offers: "Angebote (inkl. Positionen)",
  expenses: "Ausgaben (inkl. Positionen und wiederkehrender Ausgaben)",
  reminders: "Mahnungen",
  customers: "Kunden",
  vendors: "Lieferanten",
  recurring_invoices: "Wiederkehrende Rechnungen (Vorlagen)",
  transactions: "Vorgänge (sonstige Einnahmen und Ausgaben, Privat, Steuerzahlungen)",
  flat_rates: "Pauschalen (Homeoffice, Verpflegung, Fahrten, Firmenwagen, private Nutzung von Anlagegütern)",
  assets: "Anlageverzeichnis (Anlagegüter mit AfA, Abgängen und ihrer privaten Nutzung)",
  bank: "Kontoumsätze, Kontoauszug-Salden und Bankkonten (Zahlungen an Rechnungen und Ausgaben bleiben)",
};

// audit_log, invoice_seals and the filing records (vat_filings, annual_filings,
// zm_filings) are deliberately absent:
// all are append-only (lock triggers abort deletes); a deleted issued invoice is
// exactly what the integrity check must still report, and a filed return stays filed.
// Each list is ordered children before parent, otherwise FK constraints fail.
// invoice_payments has no FK to invoices, so it must be cleared explicitly.
const INVOICE_TABLES = ["reminders", "invoice_payments", "invoice_items", "invoices"];
const OFFER_TABLES = ["offer_items", "offers"];
const EXPENSE_TABLES = [
  "recurring_expense_items",
  "recurring_expenses",
  "expense_discounts",
  "expense_payments",
  "expense_items",
  "expenses",
];
const BANK_TABLES = ["bank_statements", "bank_transactions", "bank_accounts"];
const RECURRING_TABLES = ["recurring_invoice_items", "recurring_invoices"];
const TIME_TABLES = ["time_entries", "projects"];

// Customers own invoices, offers, recurring templates and projects, so those go with them.
const TABLES_TO_CLEAR: Record<WipeableTable, string[]> = {
  invoices: INVOICE_TABLES,
  offers: OFFER_TABLES,
  expenses: EXPENSE_TABLES,
  reminders: ["reminders"],
  customers: [...INVOICE_TABLES, ...OFFER_TABLES, ...RECURRING_TABLES, ...TIME_TABLES, "customers"],
  vendors: [...EXPENSE_TABLES, "vendors"],
  recurring_invoices: RECURRING_TABLES,
  transactions: ["transactions"],
  flat_rates: ["flat_rates"],
  assets: ["assets"],
  bank: BANK_TABLES,
};

// The server's record of operations it took over from the phone; empty along with what they created.
const CLIENT_OPS = "client_ops";

const ALL_BUSINESS_TABLES = [
  "assets",
  ...INVOICE_TABLES,
  ...OFFER_TABLES,
  ...EXPENSE_TABLES,
  ...RECURRING_TABLES,
  ...TIME_TABLES,
  "transactions",
  "flat_rates",
  ...BANK_TABLES,
  "customers",
  "vendors",
  CLIENT_OPS,
];

async function deleteAllRows(tables: string[]): Promise<void> {
  // Time entries survive a wipe of the invoices they were billed on, open again.
  if (tables.includes("invoices")) {
    await execute("UPDATE time_entries SET invoice_id = NULL WHERE invoice_id IS NOT NULL");
  }
  // The private use of an asset is part of the asset and goes with it.
  if (tables.includes("assets")) {
    await execute("DELETE FROM flat_rates WHERE asset_id IS NOT NULL");
  }
  for (const table of tables) await execute(`DELETE FROM ${table}`);
}

export async function wipeTables(tables: WipeableTable[]): Promise<void> {
  for (const table of tables) await deleteAllRows(TABLES_TO_CLEAR[table]);
}

/** All business data; settings stay. */
export async function wipeAllBusinessData(): Promise<void> {
  await deleteAllRows(ALL_BUSINESS_TABLES);
}

export async function resetNumberingCounters(): Promise<void> {
  await execute(
    `UPDATE settings SET
       invoice_number_counter = 0,
       offer_number_counter = 0,
       expense_number_counter = 0,
       reminder_number_counter = 0,
       vendor_number_counter = 0,
       updated_at = unixepoch()
     WHERE id = 1`,
  );
}
