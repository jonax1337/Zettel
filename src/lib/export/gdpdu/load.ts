/**
 * Reads the rows of the Datenüberlassung for one tax year. The documents of a year are chosen as the
 * Jahresarchiv chooses their Belege: issued in the year or touched by a payment (an expense also by a
 * Skonto) in the year. An invoice is a draft while it carries the DRAFT-… placeholder; that also holds for
 * a discarded draft, which is only marked cancelled, whereas a reopened invoice keeps its real number and
 * stays in. Payments, Skonti and bank bookings (not the ones marked as no business transaction) are those
 * dated in the year. The change log holds the entries from the start of the year up to the export about delivered
 * rows, and those of the year about rows of the financial tables deleted since (see `deliveredLogEntries`). Because every
 * payment belongs to a document of the selection, no row points to a document that is not in the delivery;
 * the Kunden and Lieferanten are the ones those documents use.
 */
import { assetYear } from "$lib/assets/depreciation";
import { periodForYear } from "$lib/dashboard/period";
import { loadReportAssets } from "$lib/db/assets";
import { select } from "$lib/db/client";
import { hasRealNumberSql, isDraftNumber } from "$lib/utils/invoice-number";
import { AUDIT_LOG_TABLES, deliveredLogEntries, type AuditLogRow, type DeliveredIds, type DocumentParties } from "./audit-log";
import type {
  AuditAsset,
  AuditBankBooking,
  AuditCustomer,
  AuditData,
  AuditExpense,
  AuditExpenseDiscount,
  AuditExpenseItem,
  AuditExpensePayment,
  AuditInvoice,
  AuditInvoiceItem,
  AuditInvoicePayment,
  AuditTransaction,
  AuditVendor,
} from "./tables";

/** A subquery with the values for its `?` placeholders. */
type Subquery = { sql: string; binds: number[] };

function invoicesOfYear(start: number, end: number): Subquery {
  return {
    sql: `SELECT id FROM invoices
          WHERE ${hasRealNumberSql("invoices.number")}
            AND ((issue_date >= ? AND issue_date < ?)
                 OR EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = invoices.id AND p.paid_at >= ? AND p.paid_at < ?))`,
    binds: [start, end, start, end],
  };
}

function expensesOfYear(start: number, end: number): Subquery {
  return {
    sql: `SELECT id FROM expenses
          WHERE status <> 'draft'
            AND ((issue_date >= ? AND issue_date < ?)
                 OR EXISTS (SELECT 1 FROM expense_payments p WHERE p.expense_id = expenses.id AND p.paid_at >= ? AND p.paid_at < ?)
                 OR EXISTS (SELECT 1 FROM expense_discounts d WHERE d.expense_id = expenses.id AND d.discounted_at >= ? AND d.discounted_at < ?))`,
    binds: [start, end, start, end, start, end],
  };
}

const loadCustomers = (invoices: Subquery) =>
  select<AuditCustomer>(
    `SELECT id, customer_number, name, contact_person, street, postal_code, city, country, vat_id, leitweg_id
     FROM customers
     WHERE id IN (SELECT customer_id FROM invoices WHERE id IN (${invoices.sql}))
     ORDER BY customer_number, id`,
    invoices.binds,
  );

const loadVendors = (expenses: Subquery) =>
  select<AuditVendor>(
    `SELECT id, vendor_number, name, contact_person, street, postal_code, city, country, vat_id, bank_iban
     FROM vendors
     WHERE id IN (SELECT vendor_id FROM expenses WHERE id IN (${expenses.sql}))
     ORDER BY vendor_number, id`,
    expenses.binds,
  );

