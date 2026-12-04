import { assetYear } from "$lib/assets/depreciation";
import type { FlatRate, FlatRateType } from "$lib/db/schema";
import type { PrivateUseAsset } from "$lib/flat-rates/asset-private-use";
import {
  commuteDayCent,
  computeFlatRateAmounts,
  listPriceBasisCent,
  QUANTITY_UNITS,
  ratesFor,
  usesDistance,
  usesListPrice,
  usesWorkDays,
  yearOf,
  type FlatRateInput,
  type FlatRateRates,
} from "$lib/flat-rates/rules";
import { fromIsoDate, toIsoDate } from "$lib/utils/date";
import { centsToEur, eurStringToCents } from "$lib/utils/money";
import { centsToPriceText, pluralize } from "../entity/format";

/** Text fields as the inputs hold them; `inputFromForm` turns them into a `FlatRateInput`. */
export type FlatRateFormState = {
  type: FlatRateType;
  entryIso: string;
  quantity: string;
  distanceKm: string;
  listPriceText: string;
  listPricePercent: string;
  workDays: string;
  /** The asset id as the select holds it; "" for none. */
  assetId: string;
  vatOnPrivateUse: boolean;
  description: string;
  notes: string;
};

export function emptyFlatRateForm(todayIso: string): FlatRateFormState {
  return {
    type: "home_office_day",
    entryIso: todayIso,
    quantity: "",
    distanceKm: "",
    listPriceText: "",
    listPricePercent: "100",
    workDays: "",
    assetId: "",
    vatOnPrivateUse: true,
    description: "",
    notes: "",
  };
}

export function formFromFlatRate(entry: FlatRate): FlatRateFormState {
  const text = (value: number | null) => (value === null ? "" : String(value));
  return {
    type: entry.type,
    entryIso: toIsoDate(entry.entryDate),
    quantity: String(entry.quantity),
    distanceKm: text(entry.distanceKm),
    listPriceText: entry.listPriceCent === null ? "" : centsToPriceText(entry.listPriceCent),
    listPricePercent: text(entry.listPricePercent ?? 100),
    workDays: text(entry.workDays),
    assetId: text(entry.assetId),
    vatOnPrivateUse: (entry.vatBaseCent ?? 0) > 0,
    description: entry.description ?? "",
    notes: entry.notes ?? "",
  };
}

/** A whole number as typed; "1,5" or "abc" become null, which the validation reports at the field. */
function wholeNumberOrNull(text: string): number | null {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

export function inputFromForm(form: FlatRateFormState): FlatRateInput {
  return {
    type: form.type,
    entryDate: form.entryIso ? fromIsoDate(form.entryIso) : 0,
    quantity: wholeNumberOrNull(form.quantity) ?? 0,
    distanceKm: wholeNumberOrNull(form.distanceKm),
    listPriceCent: form.listPriceText.trim() ? eurStringToCents(form.listPriceText) : null,
    listPricePercent: wholeNumberOrNull(form.listPricePercent),
    workDays: wholeNumberOrNull(form.workDays),
    assetId: wholeNumberOrNull(form.assetId),
    vatOnPrivateUse: form.vatOnPrivateUse,
    description: form.description,
    notes: form.notes,
  };
}

/** "0,38 € je km" or, while the first kilometres cost less, both rates. */
export function commuteRateText(rates: FlatRateRates): string {
  if (rates.commuteKmCent === rates.commuteKmBeyondThresholdCent) return `${centsToEur(rates.commuteKmCent)} je km`;
  return `${centsToEur(rates.commuteKmCent)} je km für die ersten ${rates.commuteThresholdKm} km, ${centsToEur(rates.commuteKmBeyondThresholdCent)} ab dem ${rates.commuteThresholdKm + 1}.`;
}

function countOf(type: FlatRateType, n: number): string {
  const unit = QUANTITY_UNITS[type];
  return `${n} ${pluralize(n, unit.one, unit.many)}`;
}

/**
 * How the amount comes about, e.g. "12 Tage × 6,00 €"; null while the input is incomplete. The
 * private use of an asset needs the asset.
 */
export function describeAmount(input: FlatRateInput, asset: PrivateUseAsset | null = null): string | null {
  if (input.entryDate <= 0 || input.quantity <= 0) return null;
  if (usesDistance(input.type) && !input.distanceKm) return null;
  if (usesListPrice(input.type) && !input.listPriceCent) return null;
  if (usesWorkDays(input.type) && !input.workDays) return null;
  const { rates } = ratesFor(yearOf(input.entryDate));
  const n = countOf(input.type, input.quantity);
  const basis = () => centsToEur(listPriceBasisCent(input.listPriceCent ?? 0, input.listPricePercent ?? 100));
  switch (input.type) {
    case "home_office_day":
      return `${n} × ${centsToEur(rates.homeOfficeDayCent)}`;
    case "study_annual":
      return `${n} × ${centsToEur(rates.studyMonthCent)}`;
    case "meals_partial":
      return `${n} × ${centsToEur(rates.mealsPartialCent)}`;
    case "meals_full":
      return `${n} × ${centsToEur(rates.mealsFullCent)}`;
    case "private_car_trips":
      return `${n} × ${centsToEur(rates.privateCarKmCent)}`;
    case "commute":
      return `${n} × ${centsToEur(commuteDayCent(input.distanceKm ?? 0, rates))} (${input.distanceKm} km)`;
    case "company_car_private_use":
      return `1 % von ${basis()} × ${n}`;
    case "company_car_commute": {
      const { allowanceCent } = computeFlatRateAmounts(input);
      return `0,03 % von ${basis()} × ${input.distanceKm} km × ${n}, abzüglich Entfernungspauschale ${centsToEur(allowanceCent ?? 0)} (${countOf("commute", input.workDays ?? 0)})`;
    }
    case "asset_private_use": {
      if (asset === null) return null;
      const year = yearOf(input.entryDate);
      return `${input.quantity} % der AfA ${year} von ${centsToEur(assetYear(asset, year)?.afaCent ?? 0)}`;
    }
  }
}
