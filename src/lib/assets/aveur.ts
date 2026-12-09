/**
 * Anlage AVEÜR and the asset lines of the Anlage EÜR for one year.
 *
 * Kennzahlen and line numbers are the same in the forms 2025 and 2026 (checked by text
 * position in the BMF-Schreiben vom 29.08.2025 und 01.09.2026). The Sammelposten slots are
 * relative to the form year: the first block is the year's own pool, the last the one from
 * four years before.
 */
import { EUER_KZ } from "$lib/reports/euer-form";
import { assetYear, type AssetYear } from "./depreciation";
import {
  ASSET_GROUP_LABELS,
  ASSET_GROUPS,
  isMovable,
  localDateOf,
  netCostCent,
  POOL_MIN_NET_EXCLUSIVE_CENT,
  type AssetGroup,
  type AssetInput,
  type AssetMethod,
} from "./rules";

export type ReportAsset = AssetInput & {
  id: number;
  /** Status on the day of disposal: a Kleinunternehmer charges no VAT on the sale. */
  disposalIsKleinunternehmer: boolean;
};

type GroupKz = {
  cost: string;
  start: string;
  addition: string;
  special?: string;
  afa?: string;
  disposal: string;
  end: string;
};

const GROUP_KZ: Record<AssetGroup, GroupKz> = {
  land: { cost: "100", start: "101", addition: "102", disposal: "105", end: "106" },
  building: { cost: "110", start: "111", addition: "112", afa: "114", disposal: "115", end: "116" },
  office_land: { cost: "200", start: "201", addition: "202", disposal: "205", end: "206" },
  office_building: { cost: "210", start: "211", addition: "212", afa: "214", disposal: "215", end: "216" },
  intangible: { cost: "320", start: "321", addition: "322", afa: "324", disposal: "325", end: "326" },
  vehicle: { cost: "400", start: "401", addition: "402", special: "403", afa: "404", disposal: "405", end: "406" },
  office: { cost: "410", start: "411", addition: "412", special: "413", afa: "414", disposal: "415", end: "416" },
  other: { cost: "420", start: "421", addition: "422", special: "423", afa: "424", disposal: "425", end: "426" },
};

/** Line numbers of the Anlage AVEÜR, unchanged from 2025 to 2026. */
export const AVEUR_LINES: Record<string, string> = {
  "100": "4", "101": "5", "102": "6", "105": "7", "106": "8",
  "110": "9", "111": "10", "112": "11", "114": "13", "115": "14", "116": "15",
  "190": "22",
  "200": "23", "201": "24", "202": "25", "205": "26", "206": "27",
  "210": "28", "211": "29", "212": "30", "214": "31", "215": "32", "216": "33",
  "320": "34", "321": "35", "322": "36", "324": "37", "325": "38", "326": "39",
  "400": "40", "401": "41", "402": "42", "403": "43", "404": "44", "405": "45", "406": "46", "407": "47",
  "410": "48", "411": "49", "412": "50", "413": "51", "414": "52", "415": "53", "416": "54",
  "420": "55", "421": "56", "422": "57", "423": "58", "424": "59", "425": "60", "426": "61",
  "480": "62", "490": "63",
  "432": "64", "434": "65", "436": "66",
  "440": "67", "441": "68", "444": "69", "446": "70",
  "450": "71", "451": "72", "454": "73", "456": "74",
  "460": "75", "461": "76", "464": "77", "466": "78",
  "470": "79", "471": "80", "474": "81",
  "499": "82",
};

const ROW_LABELS: Record<keyof GroupKz, string> = {
  cost: "Summe Anschaffungs-/Herstellungskosten/Einlagewerte",
  start: "Summe Buchwerte zu Beginn des Gewinnermittlungszeitraums",
  addition: "Summe Zugänge",
  special: "Summe Sonderabschreibungen nach § 7g Abs. 5 und 6 EStG",
  afa: "Summe AfA",
  disposal: "Summe Abgänge",
  end: "Summe Buchwerte am Ende des Gewinnermittlungszeitraums",
};

