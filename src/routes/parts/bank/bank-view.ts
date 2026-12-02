import type { BankBookingRow, BankBookingState, BankImportResult, BookingLink } from "$lib/db/bank";
import { expenseOpenCent } from "$lib/db/expense-payments";
import { openBalanceCent } from "$lib/db/invoice-lifecycle";
import type { TransactionKind, Vendor } from "$lib/db/schema";
import { expenseFitsBooking, invoiceFitsBooking, isPayableExpense, isPayableInvoice, type MatchCandidate, type MatchConfidence, type MatchSources, type MatchTarget, type TemplateCandidate } from "$lib/bank/match";
import type { RecurringExpenseListRow } from "$lib/db/recurring-expenses";
import type { StatementCheckState } from "$lib/bank/statement-check";
import { isIncoming, TRANSACTION_KIND_LABELS, transactionReference } from "$lib/transactions/rules";
import { formatMoney } from "$lib/utils/currency";
import { formatDate, toIsoDate } from "$lib/utils/date";
import { normalizeIban } from "$lib/utils/iban";
import { centsToEur } from "$lib/utils/money";
import type { StatusTable } from "$lib/ui/status-meta";
import { centsToPriceText, pluralize } from "../entity/format";
import { emptyItemRow, type ExpenseFormState } from "../expense/expense-form";
import { findVendorByNameLoosely } from "../expense/vendor-match";
import type { TransactionFormState } from "../transaction/transaction-form";

export const BOOKING_STATE: StatusTable<BankBookingState> = {
  open: { label: "Offen", variant: "open" },
  partial: { label: "Teilweise zugeordnet", variant: "open" },
  assigned: { label: "Zugeordnet", variant: "paid" },
  ignored: { label: "Kein Betriebsvorgang", variant: "calm" },
};

/** The Saldenprüfung of an account; "none" when it has no statement balances to check. */
export const STATEMENT_CHECK_STATE: StatusTable<StatementCheckState | "none"> = {
  ok: { label: "Salden stimmig", variant: "paid" },
  gap: { label: "Lücke", variant: "open" },
  unbalanced: { label: "In sich unstimmig", variant: "open" },
  none: { label: "Keine Salden", variant: "calm" },
};

export const CONFIDENCE_LABEL: Record<MatchConfidence, string> = {
  high: "Sicher",
  medium: "Wahrscheinlich",
  low: "Unsicher",
};

export const TARGET_ROUTE: Record<BookingLink["kind"], string> = {
  invoice: "/invoices",
  expense: "/expenses",
  transaction: "/transactions",
};

export function linkHref(link: Pick<BookingLink, "kind" | "targetId">): string {
  return `${TARGET_ROUTE[link.kind]}/${link.targetId}`;
}

/** What a candidate is ("RE-2026-0001 · Muster GmbH") and what it amounts to ("119,00 € offen"). */
export function targetParts(target: MatchTarget): { title: string; amount: string } {
  switch (target.kind) {
    case "invoice": {
      const { invoice } = target;
      return {
        title: `${invoice.number} · ${invoice.customerName}`,
        amount: `${formatMoney(openBalanceCent(invoice), invoice.currency)} offen`,
      };
    }
    case "expense": {
      const { expense } = target;
      return {
        title: `${expense.internalNumber} · ${expense.vendorName}`,
        amount: `${centsToEur(expenseOpenCent(expense.total, expense.paidCent))} offen`,
      };
    }
    case "transaction": {
      const { transaction } = target;
      return {
        title: `${transactionReference(transaction.id)} · ${transaction.description}`,
        amount: `${TRANSACTION_KIND_LABELS[transaction.kind]}, ${centsToEur(transaction.amountCent)}`,
      };
    }
  }
}

/** "RE-2026-0001 · Muster GmbH · 119,00 € offen", for pickers. */
export function targetLabel(target: MatchTarget): string {
  const { title, amount } = targetParts(target);
  return `${title} · ${amount}`;
}

export function targetKey(target: MatchTarget): string {
  switch (target.kind) {
    case "invoice":
      return `invoice-${target.invoice.id}`;
    case "expense":
      return `expense-${target.expense.id}`;
    case "transaction":
      return `transaction-${target.transaction.id}`;
  }
}

export function candidateNote(candidate: MatchCandidate | TemplateCandidate): string {
  return `${CONFIDENCE_LABEL[candidate.confidence]}: ${candidate.reason}`;
}

/** A recurring expense as a suggestion: "Miete Büro · Vermieter GmbH" over "850,00 €, fällig 01.12.2026". */
export function templateParts(template: Pick<RecurringExpenseListRow, "name" | "vendorName" | "totalCent" | "nextDueDate">): {
  title: string;
  amount: string;
} {
  return {
    title: `${template.name} · ${template.vendorName}`,
    amount: `${centsToEur(template.totalCent)}, fällig ${formatDate(template.nextDueDate)}`,
  };
}

/** "3 neu, 2 schon vorhanden" after an import. */
export function importMessage(result: BankImportResult): string {
  const parts = [`${result.added} ${pluralize(result.added, "Umsatz", "Umsätze")} neu`];
  if (result.known > 0) parts.push(`${result.known} schon vorhanden`);
  if (result.skipped > 0) parts.push(`${result.skipped} ohne Datum übersprungen`);
  if (result.statementsAdded > 0) {
    parts.push(`${result.statementsAdded} ${pluralize(result.statementsAdded, "Auszugssaldo", "Auszugssalden")} gespeichert`);
  }
  return parts.join(", ");
}

