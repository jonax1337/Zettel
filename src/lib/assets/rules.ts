/**
 * Anlagevermögen: groups, depreciation methods and their legal limits. The schedule itself is
 * in `depreciation.ts`, the Anlage AVEÜR and the EÜR lines in `aveur.ts`.
 *
 * Sources: § 6 Abs. 2 und 2a, § 7 Abs. 1, 2, 2a und 4, § 7a Abs. 9, § 7g Abs. 5 und 6 EStG,
 * § 52 Abs. 15 Satz 4 EStG (earlier windows of the degressive AfA), Anleitung zur Anlage EÜR
 * 2025 und 2026 (Zeilen 31 bis 38 bzw. 32 bis 39, Erläuterungen zur Anlage AVEÜR) and the
 * BMF-Schreiben vom 22.02.2022 (Computerhardware und Software).
 */
import type { AssetGroup, AssetMethod, DisposalKind, VehicleDrive } from "$lib/db/schema";

export type { AssetGroup, AssetMethod, DisposalKind, VehicleDrive };

/** In the order of the Anlage AVEÜR. */
export const ASSET_GROUPS: readonly AssetGroup[] = [
  "land",
  "building",
  "office_land",
  "office_building",
  "intangible",
  "vehicle",
  "office",
  "other",
];

export const ASSET_GROUP_LABELS: Record<AssetGroup, string> = {
  land: "Grund und Boden",
  building: "Gebäude",
  office_land: "Arbeitszimmer: Anteil Grund und Boden",
  office_building: "Arbeitszimmer: Gebäudeteil",
  intangible: "Immaterielle Wirtschaftsgüter (z. B. Software, Lizenzen)",
  vehicle: "Kfz",
  office: "Büroausstattung",
  other: "Andere bewegliche Wirtschaftsgüter (z. B. Computer, Maschinen)",
};

export const ASSET_METHOD_LABELS: Record<AssetMethod, string> = {
  none: "Keine AfA (nicht abnutzbar)",
  building: "Gebäude-AfA nach festem Satz (§ 7 Abs. 4 EStG)",
  linear: "Linear, monatsgenau (§ 7 Abs. 1 EStG)",
  degressive: "Degressiv, mit Wechsel zur linearen AfA (§ 7 Abs. 2 EStG)",
  electric: "Elektrofahrzeug: 75, 10, 5, 5, 3 und 2 % (§ 7 Abs. 2a EStG)",
  immediate: "Computerhardware oder Software: im Anschaffungsjahr voll",
  gwg: "Geringwertiges Wirtschaftsgut: sofort (§ 6 Abs. 2 EStG)",
  pool: "Sammelposten: fünf Jahre je ein Fünftel (§ 6 Abs. 2a EStG)",
};

export const DISPOSAL_KIND_LABELS: Record<DisposalKind, string> = {
  sale: "Verkauf",
  withdrawal: "Entnahme ins Privatvermögen",
  scrapped: "Verschrottung oder Verlust",
};

export const VEHICLE_DRIVE_LABELS: Record<VehicleDrive, string> = {
  combustion: "Verbrenner",
  hybrid: "Extern aufladbarer Hybrid",
  electric: "Reines Elektrofahrzeug",
};

const NON_DEPRECIABLE: ReadonlySet<AssetGroup> = new Set(["land", "office_land"]);
const BUILDINGS: ReadonlySet<AssetGroup> = new Set(["building", "office_building"]);
const MOVABLE: ReadonlySet<AssetGroup> = new Set(["vehicle", "office", "other"]);

export function isMovable(group: AssetGroup): boolean {
  return MOVABLE.has(group);
}

export function isBuilding(group: AssetGroup): boolean {
  return BUILDINGS.has(group);
}

/** Land and buildings: the "Grundstücke und grundstücksgleiche Rechte" of the forms. */
export function isRealEstate(group: AssetGroup): boolean {
  return NON_DEPRECIABLE.has(group) || BUILDINGS.has(group);
}

