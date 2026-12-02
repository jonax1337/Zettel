import type { TaxRücklageResult } from "$lib/dashboard/tax";
import type { EuerReport } from "$lib/reports/euer";
import { KZ_INPUT_VAT, remainingPayableCent, type UstvaReport, type UstvaSummary } from "$lib/reports/ustva";
import { vatPeriodPhrase } from "$lib/reports/vat-period";
import { centsToEur } from "$lib/utils/money";
import type { ReserveView } from "./reserve-summary";
import { isUstvaPeriodRunning, payableNoun } from "./ustva-view";

export type ReportFigure = { value: string; caption: string };

export function ustvaFigure(report: UstvaReport, summary: UstvaSummary, nowUnix: number): ReportFigure {
  if (summary.kind === "kleinunternehmer") return { value: "entfällt", caption: "Kleinunternehmer (§ 19 UStG)" };
  const since = isUstvaPeriodRunning(report, nowUnix) ? " bisher" : "";
  const period = vatPeriodPhrase(report.period);
  if (summary.kind === "kleinunternehmerOwing") {
    const fromPurchasesOnly = (report.rows.find((row) => row.kz === KZ_INPUT_VAT)?.amount ?? 0) === 0;
    return {
      value: centsToEur(summary.payableCent),
      caption: `${fromPurchasesOnly ? "Zahllast aus Auslandsbezügen" : "Zahllast als Kleinunternehmer"} ${period}${since}`,
    };
  }
  // Kennzahl 83, as the report shows it: in December after the deduction of the Sondervorauszahlung.
  const remaining = remainingPayableCent(report, summary);
  return {
    value: centsToEur(Math.abs(remaining)),
    caption: `${payableNoun(remaining)} ${period}${since}`,
  };
}

export function euerFigure(report: EuerReport): ReportFigure {
  return {
    value: centsToEur(Math.abs(report.surplusCent)),
    caption: `${report.surplusCent < 0 ? "Fehlbetrag" : "Überschuss"} ${report.year} bisher`,
  };
}

export function reserveFigure(result: TaxRücklageResult, view: ReserveView): ReportFigure {
  const when = view === "projected" ? `${result.year}, aufs Jahr hochgerechnet` : `${result.year}, Stand heute`;
  return { value: centsToEur(result[view].recommendedReserveCent), caption: `noch zurücklegen, ${when}` };
}
