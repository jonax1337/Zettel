/**
 * Pauschalen and the company car: amounts without a receipt and without a payment from the
 * business account. Each entry stores its amount as computed when saved, with the rates of
 * its year, so a later change of the rates does not rewrite it.
 *
 * Rates: Anleitung zur Anlage EÜR 2025 und 2026 (BMF-Schreiben vom 29.08.2025 und 01.09.2026),
 * Zeilen 20, 64 bis 67 (2025) bzw. 65 bis 68 (2026) und 68 ff. (Fahrtkosten).
 */
import type { FlatRateType } from "$lib/db/schema";
import {
  allowsPrivateUse,
  heldInYear,
  privateUseValueCent,
  privateUseVatBaseOfAssetCent,
  type PrivateUseAsset,
} from "./asset-private-use";

/** In the order the editor offers them. */
export const FLAT_RATE_TYPES: readonly FlatRateType[] = [
  "home_office_day",
  "study_annual",
  "meals_partial",
  "meals_full",
  "private_car_trips",
  "commute",
  "company_car_private_use",
  "company_car_commute",
  "asset_private_use",
];

export const FLAT_RATE_TYPE_LABELS: Record<FlatRateType, string> = {
  home_office_day: "Homeoffice-Tagespauschale",
  study_annual: "Arbeitszimmer, Jahrespauschale",
  meals_partial: "Verpflegung, mehr als 8 Stunden oder An- und Abreisetag",
  meals_full: "Verpflegung, 24 Stunden abwesend",
  private_car_trips: "Geschäftliche Fahrten mit dem Privatwagen",
  commute: "Entfernungspauschale",
  company_car_private_use: "Firmenwagen: private Nutzung (1-%-Regel)",
  company_car_commute: "Firmenwagen: Wege zur Betriebsstätte (0,03-%-Regel)",
  asset_private_use: "Anlagegut: private Nutzung (Nutzungsentnahme)",
};

/** What `quantity` counts. */
export const QUANTITY_UNITS: Record<FlatRateType, { label: string; one: string; many: string }> = {
  home_office_day: { label: "Tage im Homeoffice", one: "Tag", many: "Tage" },
  study_annual: { label: "Monate", one: "Monat", many: "Monate" },
  meals_partial: { label: "Tage", one: "Tag", many: "Tage" },
  meals_full: { label: "Tage", one: "Tag", many: "Tage" },
  private_car_trips: { label: "Gefahrene Kilometer", one: "km", many: "km" },
  commute: { label: "Arbeitstage an der Betriebsstätte", one: "Tag", many: "Tage" },
  company_car_private_use: { label: "Monate", one: "Monat", many: "Monate" },
  company_car_commute: { label: "Monate", one: "Monat", many: "Monate" },
  asset_private_use: { label: "Privater Anteil (%)", one: "%", many: "%" },
};

export type FlatRateRates = {
  homeOfficeDayCent: number;
  /** Höchstbetrag of the Tagespauschale and of the Jahrespauschale for a study, per year. */
  homeOfficeMaxCent: number;
  studyMonthCent: number;
  mealsPartialCent: number;
  mealsFullCent: number;
  privateCarKmCent: number;
  /** Entfernungspauschale per kilometre of the one-way distance, up to and from `commuteThresholdKm`. */
  commuteKmCent: number;
  commuteKmBeyondThresholdCent: number;
  commuteThresholdKm: number;
};

const RATES: Record<number, FlatRateRates> = {
  2025: {
    homeOfficeDayCent: 600,
    homeOfficeMaxCent: 126_000,
    studyMonthCent: 10_500,
    mealsPartialCent: 1_400,
    mealsFullCent: 2_800,
    privateCarKmCent: 30,
    commuteKmCent: 30,
    commuteKmBeyondThresholdCent: 38,
    commuteThresholdKm: 20,
  },
  // From 2026 the Entfernungspauschale is 0,38 € from the first kilometre.
  2026: {
    homeOfficeDayCent: 600,
    homeOfficeMaxCent: 126_000,
    studyMonthCent: 10_500,
    mealsPartialCent: 1_400,
    mealsFullCent: 2_800,
    privateCarKmCent: 30,
    commuteKmCent: 38,
    commuteKmBeyondThresholdCent: 38,
    commuteThresholdKm: 20,
  },
};

export type RatesOfYear = {
  rates: FlatRateRates;
  /** The year whose rates are used. */
  year: number;
  /** False when Zettel has no rates for the year and uses the nearest known ones. */
  exact: boolean;
};

/** The rates of `year`, otherwise those of the nearest known year (the newer on a tie). */
export function ratesFor(year: number): RatesOfYear {
  const known = Object.keys(RATES).map(Number);
  const nearest = known.reduce((best, y) => {
    const distance = Math.abs(y - year);
    const bestDistance = Math.abs(best - year);
    return distance < bestDistance || (distance === bestDistance && y > best) ? y : best;
  });
  return { rates: RATES[nearest], year: nearest, exact: nearest === year };
}

