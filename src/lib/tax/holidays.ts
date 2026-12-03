/**
 * Public holidays as § 108 Abs. 3 AO needs them: a deadline that ends on a Saturday, Sunday or holiday
 * ends on the next working day, and a holiday counts when it is one at the seat of the Finanzamt, so
 * what matters is the Land of the Finanzamt (the Bundesland in the tax settings). Without a known Land
 * only the nationwide holidays count.
 *
 * Statutory lists read on 2026-12-03 (official host unless noted):
 * - BW: § 1 FTG, Gewerbeaufsicht Baden-Württemberg (Fassung 8.5.1995): Erscheinungsfest, Fronleichnam,
 *   Allerheiligen. Reformationsfest and Buß- und Bettag are only kirchliche Feiertage (§ 2).
 * - BY: Art. 1 Abs. 1 Nr. 1 BayFTG (gesetze-bayern.de): Heilige Drei Könige, Fronleichnam, Allerheiligen.
 *   Mariä Himmelfahrt (Nr. 2) holds only in Gemeinden mit überwiegend katholischer Bevölkerung and the
 *   8 August only in Augsburg, so neither counts as a holiday of the Land.
 * - BE: § 1 FeiertagsG (berlin.de, Senatsverwaltung für Inneres): Frauentag (8. März), since 2019
 *   (Gesetz vom 30.1.2019, GVBl. S. 22, per LTO and others; the statute text itself was not readable).
 * - BB: § 2 Abs. 1 Nr. 10 SFTG (reprint at datumsrechner.de, Fassung 2003): Reformationsfest.
 * - HB: Reformationstag since 2018, passed by the Bürgerschaft on 20.6.2018 (Drucksache 19/939; reports
 *   at religion-weltanschauung-recht.net, domradio.de). The Bremen text on transparenz.bremen.de that
 *   was readable predates the change. Not verified against the statute.
 * - HH: Reformationstag since 2018 (Gesetz vom 12.3.2018, HmbGVBl. S. 63, per weka.de; hamburg.de lists
 *   it as a Feiertag).
 * - HE: § 1 Abs. 1 Nr. 7 HFeiertagsG (reprint at kirchenrecht-ekhn.de): Fronleichnam.
 * - MV: § 2 Abs. 1 Nr. 2 and 9 FTG M-V (reprint at recht.ra-micro.de): Frauentag since 2023 (passed in
 *   June 2022, per SPD-Fraktion MV and others), Reformationstag.
 * - NI: § 2 Abs. 1 h) NFeiertagsG (mi.niedersachsen.de): Reformationstag since 2018. Heilige Drei Könige,
 *   Fronleichnam, Allerheiligen and Buß- und Bettag are only kirchliche Feiertage (§ 7).
 * - NW: § 2 Abs. 1 Nr. 7 and 9 FeiertagsG NW (recht.nrw.de): Fronleichnam, Allerheiligen.
 * - RP: Fronleichnam and Allerheiligen (mdi.rlp.de, listing the statutory holidays 2026 and 2027).
 * - SL: § 2 Abs. 1 Nr. 7, 8 and 10 (reprint at datumsrechner.de, Fassung 2006): Fronleichnam, Mariä
 *   Himmelfahrt, Allerheiligen.
 * - SN: § 1 Abs. 1 SächsSFG (recht.sachsen.de): Reformationsfest, Buß- und Bettag; Fronleichnam only in
 *   the regions the Innenministerium names by Rechtsverordnung, so it does not count.
 * - ST: § 2 Nr. 2 and 9 FeiertG LSA (kirchenrecht-ekm.de, Fassung 2026): Heilige Drei Könige,
 *   Reformationstag.
 * - SH: § 2 Abs. 1 Nr. 8 SFTG (reprint at recht.ra-micro.de): Reformationstag since 2018.
 * - TH: § 2 Abs. 1 ThürFGtG (landesrecht.thueringen.de): Weltkindertag (20. September) since 2019,
 *   Reformationstag; Fronleichnam only in Gemeinden named by Rechtsverordnung (Abs. 2), so it does not count.
 * The 8 May 2025 of Berlin was a one-off; no deadline of Zettel falls on an 8th, so it is left out.
 */

/** Karfreitag, Ostermontag, Christi Himmelfahrt and Pfingstmontag, in days from Easter Sunday. */
const EASTER_HOLIDAY_OFFSETS = [-2, 1, 39, 50];
const CORPUS_CHRISTI_OFFSET = 60;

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

function daysAfterEaster(year: number, days: number): Date {
  const easter = easterSunday(year);
  return new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() + days);
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

const WEDNESDAY = 3;
const DAYS_PER_WEEK = 7;

/** Buß- und Bettag: the Wednesday before 23 November, so between the 16th and the 22nd. */
function bussUndBettag(year: number): Date {
  const lastDay = new Date(year, 10, 22);
  return new Date(year, 10, 22 - ((lastDay.getDay() + DAYS_PER_WEEK - WEDNESDAY) % DAYS_PER_WEEK));
}

type StateHoliday = {
  /** Codes of the Länder (see FEDERAL_STATES) where it is a statutory holiday. */
  states: readonly string[];
  /** First year it applies; every year when absent. */
  since?: number;
  on: (year: number) => Date;
};

const STATE_HOLIDAYS: readonly StateHoliday[] = [
  { states: ["BW", "BY", "ST"], on: (year) => new Date(year, 0, 6) }, // Heilige Drei Könige
  { states: ["BE"], since: 2019, on: (year) => new Date(year, 2, 8) }, // Internationaler Frauentag
  { states: ["MV"], since: 2023, on: (year) => new Date(year, 2, 8) },
  { states: ["BW", "BY", "HE", "NW", "RP", "SL"], on: (year) => daysAfterEaster(year, CORPUS_CHRISTI_OFFSET) },
  { states: ["SL"], on: (year) => new Date(year, 7, 15) }, // Mariä Himmelfahrt
  { states: ["TH"], since: 2019, on: (year) => new Date(year, 8, 20) }, // Weltkindertag
  { states: ["BB", "MV", "SN", "ST", "TH"], on: (year) => new Date(year, 9, 31) }, // Reformationstag
  { states: ["HB", "HH", "NI", "SH"], since: 2018, on: (year) => new Date(year, 9, 31) },
  { states: ["BW", "BY", "NW", "RP", "SL"], on: (year) => new Date(year, 10, 1) }, // Allerheiligen
  { states: ["SN"], on: bussUndBettag },
];

export function isNationwideHoliday(date: Date): boolean {
  if (FIXED_HOLIDAYS.some(([month, day]) => date.getMonth() === month - 1 && date.getDate() === day)) return true;
  return EASTER_HOLIDAY_OFFSETS.some((offset) => sameDay(date, daysAfterEaster(date.getFullYear(), offset)));
}

/** Whether `date` is a public holiday at a Finanzamt of `taxOfficeState`; "" or an unknown code counts the nationwide ones only. */
export function isHoliday(date: Date, taxOfficeState: string): boolean {
  if (isNationwideHoliday(date)) return true;
  const year = date.getFullYear();
  return STATE_HOLIDAYS.some(
    (holiday) =>
      holiday.states.includes(taxOfficeState) && year >= (holiday.since ?? 0) && sameDay(date, holiday.on(year)),
  );
}
