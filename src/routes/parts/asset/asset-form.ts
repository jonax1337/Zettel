import type { AssetRecord } from "$lib/db/assets";
import { assetSchedule } from "$lib/assets/depreciation";
import {
  allowsSpecialDepreciation,
  localDateOf,
  methodsFor,
  SPECIAL_DEPRECIATION_YEARS,
  type AssetGroup,
  type AssetInput,
  type AssetMethod,
  type DisposalKind,
  type VehicleDrive,
} from "$lib/assets/rules";
import { fromIsoDate, toIsoDate } from "$lib/utils/date";
import { eurStringToCents } from "$lib/utils/money";
import { lineVatCent } from "$lib/utils/totals";
import { centsToPriceText } from "../entity/format";

/** Text fields as the inputs hold them; `inputFromForm` turns them into an `AssetInput`. */
export type AssetFormState = {
  name: string;
  group: AssetGroup;
  method: AssetMethod;
  acquiredIso: string;
  contributed: boolean;
  costText: string;
  includedVatText: string;
  usefulLifeYears: string;
  /** Per cent, e.g. "3" or "2,5". */
  buildingRateText: string;
  drive: VehicleDrive;
  /** § 7g amounts for the year of purchase and the four after it. */
  specialTexts: string[];
  disposed: boolean;
  disposedIso: string;
  disposalKind: DisposalKind;
  proceedsText: string;
  disposalVatRate: string;
  expenseId: number | null;
  notes: string;
};

const DEFAULT_BUILDING_RATE = "3";

export function emptyAssetForm(todayIso: string): AssetFormState {
  return {
    name: "",
    group: "other",
    method: "linear",
    acquiredIso: todayIso,
    contributed: false,
    costText: "",
    includedVatText: "",
    usefulLifeYears: "",
    buildingRateText: DEFAULT_BUILDING_RATE,
    drive: "combustion",
    specialTexts: Array(SPECIAL_DEPRECIATION_YEARS).fill(""),
    disposed: false,
    disposedIso: todayIso,
    disposalKind: "sale",
    proceedsText: "",
    disposalVatRate: "19",
    expenseId: null,
    notes: "",
  };
}

const BASIS_POINTS_PER_PERCENT = 100;

function percentText(bp: number): string {
  return String(bp / BASIS_POINTS_PER_PERCENT).replace(".", ",");
}

export function formFromAsset(asset: AssetRecord, todayIso: string): AssetFormState {
  const first = localDateOf(asset.acquiredOn).year;
  const cents = (value: number | null) => (value === null || value === 0 ? "" : centsToPriceText(value));
  return {
    name: asset.name,
    group: asset.group,
    method: asset.method,
    acquiredIso: toIsoDate(asset.acquiredOn),
    contributed: asset.contributed,
    costText: centsToPriceText(asset.costCent),
    includedVatText: cents(asset.includedVatCent),
    usefulLifeYears: asset.usefulLifeYears === null ? "" : String(asset.usefulLifeYears),
    buildingRateText: asset.buildingRateBp === null ? DEFAULT_BUILDING_RATE : percentText(asset.buildingRateBp),
    drive: asset.drive ?? "combustion",
    specialTexts: Array.from({ length: SPECIAL_DEPRECIATION_YEARS }, (_, i) =>
      cents(asset.specialDepreciation.find((s) => s.year === first + i)?.amountCent ?? null),
    ),
    disposed: asset.disposedOn !== null,
    disposedIso: asset.disposedOn === null ? todayIso : toIsoDate(asset.disposedOn),
    disposalKind: asset.disposalKind ?? "sale",
    proceedsText: cents(asset.disposalProceedsCent),
    disposalVatRate: String(asset.disposalVatRate ?? 19),
    expenseId: asset.expenseId,
    notes: asset.notes ?? "",
  };
}

function wholeNumberOrNull(text: string): number | null {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

/** "3", "2,5" or "2.5" per cent as basis points; null for anything else. */
function basisPointsOrNull(text: string): number | null {
  const normalised = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalised)) return null;
  return Math.round(Number(normalised) * BASIS_POINTS_PER_PERCENT);
}

const centsOrZero = (text: string) => (text.trim() ? eurStringToCents(text) : 0);