/** 1 % of the list price per month (§ 6 Abs. 1 Nr. 4 Satz 2 EStG), 0,03 % per month and kilometre. */
const PRIVATE_USE_PERCENT_PER_MONTH = 1;
const COMMUTE_BASIS_POINTS_PER_MONTH_AND_KM = 3;
const BASIS_POINTS = 10_000;
const LIST_PRICE_ROUNDING_CENT = 10_000;

/** The list price the rules apply to: the share for electric and hybrid cars, rounded down to full 100 €. */
export function listPriceBasisCent(listPriceCent: number, percent: number): number {
  return Math.floor((listPriceCent * percent) / 100 / LIST_PRICE_ROUNDING_CENT) * LIST_PRICE_ROUNDING_CENT;
}

/** Entfernungspauschale for one day at the place of business. */
export function commuteDayCent(distanceKm: number, rates: FlatRateRates): number {
  const upToThreshold = Math.min(distanceKm, rates.commuteThresholdKm);
  const beyond = Math.max(0, distanceKm - rates.commuteThresholdKm);
  return upToThreshold * rates.commuteKmCent + beyond * rates.commuteKmBeyondThresholdCent;
}

export type FlatRateInput = {
  type: FlatRateType;
  /** Local midnight, unix seconds. */
  entryDate: number;
  quantity: number;
  distanceKm: number | null;
  listPriceCent: number | null;
  listPricePercent: number | null;
  workDays: number | null;
  /** asset_private_use: the asset used privately. */
  assetId: number | null;
  /** asset_private_use: whether VAT is due on the use, because the asset had Vorsteuerabzug. */
  vatOnPrivateUse: boolean;
  description: string | null;
  notes: string | null;
};

export type FlatRateAmounts = {
  amountCent: number;
  allowanceCent: number | null;
  /** asset_private_use: Bemessungsgrundlage of the VAT on the use, 0 without VAT; null for other types. */
  vatBaseCent: number | null;
};

/** The local calendar year of a unix timestamp; it picks the rates and the Höchstbetrag. */
export function yearOf(unix: number): number {
  return new Date(unix * 1000).getFullYear();
}

/**
 * The amounts an entry stores, with the rates of its year; the private use of an asset from
 * `asset`, the asset `input.assetId` names.
 */
export function computeFlatRateAmounts(input: FlatRateInput, asset: PrivateUseAsset | null = null): FlatRateAmounts {
  const amounts = (amountCent: number, allowanceCent: number | null = null): FlatRateAmounts => ({
    amountCent,
    allowanceCent,
    vatBaseCent: null,
  });
  const year = yearOf(input.entryDate);
  const { rates } = ratesFor(year);
  const q = input.quantity;
  const basis = () => listPriceBasisCent(input.listPriceCent ?? 0, input.listPricePercent ?? 100);
  switch (input.type) {
    case "home_office_day":
      return amounts(q * rates.homeOfficeDayCent);
    case "study_annual":
      return amounts(q * rates.studyMonthCent);
    case "meals_partial":
      return amounts(q * rates.mealsPartialCent);
    case "meals_full":
      return amounts(q * rates.mealsFullCent);
    case "private_car_trips":
      return amounts(q * rates.privateCarKmCent);
    case "commute":
      return amounts(q * commuteDayCent(input.distanceKm ?? 0, rates));
    case "company_car_private_use":
      return amounts((basis() * PRIVATE_USE_PERCENT_PER_MONTH * q) / 100);
    case "company_car_commute":
      return amounts(
        (basis() * COMMUTE_BASIS_POINTS_PER_MONTH_AND_KM * q * (input.distanceKm ?? 0)) / BASIS_POINTS,
        (input.workDays ?? 0) * commuteDayCent(input.distanceKm ?? 0, rates),
      );
    case "asset_private_use":
      if (asset === null) return { amountCent: 0, allowanceCent: null, vatBaseCent: 0 };
      return {
        amountCent: privateUseValueCent(asset, year, q),
        allowanceCent: null,
        vatBaseCent: input.vatOnPrivateUse ? privateUseVatBaseOfAssetCent(asset, year, q) : 0,
      };
  }
}

const COMPANY_CAR_TYPES: ReadonlySet<FlatRateType> = new Set(["company_car_private_use", "company_car_commute"]);
const DISTANCE_TYPES: ReadonlySet<FlatRateType> = new Set(["commute", "company_car_commute"]);
const MONTH_TYPES: ReadonlySet<FlatRateType> = new Set(["study_annual", "company_car_private_use", "company_car_commute"]);
const DAY_TYPES: ReadonlySet<FlatRateType> = new Set(["home_office_day", "meals_partial", "meals_full", "commute"]);
const MONTHS_PER_YEAR = 12;
const MAX_DAYS_PER_YEAR = 366;
const MAX_PRIVATE_SHARE_PERCENT = 100;

export function usesListPrice(type: FlatRateType): boolean {
  return COMPANY_CAR_TYPES.has(type);
}

