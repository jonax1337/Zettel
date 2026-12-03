/**
 * Which entries of the change log go into the Datenüberlassung and what is cut from their values.
 * The log covers the whole database (settings, offers, filings, categories, ...); the delivery holds
 * only the entries about rows it delivers, so it neither shows data the auditor did not ask for nor
 * names rows the other tables do not contain.
 */
import type { AuditAction } from "$lib/db/audit";

export type AuditLogRow = {
  id: number;
  changed_at: number;
  table_name: string;
  row_id: number;
  parent_id: number | null;
  action: AuditAction;
  old_values: string | null;
  new_values: string | null;
};

/** The rows of every table of the delivery that a log entry can be about. */
export type DeliveredIds = {
  invoices: ReadonlySet<number>;
  expenses: ReadonlySet<number>;
  transactions: ReadonlySet<number>;
  assets: ReadonlySet<number>;
  bankBookings: ReadonlySet<number>;
  bankAccounts: ReadonlySet<number>;
  customers: ReadonlySet<number>;
  vendors: ReadonlySet<number>;
};

/**
 * Per table of the delivery: the delivered rows the entry has to be about, either the changed row itself
 * or the document it belongs to (`parent_id`, for positions and payments).
 */
const LOG_SCOPES: Record<string, { by: "row" | "parent"; of: keyof DeliveredIds }> = {
  invoices: { by: "row", of: "invoices" },
  invoice_items: { by: "parent", of: "invoices" },
  invoice_payments: { by: "parent", of: "invoices" },
  expenses: { by: "row", of: "expenses" },
  expense_items: { by: "parent", of: "expenses" },
  expense_payments: { by: "parent", of: "expenses" },
  expense_discounts: { by: "parent", of: "expenses" },
  transactions: { by: "row", of: "transactions" },
  assets: { by: "row", of: "assets" },
  bank_transactions: { by: "row", of: "bankBookings" },
  bank_accounts: { by: "row", of: "bankAccounts" },
  customers: { by: "row", of: "customers" },
  vendors: { by: "row", of: "vendors" },
};

/** The tables whose log entries are delivered; flat_rates, offers, settings and filings are not. */
export const AUDIT_LOG_TABLES = Object.keys(LOG_SCOPES);

/** Contact data and free notes that no other table of the delivery holds, and local file paths. */
const PERSONAL_FIELDS = new Set(["email", "phone", "notes", "note", "notes_internal"]);
const isCutField = (field: string) => PERSONAL_FIELDS.has(field) || field.endsWith("_path");

/** Document snapshots are JSON texts inside the values; the Beleg columns deliver only the address. */
const SNAPSHOT_FIELDS = new Set(["customer_snapshot", "vendor_snapshot"]);
const isCutSnapshotField = (field: string) => PERSONAL_FIELDS.has(field) || field === "contactPerson";

function withoutFields(object: Record<string, unknown>, isCut: (field: string) => boolean): Record<string, unknown> {
  return Object.fromEntries(Object.entries(object).filter(([field]) => !isCut(field)));
}

function parseObject(json: string, entryId: number): Record<string, unknown> {
  const parsed: unknown = JSON.parse(json);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Änderungsprotokoll ${entryId}: Werte sind kein JSON-Objekt.`);
  }
  return parsed as Record<string, unknown>;
}

/** The values of an entry without the cut fields, also inside the snapshots; null stays null. */
export function withoutPersonalFields(json: string | null, entryId: number): string | null {
  if (json === null) return null;
  const values = withoutFields(parseObject(json, entryId), isCutField);
  for (const field of SNAPSHOT_FIELDS) {
    const snapshot = values[field];
    if (typeof snapshot === "string") {
      values[field] = JSON.stringify(withoutFields(parseObject(snapshot, entryId), isCutSnapshotField));
    }
  }
  return JSON.stringify(values);
}

const isEmpty = (json: string | null) => json === null || json === "{}";

/**
 * The entries about delivered rows, with personal fields cut. An update that only changed cut fields
 * says nothing any more and is left out.
 */
export function deliveredLogEntries(entries: readonly AuditLogRow[], delivered: DeliveredIds): AuditLogRow[] {
  return entries.flatMap((entry) => {
    const scope = LOG_SCOPES[entry.table_name];
    const id = scope?.by === "parent" ? entry.parent_id : entry.row_id;
    if (!scope || id === null || !delivered[scope.of].has(id)) return [];
    const cut = {
      ...entry,
      old_values: withoutPersonalFields(entry.old_values, entry.id),
      new_values: withoutPersonalFields(entry.new_values, entry.id),
    };
    return entry.action === "update" && isEmpty(cut.old_values) && isEmpty(cut.new_values) ? [] : [cut];
  });
}
