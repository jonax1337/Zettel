/**
 * When a Voranmeldung is due: on the tenth day after its month or quarter (§ 18 Abs. 1 UStG), a month
 * later under a Dauerfristverlängerung (§ 46 UStDV). The Sondervorauszahlung that comes with it for
 * monthly filers is due on 10 February (§ 48 Abs. 2 UStDV), a Zusammenfassende Meldung on the 25th
 * day after its period (§ 18a Abs. 1 and 2 UStG), with no Dauerfristverlängerung. The Vorauszahlungen
 * are due on 10 March, June, September and December for Einkommensteuer (§ 37 Abs. 1 EStG) and on 15
 * February, May, August and November for Gewerbesteuer (§ 19 Abs. 1 GewStG). The annual returns of a
 * year, the Anlage EÜR and the Umsatzsteuererklärung, are due seven months after its end (§ 149
 * Abs. 2 Satz 1 AO). A date on a Saturday, Sunday or public holiday moves to the next working day
 * (§ 108 Abs. 3 AO); the holidays are those of the Land of the Finanzamt, see holidays.ts. Zettel moves
 * the payment dates the same way; paying on the unshifted day is never late.
 *
 * `taxOfficeState` is the Land code from the tax settings, "" while it is not chosen. Without it only
 * the nationwide holidays count, so in a Land with a holiday of its own the date can be a day early,
 * never late.
 */
import type { TaxType } from "$lib/db/schema";
import { vatPeriodSpan, type VatPeriod } from "$lib/reports/vat-period";
import type { ZmPeriod } from "$lib/reports/zm";
import { toUnix } from "$lib/utils/date";
import { isHoliday } from "./holidays";

const VAT_RETURN_DAY = 10;
const ZM_DAY = 25;

const SUNDAY = 0;
const SATURDAY = 6;

const FEBRUARY = 1;
const JULY = 6;
const LAST_DAY_OF_JULY = 31;
const MONTHS_PER_QUARTER = 3;

/** The taxes with quarterly Vorauszahlungen that Zettel records as Vorgänge. */
export type PrepaymentTax = Exclude<TaxType, "vat">;

const PREPAYMENT_SCHEDULE: Record<PrepaymentTax, { firstMonth: number; day: number }> = {
  income_tax: { firstMonth: 3, day: 10 },
  trade_tax: { firstMonth: 2, day: 15 },
};

function isWorkday(date: Date, taxOfficeState: string): boolean {
  return date.getDay() !== SUNDAY && date.getDay() !== SATURDAY && !isHoliday(date, taxOfficeState);
}

/** Local midnight (unix seconds) of `due`, or of the next working day when it is none. */
function onWorkday(due: Date, taxOfficeState: string): number {
  while (!isWorkday(due, taxOfficeState)) due.setDate(due.getDate() + 1);
  return toUnix(due);
}

/** Local midnight (unix seconds) of the day the Voranmeldung for `period` is due. */
export function vatReturnDueDate(period: VatPeriod, hasDeadlineExtension: boolean, taxOfficeState: string): number {
  const dayAfter = new Date(vatPeriodSpan(period).end * 1000);
  const monthsAfter = hasDeadlineExtension ? 1 : 0;
  return onWorkday(new Date(dayAfter.getFullYear(), dayAfter.getMonth() + monthsAfter, VAT_RETURN_DAY), taxOfficeState);
}

/** Local midnight (unix seconds) of the day the Zusammenfassende Meldung for `period` is due. */
export function zmDueDate(period: ZmPeriod, taxOfficeState: string): number {
  return onWorkday(new Date(period.year, period.lastMonth, ZM_DAY), taxOfficeState);
}

/** Local midnight (unix seconds) of the day the Sondervorauszahlung for `year` is due. */
export function specialPrepaymentDueDate(year: number, taxOfficeState: string): number {
  return onWorkday(new Date(year, FEBRUARY, VAT_RETURN_DAY), taxOfficeState);
}

/** Local midnight (unix seconds) of the day the Vorauszahlung of `tax` for `quarter` (1 to 4) of `year` is due. */
export function taxPrepaymentDueDate(tax: PrepaymentTax, year: number, quarter: number, taxOfficeState: string): number {
  const { firstMonth, day } = PREPAYMENT_SCHEDULE[tax];
  const month = firstMonth + (quarter - 1) * MONTHS_PER_QUARTER;
  return onWorkday(new Date(year, month - 1, day), taxOfficeState);
}

/**
 * The first tax year whose annual returns are due on the regular date again; the years before had longer
 * deadlines (Art. 97 § 36 EGAO, table of the Finanzministerium Rheinland-Pfalz): 2023 was due on
 * 2 September 2024, from 2024 on the regular date applies (31 July 2025 for 2024). Zettel does not model
 * the longer ones.
 */
export const FIRST_REGULAR_RETURN_YEAR = 2024;

/**
 * Local midnight (unix seconds) of the day the Anlage EÜR and the Umsatzsteuererklärung for `taxYear`
 * are due, for taxpayers without a Steuerberater (with one § 149 Abs. 3 AO gives more time).
 * Valid from `FIRST_REGULAR_RETURN_YEAR` on.
 */
export function annualReturnDueDate(taxYear: number, taxOfficeState: string): number {
  return onWorkday(new Date(taxYear + 1, JULY, LAST_DAY_OF_JULY), taxOfficeState);
}
