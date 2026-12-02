import { select } from "$lib/db/client";
import { isKleinunternehmerAt, listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import { cashBasisNetByRate, loadTaxableTurnoverRows } from "$lib/reports/ustva-cash";
import type { KleinunternehmerTurnover } from "$lib/tax/kleinunternehmer-limits";
import { periodForYear } from "./period";

/**
 * Gesamtumsatz of a calendar year: the net of the payments received on invoices
 * taxable in Germany (§ 19 Abs. 2 UStG, "nach vereinnahmten Entgelten").
 * Refunds on credit notes reduce it. Other income (Vorgänge) counts too: Zettel cannot tell
 * which of it is not taxable, so it errs on the side of an early warning.
 */
export async function loadGesamtumsatzCent(year: number): Promise<number> {
  const { start, end } = periodForYear(year);
  const [rows, [other]] = await Promise.all([
    loadTaxableTurnoverRows(start, end - 1),
    select<{ net: number }>(
      "SELECT COALESCE(SUM(amount_cent - vat_cent), 0) AS net FROM transactions WHERE kind = 'income' AND paid_at >= ? AND paid_at < ?",
      [start, end],
    ),
  ]);
  const netByRate = cashBasisNetByRate(rows);
  return [...netByRate.values()].reduce((sum, net) => sum + net, 0) + (other?.net ?? 0);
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
