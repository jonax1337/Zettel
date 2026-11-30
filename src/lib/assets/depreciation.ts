/**
 * The depreciation schedule of one asset, year by year. All amounts are cents; cumulative
 * formulas keep the rounding from drifting, so the years add up exactly to the cost.
 *
 * Months: the year of purchase counts from the month of purchase (§ 7 Abs. 1 Satz 4 EStG),
 * the year of disposal up to and including the month of disposal (R 7.4 Abs. 8 EStR).
 */
import {
  degressiveRateBp,
  ELECTRIC_SCHEDULE_PERCENT,
  localDateOf,
  POOL_YEARS,
  SPECIAL_DEPRECIATION_YEARS,
  type AssetInput,
} from "./rules";

export type ScheduleAsset = Pick<
  AssetInput,
  | "method"
  | "acquiredOn"
  | "costCent"
  | "usefulLifeYears"
  | "buildingRateBp"
  | "specialDepreciation"
  | "disposedOn"
>;

/** One year of the asset, as the Anlage AVEÜR counts it. */
export type AssetYear = {
  /** Cost of an asset held at the start of the year; 0 in the year it is added. */
  costCent: number;
  startBookCent: number;
  additionCent: number;
  specialCent: number;
  /** AfA, the GWG write-off or the share of the Sammelposten. */
  afaCent: number;
  /** Restbuchwert leaving with a disposal (not for the Sammelposten, which keeps running). */
  disposalCent: number;
  endBookCent: number;
};

const MONTHS_PER_YEAR = 12;
const BASIS_POINTS = 10_000;
const PERCENT = 100;

type State = {
  book: number;
  /** Months depreciated so far. */
  used: number;
  /** Once set, the rest is spread linearly from `base` over `months`, counted from `usedAtStart`. */
  rest: { base: number; months: number; usedAtStart: number } | null;
};

function monthsInYear(asset: ScheduleAsset, year: number): number {
  const acquired = localDateOf(asset.acquiredOn);
  const start = year === acquired.year ? acquired.month : 0;
  const disposed = asset.disposedOn === null ? null : localDateOf(asset.disposedOn);
  const end = disposed && disposed.year === year ? disposed.month : MONTHS_PER_YEAR - 1;
  return Math.max(0, end - start + 1);
}

function cumulative(total: number, part: number, whole: number): number {
  return Math.min(total, Math.round((total * part) / whole));
}

/** The remaining value over the remaining months, from now on. */
function restAfa(state: State, months: number): number {
  const rest = state.rest!;
  if (rest.months <= 0) return state.book;
  const done = state.used - rest.usedAtStart;
  return cumulative(rest.base, done + months, rest.months) - cumulative(rest.base, done, rest.months);
}

function startRest(state: State, totalMonths: number): void {
  state.rest = { base: state.book, months: totalMonths - state.used, usedAtStart: state.used };
}

function specialOf(asset: ScheduleAsset, year: number): number {
  return asset.specialDepreciation.find((s) => s.year === year)?.amountCent ?? 0;
}

function regularAfa(asset: ScheduleAsset, state: State, year: number, months: number): number {
  const acquiredYear = localDateOf(asset.acquiredOn).year;
  const k = year - acquiredYear;
  switch (asset.method) {
    case "none":
      return 0;
    case "immediate":
    case "gwg":
      return k === 0 ? state.book : 0;
    case "pool":
      return k < POOL_YEARS ? cumulative(asset.costCent, k + 1, POOL_YEARS) - cumulative(asset.costCent, k, POOL_YEARS) : 0;
    case "building": {
      const whole = (BASIS_POINTS * MONTHS_PER_YEAR) / asset.buildingRateBp!;
      return cumulative(asset.costCent, state.used + months, whole) - cumulative(asset.costCent, state.used, whole);
    }
    case "electric": {
      const percent = ELECTRIC_SCHEDULE_PERCENT[k] ?? 0;
      const isLast = k === ELECTRIC_SCHEDULE_PERCENT.length - 1;
      const full = isLast ? state.book : Math.round((asset.costCent * percent) / PERCENT);
      const disposed = asset.disposedOn !== null && localDateOf(asset.disposedOn).year === year;
      return disposed ? Math.round((full * (localDateOf(asset.disposedOn!).month + 1)) / MONTHS_PER_YEAR) : full;
    }
    case "linear":
    case "degressive":
      return movableAfa(asset, state, year, months);
  }
}

