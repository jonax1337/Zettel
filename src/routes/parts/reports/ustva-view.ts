import { isRunning } from "$lib/dashboard/period";
import type { UstvaReport, UstvaRow, UstvaSummary } from "$lib/reports/ustva";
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

/**
 * What a Kleinunternehmer who has to file the period (§ 18 Abs. 4a UStG) enters himself: Zettel does not fill
 * Kennzahl 48 with his Umsätze nach § 19 Abs. 1 UStG.
 */
export function manualEntryHint(summary: UstvaSummary): string | null {
  return summary.kind === "kleinunternehmerOwing"
    ? "Kennzahl 48 (Umsätze nach § 19 Abs. 1 UStG) füllt Zettel nicht aus. Trag die steuerfreien Umsätze des Zeitraums in Mein ELSTER von Hand ein, in vollen Euro nach dem Zeitpunkt der Leistung."
    : null;
}
