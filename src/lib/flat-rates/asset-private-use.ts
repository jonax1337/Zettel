/**
 * The private use of a movable asset (Nutzungsentnahme, Anlage EÜR Kz 108) and the VAT on it
 * (unentgeltliche Wertabgabe nach § 3 Abs. 9a Nr. 1 UStG, UStVA Kz 81, USt-Erklärung Kz 179).
 *
 * Income tax values it at the Selbstkosten (Anleitung zur Anlage EÜR, Zeile 21); Zettel takes the
 * year's AfA of the asset, the cost it knows. Running costs of an asset in mixed use are booked at
 * their business share. VAT has its own base (§ 10 Abs. 4 Satz 1 Nr. 2 UStG): only costs with
 * Vorsteuerabzug, the purchase cost from 500 € spread evenly over the § 15a period (five years for
 * movables) instead of the useful life, below 500 € in the year of purchase.
 */
import { assetYear } from "$lib/assets/depreciation";
import { localDateOf, netCostCent, type AssetInput } from "$lib/assets/rules";

export type PrivateUseAsset = Pick<
  AssetInput,
  | "group"
  | "method"
  | "acquiredOn"
  | "contributed"
  | "costCent"
  | "includedVatCent"
  | "usefulLifeYears"
  | "buildingRateBp"
  | "specialDepreciation"
  | "disposedOn"
>;

const MONTHS_PER_YEAR = 12;
/** § 15a Abs. 1 Satz 1 UStG: five years for assets other than land and buildings. */
const CORRECTION_PERIOD_MONTHS = 5 * MONTHS_PER_YEAR;
/** § 10 Abs. 4 Satz 1 Nr. 2 Satz 3 UStG. */
const SPREAD_MIN_NET_CENT = 50_000;
const PERCENT = 100;

/**
 * Office equipment and other movables. Cars have the 1-%-Regel; land, buildings and rights are no
 * movable Gegenstand in the sense of § 3 Abs. 9a Nr. 1 UStG.
 */
export function allowsPrivateUse(asset: Pick<PrivateUseAsset, "group">): boolean {
  return asset.group === "office" || asset.group === "other";
}

/** Whether the asset is in the business at some point of `year`. */
export function heldInYear(asset: Pick<PrivateUseAsset, "acquiredOn" | "disposedOn">, year: number): boolean {
  const acquired = localDateOf(asset.acquiredOn).year;
  const disposed = asset.disposedOn === null ? null : localDateOf(asset.disposedOn).year;
  return acquired <= year && (disposed === null || year <= disposed);
}

/**
 * The default for "VAT on the private use": an asset bought with deductible VAT. A contribution from
 * private property and a cost that includes VAT had no Vorsteuerabzug.
 */
export function hadInputVatDeduction(asset: Pick<PrivateUseAsset, "contributed" | "includedVatCent">): boolean {
  return !asset.contributed && asset.includedVatCent === 0;
}

/** The private share of the year's AfA: the Entnahme of the Anlage EÜR, before VAT. */
export function privateUseValueCent(asset: PrivateUseAsset, year: number, percent: number): number {
  const afa = assetYear(asset, year)?.afaCent ?? 0;
  return Math.round((afa * percent) / PERCENT);
}

/** Months of `year` in which the asset is held and within the § 15a period from its month of purchase. */
function spreadMonthsIn(asset: PrivateUseAsset, year: number): number {
  const acquired = localDateOf(asset.acquiredOn);
  const first = acquired.year * MONTHS_PER_YEAR + acquired.month;
  const disposed = asset.disposedOn === null ? null : localDateOf(asset.disposedOn);
  const last = Math.min(
    first + CORRECTION_PERIOD_MONTHS - 1,
    disposed === null ? Infinity : disposed.year * MONTHS_PER_YEAR + disposed.month,
    year * MONTHS_PER_YEAR + MONTHS_PER_YEAR - 1,
  );
  return Math.max(0, last - Math.max(first, year * MONTHS_PER_YEAR) + 1);
}

/** The Bemessungsgrundlage of the VAT on the private use in `year`, for an asset with Vorsteuerabzug. */
export function privateUseVatBaseOfAssetCent(asset: PrivateUseAsset, year: number, percent: number): number {
  const net = netCostCent(asset);
  if (net < SPREAD_MIN_NET_CENT) {
    return localDateOf(asset.acquiredOn).year === year ? Math.round((net * percent) / PERCENT) : 0;
  }
  return Math.round((net * spreadMonthsIn(asset, year) * percent) / (CORRECTION_PERIOD_MONTHS * PERCENT));
}
