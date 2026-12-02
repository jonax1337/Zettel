import type { PaymentMethod, TaxType, Transaction, TransactionKind } from "$lib/db/schema";
import { VAT_RATES } from "$lib/utils/vat";

/** What a Vorgang records, in the order the editor offers them. */
export const TRANSACTION_KINDS: readonly TransactionKind[] = [
  "income",
  "expense",
  "private_withdrawal",
  "private_deposit",
  "tax_payment",
  "tax_refund",
];

export const TRANSACTION_KIND_LABELS: Record<TransactionKind, string> = {
  income: "Sonstige Einnahme",
  expense: "Sonstige Ausgabe",
  private_withdrawal: "Privatentnahme",
  private_deposit: "Privateinlage",
  tax_payment: "Steuerzahlung",
  tax_refund: "Steuererstattung",
};

export const TAX_TYPE_LABELS: Record<TaxType, string> = {
  vat: "Umsatzsteuer",
  income_tax: "Einkommensteuer (mit Soli und Kirchensteuer)",
  trade_tax: "Gewerbesteuer",
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bank: "Bank",
  cash: "Bar",
};

/** Kinds that bring money into the business; the others take it out. */
const INCOMING_KINDS: ReadonlySet<TransactionKind> = new Set(["income", "private_deposit", "tax_refund"]);

export function isIncoming(kind: TransactionKind): boolean {
  return INCOMING_KINDS.has(kind);
}

export function isTaxKind(kind: TransactionKind): boolean {
  return kind === "tax_payment" || kind === "tax_refund";
}

/** Only these carry a VAT rate; the rest are outside VAT. */
export function carriesVat(kind: TransactionKind): boolean {
  return kind === "income" || kind === "expense";
}

/** Reference shown in lists and used as DATEV Belegfeld 1; there is no number sequence of its own. */
export function transactionReference(id: number): string {
  return `VG-${String(id).padStart(4, "0")}`;
}

/** The VAT contained in a gross amount, rounded half away from zero like the line totals. */
export function vatContainedCent(grossCent: number, vatRate: number): number {
  if (vatRate === 0) return 0;
  return Math.round((grossCent * vatRate) / (100 + vatRate));
}

const JANUARY = 0;
/** § 11 Abs. 1 Satz 2 / Abs. 2 Satz 2 EStG: "kurze Zeit" is ten days after the turn of the year. */
const TEN_DAY_WINDOW_LAST_DAY = 10;

function localDate(unix: number): Date {
  return new Date(unix * 1000);
}

/**
 * Whether a VAT payment or refund may belong to the previous year's EÜR: paid in the first
 * ten days of January for a period of the previous year. Whether it was also due within
 * those days (not with a Dauerfristverlängerung) only the user knows.
 */
export function qualifiesForPriorYear(t: Pick<TransactionInput, "kind" | "taxType" | "paidAt" | "periodYear">): boolean {
  if (!isTaxKind(t.kind) || t.taxType !== "vat" || t.periodYear === null) return false;
  const paid = localDate(t.paidAt);
  return paid.getMonth() === JANUARY && paid.getDate() <= TEN_DAY_WINDOW_LAST_DAY && t.periodYear === paid.getFullYear() - 1;
}

/** The year whose EÜR the Vorgang belongs to. */
export function euerYearOf(t: Pick<Transaction, "paidAt" | "booksInPriorYear">): number {
  return localDate(t.paidAt).getFullYear() - (t.booksInPriorYear ? 1 : 0);
}

export type TransactionInput = {
  kind: TransactionKind;
  /** Local midnight, unix seconds. */
  paidAt: number;
  /** Gross, positive. */
  amountCent: number;
  vatRate: number;
  categoryId: number | null;
  taxType: TaxType | null;
  periodYear: number | null;
  periodQuarter: number | null;
  booksInPriorYear: boolean;
  paymentMethod: PaymentMethod;
  counterparty: string | null;
  description: string;
  notes: string | null;
  /** Stored path of the Beleg; null without one. */
  pdfPath: string | null;
};

export type TransactionErrors = Partial<Record<keyof TransactionInput, string>>;

const MIN_PERIOD_YEAR = 2000;
const MAX_PERIOD_YEAR = 2100;

/** Drops what the kind does not use, so a changed kind leaves no stale VAT, category or tax period behind. */
export function normalizeTransactionInput(input: TransactionInput): TransactionInput {
  const vat = carriesVat(input.kind);
  const tax = isTaxKind(input.kind);
  const normalized: TransactionInput = {
    ...input,
    vatRate: vat ? input.vatRate : 0,
    categoryId: input.kind === "expense" ? input.categoryId : null,
    taxType: tax ? input.taxType : null,
    periodYear: tax ? input.periodYear : null,
    periodQuarter: tax ? input.periodQuarter : null,
    counterparty: input.counterparty?.trim() || null,
    description: input.description.trim(),
    notes: input.notes?.trim() || null,
  };
  return { ...normalized, booksInPriorYear: normalized.booksInPriorYear && qualifiesForPriorYear(normalized) };
}

/**
 * @param isKleinunternehmerAtPaidAt status on the payment day: a Kleinunternehmer shows no VAT on income.
 */
export function transactionErrors(input: TransactionInput, isKleinunternehmerAtPaidAt: boolean): TransactionErrors {
  const t = normalizeTransactionInput(input);
  const errors: TransactionErrors = {};
  if (!TRANSACTION_KINDS.includes(t.kind)) errors.kind = "Bitte eine Art wählen.";
  if (!Number.isFinite(t.paidAt) || t.paidAt <= 0) errors.paidAt = "Bitte ein Datum wählen.";
  if (!Number.isInteger(t.amountCent) || t.amountCent <= 0) errors.amountCent = "Bitte einen Betrag über 0 angeben.";
  if (t.description === "") errors.description = "Bitte beschreiben, wofür das Geld floss.";
  if (!VAT_RATES.includes(t.vatRate)) errors.vatRate = "Diesen USt-Satz gibt es nicht.";
  else if (t.kind === "income" && t.vatRate > 0 && isKleinunternehmerAtPaidAt) {
    errors.vatRate = "Als Kleinunternehmer weist du keine Umsatzsteuer aus. Bitte 0 % wählen.";
  }
  if (isTaxKind(t.kind)) {
    if (t.taxType === null) errors.taxType = "Bitte die Steuerart wählen.";
    if (t.periodYear === null || !Number.isInteger(t.periodYear) || t.periodYear < MIN_PERIOD_YEAR || t.periodYear > MAX_PERIOD_YEAR) {
      errors.periodYear = "Bitte das Jahr angeben, für das gezahlt wurde.";
    }
    if (t.periodQuarter !== null && ![1, 2, 3, 4].includes(t.periodQuarter)) errors.periodQuarter = "Bitte ein Quartal von 1 bis 4 wählen.";
  }
  return errors;
}