/** The methods a group can use, before the date and value limits; the first is the default. */
export function methodsFor(group: AssetGroup): AssetMethod[] {
  if (NON_DEPRECIABLE.has(group)) return ["none"];
  if (BUILDINGS.has(group)) return ["building"];
  if (group === "intangible") return ["linear", "immediate"];
  const methods: AssetMethod[] = ["linear", "degressive"];
  if (group === "vehicle") methods.push("electric");
  else methods.push("immediate");
  methods.push("gwg", "pool");
  return methods;
}

export function usesUsefulLife(method: AssetMethod): boolean {
  return method === "linear" || method === "degressive";
}

export function allowsSpecialDepreciation(group: AssetGroup, method: AssetMethod): boolean {
  return MOVABLE.has(group) && (method === "linear" || method === "degressive");
}

type LocalDate = { year: number; month: number; day: number };

export function localDateOf(unix: number): LocalDate {
  const d = new Date(unix * 1000);
  return { year: d.getFullYear(), month: d.getMonth(), day: d.getDate() };
}

/** Comparable key of a local date, e.g. 20250701. */
function dateKey(unix: number): number {
  const { year, month, day } = localDateOf(unix);
  return year * 10_000 + (month + 1) * 100 + day;
}

type DegressiveWindow = { from: number; to: number; multiple: number; maxPercent: number };

/** Anschaffung or Herstellung in these windows allows the degressive AfA (§ 7 Abs. 2, § 52 Abs. 15 Satz 4 EStG). */
const DEGRESSIVE_WINDOWS: readonly DegressiveWindow[] = [
  { from: 20200101, to: 20221231, multiple: 2.5, maxPercent: 25 },
  { from: 20240401, to: 20241231, multiple: 2, maxPercent: 20 },
  { from: 20250701, to: 20271231, multiple: 3, maxPercent: 30 },
];

function degressiveWindowOf(acquiredOn: number): DegressiveWindow | null {
  const key = dateKey(acquiredOn);
  return DEGRESSIVE_WINDOWS.find((w) => key >= w.from && key <= w.to) ?? null;
}

const BASIS_POINTS = 10_000;

/** The highest degressive rate in basis points, or null when the date is outside every window. */
export function degressiveRateBp(acquiredOn: number, usefulLifeYears: number): number | null {
  const window = degressiveWindowOf(acquiredOn);
  if (!window) return null;
  return Math.min(Math.floor((window.multiple * BASIS_POINTS) / usefulLifeYears), window.maxPercent * 100);
}

/** § 7 Abs. 2a EStG: pure electric vehicles bought after 30.06.2025 and before 01.01.2028. */
const ELECTRIC_FROM = 20250701;
const ELECTRIC_TO = 20271231;
/** Per cent of the cost in the year of purchase and the five years after it. */
export const ELECTRIC_SCHEDULE_PERCENT = [75, 10, 5, 5, 3, 2] as const;

export function electricAllowed(acquiredOn: number): boolean {
  const key = dateKey(acquiredOn);
  return key >= ELECTRIC_FROM && key <= ELECTRIC_TO;
}

/** § 7g Abs. 5: up to 40 % in the year of purchase and the four years after, 20 % before 2024. */
export const SPECIAL_DEPRECIATION_YEARS = 5;
export function specialDepreciationMaxPercent(acquiredOn: number): number {
  return localDateOf(acquiredOn).year >= 2024 ? 40 : 20;
}

/** § 6 Abs. 2 and 2a EStG; the limits apply to the cost without VAT, deductible or not (R 9b Abs. 2 EStR). */
export const GWG_MAX_NET_CENT = 80_000;
export const POOL_MIN_NET_EXCLUSIVE_CENT = 25_000;
export const POOL_MAX_NET_CENT = 100_000;
export const POOL_YEARS = 5;

/** Business buildings with a building application after 31.03.1985 and new buildings from 2023: 3 %. */
export const BUILDING_RATE_PRESETS_BP = [300, 200, 250] as const;

export type SpecialDepreciation = { year: number; amountCent: number };

