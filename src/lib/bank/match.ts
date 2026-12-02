/**
 * Kontoumsatz ↔ Rechnung, Ausgabe oder Vorgang.
 *
 * Geldeingänge passen zu offenen Rechnungen und Gutschriften von Lieferanten,
 * Geldausgänge zu offenen Ausgaben und Erstattungen auf Stornorechnungen,
 * beide zu bereits erfassten Vorgängen ohne Kontoumsatz. Je Art gilt die
 * erste Stufe, die etwas findet:
 *   1. Nummer im Verwendungszweck oder (bei Ausgaben) IBAN des Lieferanten
 *      und Betrag → sicher
 *   2. Betrag entspricht dem offenen Betrag (±0,01 €) → wahrscheinlich
 *   3. Name passt → unsicher
 * Ein Vorgang über denselben Betrag binnen einer Woche ist sicher.
 * Zugeordnet wird nur, was der Nutzer bestätigt.
 */
import { openBalanceCent, PAYMENT_ROUNDING_TOLERANCE_CENT } from "$lib/db/invoice-lifecycle";
import { expenseOpenCent } from "$lib/db/expense-payments";
import type { ExpenseListRow } from "$lib/db/expenses";
import type { InvoiceListRow } from "$lib/db/invoices";
import { bookingCoverage, type RecurringExpenseListRow } from "$lib/db/recurring-expenses";
import type { TransactionListRow } from "$lib/db/transactions";
import { isIncoming } from "$lib/transactions/rules";
import { formatDate, SECONDS_PER_DAY } from "$lib/utils/date";
import { isDraftNumber } from "$lib/utils/invoice-number";

/** One booking as the statement parsers return it. */
export type Booking = {
  valutaDate: string; // YYYY-MM-DD
  amountCent: number; // signed (positiv = Geldeingang)
  currency: string;
  partyName: string;
  /** IBAN of the other account, without spaces; empty when the bank gives none. */
  partyIban: string;
  purpose: string;
  transactionId: string;
  /** IBAN (or account number) of the statement's own account; empty when the file has none. */
  accountIban: string;
};

const MIN_PARTY_NAME_LENGTH = 4;
const MIN_NAME_WORD_LENGTH = 4;
const MIN_DOCUMENT_NUMBER_LENGTH = 4;
/** A Vorgang entered by hand can carry a date a few days off the value date. */
const TRANSACTION_DATE_WINDOW_SECONDS = 7 * SECONDS_PER_DAY;
/** Bookings and documents without a currency are EUR (German accounts, legacy rows). */
const DEFAULT_CURRENCY = "EUR";
/** References banks put in when there is none; they identify nothing. */
const PLACEHOLDER_REFERENCES = new Set(["", "NONREF", "NOTPROVIDED"]);

/**
 * Stable identity of a booking across re-imports of the same statement. Bank
 * references are not unique everywhere, so date, amount and currency are part
 * of the key; without a usable reference the purpose and payer stand in.
 */
export function bankBookingKey(booking: Booking): string {
  const reference = booking.transactionId.trim();
  const identity = PLACEHOLDER_REFERENCES.has(reference.toUpperCase())
    ? `text:${normalizeText(`${booking.purpose}|${booking.partyName}`)}`
    : `ref:${reference}`;
  return [booking.valutaDate, booking.amountCent, bookingCurrency(booking), identity].join("|");
}

/**
 * Keys for the bookings of one statement. Two bookings can share every field
 * (two equal card payments on one day without a reference); the second and
 * later ones get "#2", "#3", so both are kept while the first keeps the key
 * earlier imports stored.
 */
