import { latestAnnualFilings, type AnnualFiledValues } from "$lib/db/annual-filings";
import type { EuerReport } from "./euer";
import { buildEuerReport } from "./euer-load";

/**
 * What a filing of the Anlage EÜR records: every Kennzahl with an amount, and the taxable profit
 * (Kz 219), which is the surplus as long as Zettel fills none of the corrections before it.
 */
export function euerFiledValues(report: EuerReport): AnnualFiledValues {
  const kennzahlen: Record<string, number> = {};
  for (const line of report.lines) {
    if (line.amountCent !== null) kennzahlen[line.kz] = line.amountCent;
  }
  return { resultCent: report.surplusCent, kennzahlen };
}

/** True when the return would still show exactly what was filed. */
export function sameAnnualFiledValues(filed: AnnualFiledValues, current: AnnualFiledValues): boolean {
  const filedKeys = Object.keys(filed.kennzahlen);
  return (
    filed.resultCent === current.resultCent &&
    filedKeys.length === Object.keys(current.kennzahlen).length &&
    filedKeys.every((kz) => filed.kennzahlen[kz] === current.kennzahlen[kz])
  );
}

/** Years whose Anlage EÜR no longer shows what was last filed for it, oldest first. */
export async function loadChangedEuerYears(): Promise<number[]> {
  const filings = [...(await latestAnnualFilings("euer"))].sort(([a], [b]) => a - b);
  const reports = await Promise.all(filings.map(([year]) => buildEuerReport(year)));
  return filings
    .filter(([, filing], i) => !sameAnnualFiledValues(filing, euerFiledValues(reports[i])))
    .map(([year]) => year);
}
