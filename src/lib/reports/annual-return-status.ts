/**
 * Which annual returns of the previous year, the Anlage EÜR and the Umsatzsteuererklärung, still have
 * no filing record. They are due seven months after the year ends (§ 149 Abs. 2 Satz 1 AO). Nothing
 * counts for a year before the first Beleg or Vorgang in Zettel, and only the previous year does, so
 * neither a new business nor returns filed before Zettel recorded filings fill the list for long.
 */
import { periodForYear } from "$lib/dashboard/period";
import { listAnnualFilings, type AnnualReturnKind } from "$lib/db/annual-filings";
import { loadSettings } from "$lib/db/queries";
import { annualReturnDueDate, FIRST_REGULAR_RETURN_YEAR } from "$lib/tax/deadlines";
import { loadVatAnnualReturn } from "./vat-annual";
import { firstRecordedDay } from "./vat-return-status";

export type UnfiledAnnualReturn = { kind: Extract<AnnualReturnKind, "euer" | "vat_return">; year: number; dueDate: number };

/** The returns of the year before `now` that are due and not recorded as filed; the Umsatzsteuererklärung only when the year needs one. */
export async function loadUnfiledAnnualReturns(now: number): Promise<UnfiledAnnualReturn[]> {
  const year = new Date(now * 1000).getFullYear() - 1;
  if (year < FIRST_REGULAR_RETURN_YEAR) return [];
  const [settings, firstDay, euerFilings, vatReturnFilings] = await Promise.all([
    loadSettings(),
    firstRecordedDay(),
    listAnnualFilings("euer", year),
    listAnnualFilings("vat_return", year),
  ]);
  if (firstDay === null || firstDay >= periodForYear(year).end) return [];
  const dueDate = annualReturnDueDate(year, settings.taxOfficeState);
  const unfiled: UnfiledAnnualReturn[] = [];
  if (euerFilings.length === 0) unfiled.push({ kind: "euer", year, dueDate });
  if (vatReturnFilings.length === 0 && (await loadVatAnnualReturn(year)).kind === "return") {
    unfiled.push({ kind: "vat_return", year, dueDate });
  }
  return unfiled;
}