export function bookingKeys(bookings: Booking[]): string[] {
  const seen = new Map<string, number>();
  return bookings.map((booking) => {
    const key = bankBookingKey(booking);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    return occurrence === 1 ? key : `${key}#${occurrence}`;
  });
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function bookingCurrency(booking: Pick<Booking, "currency">): string {
  return booking.currency.trim().toUpperCase() || DEFAULT_CURRENCY;
}

/** A stored booking as the matching needs it; `openCent` is what is not yet assigned, signed. */
export type MatchBooking = {
  bookedOn: number;
  openCent: number;
  currency: string;
  partyName: string;
  partyIban: string | null;
  purpose: string;
};

export type MatchTarget =
  | { kind: "invoice"; invoice: InvoiceListRow }
  | { kind: "expense"; expense: ExpenseListRow }
  | { kind: "transaction"; transaction: TransactionListRow };

export type MatchConfidence = "high" | "medium" | "low";

export type MatchCandidate = {
  target: MatchTarget;
  confidence: MatchConfidence;
  reason: string;
};

export type MatchSources = {
  invoices: InvoiceListRow[];
  expenses: ExpenseListRow[];
  /** Vendor id → IBAN without spaces, for vendors that have one. */
  vendorIbans: Map<number, string>;
  /** Vorgänge; those already linked to a booking are skipped. */
  transactions: TransactionListRow[];
};

const CONFIDENCE_RANK: Record<MatchConfidence, number> = { high: 3, medium: 2, low: 1 };

const WORD_CHAR = /\w/;

/** Whether `text[index]` and the character before it differ in being word characters, like `\b`. */
function isBoundary(text: string, index: number): boolean {
  const before = index > 0 && WORD_CHAR.test(text[index - 1]);
  const after = index < text.length && WORD_CHAR.test(text[index]);
  return before !== after;
}

/**
 * The document number stands in the purpose as a word of its own ("RE-2026-0001" but not
 * "RE-2026-00012"), case-insensitive. A plain search instead of a RegExp per booking and
 * document keeps a year of bookings against hundreds of documents fast.
 */
function mentions(purpose: string, number: string | null): boolean {
  if (!number || number.length < MIN_DOCUMENT_NUMBER_LENGTH) return false;
  const text = purpose.toLowerCase();
  const wanted = number.toLowerCase();
  for (let at = text.indexOf(wanted); at !== -1; at = text.indexOf(wanted, at + 1)) {
    if (isBoundary(text, at) && isBoundary(text, at + wanted.length)) return true;
  }
  return false;
}

function sameAmount(a: number, b: number): boolean {
  return Math.abs(a - b) <= PAYMENT_ROUNDING_TOLERANCE_CENT;
}

function nameMatches(partyName: string, name: string): boolean {
  if (partyName.length < MIN_PARTY_NAME_LENGTH) return false;
  const party = partyName.toLowerCase();
  return name
    .toLowerCase()
    .split(/\s+/)
    .some((word) => word.length >= MIN_NAME_WORD_LENGTH && party.includes(word));
}

/** The candidates of the first pass that finds any. */
function firstPass<T>(items: T[], passes: ((item: T) => Omit<MatchCandidate, "target"> | null)[], toTarget: (item: T) => MatchTarget): MatchCandidate[] {
  for (const pass of passes) {
    const found = items.flatMap((item) => {
      const hit = pass(item);
      return hit ? [{ ...hit, target: toTarget(item) }] : [];
    });
    if (found.length > 0) return found;
  }
  return [];
}

/**
 * Invoices that can still take money, sent or partly paid and not offset by a credit note: an
 * invoice takes money received, a Stornorechnung the refund paid out.
 */
export function isPayableInvoice(invoice: InvoiceListRow): boolean {
  return (
    (invoice.status === "sent" || invoice.status === "partial") &&
    !invoice.settledByCreditNote &&
    openBalanceCent(invoice) > 0
  );
}

/** Money received pays an invoice, money paid out refunds a Stornorechnung. */
export function invoiceFitsBooking(invoice: Pick<InvoiceListRow, "isCreditNote">, openCent: number): boolean {
  return invoice.isCreditNote === openCent < 0;
}

function invoiceCandidates(booking: MatchBooking, invoices: InvoiceListRow[]): MatchCandidate[] {
  const currency = bookingCurrency(booking);
  const open = invoices.filter(
    (i) =>
      isPayableInvoice(i) && invoiceFitsBooking(i, booking.openCent) && (i.currency || DEFAULT_CURRENCY) === currency,
  );
  return firstPass(
    open,
    [
      (i) =>
        !isDraftNumber(i.number) && mentions(booking.purpose, i.number)
          ? { confidence: "high", reason: `Rechnungsnummer ${i.number} im Verwendungszweck` }
          : null,
      (i) =>
        sameAmount(openBalanceCent(i), Math.abs(booking.openCent))
          ? { confidence: "medium", reason: "Betrag entspricht dem offenen Betrag" }
          : null,
      (i) =>
        nameMatches(booking.partyName, i.customerName)
          ? { confidence: "low", reason: `Kunde ${i.customerName} könnte der Zahler sein` }
          : null,
    ],
    (invoice) => ({ kind: "invoice", invoice }),
  );
}

/** Expenses that can still be paid. Expenses are always in EUR. */
export function isPayableExpense(expense: ExpenseListRow): boolean {
  return (expense.status === "open" || expense.status === "partial") && expense.total !== 0;
}

/** Money paid out pays an expense, money received is the refund of a supplier's credit note (negative total). */
export function expenseFitsBooking(expense: Pick<ExpenseListRow, "total">, openCent: number): boolean {
  return expense.total < 0 === openCent > 0;
}

function expenseCandidates(booking: MatchBooking, sources: MatchSources): MatchCandidate[] {
  if (bookingCurrency(booking) !== DEFAULT_CURRENCY) return [];
  const amount = Math.abs(booking.openCent);
  const open = sources.expenses.filter((e) => isPayableExpense(e) && expenseFitsBooking(e, booking.openCent));
  const openOf = (e: ExpenseListRow) => expenseOpenCent(e.total, e.paidCent);
  return firstPass(
    open,
    [
      (e) => {
        if (mentions(booking.purpose, e.number)) return { confidence: "high", reason: `Belegnummer ${e.number} im Verwendungszweck` };
        if (mentions(booking.purpose, e.internalNumber)) {
          return { confidence: "high", reason: `${e.internalNumber} im Verwendungszweck` };
        }
        const iban = sources.vendorIbans.get(e.vendorId);
        return iban && iban === booking.partyIban && sameAmount(openOf(e), amount)
          ? { confidence: "high", reason: "IBAN des Lieferanten und Betrag passen" }
          : null;
      },
      (e) =>
        sameAmount(openOf(e), amount) ? { confidence: "medium", reason: "Betrag entspricht dem offenen Betrag" } : null,
      (e) =>
        nameMatches(booking.partyName, e.vendorName)
          ? { confidence: "low", reason: `Lieferant ${e.vendorName} könnte der Empfänger sein` }
          : null,
    ],
    (expense) => ({ kind: "expense", expense }),
  );
}

function transactionCandidates(booking: MatchBooking, transactions: TransactionListRow[]): MatchCandidate[] {
  if (bookingCurrency(booking) !== DEFAULT_CURRENCY) return [];
  const incoming = booking.openCent > 0;
  return transactions
    .filter(
      (t) =>
        t.bankTransactionId === null &&
        t.paymentMethod === "bank" &&
        isIncoming(t.kind) === incoming &&
        t.amountCent === Math.abs(booking.openCent) &&
        Math.abs(t.paidAt - booking.bookedOn) <= TRANSACTION_DATE_WINDOW_SECONDS,
    )
    .map((transaction) => ({
      target: { kind: "transaction", transaction },
      confidence: "high",
      reason: `Vorgang über denselben Betrag vom ${formatDate(transaction.paidAt)}`,
    }));
}

/** Candidates for what is still open of a booking, most confident first. */
export function suggestMatches(booking: MatchBooking, sources: MatchSources): MatchCandidate[] {
  if (booking.openCent === 0) return [];
  return [
    ...transactionCandidates(booking, sources.transactions),
    ...invoiceCandidates(booking, sources.invoices),
    ...expenseCandidates(booking, sources),
  ].sort(
    (a, b) => CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence],
  );
}