const loadInvoices = (invoices: Subquery) =>
  select<AuditInvoice>(
    `SELECT i.id, i.number, i.customer_id, i.customer_snapshot, i.issue_date, i.delivery_date, i.due_date, i.status,
            i.subtotal, i.vat_amount, i.total, i.is_kleinunternehmer,
            COALESCE(i.reverse_charge_type, 'none') AS reverse_charge_type, i.supply_kind,
            COALESCE(i.is_credit_note, 0) AS is_credit_note, i.corrects_invoice_id, o.number AS corrects_number,
            i.sent_at, i.currency, i.exchange_rate, i.eur_total_cent, i.service_period_start, i.service_period_end,
            i.skonto_percent, i.skonto_days
     FROM invoices i
     LEFT JOIN invoices o ON o.id = i.corrects_invoice_id
     WHERE i.id IN (${invoices.sql})
     ORDER BY i.issue_date, i.id`,
    invoices.binds,
  );

const loadInvoiceItems = (invoices: Subquery) =>
  select<AuditInvoiceItem>(
    `SELECT invoice_id, position, description, long_description, quantity, unit, unit_price, vat_rate, line_total,
            line_period_start, line_period_end
     FROM invoice_items
     WHERE invoice_id IN (${invoices.sql})
     ORDER BY invoice_id, position`,
    invoices.binds,
  );

const loadInvoicePayments = (start: number, end: number, invoices: Subquery) =>
  select<AuditInvoicePayment>(
    `SELECT p.id, p.invoice_id, i.number AS invoice_number, i.currency, p.paid_at, p.amount_cent, p.eur_amount_cent,
            p.source, p.bank_transaction_id
     FROM invoice_payments p
     JOIN invoices i ON i.id = p.invoice_id
     WHERE p.paid_at >= ? AND p.paid_at < ? AND p.invoice_id IN (${invoices.sql})
     ORDER BY p.paid_at, p.id`,
    [start, end, ...invoices.binds],
  );

const loadExpenses = (expenses: Subquery) =>
  select<AuditExpense>(
    `SELECT id, vendor_id, vendor_snapshot, number, internal_number, status, issue_date, due_date,
            subtotal, vat_amount, total, currency, COALESCE(reverse_charge_type, 'none') AS reverse_charge_type, supply_kind
     FROM expenses
     WHERE id IN (${expenses.sql})
     ORDER BY issue_date, id`,
    expenses.binds,
  );

const loadExpenseItems = (expenses: Subquery) =>
  select<AuditExpenseItem>(
    `SELECT ei.expense_id, ei.position, ei.description, COALESCE(c.name, NULLIF(ei.category, '')) AS category,
            c.euer_kz, ei.datev_account, ei.quantity, ei.unit, ei.unit_price, ei.vat_rate, ei.line_total,
            CASE WHEN e.is_reverse_charge = 1 THEN ei.reverse_charge_rate END AS reverse_charge_rate
     FROM expense_items ei
     JOIN expenses e ON e.id = ei.expense_id
     LEFT JOIN expense_categories c ON c.id = ei.category_id
     WHERE ei.expense_id IN (${expenses.sql})
     ORDER BY ei.expense_id, ei.position`,
    expenses.binds,
  );

const loadExpensePayments = (start: number, end: number, expenses: Subquery) =>
  select<AuditExpensePayment>(
    `SELECT p.id, p.expense_id, e.internal_number, p.paid_at, p.amount_cent, p.payment_method, p.bank_transaction_id
     FROM expense_payments p
     JOIN expenses e ON e.id = p.expense_id
     WHERE p.paid_at >= ? AND p.paid_at < ? AND p.expense_id IN (${expenses.sql})
     ORDER BY p.paid_at, p.id`,
    [start, end, ...expenses.binds],
  );

const loadExpenseDiscounts = (start: number, end: number, expenses: Subquery) =>
  select<AuditExpenseDiscount>(
    `SELECT d.id, d.expense_id, e.internal_number, d.discounted_at, d.amount_cent
     FROM expense_discounts d
     JOIN expenses e ON e.id = d.expense_id
     WHERE d.discounted_at >= ? AND d.discounted_at < ? AND d.expense_id IN (${expenses.sql})
     ORDER BY d.discounted_at, d.id`,
    [start, end, ...expenses.binds],
  );