export function usesDistance(type: FlatRateType): boolean {
  return DISTANCE_TYPES.has(type);
}

export function usesWorkDays(type: FlatRateType): boolean {
  return type === "company_car_commute";
}

export function usesAsset(type: FlatRateType): boolean {
  return type === "asset_private_use";
}

/** Drops what the type does not use, so a changed type leaves no stale list price or distance behind. */
export function normalizeFlatRateInput(input: FlatRateInput): FlatRateInput {
  const listPrice = usesListPrice(input.type);
  return {
    ...input,
    distanceKm: usesDistance(input.type) ? input.distanceKm : null,
    listPriceCent: listPrice ? input.listPriceCent : null,
    listPricePercent: listPrice ? (input.listPricePercent ?? 100) : null,
    workDays: usesWorkDays(input.type) ? input.workDays : null,
    assetId: usesAsset(input.type) ? input.assetId : null,
    vatOnPrivateUse: usesAsset(input.type) && input.vatOnPrivateUse,
    description: input.description?.trim() || null,
    notes: input.notes?.trim() || null,
  };
}

export type FlatRateErrors = Partial<Record<keyof FlatRateInput, string>>;

const LIST_PRICE_PERCENTS = [100, 50, 25];

function isPositiveInteger(value: number | null): value is number {
  return value !== null && Number.isInteger(value) && value > 0;
}

/** `asset` is the asset `input.assetId` names, null when there is none. */
export function flatRateErrors(input: FlatRateInput, asset: PrivateUseAsset | null = null): FlatRateErrors {
  const t = normalizeFlatRateInput(input);
  const errors: FlatRateErrors = {};
  if (!FLAT_RATE_TYPES.includes(t.type)) errors.type = "Bitte eine Art wählen.";
  if (!Number.isFinite(t.entryDate) || t.entryDate <= 0) errors.entryDate = "Bitte ein Datum wählen.";
  if (!isPositiveInteger(t.quantity)) {
    errors.quantity = "Bitte eine ganze Zahl über 0 angeben.";
  } else if (usesAsset(t.type) && t.quantity > MAX_PRIVATE_SHARE_PERCENT) {
    errors.quantity = "Höchstens 100 %.";
  } else if (MONTH_TYPES.has(t.type) && t.quantity > MONTHS_PER_YEAR) {
    errors.quantity = "Höchstens 12 Monate je Eintrag.";
  } else if (DAY_TYPES.has(t.type) && t.quantity > MAX_DAYS_PER_YEAR) {
    errors.quantity = "Höchstens 366 Tage je Eintrag.";
  }
  if (usesDistance(t.type) && !isPositiveInteger(t.distanceKm)) {
    errors.distanceKm = "Bitte die einfache Entfernung in vollen Kilometern angeben.";
  }
  if (usesListPrice(t.type)) {
    if (!isPositiveInteger(t.listPriceCent)) errors.listPriceCent = "Bitte den Bruttolistenpreis angeben.";
    if (!LIST_PRICE_PERCENTS.includes(t.listPricePercent ?? 0)) errors.listPricePercent = "Bitte einen Anteil wählen.";
  }
  if (usesWorkDays(t.type) && !isPositiveInteger(t.workDays)) {
    errors.workDays = "Bitte die Arbeitstage an der Betriebsstätte angeben.";
  } else if (usesWorkDays(t.type) && (t.workDays ?? 0) > MAX_DAYS_PER_YEAR) {
    errors.workDays = "Höchstens 366 Tage je Eintrag.";
  }
  if (usesAsset(t.type)) {
    const assetError = privateUseAssetError(t, asset);
    if (assetError) errors.assetId = assetError;
  }
  const amounts = Object.keys(errors).length === 0 ? computeFlatRateAmounts(t, asset) : null;
  if (amounts && amounts.amountCent <= 0 && !(amounts.vatBaseCent ?? 0)) {
    if (usesAsset(t.type)) {
      errors.assetId = `Das Anlagegut hat ${yearOf(t.entryDate)} weder AfA noch Umsatzsteuer auf die Nutzung, der Eintrag hätte keinen Wert.`;
    } else {
      errors.listPriceCent = "Der Listenpreis ergibt nach Abrundung auf volle 100 € keinen Betrag.";
    }
  }
  return errors;
}

function privateUseAssetError(input: FlatRateInput, asset: PrivateUseAsset | null): string | null {
  if (input.assetId === null || asset === null) return "Bitte ein Anlagegut wählen.";
  if (!allowsPrivateUse(asset)) {
    return "Nur für Büroausstattung und sonstige bewegliche Anlagegüter; für den Firmenwagen gilt die 1-%-Regel.";
  }
  if (input.entryDate > 0 && !heldInYear(asset, yearOf(input.entryDate))) {
    return `Das Anlagegut gehört ${yearOf(input.entryDate)} nicht zum Betrieb.`;
  }
  return null;
}

/** Reference shown in lists and used as DATEV Belegfeld 1. */
export function flatRateReference(id: number): string {
  return `PA-${String(id).padStart(4, "0")}`;
}