export type AssetInput = {
  name: string;
  group: AssetGroup;
  method: AssetMethod;
  /** Local midnight, unix seconds: Anschaffung, Herstellung or Einlage. */
  acquiredOn: number;
  /** Einlage from private property instead of a purchase (Kz 123). */
  contributed: boolean;
  /** Anschaffungs-/Herstellungskosten or Einlagewert in cents. */
  costCent: number;
  /** VAT that is part of the cost because it was not deductible; the GWG and pool limits leave it out. */
  includedVatCent: number;
  usefulLifeYears: number | null;
  buildingRateBp: number | null;
  drive: VehicleDrive | null;
  specialDepreciation: SpecialDepreciation[];
  expenseId: number | null;
  disposedOn: number | null;
  disposalKind: DisposalKind | null;
  /** Net sale price, or the Teilwert of a withdrawal. */
  disposalProceedsCent: number | null;
  disposalVatRate: number | null;
  notes: string | null;
};

export function netCostCent(asset: Pick<AssetInput, "costCent" | "includedVatCent">): number {
  return asset.costCent - asset.includedVatCent;
}

/** Drops what the group, method or disposal kind does not use. */
export function normalizeAssetInput(input: AssetInput): AssetInput {
  const disposed = input.disposedOn !== null;
  const kind = disposed ? input.disposalKind : null;
  const hasProceeds = kind === "sale" || kind === "withdrawal";
  return {
    ...input,
    name: input.name.trim(),
    usefulLifeYears: usesUsefulLife(input.method) ? input.usefulLifeYears : null,
    buildingRateBp: input.method === "building" ? input.buildingRateBp : null,
    drive: input.group === "vehicle" ? (input.drive ?? "combustion") : null,
    specialDepreciation: allowsSpecialDepreciation(input.group, input.method)
      ? input.specialDepreciation.filter((s) => s.amountCent !== 0)
      : [],
    disposalKind: kind,
    disposalProceedsCent: hasProceeds ? input.disposalProceedsCent : null,
    disposalVatRate: hasProceeds ? (input.disposalVatRate ?? 0) : null,
    notes: input.notes?.trim() || null,
  };
}

export type AssetErrors = Partial<Record<keyof AssetInput, string>>;

export const DISPOSAL_VAT_RATES = [19, 0] as const;
const MAX_USEFUL_LIFE_YEARS = 100;

function isWholeCent(value: number | null): value is number {
  return value !== null && Number.isInteger(value);
}

function methodErrors(a: AssetInput): AssetErrors {
  const errors: AssetErrors = {};
  if (!methodsFor(a.group).includes(a.method)) {
    errors.method = "Diese Abschreibung passt nicht zur Art des Anlageguts.";
    return errors;
  }
  if (usesUsefulLife(a.method)) {
    const years = a.usefulLifeYears;
    if (years === null || !Number.isInteger(years) || years < 1 || years > MAX_USEFUL_LIFE_YEARS) {
      errors.usefulLifeYears = "Bitte die Nutzungsdauer in ganzen Jahren angeben (1 bis 100).";
    }
  }
  if (a.method === "building" && (!isWholeCent(a.buildingRateBp) || a.buildingRateBp! <= 0 || a.buildingRateBp! > BASIS_POINTS)) {
    errors.buildingRateBp = "Bitte einen AfA-Satz über 0 % angeben.";
  }
  const net = netCostCent(a);
  switch (a.method) {
    case "degressive":
      if (a.contributed) errors.method = "Degressiv geht nur bei Anschaffung oder Herstellung, nicht bei einer Einlage.";
      else if (degressiveWindowOf(a.acquiredOn) === null) {
        errors.method = "Degressiv nur bei Anschaffung 2020 bis 2022, vom 1.4. bis 31.12.2024 oder vom 1.7.2025 bis 31.12.2027.";
      }
      break;
    case "electric":
      if (a.drive !== "electric") errors.method = "Nur für reine Elektrofahrzeuge.";
      else if (a.contributed || !electricAllowed(a.acquiredOn)) {
        errors.method = "Nur bei Anschaffung vom 1.7.2025 bis 31.12.2027.";
      }
      break;
    case "gwg":
      if (net > GWG_MAX_NET_CENT) errors.costCent = "Als GWG höchstens 800 € ohne Umsatzsteuer.";
      break;
    case "pool":
      if (net <= POOL_MIN_NET_EXCLUSIVE_CENT || net > POOL_MAX_NET_CENT) {
        errors.costCent = "In den Sammelposten nur über 250 € bis 1.000 € ohne Umsatzsteuer.";
      }
      break;
  }
  return errors;
}