/** The year of the Anlage EÜR a Vorgang counts in, as the Jahresarchiv selects its Belege. */
const loadTransactions = (year: number) =>
  select<AuditTransaction>(
    `SELECT t.id, t.kind, t.paid_at, t.amount_cent, t.vat_rate, t.vat_cent, c.name AS category_name, t.tax_type,
            t.period_year, t.period_quarter, t.books_in_prior_year, t.payment_method, t.counterparty, t.description,
            t.bank_transaction_id
     FROM transactions t
     LEFT JOIN expense_categories c ON c.id = t.category_id
     WHERE CAST(strftime('%Y', t.paid_at, 'unixepoch', 'localtime') AS INTEGER) - t.books_in_prior_year = ?
     ORDER BY t.paid_at, t.id`,
    [year],
  );

async function loadAssets(year: number): Promise<AuditAsset[]> {
  const assets = await loadReportAssets();
  return assets.flatMap((asset) => {
    const yearValues = assetYear(asset, year);
    return yearValues ? [{ asset, year: yearValues }] : [];
  });
}

const loadBankBookings = (start: number, end: number) =>
  select<AuditBankBooking>(
    `SELECT b.id, b.booking_key, b.account_id, a.iban AS account_iban, a.name AS account_name, b.booked_on, b.amount_cent, b.currency,
            b.party_name, b.party_iban, b.purpose, b.bank_reference, b.source
     FROM bank_transactions b
     LEFT JOIN bank_accounts a ON a.id = b.account_id
     WHERE b.booked_on >= ? AND b.booked_on < ? AND b.ignored = 0
     ORDER BY b.booked_on, b.id`,
    [start, end],
  );

/** The entries from the first second of the year up to the export; `deliveredLogEntries` decides which later ones count. */
/** The entries from the first one of the year on, also later ones dated earlier (see `deliveredLogEntries`). */
const loadAuditLog = (start: number) =>
  select<AuditLogRow>(
    `SELECT id, changed_at, table_name, row_id, parent_id, action, old_values, new_values
     FROM audit_log
     WHERE id >= (SELECT MIN(id) FROM audit_log WHERE changed_at >= ?)
       AND table_name IN (${AUDIT_LOG_TABLES.map(() => "?").join(", ")})
     ORDER BY id`,
    [start, ...AUDIT_LOG_TABLES],
  );

const idsOf = (rows: readonly { id: number }[]): Set<number> => new Set(rows.map((row) => row.id));

type DeletedRow = { row_id: number; old_values: string };

type DeletedValues = Map<number, Record<string, unknown>>;

/** The last values of the rows of a table that no longer exist, from the log row the delete trigger wrote. */
async function loadDeletedRows(table: string): Promise<DeletedValues> {
  const deleted = await select<DeletedRow>(
    `SELECT l.row_id, l.old_values FROM audit_log l
     WHERE l.table_name = ? AND l.action = 'delete' AND NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.id = l.row_id)`,
    [table],
  );
  return new Map(deleted.map((row) => [row.row_id, JSON.parse(row.old_values)]));
}

const idsWhere = (rows: DeletedValues, isDelivered: (values: Record<string, unknown>) => boolean): Set<number> =>
  new Set([...rows].filter(([, values]) => isDelivered(values)).map(([id]) => id));

/** The parties named in the last values of deleted rows, by row id. */
const partiesIn = (rows: DeletedValues, partyKey: string): Map<number, number> =>
  new Map([...rows].flatMap(([id, values]) => (typeof values[partyKey] === "number" ? [[id, values[partyKey]] as const] : [])));

type Removed = {
  ids: Partial<DeliveredIds>;
  parties: DocumentParties;
  /** The account of each deleted delivered booking, and the deleted accounts. */
  accountOfBooking: Map<number, unknown>;
  deletedAccounts: number[];
};

/**
 * The deleted rows of the financial tables whose entries the delivery keeps, without what it never held: a draft
 * was never a Beleg, and a booking marked as no business transaction is not delivered. With them the customer or
 * vendor of each deleted document, whose snapshot its entries may show.
 */
