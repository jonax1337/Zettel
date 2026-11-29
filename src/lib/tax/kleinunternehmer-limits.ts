/**
 * Umsatzgrenzen der Kleinunternehmerregelung (§ 19 Abs. 1 UStG, seit 2025):
 * Gesamtumsatz im Vorjahr höchstens 25.000 €, im laufenden Jahr höchstens
 * 100.000 €. „Nicht überschritten“ heißt: genau auf der Grenze gilt noch.
 */
export const PRIOR_YEAR_LIMIT_CENT = 2_500_000;
export const CURRENT_YEAR_LIMIT_CENT = 10_000_000;
export const PRIOR_YEAR_LIMIT_LABEL = "25.000 €";
export const CURRENT_YEAR_LIMIT_LABEL = "100.000 €";

/** Share of a limit from which the overview warns ahead of it. */
const NEAR_SHARE = 0.8;

export type LimitState = "below" | "near" | "exceeded";

/** Gesamtumsatz (§ 19 Abs. 2 UStG) of the running and the previous calendar year, in EUR cents. */
export type KleinunternehmerTurnover = {
  year: number;
  currentYearCent: number;
  priorYearCent: number;
};

export function limitState(turnoverCent: number, limitCent: number): LimitState {
  if (turnoverCent > limitCent) return "exceeded";
  return turnoverCent >= limitCent * NEAR_SHARE ? "near" : "below";
}

/** Whole percent of the limit reached, rounded down so that 100 % only shows once it is reached. */
export function percentOfLimit(turnoverCent: number, limitCent: number): number {
  return Math.floor((turnoverCent / limitCent) * 100);
}
