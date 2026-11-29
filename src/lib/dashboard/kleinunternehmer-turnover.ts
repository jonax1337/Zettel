import { isKleinunternehmerAt, listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import { cashBasisNetByRate, loadTaxableTurnoverRows } from "$lib/reports/ustva-cash";
import type { KleinunternehmerTurnover } from "$lib/tax/kleinunternehmer-limits";
import { periodForYear } from "./period";

/**
 * Gesamtumsatz of a calendar year: the net of the payments received on invoices
 * taxable in Germany (§ 19 Abs. 2 UStG, "nach vereinnahmten Entgelten").
 * Refunds on credit notes reduce it.
 */
export async function loadGesamtumsatzCent(year: number): Promise<number> {
  const { start, end } = periodForYear(year);
  const netByRate = cashBasisNetByRate(await loadTaxableTurnoverRows(start, end - 1));
  return [...netByRate.values()].reduce((sum, net) => sum + net, 0);
}

/** The turnover to watch against the limits, or null when the Kleinunternehmer status does not apply now. */
export async function loadKleinunternehmerTurnover(now: number): Promise<KleinunternehmerTurnover | null> {
  if (!isKleinunternehmerAt(await listKleinunternehmerPeriods(), now)) return null;
  const year = new Date(now * 1000).getFullYear();
  const [currentYearCent, priorYearCent] = await Promise.all([
    loadGesamtumsatzCent(year),
    loadGesamtumsatzCent(year - 1),
  ]);
  return { year, currentYearCent, priorYearCent };
}
