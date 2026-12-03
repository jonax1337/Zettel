/**
 * Which entries of the change log go into the Datenüberlassung and which of their values are shown.
 * The log covers the whole database (settings, offers, filings, categories, ...); the delivery holds
 * only the entries about rows it delivers, so it neither shows data the auditor did not ask for nor
 * names rows the other tables do not contain. The values are cut by an allowlist per table: a column
 * that is not listed is not shown, so a column a later migration adds stays out until it is classified.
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

type LoggedTable = {
  /** The entry is about the changed row itself, or about the document it belongs to (`parent_id`, for positions and payments). */
  by: "row" | "parent";
  of: keyof DeliveredIds;
  /** Columns shown in the values: those the delivery holds elsewhere, and harmless technical ones. */
  shown: readonly string[];
  /** Columns left out, each a decision: contact data, free notes, local paths, internal markers. */
  cut: readonly string[];
};

const TIMESTAMPS = ["created_at", "updated_at"] as const;
const VALIDATION = ["last_validation_status", "last_validated_at", "last_validation_findings_count"] as const;

/**
 * The tables whose log entries are delivered. Every column of each table is either `shown` or `cut`;
 * `audit-log.test.ts` fails on a column that is neither.
 */
export const LOGGED_TABLES: Record<string, LoggedTable> = {
  invoices: {
    by: "row",
    of: "invoices",
    shown: [
      "id", "number", "customer_id", "customer_snapshot", "issue_date", "delivery_date", "due_date", "status",
      "subtotal", "vat_amount", "total", "is_kleinunternehmer", "payment_terms", "sent_at", "paid_at",
      "is_reverse_charge", "is_credit_note", "corrects_invoice_id", "reverse_charge_type", "currency",
      "exchange_rate", "eur_total_cent", "service_period_start", "service_period_end", "skonto_percent",
      "skonto_days", "amount_paid_cent", "pdf_language", "supply_kind", "buyer_reference", ...TIMESTAMPS, ...VALIDATION,
    ],
    cut: ["notes", "notes_internal", "pdf_path", "follow_up_date"],
  },
  invoice_items: {
    by: "parent",
    of: "invoices",
    shown: [
      "id", "invoice_id", "position", "description", "long_description", "quantity", "unit", "unit_price",
      "vat_rate", "line_total", "line_period_start", "line_period_end",
    ],
    cut: [],
  },
  invoice_payments: {
    by: "parent",
    of: "invoices",
    shown: ["id", "invoice_id", "paid_at", "amount_cent", "eur_amount_cent", "source", "bank_transaction_id", "created_at"],
    cut: ["notes"],
  },
  expenses: {
    by: "row",
    of: "expenses",
    shown: [
      "id", "number", "internal_number", "vendor_id", "vendor_snapshot", "issue_date", "due_date", "paid_date",
      "status", "subtotal", "vat_amount", "total", "currency", "is_reverse_charge", "reverse_charge_type",
      "zugferd_extracted", "supply_kind", ...TIMESTAMPS, ...VALIDATION,
    ],
    cut: ["notes", "pdf_path"],
  },
  expense_items: {
    by: "parent",
    of: "expenses",
    shown: [
      "id", "expense_id", "position", "description", "category", "category_id", "datev_account", "quantity", "unit",
      "unit_price", "vat_rate", "line_total", "reverse_charge_rate",
    ],
    cut: [],
  },
  expense_payments: {
    by: "parent",
    of: "expenses",
    shown: ["id", "expense_id", "paid_at", "amount_cent", "payment_method", "bank_transaction_id", "created_at"],
    cut: ["notes"],
  },
  expense_discounts: {
    by: "parent",
    of: "expenses",
    shown: ["id", "expense_id", "discounted_at", "amount_cent", "created_at"],
    cut: [],
  },
  transactions: {
    by: "row",
    of: "transactions",
    shown: [
      "id", "kind", "paid_at", "amount_cent", "vat_rate", "vat_cent", "category_id", "tax_type", "period_year",
      "period_quarter", "books_in_prior_year", "payment_method", "counterparty", "description", "bank_transaction_id",
      ...TIMESTAMPS,
    ],
    cut: ["notes", "pdf_path"],
  },
  assets: {
    by: "row",
    of: "assets",
    shown: [
      "id", "name", "asset_group", "method", "acquired_on", "contributed", "cost_cent", "included_vat_cent",
      "useful_life_years", "building_rate_bp", "drive", "special_depreciation", "expense_id", "disposed_on",
      "disposal_kind", "disposal_proceeds_cent", "disposal_vat_rate", ...TIMESTAMPS,
    ],
    cut: ["notes"],
  },
  bank_transactions: {
    by: "row",
    of: "bankBookings",
    shown: [
      "id", "booking_key", "account_id", "booked_on", "amount_cent", "currency", "party_name", "party_iban", "purpose",
      "bank_reference", "source", ...TIMESTAMPS,
    ],
    // The mark that a booking is no business transaction: such bookings are not delivered.
    cut: ["ignored", "note"],
  },
  bank_accounts: {
    by: "row",
    of: "bankAccounts",
    shown: ["id", "iban", "name", ...TIMESTAMPS],
    cut: [],
  },
  customers: {
    by: "row",
    of: "customers",
    shown: [
      "id", "customer_number", "name", "contact_person", "street", "postal_code", "city", "country", "vat_id",
      "leitweg_id", "receives_xrechnung", ...TIMESTAMPS,
    ],
    cut: ["email", "phone", "notes", "follow_up_date"],
  },
  vendors: {
    by: "row",
    of: "vendors",
    shown: [
      "id", "vendor_number", "name", "contact_person", "street", "postal_code", "city", "country", "vat_id", "bank_iban",
      ...TIMESTAMPS,
    ],
    cut: ["email", "phone", "bank_name", "bank_bic", "default_category", "notes"],
  },
};

