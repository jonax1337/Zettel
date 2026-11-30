import { periodForMonth, periodForQuarter, type Period, type Quarter } from "$lib/dashboard/period";
import type { Settings } from "$lib/db/schema";

/** Voranmeldungszeitraum from the settings; "none" when the Finanzamt waived the Voranmeldung. */
export type VatFilingPeriod = Settings["vatFilingPeriod"];

export const VAT_FILING_PERIOD_LABELS: Record<VatFilingPeriod, string> = {
  month: "Monat",
  quarter: "Quartal",
  none: "keine Voranmeldung",
};

/** One Voranmeldungszeitraum: a month (1 to 12) or a quarter (1 to 4). */
export type VatPeriod = { year: number; kind: "month" | "quarter"; index: number };

const MONTHS_PER_YEAR = 12;
const QUARTERS_PER_YEAR = 4;
const MONTHS_PER_QUARTER = 3;
/** ELSTER codes quarters as 41 to 44 (Kennzahl „Zeitraum“). */
const ELSTER_QUARTER_OFFSET = 40;

/** Without a Voranmeldung the report still shows quarters, the period the law starts from. */
export function vatPeriodKind(filingPeriod: VatFilingPeriod): VatPeriod["kind"] {
  return filingPeriod === "month" ? "month" : "quarter";
}

export function vatPeriodContaining(date: Date, kind: VatPeriod["kind"]): VatPeriod {
  const month = date.getMonth();
  return {
    year: date.getFullYear(),
    kind,
    index: kind === "month" ? month + 1 : Math.floor(month / MONTHS_PER_QUARTER) + 1,
  };
}

export function vatPeriodsOfYear(year: number, kind: VatPeriod["kind"]): VatPeriod[] {
  const count = kind === "month" ? MONTHS_PER_YEAR : QUARTERS_PER_YEAR;
  return Array.from({ length: count }, (_, i) => ({ year, kind, index: i + 1 }));
}

export function vatPeriodSpan(period: VatPeriod): Period {
  return period.kind === "month"
    ? periodForMonth(period.year, period.index)
    : periodForQuarter(period.year, period.index as Quarter);
}

/** "Q1 2026" or "März 2026". */
export function vatPeriodLabel(period: VatPeriod): string {
  return vatPeriodSpan(period).label;
}

/** "im 1. Quartal" or "im März", for running text. */
export function vatPeriodPhrase(period: VatPeriod): string {
  if (period.kind === "quarter") return `im ${period.index}. Quartal`;
  return `im ${vatPeriodLabel(period).split(" ")[0]}`;
}

/** "Monat" or "Quartal". */
export function vatPeriodNoun(period: VatPeriod): string {
  return VAT_FILING_PERIOD_LABELS[period.kind];
}

/** The ELSTER code of the period: "01" to "12" for months, "41" to "44" for quarters. */
export function elsterZeitraum(period: VatPeriod): string {
  const code = period.kind === "month" ? period.index : ELSTER_QUARTER_OFFSET + period.index;
  return String(code).padStart(2, "0");
}

export function sameVatPeriod(a: VatPeriod, b: VatPeriod): boolean {
  return a.year === b.year && a.kind === b.kind && a.index === b.index;
}
