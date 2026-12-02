import { containsPattern, execute, select, toSqlBool } from "./client";
import { addExpensePayment, assertNoExpenseDiscount, deleteExpensePayment, expenseOpenCent } from "./expense-payments";
import { addPayment, deletePayment, invoiceOpenBalanceCent } from "./invoice-payments";
import { generateExpenseDatedAt } from "./recurring-expenses";
import type { BankAccount, BankTransaction, InvoicePaymentSource, TransactionKind } from "./schema";
import { bookingKeys, expenseFitsBooking, invoiceFitsBooking, type Booking } from "$lib/bank/match";
import type { ParsedStatement } from "$lib/bank/statement-check";
import { isIncoming, transactionReference } from "$lib/transactions/rules";
import { fromIsoDate } from "$lib/utils/date";

export type BankSource = BankTransaction["source"];

/** Open: nothing assigned; partial: part of the amount assigned; ignored: kein Betriebsvorgang. */
export type BankBookingState = "open" | "partial" | "assigned" | "ignored";

export type BankBookingRow = BankTransaction & {
  accountName: string | null;
  /** What payments and Vorgänge cover, signed like the booking. */
  assignedCent: number;
  /** What is left to assign, signed like the booking. */
  openCent: number;
  state: BankBookingState;
};

const INCOMING_KINDS_SQL = `('income','private_deposit','tax_refund')`;

/**
 * Sum of what a booking pays, signed like the booking: invoice payments are money received, the
 * refund on a Stornorechnung money paid out; expense payments are money paid out (a refunded
 * supplier credit note is negative, so it turns positive); Vorgänge by their kind.
 */
const ASSIGNED_SQL = `(
  COALESCE((SELECT SUM(CASE WHEN i.is_credit_note = 1 THEN -p.amount_cent ELSE p.amount_cent END)
            FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
            WHERE p.bank_transaction_id = b.booking_key), 0)
  - COALESCE((SELECT SUM(ep.amount_cent) FROM expense_payments ep WHERE ep.bank_transaction_id = b.booking_key), 0)
  + COALESCE((SELECT SUM(CASE WHEN t.kind IN ${INCOMING_KINDS_SQL} THEN t.amount_cent ELSE -t.amount_cent END)
              FROM transactions t WHERE t.bank_transaction_id = b.booking_key), 0)
)`;

type BankRow = {
  id: number;
  booking_key: string;
  account_id: number | null;
  booked_on: number;
  amount_cent: number;
  currency: string;
  party_name: string;
  party_iban: string | null;
  purpose: string;
  bank_reference: string;
  source: BankSource;
  ignored: number;
  note: string | null;
  created_at: number;
  updated_at: number;
  account_name: string | null;
  assigned_cent: number;
};

export function bookingState(amountCent: number, assignedCent: number, ignored: boolean): BankBookingState {
  if (ignored) return "ignored";
  if (amountCent - assignedCent === 0) return "assigned";
  return assignedCent === 0 ? "open" : "partial";
}

function mapBooking(r: BankRow): BankBookingRow {
  const ignored = r.ignored === 1;
  return {
    id: r.id,
    bookingKey: r.booking_key,
    accountId: r.account_id,
    bookedOn: r.booked_on,
    amountCent: r.amount_cent,
    currency: r.currency,
    partyName: r.party_name,
    partyIban: r.party_iban,
    purpose: r.purpose,
    bankReference: r.bank_reference,
    source: r.source,
    ignored,
    note: r.note,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    accountName: r.account_name,
    assignedCent: r.assigned_cent,
    openCent: r.amount_cent - r.assigned_cent,
    state: bookingState(r.amount_cent, r.assigned_cent, ignored),
  };
}

const BOOKINGS_SQL = `SELECT * FROM (
  SELECT b.*, a.name AS account_name, ${ASSIGNED_SQL} AS assigned_cent
  FROM bank_transactions b LEFT JOIN bank_accounts a ON a.id = b.account_id
)`;

/** "todo" covers open and partly assigned bookings: both still need a decision. */
export type BankBookingFilter = {
  state?: "todo" | "assigned" | "ignored" | "all";
  accountId?: number | "all";
  year?: number | "all";
  search?: string;
};

const STATE_SQL: Record<NonNullable<BankBookingFilter["state"]>, string | null> = {
  todo: "ignored = 0 AND amount_cent <> assigned_cent",
  assigned: "ignored = 0 AND amount_cent = assigned_cent",
  ignored: "ignored = 1",
  all: null,
};

