/**
 * What Pauschalen and the company car do to the Anlage EÜR, the UStVA, the tax reserve and the
 * DATEV export. One place, so the four agree, the Höchstbeträge included.
 */
import type { FlatRate, FlatRateType } from "$lib/db/schema";
import { EUER_KZ } from "$lib/reports/euer-form";
import { computeFlatRateAmounts, ratesFor, yearOf } from "./rules";

export type FlatRateEntry = Pick<
  FlatRate,
  "id" | "type" | "entryDate" | "quantity" | "listPriceCent" | "listPricePercent" | "amountCent" | "allowanceCent" | "vatBaseCent"
> & {
  /** Status on the entry's date: a Kleinunternehmer owes no VAT on the private use of the car. */
  isKleinunternehmer: boolean;
};

export type CountedFlatRate = FlatRateEntry & {
  /** The part of `amountCent` within the year's Höchstbetrag; the amount itself for uncapped types. */
  countedCent: number;
};

/** § 4 Abs. 5 Satz 1 Nr. 6b and 6c EStG: at most 1.260 € a year each. */
const CAPPED_TYPES: ReadonlySet<FlatRateType> = new Set(["home_office_day", "study_annual"]);

/** Applies the Höchstbeträge in date order: the entry that crosses one counts in part, later ones not at all. */
export function capFlatRates<T extends FlatRateEntry>(entries: T[]): (T & { countedCent: number })[] {
  const used = new Map<string, number>();
  const ordered = [...entries].sort((a, b) => a.entryDate - b.entryDate || a.id - b.id);
  return ordered.map((entry) => {
    if (!CAPPED_TYPES.has(entry.type)) return { ...entry, countedCent: entry.amountCent };
    const year = yearOf(entry.entryDate);
    const key = `${year}|${entry.type}`;
    const before = used.get(key) ?? 0;
    const countedCent = Math.max(0, Math.min(entry.amountCent, ratesFor(year).rates.homeOfficeMaxCent - before));
    used.set(key, before + countedCent);
    return { ...entry, countedCent };
  });
}

/** Whether capping cut any entry. */
export function isCapped(counted: CountedFlatRate[]): boolean {
  return counted.some((entry) => entry.countedCent < entry.amountCent);
}

/** Simplification for the VAT on the private use of the car: 20 % of the value stand for costs without input VAT. */
const PRIVATE_USE_VAT_BASE_PERCENT = 80;
export const PRIVATE_USE_VAT_RATE = 19;

type PrivateUseEntry = Pick<
  FlatRateEntry,
  "type" | "entryDate" | "quantity" | "listPriceCent" | "listPricePercent" | "amountCent" | "vatBaseCent" | "isKleinunternehmer"
>;

const FULL_LIST_PRICE_PERCENT = 100;

/**
 * The 1-%-value from the full list price: for VAT the half or quarter list price of electric and
 * hybrid cars does not apply (UStAE 15.23 Abs. 5 Satz 4 Nr. 1 Buchst. a Satz 2).
 */
export function privateUseValueForVatCent(entry: PrivateUseEntry): number {
  if (entry.listPriceCent === null || (entry.listPricePercent ?? FULL_LIST_PRICE_PERCENT) === FULL_LIST_PRICE_PERCENT) {
    return entry.amountCent;
  }
  return computeFlatRateAmounts({
    type: "company_car_private_use",
    entryDate: entry.entryDate,
    quantity: entry.quantity,
    distanceKm: null,
    listPriceCent: entry.listPriceCent,
    listPricePercent: FULL_LIST_PRICE_PERCENT,
    workDays: null,
    assetId: null,
    vatOnPrivateUse: false,
    description: null,
    notes: null,
  }).amountCent;
}

/**
 * Bemessungsgrundlage of the VAT on the private use of the car or of an asset (UStVA Kz 81); the
 * asset's is saved with the entry (`asset-private-use.ts`).
 */
export function privateUseVatBaseCent(entry: PrivateUseEntry): number {
  if (entry.isKleinunternehmer) return 0;
  if (entry.type === "asset_private_use") return entry.vatBaseCent ?? 0;
  return Math.round((privateUseValueForVatCent(entry) * PRIVATE_USE_VAT_BASE_PERCENT) / 100);
}

export function privateUseVatCent(entry: PrivateUseEntry): number {
  return Math.round((privateUseVatBaseCent(entry) * PRIVATE_USE_VAT_RATE) / 100);
}

const EXPENSE_KZ: Partial<Record<FlatRateType, string>> = {
  home_office_day: EUER_KZ.homeOfficeDay,
  study_annual: EUER_KZ.studyDeductible,
  meals_partial: EUER_KZ.meals,
  meals_full: EUER_KZ.meals,
  private_car_trips: EUER_KZ.privateCarTrips,
  commute: EUER_KZ.commuteAllowance,
};

export type KzCents = { kz: string; cents: number };

/**
 * The Kennzahlen an entry fills. Costs borne privately are also Einlagen (Kz 123), the private
 * use of the car (Kz 106) or of another asset (Kz 108) with its VAT an Entnahme (Kz 122).
 */
export function euerAmountsOf(entry: CountedFlatRate): KzCents[] {
  const expenseKz = EXPENSE_KZ[entry.type];
  if (expenseKz) {
    if (entry.countedCent === 0) return [];
    return [
      { kz: expenseKz, cents: entry.countedCent },
      { kz: EUER_KZ.deposits, cents: entry.countedCent },
    ];
  }
  if (entry.type === "company_car_private_use" || entry.type === "asset_private_use") {
    const vat = privateUseVatCent(entry);
    const valueKz = entry.type === "asset_private_use" ? EUER_KZ.otherUseWithdrawals : EUER_KZ.privateCarUse;
    return [
      ...(entry.amountCent > 0 ? [{ kz: valueKz, cents: entry.amountCent }] : []),
      ...(vat > 0 ? [{ kz: EUER_KZ.incomeVat, cents: vat }] : []),
      { kz: EUER_KZ.withdrawals, cents: entry.amountCent + vat },
    ];
  }
  return [
    { kz: EUER_KZ.commuteReduction, cents: entry.amountCent },
    { kz: EUER_KZ.commuteAllowance, cents: entry.allowanceCent ?? 0 },
  ];
}