/**
 * Linear AfA on the cost; degressive on the book value with the switch to linear once that is
 * higher (§ 7 Abs. 3). After the § 7g period the rest is spread over the remaining life (§ 7a Abs. 9).
 */
function movableAfa(asset: ScheduleAsset, state: State, year: number, months: number): number {
  const totalMonths = asset.usefulLifeYears! * MONTHS_PER_YEAR;
  const acquiredYear = localDateOf(asset.acquiredOn).year;
  const hasSpecial = asset.specialDepreciation.some((s) => s.amountCent > 0);
  if (!state.rest && hasSpecial && year >= acquiredYear + SPECIAL_DEPRECIATION_YEARS) startRest(state, totalMonths);
  if (state.rest) return restAfa(state, months);
  if (asset.method === "linear") {
    return cumulative(asset.costCent, state.used + months, totalMonths) - cumulative(asset.costCent, state.used, totalMonths);
  }
  const rateBp = degressiveRateBp(asset.acquiredOn, asset.usefulLifeYears!) ?? 0;
  const degressive = Math.round((state.book * rateBp * months) / (BASIS_POINTS * MONTHS_PER_YEAR));
  const remaining = totalMonths - state.used;
  const linear = remaining <= 0 ? state.book : Math.round((state.book * months) / remaining);
  if (linear < degressive) return degressive;
  startRest(state, totalMonths);
  return restAfa(state, months);
}

/** The asset's years from the year of purchase up to and including `lastYear`. */
export function assetSchedule(asset: ScheduleAsset, lastYear: number): Map<number, AssetYear> {
  const years = new Map<number, AssetYear>();
  const acquiredYear = localDateOf(asset.acquiredOn).year;
  const disposedYear = asset.disposedOn === null ? null : localDateOf(asset.disposedOn).year;
  const state: State = { book: asset.costCent, used: 0, rest: null };
  for (let year = acquiredYear; year <= lastYear; year++) {
    const isPool = asset.method === "pool";
    const gone = disposedYear !== null && year > disposedYear;
    if (gone && !(isPool && year < acquiredYear + POOL_YEARS)) break;
    const startBook = year === acquiredYear ? 0 : state.book;
    const months = isPool || gone ? MONTHS_PER_YEAR : monthsInYear(asset, year);
    const afa = Math.min(state.book, Math.max(0, regularAfa(asset, state, year, months)));
    const special = Math.min(state.book - afa, specialOf(asset, year));
    state.book -= afa + special;
    state.used += months;
    const disposal = !isPool && disposedYear === year ? state.book : 0;
    state.book -= disposal;
    years.set(year, {
      costCent: year === acquiredYear ? 0 : asset.costCent,
      startBookCent: startBook,
      additionCent: year === acquiredYear ? asset.costCent : 0,
      specialCent: special,
      afaCent: afa,
      disposalCent: disposal,
      endBookCent: state.book,
    });
  }
  return years;
}

export function assetYear(asset: ScheduleAsset, year: number): AssetYear | null {
  return assetSchedule(asset, year).get(year) ?? null;
}

/** Book value at the end of `year`, 0 once disposed. */
export function bookValueAt(asset: ScheduleAsset, year: number): number {
  const schedule = assetSchedule(asset, year);
  const last = [...schedule.values()].at(-1);
  return last?.endBookCent ?? 0;
}