export type TemplateCandidate = {
  template: RecurringExpenseListRow;
  confidence: MatchConfidence;
  reason: string;
};

/**
 * Active recurring expenses that a money-out booking could be the payment of: same gross amount,
 * ranked by whether the vendor's IBAN or name fits the payee. Kept apart from `suggestMatches`
 * on purpose: accepting one creates an expense, so it is never part of the bulk confirmation of
 * sure matches and needs its own click per booking.
 *
 * A template is left out where it would book a period twice: when an open expense of its vendor
 * already fits the amount, or when the booking falls into a period the template has generated.
 */
export function suggestTemplates(
  booking: MatchBooking,
  templates: RecurringExpenseListRow[],
  sources: Pick<MatchSources, "expenses" | "vendorIbans">,
): TemplateCandidate[] {
  if (booking.openCent >= 0 || bookingCurrency(booking) !== DEFAULT_CURRENCY) return [];
  const amount = -booking.openCent;
  const hasOpenExpense = (vendorId: number) =>
    sources.expenses.some(
      (e) => e.vendorId === vendorId && isPayableExpense(e) && sameAmount(expenseOpenCent(e.total, e.paidCent), amount),
    );
  return templates
    .filter((t) => t.active && t.totalCent > 0 && sameAmount(t.totalCent, amount))
    .filter((t) => bookingCoverage(t, booking.bookedOn) !== "generated" && !hasOpenExpense(t.vendorId))
    .map((template): TemplateCandidate => {
      const iban = sources.vendorIbans.get(template.vendorId);
      if (iban && iban === booking.partyIban) {
        return { template, confidence: "high", reason: "IBAN des Lieferanten und Betrag passen" };
      }
      if (nameMatches(booking.partyName, template.vendorName)) {
        return { template, confidence: "medium", reason: `Betrag passt, Lieferant ${template.vendorName} könnte der Empfänger sein` };
      }
      return { template, confidence: "low", reason: "Betrag entspricht der Vorlage" };
    })
    .sort((a, b) => CONFIDENCE_RANK[b.confidence] - CONFIDENCE_RANK[a.confidence]);
}

/** Exactly one sure candidate: such bookings can be confirmed together. */
export function unambiguousMatch(candidates: MatchCandidate[]): MatchCandidate | null {
  const sure = candidates.filter((c) => c.confidence === "high");
  return sure.length === 1 ? sure[0] : null;
}