function specialErrors(a: AssetInput): AssetErrors {
  if (a.specialDepreciation.length === 0) return {};
  if (a.contributed) return { specialDepreciation: "Sonderabschreibungen gibt es nur bei Anschaffung oder Herstellung." };
  const first = localDateOf(a.acquiredOn).year;
  const years = new Set<number>();
  for (const s of a.specialDepreciation) {
    if (!Number.isInteger(s.amountCent) || s.amountCent < 0) return { specialDepreciation: "Bitte Beträge ab 0 € angeben." };
    if (s.year < first || s.year >= first + SPECIAL_DEPRECIATION_YEARS || years.has(s.year)) {
      return { specialDepreciation: "Sonderabschreibungen nur im Anschaffungsjahr und den vier Jahren danach, je Jahr ein Betrag." };
    }
    years.add(s.year);
  }
  const total = a.specialDepreciation.reduce((sum, s) => sum + s.amountCent, 0);
  const maxPercent = specialDepreciationMaxPercent(a.acquiredOn);
  if (total * 100 > a.costCent * maxPercent) {
    return { specialDepreciation: `Insgesamt höchstens ${maxPercent} % der Anschaffungskosten.` };
  }
  return {};
}

function disposalErrors(a: AssetInput): AssetErrors {
  if (a.disposedOn === null) return {};
  const errors: AssetErrors = {};
  if (!Number.isFinite(a.disposedOn) || dateKey(a.disposedOn) < dateKey(a.acquiredOn)) {
    errors.disposedOn = "Der Abgang kann nicht vor der Anschaffung liegen.";
  }
  if (a.disposalKind === null) errors.disposalKind = "Bitte die Art des Abgangs wählen.";
  if (a.disposalKind === "sale" || a.disposalKind === "withdrawal") {
    if (!isWholeCent(a.disposalProceedsCent) || a.disposalProceedsCent < 0) {
      errors.disposalProceedsCent =
        a.disposalKind === "sale" ? "Bitte den Verkaufspreis ohne Umsatzsteuer angeben." : "Bitte den Teilwert angeben.";
    }
    if (!DISPOSAL_VAT_RATES.includes(a.disposalVatRate as (typeof DISPOSAL_VAT_RATES)[number])) {
      errors.disposalVatRate = "Bitte 19 % oder 0 % wählen.";
    }
  }
  return errors;
}

export function assetErrors(input: AssetInput): AssetErrors {
  const a = normalizeAssetInput(input);
  const errors: AssetErrors = {};
  if (a.name === "") errors.name = "Bitte eine Bezeichnung angeben.";
  if (!ASSET_GROUPS.includes(a.group)) errors.group = "Bitte eine Art wählen.";
  if (!Number.isFinite(a.acquiredOn) || a.acquiredOn <= 0) errors.acquiredOn = "Bitte ein Datum wählen.";
  if (!isWholeCent(a.costCent) || a.costCent <= 0) errors.costCent = "Bitte einen Betrag über 0 € angeben.";
  if (!isWholeCent(a.includedVatCent) || a.includedVatCent < 0 || a.includedVatCent >= a.costCent) {
    errors.includedVatCent = "Die enthaltene Umsatzsteuer muss unter den Anschaffungskosten liegen.";
  }
  if (Object.keys(errors).length > 0) return errors;
  return { ...methodErrors(a), ...specialErrors(a), ...disposalErrors(a) };
}

const REFERENCE_DIGITS = 4;

export function assetReference(id: number): string {
  return `AV-${String(id).padStart(REFERENCE_DIGITS, "0")}`;
}