export async function listBankBookings(filter: BankBookingFilter = {}): Promise<BankBookingRow[]> {
  const conditions: string[] = [];
  const binds: unknown[] = [];
  const stateSql = STATE_SQL[filter.state ?? "all"];
  if (stateSql) conditions.push(stateSql);
  if (filter.accountId !== undefined && filter.accountId !== "all") {
    conditions.push("account_id = ?");
    binds.push(filter.accountId);
  }
  if (filter.year !== undefined && filter.year !== "all") {
    conditions.push("CAST(strftime('%Y', booked_on, 'unixepoch', 'localtime') AS INTEGER) = ?");
    binds.push(filter.year);
  }
  const pattern = containsPattern(filter.search ?? "");
  if (pattern) {
    conditions.push("(party_name LIKE ? OR purpose LIKE ?)");
    binds.push(pattern, pattern);
  }
  const rows = await select<BankRow>(
    `${BOOKINGS_SQL} ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""} ORDER BY booked_on DESC, id DESC`,
    binds,
  );
  return rows.map(mapBooking);
}

export async function getBankBooking(id: number): Promise<BankBookingRow | null> {
  const [row] = await select<BankRow>(`${BOOKINGS_SQL} WHERE id = ?`, [id]);
  return row ? mapBooking(row) : null;
}

/** Bookings that still need a decision; the todo list shows them. */
export async function countOpenBankBookings(): Promise<number> {
  const [row] = await select<{ n: number }>(`SELECT COUNT(*) AS n FROM (${BOOKINGS_SQL}) WHERE ${STATE_SQL.todo}`);
  return row?.n ?? 0;
}

/** Bookings of a year in local time, and how many of them still need a decision. */
export async function countBankBookingsOfYear(year: number): Promise<{ total: number; open: number }> {
  const [row] = await select<{ total: number; open: number | null }>(
    `SELECT COUNT(*) AS total, SUM(CASE WHEN ${STATE_SQL.todo} THEN 1 ELSE 0 END) AS open
     FROM (${BOOKINGS_SQL}) WHERE CAST(strftime('%Y', booked_on, 'unixepoch', 'localtime') AS INTEGER) = ?`,
    [year],
  );
  return { total: row?.total ?? 0, open: row?.open ?? 0 };
}

/** Years in local time that have a booking, newest first. */
export async function getBankBookingYears(): Promise<number[]> {
  const rows = await select<{ y: number }>(
    "SELECT DISTINCT CAST(strftime('%Y', booked_on, 'unixepoch', 'localtime') AS INTEGER) AS y FROM bank_transactions ORDER BY y DESC",
  );
  return rows.map((r) => r.y).filter((y) => Number.isFinite(y));
}

type AccountRow = { id: number; iban: string; name: string; created_at: number; updated_at: number };

export async function listBankAccounts(): Promise<BankAccount[]> {
  const rows = await select<AccountRow>("SELECT * FROM bank_accounts ORDER BY name COLLATE NOCASE, id");
  return rows.map((r) => ({ id: r.id, iban: r.iban, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at }));
}

export async function renameBankAccount(id: number, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Bitte einen Namen für das Konto eintragen.");
  await execute("UPDATE bank_accounts SET name = ?, updated_at = unixepoch() WHERE id = ?", [trimmed, id]);
}

/** "Konto …2051": recognisable without printing the whole IBAN. */
export function defaultAccountName(iban: string): string {
  return `Konto …${iban.slice(-4)}`;
}

async function accountIdFor(iban: string): Promise<number | null> {
  if (!iban) return null;
  await execute("INSERT OR IGNORE INTO bank_accounts (iban, name) VALUES (?, ?)", [iban, defaultAccountName(iban)]);
  const [row] = await select<{ id: number }>("SELECT id FROM bank_accounts WHERE iban = ?", [iban]);
  return row.id;
}

export type BankImportResult = {
  /** Newly stored bookings. */
  added: number;
  /** Bookings an earlier import already stored. */
  known: number;
  /** Bookings without a date, which cannot be stored. */
  skipped: number;
  /** Newly stored statement balances; those of an earlier import, or without account or dates, are not counted. */
  statementsAdded: number;
};

/** Rows per INSERT: a year's statement in a few round trips, well below SQLite's limit of bound values. */
const IMPORT_BATCH_SIZE = 50;
const BOOKING_COLUMNS =
  "booking_key, account_id, booked_on, amount_cent, currency, party_name, party_iban, purpose, bank_reference, source";
const BOOKING_PLACEHOLDERS = `(${BOOKING_COLUMNS.split(",").map(() => "?").join(", ")})`;

