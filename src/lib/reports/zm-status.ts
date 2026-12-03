/**
 * Which ended Meldezeiträume of the Zusammenfassende Meldung have lines but no filing record, and
 * which filed ones no longer match the books. A ZM is due only for a period with intra-EU sales
 * (§ 18a Abs. 1 and 2 UStG); a Kleinunternehmer files none (Abs. 4) and cannot invoice them.
 */
import { loadSettings } from "$lib/db/queries";
import { listZmFilingsOfYears } from "$lib/db/zm-filings";
import { zmDueDate } from "$lib/tax/deadlines";
import {
  buildZmReport,
  goodsByMonthOf,
  loadIntraEuInvoicesForYears,
  sameZmLines,
  zmPeriodKey,
  zmPeriodSpan,
  zmPeriodsOfYear,
  type ZmPeriod,
} from "./zm";

export type UnfiledZm = { period: ZmPeriod; dueDate: number };

export type ZmStatus = {
  /** Ended periods with lines and no filing record, oldest first. */
  unfiled: UnfiledZm[];
  /** Filed periods whose lines differ from the last filing: a berichtigte ZM is due (§ 18a Abs. 10). */
  changed: ZmPeriod[];
  /** Filed periods that still match their last filing. */
  filed: ZmPeriod[];
};

/** The status for the to-do list: the previous and the current year. */
export async function loadZmStatus(now: number): Promise<ZmStatus> {
  const year = new Date(now * 1000).getFullYear();
  return await loadZmStatusOfYears([year - 1, year], now);
}

/** The status of the periods of `years` (ascending) that ended by `now`. */
export async function loadZmStatusOfYears(years: number[], now: number): Promise<ZmStatus> {
  if (years.length === 0) return { unfiled: [], changed: [], filed: [] };
  const [invoices, filings, settings] = await Promise.all([
    loadIntraEuInvoicesForYears(years[0], years[years.length - 1]),
    listZmFilingsOfYears(years),
    loadSettings(),
  ]);
  // Recording order decides: a later filing replaces an earlier one.
  const latest = new Map(filings.map((filing) => [zmPeriodKey(filing.period), filing]));
  const goods = goodsByMonthOf(invoices);
  const unfiled: UnfiledZm[] = [];
  const changed: ZmPeriod[] = [];
  const filed: ZmPeriod[] = [];
  for (const period of years.flatMap((year) => zmPeriodsOfYear(year, goods))) {
    if (zmPeriodSpan(period).end > now) continue;
    const { lines } = buildZmReport(period, invoices);
    const filing = latest.get(zmPeriodKey(period));
    if (filing) {
      (sameZmLines(filing.lines, lines) ? filed : changed).push(period);
    } else if (lines.length > 0) {
      unfiled.push({ period, dueDate: zmDueDate(period, settings.taxOfficeState) });
    }
  }
  return { unfiled, changed, filed };
}