const ROW_ORDER: (keyof GroupKz)[] = ["cost", "start", "addition", "special", "afa", "disposal", "end"];

/** `text` holds the answer of a yes/no field such as Kz 407; it has no amount. */
export type AveurRow = { kz: string; line: string; label: string; amountCent: number | null; text?: string };
export type AveurSection = { title: string; rows: AveurRow[] };

type Held = { asset: ReportAsset; year: AssetYear };

function rowOf(kz: string, label: string, cents: number): AveurRow {
  return { kz, line: AVEUR_LINES[kz], label, amountCent: cents === 0 ? null : cents };
}

/** The book value at the end stays filled at 0: ELSTER wants it whenever its block has an amount. */
function endRowOf(kz: string, label: string, cents: number): AveurRow {
  return { kz, line: AVEUR_LINES[kz], label, amountCent: cents };
}

function sumOf(held: Held[], pick: (y: AssetYear) => number): number {
  return held.reduce((total, h) => total + pick(h.year), 0);
}

const AVEUR_FIELD: Record<keyof GroupKz, (y: AssetYear) => number> = {
  cost: (y) => y.costCent,
  start: (y) => y.startBookCent,
  addition: (y) => y.additionCent,
  special: (y) => y.specialCent,
  afa: (y) => y.afaCent,
  disposal: (y) => y.disposalCent,
  end: (y) => y.endBookCent,
};

/** GWG are not listed in the AVEÜR, the Sammelposten has its own blocks. */
function listedInGroups(asset: ReportAsset): boolean {
  return asset.method !== "gwg" && asset.method !== "pool";
}

function heldIn(assets: ReportAsset[], year: number): Held[] {
  return assets.flatMap((asset) => {
    const y = assetYear(asset, year);
    return y ? [{ asset, year: y }] : [];
  });
}

function groupSection(group: AssetGroup, held: Held[]): AveurSection {
  const kz = GROUP_KZ[group];
  const rows = ROW_ORDER.flatMap((field) => {
    const code = kz[field];
    if (!code) return [];
    const toRow = field === "end" ? endRowOf : rowOf;
    return [toRow(code, ROW_LABELS[field], sumOf(held, AVEUR_FIELD[field]))];
  });
  if (group === "vehicle") {
    const plugIn = held.some((h) => h.asset.drive === "electric" || h.asset.drive === "hybrid");
    rows.push({
      kz: "407",
      line: AVEUR_LINES["407"],
      label: "Es ist mindestens ein Elektro- oder extern aufladbares Hybridelektrofahrzeug vorhanden",
      amountCent: null,
      text: plugIn ? "1 = Ja" : "2 = Nein",
    });
  }
  return { title: ASSET_GROUP_LABELS[group], rows };
}

type PoolSlot = { cost?: string; start?: string; formation?: string; dissolution: string; end?: string };

const POOL_SLOTS: PoolSlot[] = [
  { formation: "432", dissolution: "434", end: "436" },
  { cost: "440", start: "441", dissolution: "444", end: "446" },
  { cost: "450", start: "451", dissolution: "454", end: "456" },
  { cost: "460", start: "461", dissolution: "464", end: "466" },
  { cost: "470", start: "471", dissolution: "474" },
];

function poolSections(held: Held[], year: number): AveurSection[] {
  return POOL_SLOTS.flatMap((slot, offset) => {
    const pool = held.filter((h) => h.asset.method === "pool" && localDateOf(h.asset.acquiredOn).year === year - offset);
    if (pool.length === 0) return [];
    const rows: AveurRow[] = [];
    if (slot.formation) rows.push(rowOf(slot.formation, "Bildung", sumOf(pool, (y) => y.additionCent)));
    if (slot.cost) rows.push(rowOf(slot.cost, "Anschaffungs-/Herstellungskosten/Einlagewert", sumOf(pool, (y) => y.costCent)));
    if (slot.start) rows.push(rowOf(slot.start, "Buchwert zu Beginn des Gewinnermittlungszeitraums", sumOf(pool, (y) => y.startBookCent)));
    rows.push(rowOf(slot.dissolution, "Auflösungsbetrag", sumOf(pool, (y) => y.afaCent)));
    if (slot.end) rows.push(endRowOf(slot.end, "Buchwert am Ende des Gewinnermittlungszeitraums", sumOf(pool, (y) => y.endBookCent)));
    return [{ title: `Sammelposten aus ${year - offset}`, rows }];
  });
}