const STATEMENT_COLUMNS =
  "account_id, source, currency, statement_ref, opening_date, opening_cent, closing_date, closing_cent, bookings_sum_cent";

/** The bank's statement id with its sequence number: "STARTUMSE 0/1". */
function statementReference({ statementRef, sequenceNumber }: ParsedStatement): string {
  return [statementRef, sequenceNumber].filter(Boolean).join(" ");
}

/** Stores the balances of the statements of an account; one stored before is recognised by account, dates and balances. */
async function storeStatements(statements: ParsedStatement[], source: BankSource, accountIds: Map<string, number | null>): Promise<number> {
  let added = 0;
  for (const statement of statements) {
    const accountId = accountIds.get(statement.accountIban);
    if (accountId == null || !statement.openingDate || !statement.closingDate) continue;
    const { rowsAffected } = await execute(
      `INSERT OR IGNORE INTO bank_statements (${STATEMENT_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        accountId,
        source,
        statement.currency.trim().toUpperCase() || "EUR",
        statementReference(statement),
        fromIsoDate(statement.openingDate),
        statement.openingCent,
        fromIsoDate(statement.closingDate),
        statement.closingCent,
        statement.bookingsSumCent,
      ],
    );
    added += rowsAffected;
  }
  return added;
}

/**
 * Stores the bookings of a statement file and the balances of its statements; a booking stored
 * before is recognised by its key and left as it is.
 */
export async function importBankBookings(
  bookings: Booking[],
  source: BankSource,
  statements: ParsedStatement[] = [],
): Promise<BankImportResult> {
  const keys = bookingKeys(bookings);
  const accountIds = new Map<string, number | null>();
  const ibans = new Set([...bookings.map((b) => b.accountIban), ...statements.map((s) => s.accountIban)]);
  for (const iban of ibans) accountIds.set(iban, await accountIdFor(iban));
  const rows = bookings.flatMap((booking, i) =>
    booking.valutaDate
      ? [
          [
            keys[i],
            accountIds.get(booking.accountIban) ?? null,
            fromIsoDate(booking.valutaDate),
            booking.amountCent,
            booking.currency.trim().toUpperCase() || "EUR",
            booking.partyName,
            booking.partyIban || null,
            booking.purpose,
            booking.transactionId,
            source,
          ],
        ]
      : [],
  );
  let added = 0;
  for (let start = 0; start < rows.length; start += IMPORT_BATCH_SIZE) {
    const batch = rows.slice(start, start + IMPORT_BATCH_SIZE);
    const { rowsAffected } = await execute(
      `INSERT OR IGNORE INTO bank_transactions (${BOOKING_COLUMNS}) VALUES ${batch.map(() => BOOKING_PLACEHOLDERS).join(", ")}`,
      batch.flat(),
    );
    added += rowsAffected;
  }
  return {
    added,
    known: rows.length - added,
    skipped: bookings.length - rows.length,
    statementsAdded: await storeStatements(statements, source, accountIds),
  };
}

export async function setBankBookingIgnored(id: number, ignored: boolean, note: string | null = null): Promise<void> {
  await execute("UPDATE bank_transactions SET ignored = ?, note = ?, updated_at = unixepoch() WHERE id = ?", [
    toSqlBool(ignored),
    ignored ? note : null,
    id,
  ]);
}

async function requireBooking(id: number): Promise<BankBookingRow> {
  const booking = await getBankBooking(id);
  if (!booking) throw new Error(`Kontoumsatz ${id} nicht gefunden.`);
  if (booking.ignored) throw new Error("Der Umsatz ist als „kein Betriebsvorgang“ markiert.");
  if (booking.openCent === 0) throw new Error("Der Umsatz ist bereits vollständig zugeordnet.");
  return booking;
}

const PAYMENT_SOURCE: Record<BankSource, InvoicePaymentSource> = { camt053: "camt053", mt940: "mt940" };

/**
 * Records the booking (or what is left of it) as a payment, at most what is still open: money
 * received on an invoice, a refund paid out on a Stornorechnung.
 */
export async function assignBookingToInvoice(bookingId: number, invoiceId: number): Promise<number> {
  const booking = await requireBooking(bookingId);
  const [invoice] = await select<{ currency: string | null; is_credit_note: number }>(
    "SELECT currency, is_credit_note FROM invoices WHERE id = ?",
    [invoiceId],
  );
  const owed = await invoiceOpenBalanceCent(invoiceId);
  if (!invoice || owed === null) throw new Error(`Rechnung ${invoiceId} nicht gefunden.`);
  if (!invoiceFitsBooking({ isCreditNote: invoice.is_credit_note === 1 }, booking.openCent)) {
    throw new Error(
      booking.openCent < 0
        ? "Ein Geldausgang bezahlt keine Rechnung, nur die Erstattung einer Stornorechnung."
        : "Ein Geldeingang erstattet keine Stornorechnung.",
    );
  }
  if ((invoice.currency || "EUR").toUpperCase() !== booking.currency) {
    throw new Error(`Die Rechnung lautet auf ${invoice.currency}, der Umsatz auf ${booking.currency}.`);
  }
  const amountCent = Math.min(Math.abs(booking.openCent), owed);
  return addPayment({
    invoiceId,
    paidAt: booking.bookedOn,
    amountCent,
    source: PAYMENT_SOURCE[booking.source],
    notes: booking.purpose || null,
    bankTransactionId: booking.bookingKey,
  });
}

/**
 * Records the booking (or what is left of it) as a payment, at most what is still open: money paid
 * out on an expense, money received on a supplier's credit note.
 */
export async function assignBookingToExpense(bookingId: number, expenseId: number): Promise<number> {
  const booking = await requireBooking(bookingId);
  const [expense] = await select<{ total: number; paid_cent: number }>(
    `SELECT e.total, (SELECT COALESCE(SUM(p.amount_cent), 0) FROM expense_payments p WHERE p.expense_id = e.id) AS paid_cent
     FROM expenses e WHERE e.id = ?`,
    [expenseId],
  );
  if (!expense) throw new Error(`Ausgabe ${expenseId} nicht gefunden.`);
  if (!expenseFitsBooking(expense, booking.openCent)) {
    throw new Error(
      booking.openCent > 0
        ? "Ein Geldeingang bezahlt keine Ausgabe, nur die Erstattung einer Gutschrift."
        : "Ein Geldausgang erstattet keine Gutschrift.",
    );
  }
  return addExpensePayment({
    expenseId,
    paidAt: booking.bookedOn,
    amountCent: Math.min(Math.abs(booking.openCent), expenseOpenCent(expense.total, expense.paid_cent)),
    notes: booking.purpose || null,
    bankTransactionId: booking.bookingKey,
  });
}

/**
 * Creates the expense a recurring expense stands for, dated on the booking, and pays it with the
 * booking. Only a money-out booking in EUR qualifies. `requireBooking` is the guard against a second
 * click: once the first run has assigned the booking, the second finds it fully assigned and stops
 * before it creates anything.
 */
export async function createExpenseFromTemplate(bookingId: number, templateId: number): Promise<number> {
  const booking = await requireBooking(bookingId);
  if (booking.openCent >= 0 || booking.currency !== "EUR") {
    throw new Error("Nur ein Geldausgang in EUR kann eine Ausgabe aus einer Vorlage bezahlen.");
  }
  const generated = await generateExpenseDatedAt(templateId, booking.bookedOn);
  try {
    await assignBookingToExpense(bookingId, generated.expenseId);
  } catch (error) {
    // Left open, the expense would be paid a second time by the next attempt.
    await generated.revert();
    throw error;
  }
  return generated.expenseId;
}

/** Why a Vorgang cannot stand for (part of) the booking, or null when it can. */
export function transactionLinkRejection(
  booking: Pick<BankBookingRow, "openCent">,
  transaction: { kind: TransactionKind; amountCent: number; paymentMethod: string },
): string | null {
  if (transaction.paymentMethod !== "bank") return "Ein Vorgang mit Zahlungsart „bar“ gehört zu keinem Kontoumsatz.";
  if (isIncoming(transaction.kind) !== booking.openCent > 0) {
    return booking.openCent > 0 ? "Der Umsatz ist ein Geldeingang." : "Der Umsatz ist ein Geldausgang.";
  }
  if (transaction.amountCent > Math.abs(booking.openCent)) return "Der Vorgang ist höher als der offene Betrag des Umsatzes.";
  return null;
}

/** Links a Vorgang to the booking; a Vorgang belongs to at most one booking. */
export async function linkBookingToTransaction(bookingId: number, transactionId: number): Promise<void> {
  const booking = await requireBooking(bookingId);
  const [transaction] = await select<{ kind: TransactionKind; amount_cent: number; payment_method: string; bank_transaction_id: string | null }>(
    "SELECT kind, amount_cent, payment_method, bank_transaction_id FROM transactions WHERE id = ?",
    [transactionId],
  );
  if (!transaction) throw new Error(`Vorgang ${transactionId} nicht gefunden.`);
  if (transaction.bank_transaction_id !== null) throw new Error("Der Vorgang gehört schon zu einem Kontoumsatz.");
  const rejection = transactionLinkRejection(booking, {
    kind: transaction.kind,
    amountCent: transaction.amount_cent,
    paymentMethod: transaction.payment_method,
  });
  if (rejection) throw new Error(rejection);
  await execute("UPDATE transactions SET bank_transaction_id = ?, updated_at = unixepoch() WHERE id = ?", [
    booking.bookingKey,
    transactionId,
  ]);
}

export type BookingLink = {
  kind: "invoice" | "expense" | "transaction";
  /** Id of the payment, or of the Vorgang. */
  id: number;
  /** Where the link leads: the invoice, expense or Vorgang. */
  targetId: number;
  label: string;
  /** Signed like the booking. */
  amountCent: number;
};

type LinkRow = { booking_key: string; id: number; target_id: number; label: string; amount_cent: number };

/** Payments and Vorgänge with a booking key, optionally only those of one booking. */
async function queryLinks(bookingKey: string | null): Promise<(BookingLink & { bookingKey: string })[]> {
  const where = bookingKey === null ? "IS NOT NULL" : "= ?";
  const binds = bookingKey === null ? [] : [bookingKey];
  const [invoices, expenses, transactions] = await Promise.all([
    select<LinkRow>(
      `SELECT p.bank_transaction_id AS booking_key, p.id, p.invoice_id AS target_id, i.number AS label,
              CASE WHEN i.is_credit_note = 1 THEN -p.amount_cent ELSE p.amount_cent END AS amount_cent
       FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
       WHERE p.bank_transaction_id ${where} ORDER BY p.id`,
      binds,
    ),
    select<LinkRow>(
      `SELECT p.bank_transaction_id AS booking_key, p.id, p.expense_id AS target_id, e.internal_number AS label, p.amount_cent
       FROM expense_payments p JOIN expenses e ON e.id = p.expense_id
       WHERE p.bank_transaction_id ${where} ORDER BY p.id`,
      binds,
    ),
    select<LinkRow & { kind: TransactionKind }>(
      `SELECT bank_transaction_id AS booking_key, id, id AS target_id, description AS label, amount_cent, kind
       FROM transactions WHERE bank_transaction_id ${where} ORDER BY id`,
      binds,
    ),
  ]);
  return [
    ...invoices.map((r) => ({ kind: "invoice" as const, bookingKey: r.booking_key, id: r.id, targetId: r.target_id, label: r.label, amountCent: r.amount_cent })),
    ...expenses.map((r) => ({
      kind: "expense" as const,
      bookingKey: r.booking_key,
      id: r.id,
      targetId: r.target_id,
      label: r.label,
      amountCent: -r.amount_cent,
    })),
    ...transactions.map((r) => ({
      kind: "transaction" as const,
      bookingKey: r.booking_key,
      id: r.id,
      targetId: r.target_id,
      label: `${transactionReference(r.id)} ${r.label}`,
      amountCent: isIncoming(r.kind) ? r.amount_cent : -r.amount_cent,
    })),
  ];
}

/** What a booking pays: invoice payments, expense payments, then Vorgänge. */
export async function listBookingLinks(bookingKey: string): Promise<BookingLink[]> {
  return (await queryLinks(bookingKey)).map(({ bookingKey: _key, ...link }) => link);
}

/** The links of every booking, by booking key, for a list. */
export async function loadAllBookingLinks(): Promise<Map<string, BookingLink[]>> {
  const byKey = new Map<string, BookingLink[]>();
  for (const { bookingKey, ...link } of await queryLinks(null)) byKey.set(bookingKey, [...(byKey.get(bookingKey) ?? []), link]);
  return byKey;
}

/**
 * Undoes every assignment of a booking: the payments go (their invoices and expenses reopen),
 * Vorgänge stay but lose the link, since they may have been entered before the import.
 */
export async function unlinkBankBooking(bookingId: number): Promise<void> {
  const booking = await getBankBooking(bookingId);
  if (!booking) return;
  const links = await listBookingLinks(booking.bookingKey);
  // Checked before anything goes, so a refused expense does not leave the booking half unassigned.
  await assertNoExpenseDiscount(links.filter((link) => link.kind === "expense").map((link) => link.targetId));
  for (const link of links) {
    if (link.kind === "invoice") await deletePayment(link.id);
    else if (link.kind === "expense") await deleteExpensePayment(link.id);
    else await execute("UPDATE transactions SET bank_transaction_id = NULL, updated_at = unixepoch() WHERE id = ?", [link.id]);
  }
}