/**
 * The log row of a partial restore (`record_restore` in `backup.rs`): table `backup`, action `restore`,
 * values `{"sections": [...]}`. It names no person, so it is always delivered.
 */
const RESTORE_TABLE = "backup";
const RESTORE_SHOWN = ["sections"];

/** The tables the entries are read from: the logged ones and the restore marker. */
export const AUDIT_LOG_TABLES = [...Object.keys(LOGGED_TABLES), RESTORE_TABLE];

/** The numbers of the customers and vendors the delivery holds. */
export type DeliveredParties = { customers: ReadonlySet<string>; vendors: ReadonlySet<string> };

/**
 * What the delivery holds, and the deleted rows whose entries it keeps (a deleted customer or vendor is personal
 * data and stays out). A later change to a delivered row counts up to the export; an entry about a deleted row or a
 * restore counts only before `yearEnd`, so a row deleted years later does not turn up in this year's delivery.
 */
export type Delivery = { ids: DeliveredIds; removed: Partial<DeliveredIds>; parties: DeliveredParties; yearEnd: number };

/**
 * Document snapshots are JSON texts inside the values. They are shown as objects with only the number, name and
 * address the Beleg columns deliver, and only when they name a delivered customer or vendor: a draft's earlier
 * customer, or an expense's earlier vendor, is not part of the delivery.
 */
const SNAPSHOTS: Record<string, { numberKey: string; of: keyof DeliveredParties }> = {
  customer_snapshot: { numberKey: "customerNumber", of: "customers" },
  vendor_snapshot: { numberKey: "vendorNumber", of: "vendors" },
};
const SNAPSHOT_SHOWN = ["customerNumber", "vendorNumber", "name", "street", "postalCode", "city", "country", "vatId"];

type Values = Record<string, unknown>;

function parseObject(json: string, entryId: number): Values {
  const parsed: unknown = JSON.parse(json);
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Änderungsprotokoll ${entryId}: Werte sind kein JSON-Objekt.`);
  }
  return parsed as Values;
}

const onlyKeys = (values: Values, keys: readonly string[]): Values =>
  Object.fromEntries(Object.entries(values).filter(([key]) => keys.includes(key)));

const isValues = (value: unknown): value is Values => value !== null && typeof value === "object" && !Array.isArray(value);

/** A snapshot as written by the app, or null when it is unreadable: a hand-edited row must not stop the export. */
function snapshotValues(snapshot: unknown): Values | null {
  if (typeof snapshot !== "string") return isValues(snapshot) ? snapshot : null;
  try {
    const parsed: unknown = JSON.parse(snapshot);
    return isValues(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The shown columns of an entry's values; a snapshot stays only as far as it is shown (see `SNAPSHOTS`). Null stays null. */
function shownValues(json: string | null, shown: readonly string[], entryId: number, parties: DeliveredParties): Values | null {
  if (json === null) return null;
  const values = onlyKeys(parseObject(json, entryId), shown);
  for (const [field, { numberKey, of }] of Object.entries(SNAPSHOTS)) {
    if (!(field in values)) continue;
    const snapshot = snapshotValues(values[field]);
    const number = snapshot?.[numberKey];
    if (snapshot && typeof number === "string" && parties[of].has(number)) values[field] = onlyKeys(snapshot, SNAPSHOT_SHOWN);
    else delete values[field];
  }
  return values;
}

/** An update keeps the columns whose shown value changed; what only a cut part of a value changed says nothing. */
function changedValues(before: Values, after: Values): [Values, Values] {
  const unchanged = (key: string) => JSON.stringify(before[key]) === JSON.stringify(after[key]);
  const keys = Object.keys({ ...before, ...after }).filter((key) => !unchanged(key));
  return [onlyKeys(before, keys), onlyKeys(after, keys)];
}

const jsonOrNull = (values: Values | null) => (values === null ? null : JSON.stringify(values));

function entryWithShownValues(entry: AuditLogRow, shown: readonly string[], parties: DeliveredParties): AuditLogRow | null {
  let before = shownValues(entry.old_values, shown, entry.id, parties);
  let after = shownValues(entry.new_values, shown, entry.id, parties);
  if (entry.action === "update" && before && after) {
    [before, after] = changedValues(before, after);
    if (Object.keys(after).length === 0) return null;
  }
  return { ...entry, old_values: jsonOrNull(before), new_values: jsonOrNull(after) };
}

/** The columns to show of an entry, or null when the delivery does not hold the entry. */
function shownColumnsOf(entry: AuditLogRow, { ids: delivered, removed, yearEnd }: Delivery): readonly string[] | null {
  const inYear = entry.changed_at < yearEnd;
  if (entry.table_name === RESTORE_TABLE) return entry.action === "restore" && inYear ? RESTORE_SHOWN : null;
  const table = LOGGED_TABLES[entry.table_name];
  if (!table) return null;
  const id = table.by === "parent" ? entry.parent_id : entry.row_id;
  if (id === null) return null;
  const isAboutDeliveredRow = delivered[table.of].has(id) || (inYear && removed[table.of]?.has(id) === true);
  return isAboutDeliveredRow ? table.shown : null;
}

/**
 * The entries about delivered rows, and about delivered kinds of rows that were deleted since, with the values
 * cut to the shown columns. Positions and payments belong to their document, whatever the date of the payment.
 */
export function deliveredLogEntries(entries: readonly AuditLogRow[], delivery: Delivery): AuditLogRow[] {
  return entries.flatMap((entry) => {
    const shown = shownColumnsOf(entry, delivery);
    const cut = shown && entryWithShownValues(entry, shown, delivery.parties);
    return cut ? [cut] : [];
  });
}