function sumSection(held: Held[]): AveurSection | null {
  const buildings = held.filter((h) => h.asset.group === "building");
  const movables = held.filter((h) => isMovable(h.asset.group) && listedInGroups(h.asset));
  const pool = held.filter((h) => h.asset.method === "pool");
  const rows = [
    ...(buildings.length ? [rowOf("190", "Summe AfA aller Grundstücke/grundstücksgleichen Rechte", sumOf(buildings, (y) => y.afaCent))] : []),
    ...(movables.length
      ? [
          rowOf("480", "Summe Sonderabschreibungen nach § 7g Abs. 5 und 6 EStG aller beweglichen Wirtschaftsgüter", sumOf(movables, (y) => y.specialCent)),
          rowOf("490", "Summe AfA aller beweglichen Wirtschaftsgüter", sumOf(movables, (y) => y.afaCent)),
        ]
      : []),
    ...(pool.length ? [rowOf("499", "Summe Auflösungsbeträge der Sammelposten", sumOf(pool, (y) => y.afaCent))] : []),
  ];
  return rows.length ? { title: "Summen", rows } : null;
}

/** The sections of the Anlage AVEÜR with an asset in `year`, in the order of the form. */
export function aveurSections(assets: ReportAsset[], year: number): AveurSection[] {
  const held = heldIn(assets, year);
  const listed = held.filter((h) => listedInGroups(h.asset));
  const sections = ASSET_GROUPS.flatMap((group) => {
    const ofGroup = listed.filter((h) => h.asset.group === group);
    return ofGroup.length ? [groupSection(group, ofGroup)] : [];
  });
  const sums = sumSection(held);
  return [...sections, ...poolSections(held, year), ...(sums ? [sums] : [])];
}

export type KzCents = { kz: string; cents: number };

const AFA_KZ: Record<AssetGroup, string | null> = {
  land: null,
  building: EUER_KZ.afaBuildings,
  office_land: null,
  office_building: EUER_KZ.studyDeductible,
  intangible: EUER_KZ.afaIntangible,
  vehicle: EUER_KZ.afaMovable,
  office: EUER_KZ.afaMovable,
  other: EUER_KZ.afaMovable,
};

function vatOf(asset: ReportAsset): number {
  if (asset.disposalIsKleinunternehmer || asset.disposalProceedsCent === null) return 0;
  return Math.round((asset.disposalProceedsCent * (asset.disposalVatRate ?? 0)) / 100);
}

/** Sale or withdrawal in `year`: proceeds and VAT, also for GWG and the Sammelposten. */
function disposalAmounts(asset: ReportAsset, year: number): KzCents[] {
  if (asset.disposedOn === null || localDateOf(asset.disposedOn).year !== year) return [];
  if (asset.disposalProceedsCent === null) return [];
  const vat = vatOf(asset);
  const parts: KzCents[] = [{ kz: EUER_KZ.assetDisposals, cents: asset.disposalProceedsCent }];
  if (vat !== 0) parts.push({ kz: EUER_KZ.incomeVat, cents: vat });
  if (asset.disposalKind === "withdrawal") parts.push({ kz: EUER_KZ.withdrawals, cents: asset.disposalProceedsCent + vat });
  return parts;
}

function scheduleAmounts(asset: ReportAsset, y: AssetYear, disposed: boolean): KzCents[] {
  if (asset.method === "gwg") return [{ kz: EUER_KZ.gwg, cents: y.afaCent }];
  if (asset.method === "pool") return [{ kz: EUER_KZ.poolDissolution, cents: y.afaCent }];
  const afaKz = AFA_KZ[asset.group];
  return [
    ...(afaKz ? [{ kz: afaKz, cents: y.afaCent }] : []),
    { kz: EUER_KZ.specialDepreciation, cents: y.specialCent },
    { kz: EUER_KZ.residualBookValues, cents: disposed ? y.disposalCent : 0 },
  ];
}

