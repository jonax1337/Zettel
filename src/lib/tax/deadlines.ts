/**
 * When a Voranmeldung is due: on the tenth day after its month or quarter (§ 18 Abs. 1 UStG). A due
 * date on a Saturday, Sunday or public holiday moves to the next working day (§ 108 Abs. 3 AO).
 * Zettel knows the nationwide holidays only, so in a Land with a holiday of its own the date can be
 * a day early, never late. A Dauerfristverlängerung (§ 46 UStDV), which moves every date by a
 * month, is not supported yet.
 */
import { vatPeriodSpan, type VatPeriod } from "$lib/reports/vat-period";
import { toUnix } from "$lib/utils/date";

const VAT_RETURN_DAY = 10;

/** Karfreitag, Ostermontag, Christi Himmelfahrt and Pfingstmontag, in days from Easter Sunday. */
const EASTER_HOLIDAY_OFFSETS = [-2, 1, 39, 50];

/** Neujahr, Tag der Arbeit, Tag der Deutschen Einheit and the two Christmas days, as [month, day]. */
const FIXED_HOLIDAYS: readonly [number, number][] = [
  [1, 1],
  [5, 1],
  [10, 3],
  [12, 25],
  [12, 26],
];

/** Easter Sunday of `year` in the Gregorian calendar (anonymous Gregorian algorithm). */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const monthAndDay = h + l - 7 * m + 114;
  return new Date(year, Math.floor(monthAndDay / 31) - 1, (monthAndDay % 31) + 1);
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export function isNationwideHoliday(date: Date): boolean {
  if (FIXED_HOLIDAYS.some(([month, day]) => date.getMonth() === month - 1 && date.getDate() === day)) return true;
  const easter = easterSunday(date.getFullYear());
  return EASTER_HOLIDAY_OFFSETS.some((offset) =>
    sameDay(date, new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + offset)),
  );
}

const SUNDAY = 0;
const SATURDAY = 6;

function isWorkday(date: Date): boolean {
  return date.getDay() !== SUNDAY && date.getDay() !== SATURDAY && !isNationwideHoliday(date);
}

/** Local midnight (unix seconds) of the day the Voranmeldung for `period` is due. */
export function vatReturnDueDate(period: VatPeriod): number {
  const dayAfter = new Date(vatPeriodSpan(period).end * 1000);
  const due = new Date(dayAfter.getFullYear(), dayAfter.getMonth(), VAT_RETURN_DAY);
  while (!isWorkday(due)) due.setDate(due.getDate() + 1);
  return toUnix(due);
}