async function loadRemoved(): Promise<Removed> {
  const [invoices, expenses, transactions, assets, bookings, accounts] = await Promise.all(
    ["invoices", "expenses", "transactions", "assets", "bank_transactions", "bank_accounts"].map(loadDeletedRows),
  );
  const bankBookings = idsWhere(bookings, (values) => values.ignored !== 1);
  return {
    ids: {
      invoices: idsWhere(invoices, (values) => !isDraftNumber(String(values.number))),
      expenses: idsWhere(expenses, (values) => values.status !== "draft"),
      transactions: new Set(transactions.keys()),
      assets: new Set(assets.keys()),
      bankBookings,
    },
    parties: { invoices: partiesIn(invoices, "customer_id"), expenses: partiesIn(expenses, "vendor_id") },
    accountOfBooking: new Map([...bankBookings].map((id) => [id, bookings.get(id)?.account_id])),
    deletedAccounts: [...accounts.keys()],
  };
}

/**
 * A deleted bank account stays in the change log only when the log delivers an entry about one of its deleted
 * bookings, so an account whose bookings of the year were all private, or changed only in hidden columns, stays out.
 */
function withoutUnnamedAccounts(entries: AuditLogRow[], removed: Removed, delivered: ReadonlySet<number>): AuditLogRow[] {
  const named = new Set(
    entries.flatMap((entry) =>
      entry.table_name === "bank_transactions" && removed.accountOfBooking.has(entry.row_id) ? [removed.accountOfBooking.get(entry.row_id)] : [],
    ),
  );
  return entries.filter((entry) => entry.table_name !== "bank_accounts" || delivered.has(entry.row_id) || named.has(entry.row_id));
}

export async function loadAuditData(year: number): Promise<AuditData> {
  const { start, end } = periodForYear(year);
  const invoices = invoicesOfYear(start, end);
  const expenses = expensesOfYear(start, end);
  const [
    customers,
    vendors,
    invoiceRows,
    invoiceItems,
    invoicePayments,
    expenseRows,
    expenseItems,
    expensePayments,
    expenseDiscounts,
    transactions,
    assets,
    bankBookings,
    loggedEntries,
    removed,
  ] = await Promise.all([
    loadCustomers(invoices),
    loadVendors(expenses),
    loadInvoices(invoices),
    loadInvoiceItems(invoices),
    loadInvoicePayments(start, end, invoices),
    loadExpenses(expenses),
    loadExpenseItems(expenses),
    loadExpensePayments(start, end, expenses),
    loadExpenseDiscounts(start, end, expenses),
    loadTransactions(year),
    loadAssets(year),
    loadBankBookings(start, end),
    loadAuditLog(start),
    loadRemoved(),
  ]);
  const ids = {
    invoices: idsOf(invoiceRows),
    expenses: idsOf(expenseRows),
    transactions: idsOf(transactions),
    assets: idsOf(assets.map(({ asset }) => asset)),
    bankBookings: idsOf(bankBookings),
    bankAccounts: new Set(bankBookings.flatMap((booking) => (booking.account_id === null ? [] : [booking.account_id]))),
    customers: idsOf(customers),
    vendors: idsOf(vendors),
  } satisfies DeliveredIds;
  const parties = {
    invoices: new Map([...removed.parties.invoices, ...invoiceRows.map((invoice) => [invoice.id, invoice.customer_id] as const)]),
    expenses: new Map([...removed.parties.expenses, ...expenseRows.map((expense) => [expense.id, expense.vendor_id] as const)]),
  };
  const withDeletedAccounts = { ...removed.ids, bankAccounts: new Set(removed.deletedAccounts) };
  const entries = deliveredLogEntries(loggedEntries, { ids, removed: withDeletedAccounts, parties, yearStart: start, yearEnd: end });
  const auditLog = withoutUnnamedAccounts(entries, removed, ids.bankAccounts);
  return {
    year,
    customers,
    vendors,
    invoices: invoiceRows,
    invoiceItems,
    invoicePayments,
    expenses: expenseRows,
    expenseItems,
    expensePayments,
    expenseDiscounts,
    transactions,
    assets,
    bankBookings,
    auditLog,
  };
}