const MONTHLY_METHODS: ReadonlySet<AssetMethod> = new Set(["linear", "degressive", "building"]);

function withoutDisposal(asset: ReportAsset): ReportAsset {
  return { ...asset, disposedOn: null, disposalKind: null, disposalProceedsCent: null, disposalVatRate: null };
}

function isLastDayOfYear(unix: number): boolean {
  const { month, day } = localDateOf(unix);
  return month === 11 && day === 31;
}

/**
 * The asset's year as far as it has run by `cutoff`, and whether it left by then. AfA that runs by
 * the month counts up to the cutoff's month, so a report before the year's end does not anticipate
 * the rest; one-off write-offs (GWG, digital assets, the first electric-car year, a Sammelposten
 * fifth) count once the asset is there.
 */
function yearUntil(asset: ReportAsset, year: number, cutoff: number): { y: AssetYear | null; disposed: boolean } {
  if (asset.acquiredOn > cutoff) return { y: null, disposed: false };
  const disposed = asset.disposedOn !== null && asset.disposedOn <= cutoff;
  let counted = disposed ? asset : withoutDisposal(asset);
  if (!disposed && MONTHLY_METHODS.has(asset.method) && !isLastDayOfYear(cutoff)) {
    // A pretend disposal on the cutoff stops the monthly AfA there; its Restbuchwert is left out.
    counted = { ...counted, disposedOn: cutoff, disposalKind: "scrapped" };
  }
  return { y: assetYear(counted, year), disposed };
}

/** What the asset puts into the Anlage EÜR of `year` up to `cutoff` (inclusive); zero amounts are left out. */
export function assetEuerAmounts(asset: ReportAsset, year: number, cutoff: number): KzCents[] {
  if (asset.acquiredOn > cutoff) return [];
  const { y, disposed } = yearUntil(asset, year, cutoff);
  const parts = [
    ...(y ? scheduleAmounts(asset, y, disposed) : []),
    ...(disposed ? disposalAmounts(asset, year) : []),
    ...(asset.contributed && localDateOf(asset.acquiredOn).year === year
      ? [{ kz: EUER_KZ.deposits, cents: asset.costCent }]
      : []),
  ];
  return parts.filter((p) => p.cents !== 0);
}

/** The VAT of sales and withdrawals dated from `from` to `to` (UStVA Kz 81). */
export function disposalVatBase(assets: ReportAsset[], from: number, to: number): { baseCent: number; vatCent: number } {
  let baseCent = 0;
  let vatCent = 0;
  for (const asset of assets) {
    if (asset.disposedOn === null || asset.disposedOn < from || asset.disposedOn > to) continue;
    const vat = vatOf(asset);
    if (vat === 0) continue;
    baseCent += asset.disposalProceedsCent!;
    vatCent += vat;
  }
  return { baseCent, vatCent };
}

/** AfA of the cars up to `cutoff` and the number of cars held by then, for the Kostendeckelung. */
export function vehicleAfa(assets: ReportAsset[], year: number, cutoff: number): { afaCent: number; vehicles: number } {
  const held = assets.flatMap((a) => {
    const { y } = a.group === "vehicle" ? yearUntil(a, year, cutoff) : { y: null };
    return y ? [y] : [];
  });
  return { afaCent: held.reduce((total, y) => total + y.afaCent, 0), vehicles: held.length };
}

/** Assets of `year` that split the § 6 Abs. 2a choice, which holds for all purchases of a year. */
export function mixesPoolAndGwg(assets: ReportAsset[], year: number): boolean {
  const ofYear = assets.filter((a) => localDateOf(a.acquiredOn).year === year);
  return (
    ofYear.some((a) => a.method === "pool") &&
    ofYear.some((a) => a.method === "gwg" && netCostCent(a) > POOL_MIN_NET_EXCLUSIVE_CENT)
  );
}