export function inputFromForm(form: AssetFormState): AssetInput {
  const acquiredOn = form.acquiredIso ? fromIsoDate(form.acquiredIso) : 0;
  const first = acquiredOn > 0 ? localDateOf(acquiredOn).year : 0;
  const method = methodsFor(form.group).includes(form.method) ? form.method : methodsFor(form.group)[0];
  return {
    name: form.name,
    group: form.group,
    method,
    acquiredOn,
    contributed: form.contributed,
    costCent: centsOrZero(form.costText),
    includedVatCent: centsOrZero(form.includedVatText),
    usefulLifeYears: wholeNumberOrNull(form.usefulLifeYears),
    buildingRateBp: method === "building" ? basisPointsOrNull(form.buildingRateText) : null,
    drive: form.group === "vehicle" ? form.drive : null,
    specialDepreciation: form.specialTexts
      .map((text, i) => ({ year: first + i, amountCent: centsOrZero(text) }))
      .filter((s) => s.amountCent !== 0),
    expenseId: form.expenseId,
    disposedOn: form.disposed && form.disposedIso ? fromIsoDate(form.disposedIso) : null,
    disposalKind: form.disposed ? form.disposalKind : null,
    disposalProceedsCent: form.disposed && form.proceedsText.trim() ? eurStringToCents(form.proceedsText) : null,
    disposalVatRate: form.disposed ? Number(form.disposalVatRate) : null,
    notes: form.notes,
  };
}

const PERCENT_FORMAT = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });

/** The method in a few words for the list, e.g. "Linear, 6 Jahre". */
export function methodShortLabel(asset: Pick<AssetInput, "method" | "usefulLifeYears" | "buildingRateBp">): string {
  const years = asset.usefulLifeYears === null ? "" : `, ${asset.usefulLifeYears} ${asset.usefulLifeYears === 1 ? "Jahr" : "Jahre"}`;
  switch (asset.method) {
    case "none":
      return "Keine AfA";
    case "building":
      return `Gebäude, ${PERCENT_FORMAT.format((asset.buildingRateBp ?? 0) / BASIS_POINTS_PER_PERCENT)} %`;
    case "linear":
      return `Linear${years}`;
    case "degressive":
      return `Degressiv${years}`;
    case "electric":
      return "Elektro, § 7 Abs. 2a";
    case "immediate":
      return "Sofort (digital)";
    case "gwg":
      return "GWG";
    case "pool":
      return "Sammelposten";
  }
}

const VAT_FREE_GROUPS: ReadonlySet<AssetGroup> = new Set(["land", "building", "office_land", "office_building"]);

/**
 * The VAT rate a disposal starts with: land and buildings are sold without (§ 4 Nr. 9a UStG), a
 * withdrawal is taxed only when the purchase allowed input VAT deduction (§ 3 Abs. 1b Satz 2 UStG).
 */
export function defaultDisposalVatRate(
  asset: Pick<AssetFormState, "group" | "disposalKind" | "includedVatText" | "contributed">,
): string {
  if (VAT_FREE_GROUPS.has(asset.group)) return "0";
  const noInputVat = asset.contributed || centsOrZero(asset.includedVatText) > 0;
  return asset.disposalKind === "withdrawal" && noInputVat ? "0" : "19";
}

/** Whether the editor shows the § 7g fields. */
export function showsSpecialDepreciation(form: Pick<AssetFormState, "group" | "method">): boolean {
  return allowsSpecialDepreciation(form.group, form.method);
}

export type ScheduleRow = { year: number; afaCent: number; specialCent: number; disposalCent: number; endBookCent: number };

const MAX_SCHEDULE_ROWS = 60;

/**
 * The asset's years until it is written off or gone, for the editor's table. Land never is, so
 * its table ends with `currentYear`.
 */
export function scheduleRows(input: AssetInput, currentYear: number): ScheduleRow[] {
  const first = localDateOf(input.acquiredOn).year;
  const last = input.method === "none" ? Math.max(first, currentYear) : first + MAX_SCHEDULE_ROWS;
  const rows: ScheduleRow[] = [];
  for (const [year, y] of assetSchedule(input, last)) {
    rows.push({ year, afaCent: y.afaCent, specialCent: y.specialCent, disposalCent: y.disposalCent, endBookCent: y.endBookCent });
    if (y.endBookCent === 0) break;
  }
  return rows;
}

export type AssetPurchase = { description: string; lineTotal: number; vatRate: number };

/**
 * The form for a position of a supplier invoice. Without input VAT deduction the VAT belongs to
 * the cost (§ 9b EStG); the GWG limits are tested without it.
 */
export function formFromPurchase(
  base: AssetFormState,
  purchase: AssetPurchase,
  expense: { id: number; issueDate: number; isReverseCharge: boolean; isKleinunternehmer: boolean },
): AssetFormState {
  const vat = expense.isKleinunternehmer && !expense.isReverseCharge ? lineVatCent(purchase.lineTotal, purchase.vatRate) : 0;
  return {
    ...base,
    name: purchase.description,
    acquiredIso: toIsoDate(expense.issueDate),
    costText: centsToPriceText(purchase.lineTotal + vat),
    includedVatText: vat === 0 ? "" : centsToPriceText(vat),
    expenseId: expense.id,
  };
}
