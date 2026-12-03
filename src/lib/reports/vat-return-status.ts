/**
 * Which ended months or quarters still have no filing record, and which filed ones no longer match
 * the books. The to-do list looks at the previous and the current year, the year-end page at the
 * year it closes; nothing before the first Beleg or Vorgang in Zettel counts, so neither a new
 * business nor Voranmeldungen filed before Zettel recorded filings fill the list.
 */
import { select } from "$lib/db/client";
import { isRegularThroughout, listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import { loadSettings } from "$lib/db/queries";
import { latestVatFilingsSince, vatFilingKey } from "$lib/db/vat-filings";
import { sameFiledValues, ustvaFiledValues, type UstvaFiledValues } from "$lib/elster/ustva-xml";
import { vatReturnDueDate } from "$lib/tax/deadlines";
import { loadUstvaPeriods, type LoadedUstva } from "./ustva";
import { vatPeriodKind, vatPeriodSpan, vatPeriodsOfYear, type VatPeriod } from "./vat-period";

export type UnfiledVatReturn = { period: VatPeriod; dueDate: number };

export type VatReturnStatus = {
  /** Ended periods that need a Voranmeldung and have no filing record, oldest first. */
  unfiled: UnfiledVatReturn[];
  /** Filed periods whose figures differ from the last filing: a corrected Voranmeldung is due. */
  changed: VatPeriod[];
};

/**
 * A Kleinunternehmer files only for periods with tax he still owes: § 13b tax (§ 18 Abs. 4a UStG) or Vorsteuer a
 * Skonto takes back (§ 17 UStG). Everyone else always does.
 */
function needsReturn({ summary }: LoadedUstva): boolean {
  return summary.kind !== "kleinunternehmer";
}

function differsFromFiling(loaded: LoadedUstva, filing: UstvaFiledValues): boolean {
  const current = ustvaFiledValues(loaded.report, loaded.summary);
  return current === null || !sameFiledValues(filing, current);
}

/** The date of the first issued invoice, expense, Vorgang or Pauschale; null while there is none. */
export async function firstRecordedDay(): Promise<number | null> {
  const [row] = await select<{ first: number | null }>(
    `SELECT MIN(day) AS first FROM (
       SELECT MIN(issue_date) AS day FROM invoices WHERE status IN ('sent','partial','paid')
       UNION ALL SELECT MIN(issue_date) FROM expenses WHERE status IN ('open','partial','paid')
       UNION ALL SELECT MIN(paid_at) FROM transactions
       UNION ALL SELECT MIN(entry_date) FROM flat_rates
     )`,
  );
  return row?.first ?? null;
}

/** The status for the to-do list: the previous and the current year. */
export async function loadVatReturnStatus(now: number): Promise<VatReturnStatus> {
  const year = new Date(now * 1000).getFullYear();
  return await loadVatReturnStatusOfYears([year - 1, year], now);
}

/** The status of the periods of `years` (ascending) that ended by `now`. */
export async function loadVatReturnStatusOfYears(years: number[], now: number): Promise<VatReturnStatus> {
  const [settings, kleinunternehmerPeriods, firstDay] = await Promise.all([
    loadSettings(),
    listKleinunternehmerPeriods(),
    firstRecordedDay(),
  ]);
  if (firstDay === null || years.length === 0) return { unfiled: [], changed: [] };
  const kind = vatPeriodKind(settings.vatFilingPeriod);
  const ended = years
    .flatMap((y) => vatPeriodsOfYear(y, kind))
    .filter((p) => vatPeriodSpan(p).end <= now && vatPeriodSpan(p).end > firstDay);
  const filings = await latestVatFilingsSince(years[0]);
  const exempt = settings.vatFilingPeriod === "none";

  const regularThroughout = (period: VatPeriod) => {
    const { start, end } = vatPeriodSpan(period);
    return isRegularThroughout(kleinunternehmerPeriods, start, end - 1);
  };
  // Without time as Kleinunternehmer every period needs a Voranmeldung, so only filed ones need their figures.
  const toLoad = ended.filter((p) => filings.has(vatFilingKey(p)) || (!exempt && !regularThroughout(p)));
  const loaded = await loadUstvaPeriods(toLoad);
  const loadedOf = new Map(toLoad.map((p, i) => [vatFilingKey(p), loaded[i]]));

  const unfiled: UnfiledVatReturn[] = [];
  const changed: VatPeriod[] = [];
  for (const period of ended) {
    const key = vatFilingKey(period);
    const filing = filings.get(key);
    const figures = loadedOf.get(key);
    if (filing) {
      if (figures && differsFromFiling(figures, filing)) changed.push(period);
    } else if (!exempt && (figures === undefined || needsReturn(figures))) {
      unfiled.push({ period, dueDate: vatReturnDueDate(period, settings.vatDeadlineExtension, settings.taxOfficeState) });
    }
  }
  return { unfiled, changed };
}
