/**
 * Which Vorauszahlungen of Einkommensteuer and Gewerbesteuer are still unpaid, for the to-do list.
 * Zettel knows no Vorauszahlungsbescheid; it infers that a tax has prepayments from the Steuerzahlung
 * Vorgänge the user recorded for a quarter (a payment for the whole year is a Nachzahlung). Only the
 * previous and the current year count, and nothing before the first recorded quarter, so an old
 * prepayment does not leave a red entry for every quarter since.
 */
import { taxPrepaymentDueDate, type PrepaymentTax } from "./deadlines";

export type { PrepaymentTax };

/** A recorded Steuerzahlung of a Vorauszahlung: the Vorgang's tax, quarter, day and gross amount. */
export type RecordedPrepayment = {
  tax: PrepaymentTax;
  year: number;
  quarter: number;
  paidAt: number;
  amountCent: number;
};

export type UnpaidTaxPrepayment = {
  tax: PrepaymentTax;
  year: number;
  quarter: number;
  dueDate: number;
  /** The amount of the most recent recorded Vorauszahlung of the tax, the best guess for this one. */
  expectedCent: number;
};

export const PREPAYMENT_TAXES: readonly PrepaymentTax[] = ["income_tax", "trade_tax"];
export const QUARTERS: readonly number[] = [1, 2, 3, 4];

export const PREPAYMENT_LABELS: Record<PrepaymentTax, string> = {
  income_tax: "ESt-Vorauszahlung",
  trade_tax: "GewSt-Vorauszahlung",
};

/** "ESt-Vorauszahlung 1. Quartal 2026". */
export function prepaymentLabel(tax: PrepaymentTax, year: number, quarter: number): string {
  return `${PREPAYMENT_LABELS[tax]} ${quarter}. Quartal ${year}`;
}

const slotOf = (year: number, quarter: number) => year * QUARTERS.length + quarter;

/** The most recent by the quarter it is for, then by the day it was paid. */
function mostRecent(prepayments: RecordedPrepayment[]): RecordedPrepayment {
  return prepayments.reduce((latest, p) =>
    (slotOf(p.year, p.quarter) - slotOf(latest.year, latest.quarter) || p.paidAt - latest.paidAt) > 0 ? p : latest,
  );
}

function unpaidOf(
  tax: PrepaymentTax,
  recorded: RecordedPrepayment[],
  currentYear: number,
  taxOfficeState: string,
): UnpaidTaxPrepayment[] {
  const prepayments = recorded.filter((p) => p.tax === tax && (p.year === currentYear || p.year === currentYear - 1));
  if (prepayments.length === 0) return [];
  const firstSlot = Math.min(...prepayments.map((p) => slotOf(p.year, p.quarter)));
  const paid = new Set(prepayments.map((p) => slotOf(p.year, p.quarter)));
  const { amountCent } = mostRecent(prepayments);
  return [currentYear - 1, currentYear].flatMap((year) =>
    QUARTERS.filter((quarter) => slotOf(year, quarter) >= firstSlot && !paid.has(slotOf(year, quarter))).map((quarter) => ({
      tax,
      year,
      quarter,
      dueDate: taxPrepaymentDueDate(tax, year, quarter, taxOfficeState),
      expectedCent: amountCent,
    })),
  );
}

/** The unpaid Vorauszahlungen of the taxes with a recorded one in `currentYear` or the year before, oldest due date first. */
export function unpaidTaxPrepayments(
  recorded: RecordedPrepayment[],
  currentYear: number,
  taxOfficeState: string,
): UnpaidTaxPrepayment[] {
  return PREPAYMENT_TAXES.flatMap((tax) => unpaidOf(tax, recorded, currentYear, taxOfficeState)).sort(
    (a, b) => a.dueDate - b.dueDate,
  );
}
