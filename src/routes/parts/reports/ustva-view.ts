import { isRunning } from "$lib/dashboard/period";
import { recipientTaxOf, type LoadedUstva, type UstvaReport, type UstvaRow } from "$lib/reports/ustva";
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
 * What the user enters himself: Zettel does not fill Kennzahl 48 with the Umsätze nach § 19 Abs. 1 UStG. They belong
 * in the Voranmeldung a Kleinunternehmer files for tax on purchases (§ 18 Abs. 4a UStG), and in the one of a period
 * the status changed in. A Kleinunternehmer whose only figure is Vorsteuer a Skonto takes back (§ 17 UStG) files under
 * no rule that asks for them.
 */
/**
 * Why Zettel cannot send this Voranmeldung itself: a Kennzahl the user has to add by hand
 * cannot be added to a direct send. The XML upload to Mein ELSTER still works.
 */
export function directFilingBlock(loaded: LoadedUstva): string | null {
  if (manualEntryHint(loaded) === null) return null;
  return "Direkt aus Zettel senden geht für diesen Zeitraum deshalb nicht; lade die XML-Datei in Mein ELSTER hoch und ergänze Kennzahl 48 dort.";
}

export function manualEntryHint({ report, summary, partlyKleinunternehmer }: LoadedUstva): string | null {
  const filesForPurchases = summary.kind === "kleinunternehmerOwing" && recipientTaxOf(report) !== 0;
  if (!filesForPurchases && !partlyKleinunternehmer) return null;
  const supplies = filesForPurchases ? "deine Umsätze als Kleinunternehmer:in" : "die Umsätze aus der Zeit als Kleinunternehmer:in";
  return `Nach der Anleitung zur Voranmeldung gehören die nach § 19 Abs. 1 UStG steuerfreien Umsätze in Kennzahl 48 (hier ${supplies}), in vollen Euro nach dem Zeitpunkt der Leistung. Die füllt Zettel nicht aus; trag sie in Mein ELSTER von Hand ein.`;
}