/** "Konto …2051 · 02.03.2026" under the party name. */
export function bookingMeta(booking: Pick<BankBookingRow, "accountName" | "bookedOn">, showAccount: boolean): string {
  return showAccount && booking.accountName ? booking.accountName : formatDate(booking.bookedOn);
}

const TAX_OFFICE = /finanzamt|finanzkasse|bundeskasse/i;

/** The kind a Vorgang created from a booking starts with: tax for the tax office, else income or expense. */
export function prefillKind(booking: Pick<BankBookingRow, "openCent" | "partyName" | "purpose">): TransactionKind {
  const taxOffice = TAX_OFFICE.test(`${booking.partyName} ${booking.purpose}`);
  if (booking.openCent > 0) return taxOffice ? "tax_refund" : "income";
  return taxOffice ? "tax_payment" : "expense";
}

/** A new Vorgang for what is still open of the booking. */
export function transactionFormFromBooking(
  booking: Pick<BankBookingRow, "openCent" | "partyName" | "purpose" | "bookedOn">,
  form: TransactionFormState,
): TransactionFormState {
  const paidIso = toIsoDate(booking.bookedOn);
  return {
    ...form,
    kind: prefillKind(booking),
    paidIso,
    periodYear: paidIso.slice(0, 4),
    amountText: centsToPriceText(Math.abs(booking.openCent)),
    paymentMethod: "bank",
    counterparty: booking.partyName,
    description: booking.purpose || booking.partyName,
  };
}

/** The net amount whose gross at `vatRatePercent` is `grossCent`, when one exists; else the nearest. */
export function netForGross(grossCent: number, vatRatePercent: number): number {
  const estimate = Math.round((grossCent * 100) / (100 + vatRatePercent));
  const grossOf = (net: number) => net + Math.round((net * vatRatePercent) / 100);
  return [estimate, estimate - 1, estimate + 1].find((net) => grossOf(net) === grossCent) ?? estimate;
}

export type VendorWithIban = Pick<Vendor, "id" | "name" | "vatId" | "bankIban">;

/** The vendor whose IBAN the booking names, else one whose name matches the payee. */
export function vendorForBooking<V extends VendorWithIban>(
  booking: Pick<BankBookingRow, "partyIban" | "partyName">,
  vendors: V[],
): V | null {
  const byIban = booking.partyIban
    ? vendors.find((v) => normalizeIban(v.bankIban ?? "") === booking.partyIban)
    : undefined;
  return byIban ?? findVendorByNameLoosely(vendors, booking.partyName);
}

/** A new expense for what is still open of the booking: one item at the given VAT rate, gross as paid. */
export function expenseFormFromBooking(
  booking: Pick<BankBookingRow, "openCent" | "partyName" | "partyIban" | "purpose" | "bookedOn">,
  vendors: VendorWithIban[],
  vatRatePercent: number,
  form: ExpenseFormState,
): ExpenseFormState {
  const vendor = vendorForBooking(booking, vendors);
  const netCent = netForGross(Math.abs(booking.openCent), vatRatePercent);
  return {
    ...form,
    vendorId: vendor ? String(vendor.id) : "",
    issueDateIso: toIsoDate(booking.bookedOn),
    items: [
      emptyItemRow({
        description: booking.purpose || booking.partyName,
        unitPrice: netCent,
        priceText: centsToPriceText(netCent),
        vatRate: vatRatePercent,
      }),
    ],
  };
}

/** Money in and out of the listed bookings and how many still need a decision. */
export function bookingListSummary(rows: Pick<BankBookingRow, "amountCent" | "state">[]) {
  const sum = (filter: (r: Pick<BankBookingRow, "amountCent">) => boolean) =>
    rows.filter(filter).reduce((total, r) => total + r.amountCent, 0);
  const todo = rows.filter((r) => r.state === "open" || r.state === "partial").length;
  return [
    { label: `${rows.length} ${pluralize(rows.length, "Umsatz", "Umsätze")}` },
    { label: "Eingänge", value: centsToEur(sum((r) => r.amountCent > 0)) },
    { label: "Ausgänge", value: centsToEur(-sum((r) => r.amountCent < 0)) },
    { label: "offen", value: String(todo) },
  ];
}

/** Vendor id → IBAN, for matching outgoing bookings by the payee's account. */
export function vendorIbanMap(vendors: VendorWithIban[]): Map<number, string> {
  return new Map(vendors.flatMap((v) => (v.bankIban ? [[v.id, normalizeIban(v.bankIban)] as const] : [])));
}

/** Everything the open part of a booking can be assigned to by hand, in its direction. */
export function assignableTargets(
  booking: Pick<BankBookingRow, "openCent" | "currency">,
  sources: Pick<MatchSources, "invoices" | "expenses" | "transactions">,
): MatchTarget[] {
  const incoming = booking.openCent > 0;
  const transactions = sources.transactions
    .filter(
      (t) =>
        t.bankTransactionId === null &&
        t.paymentMethod === "bank" &&
        isIncoming(t.kind) === incoming &&
        t.amountCent <= Math.abs(booking.openCent),
    )
    .map((transaction): MatchTarget => ({ kind: "transaction", transaction }));
  const invoices = sources.invoices
    .filter(
      (i) =>
        isPayableInvoice(i) &&
        invoiceFitsBooking(i, booking.openCent) &&
        (i.currency || "EUR").toUpperCase() === booking.currency,
    )
    .map((invoice): MatchTarget => ({ kind: "invoice", invoice }));
  const expenses =
    booking.currency === "EUR"
      ? sources.expenses
          .filter((e) => isPayableExpense(e) && expenseFitsBooking(e, booking.openCent))
          .map((expense): MatchTarget => ({ kind: "expense", expense }))
      : [];
  return [...invoices, ...expenses, ...transactions];
}
