import { isRunning } from "$lib/dashboard/period";
import type { UstvaReport, UstvaRow } from "$lib/reports/ustva";
import { vatPeriodSpan } from "$lib/reports/vat-period";

export function isEmptyUstvaRow(row: UstvaRow): boolean {
  return row.amount === 0;
}

/** "bisher" is only true while the month or quarter has not ended. */
export function isUstvaPeriodRunning(report: UstvaReport, nowUnix: number): boolean {
  return isRunning(vatPeriodSpan(report.period), nowUnix);
}

export function payableNoun(payableCent: number): "Zahllast" | "Erstattung" {
  return payableCent < 0 ? "Erstattung" : "Zahllast";
}

export function payableLabel(payableCent: number, running: boolean): string {
  return running ? `${payableNoun(payableCent)} bisher` : payableNoun(payableCent);
}
