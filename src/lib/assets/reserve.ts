/**
 * The Anlageverzeichnis in the tax reserve: like the Anlage EÜR, but up to a cutoff day. AfA
 * that runs by the month counts up to the cutoff's month, so the reserve does not anticipate
 * the rest of the year; one-off write-offs (GWG, digital assets, the first electric-car year,
 * a Sammelposten fifth) count once the asset is there.
 */
import type { RestrictedPosition } from "$lib/reports/euer-deduction";
import { lineVatCent } from "$lib/utils/totals";
import { assetYear, type AssetYear } from "./depreciation";
import { localDateOf, type AssetMethod } from "./rules";
import type { ReportAsset } from "./aveur";

const MONTHLY: ReadonlySet<AssetMethod> = new Set(["linear", "degressive", "building"]);

function withoutDisposal(asset: ReportAsset): ReportAsset {
  return { ...asset, disposedOn: null, disposalKind: null, disposalProceedsCent: null, disposalVatRate: null };
}

function isLastDayOfYear(unix: number): boolean {
  const { month, day } = localDateOf(unix);
  return month === 11 && day === 31;
}

/** The asset's year as far as it has run by `cutoff`, and whether it left by then. */
function yearUntil(asset: ReportAsset, year: number, cutoff: number): { y: AssetYear | null; disposed: boolean } {
  if (asset.acquiredOn > cutoff) return { y: null, disposed: false };
  const disposed = asset.disposedOn !== null && asset.disposedOn <= cutoff;
  let counted = disposed ? asset : withoutDisposal(asset);
  if (!disposed && MONTHLY.has(asset.method) && !isLastDayOfYear(cutoff)) {
    // A pretend disposal on the cutoff stops the monthly AfA there; its Restbuchwert is ignored.
    counted = { ...counted, disposedOn: cutoff, disposalKind: "scrapped" };
  }
  return { y: assetYear(counted, year), disposed };
}

/** AfA of the cars up to `cutoff` and how many there are, for the Kostendeckelung. */
export function vehicleAfaUntil(assets: ReportAsset[], year: number, cutoff: number): { afaCent: number; vehicles: number } {
  const held = assets.filter((a) => a.group === "vehicle").map((a) => yearUntil(a, year, cutoff).y).filter((y) => y !== null);
  return { afaCent: held.reduce((total, y) => total + y.afaCent, 0), vehicles: held.length };
}

/** Profit effect (negative lowers the profit) and output VAT of the assets in `year` up to `cutoff`. */
export function assetReserveEffect(assets: ReportAsset[], year: number, cutoff: number): { profitCent: number; vatCent: number } {
  let profitCent = 0;
  let vatCent = 0;
  for (const asset of assets) {
    const { y, disposed } = yearUntil(asset, year, cutoff);
    if (y) profitCent -= y.afaCent + y.specialCent + (disposed ? y.disposalCent : 0);
    if (disposed && localDateOf(asset.disposedOn!).year === year && asset.disposalProceedsCent !== null) {
      profitCent += asset.disposalProceedsCent;
      if (!asset.disposalIsKleinunternehmer) vatCent += Math.round((asset.disposalProceedsCent * (asset.disposalVatRate ?? 0)) / 100);
    }
  }
  return { profitCent, vatCent };
}

/**
 * What to take back out of the reserve's expense sums for positions in the asset category: they
 * are no expense, the AfA replaces them. The input VAT stays deductible.
 */
export function fixedAssetPurchaseCorrection(positions: RestrictedPosition[]): {
  netCent: number;
  netWithKleinunternehmerGrossCent: number;
} {
  let netCent = 0;
  let netWithKleinunternehmerGrossCent = 0;
  for (const p of positions) {
    netCent += p.lineTotal;
    const grossForKu = p.isKleinunternehmer && !p.isReverseCharge;
    netWithKleinunternehmerGrossCent += grossForKu ? p.lineTotal + lineVatCent(p.lineTotal, p.vatRate) : p.lineTotal;
  }
  return { netCent, netWithKleinunternehmerGrossCent };
}
