import type { PaymentMethod, TaxType, Transaction, TransactionKind } from "$lib/db/schema";
import { fromIsoDate, toIsoDate } from "$lib/utils/date";
import { eurStringToCents } from "$lib/utils/money";
import type { TransactionInput } from "$lib/transactions/rules";
import { PREPAYMENT_TAXES, prepaymentLabel, QUARTERS, type PrepaymentTax } from "$lib/tax/prepayments";
import { centsToPriceText } from "../entity/format";

/** Text fields as the inputs hold them; `inputFromForm` turns them into a `TransactionInput`. */
export type TransactionFormState = {
  kind: TransactionKind;
  paidIso: string;
  amountText: string;
  vatRate: string;
  /** "" without a category. */
  categoryId: string;
  taxType: TaxType;
  periodYear: string;
  /** "" for the whole year. */
  periodQuarter: string;
  /** Kept on while the ten-day rule does not apply, so it is already ticked when it does. */
  booksInPriorYear: boolean;
  paymentMethod: PaymentMethod;
  counterparty: string;
  description: string;
  notes: string;
  /** The stored Beleg; a file still to be copied is held by the page until it saves. */
  pdfPath: string | null;
};

export const WHOLE_YEAR = "";

export function emptyTransactionForm(todayIso: string): TransactionFormState {
  return {
    kind: "expense",
    paidIso: todayIso,
    amountText: "",
    vatRate: "0",
    categoryId: "",
    taxType: "vat",
    periodYear: todayIso.slice(0, 4),
    periodQuarter: WHOLE_YEAR,
    booksInPriorYear: true,
    paymentMethod: "bank",
    counterparty: "",
    description: "",
    notes: "",
    pdfPath: null,
  };
}

/** A Vorauszahlung to record, as the to-do list passes it in the query of the new-Vorgang route. */
export type PrepaymentPrefill = { tax: PrepaymentTax; year: number; quarter: number; amountCent: number | null };

/** The prefill the query describes; null when the tax, year or quarter is missing or invalid. A bad amount only drops the amount. */
export function prepaymentPrefillFromQuery(query: {
  tax: string | null;
  year: number | null;
  quarter: number | null;
  amountCent: number | null;
}): PrepaymentPrefill | null {
  const { tax, year, quarter, amountCent } = query;
  const knownTax = PREPAYMENT_TAXES.find((candidate) => candidate === tax);
  if (knownTax === undefined || year === null || quarter === null || !QUARTERS.includes(quarter)) return null;
  return { tax: knownTax, year, quarter, amountCent: amountCent !== null && amountCent > 0 ? amountCent : null };
}

/** The form of a Steuerzahlung for the Vorauszahlung, paid today unless the form says otherwise. */
export function formForPrepayment(base: TransactionFormState, { tax, year, quarter, amountCent }: PrepaymentPrefill): TransactionFormState {
  return {
    ...base,
    kind: "tax_payment",
    taxType: tax,
    periodYear: String(year),
    periodQuarter: String(quarter),
    amountText: amountCent === null ? base.amountText : centsToPriceText(amountCent),
    description: prepaymentLabel(tax, year, quarter),
  };
}

export function formFromTransaction(t: Transaction): TransactionFormState {
  const paidIso = toIsoDate(t.paidAt);
  return {
    kind: t.kind,
    paidIso,
    amountText: centsToPriceText(t.amountCent),
    vatRate: String(t.vatRate),
    categoryId: t.categoryId === null ? "" : String(t.categoryId),
    taxType: t.taxType ?? "vat",
    periodYear: String(t.periodYear ?? paidIso.slice(0, 4)),
    periodQuarter: t.periodQuarter === null ? WHOLE_YEAR : String(t.periodQuarter),
    booksInPriorYear: t.booksInPriorYear,
    paymentMethod: t.paymentMethod,
    counterparty: t.counterparty ?? "",
    description: t.description,
    notes: t.notes ?? "",
    pdfPath: t.pdfPath,
  };
}

function integerOrNull(text: string): number | null {
  const value = Number.parseInt(text, 10);
  return Number.isNaN(value) ? null : value;
}

/** The empty date and an empty amount become 0, which the validation reports at the field. */
export function inputFromForm(form: TransactionFormState): TransactionInput {
  return {
    kind: form.kind,
    paidAt: form.paidIso ? fromIsoDate(form.paidIso) : 0,
    amountCent: form.amountText.trim() ? eurStringToCents(form.amountText) : 0,
    vatRate: integerOrNull(form.vatRate) ?? 0,
    categoryId: integerOrNull(form.categoryId),
    taxType: form.taxType,
    periodYear: integerOrNull(form.periodYear),
    periodQuarter: integerOrNull(form.periodQuarter),
    booksInPriorYear: form.booksInPriorYear,
    paymentMethod: form.paymentMethod,
    counterparty: form.counterparty,
    description: form.description,
    notes: form.notes,
    pdfPath: form.pdfPath,
  };
}
