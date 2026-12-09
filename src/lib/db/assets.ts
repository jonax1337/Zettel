import { containsPattern, execute, insert, select } from "./client";
import { kleinunternehmerAtSql } from "./kleinunternehmer";
import type { AssetGroup, AssetMethod, DisposalKind, VehicleDrive } from "./schema";
import type { ReportAsset } from "$lib/assets/aveur";
import { assetErrors, normalizeAssetInput, type AssetInput, type SpecialDepreciation } from "$lib/assets/rules";
import { computeFlatRateAmounts, flatRateErrors, flatRateReference, type FlatRateInput } from "$lib/flat-rates/rules";

type AssetRow = {
  id: number;
  name: string;
  asset_group: AssetGroup;
  method: AssetMethod;
  acquired_on: number;
  contributed: number;
  cost_cent: number;
  included_vat_cent: number;
  useful_life_years: number | null;
  building_rate_bp: number | null;
  drive: VehicleDrive | null;
  special_depreciation: string;
  expense_id: number | null;
  disposed_on: number | null;
  disposal_kind: DisposalKind | null;
  disposal_proceeds_cent: number | null;
  disposal_vat_rate: number | null;
  notes: string | null;
  created_at: number;
  updated_at: number;
};

export type AssetRecord = AssetInput & { id: number; createdAt: number; updatedAt: number };

function parseSpecial(json: string): SpecialDepreciation[] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) throw new Error(`Sonderabschreibungen sind keine Liste: ${json}`);
  return parsed.map((s: { year: number; amountCent: number }) => ({ year: s.year, amountCent: s.amountCent }));
}

function mapAsset(r: AssetRow): AssetRecord {
  return {
    id: r.id,
    name: r.name,
    group: r.asset_group,
    method: r.method,
    acquiredOn: r.acquired_on,
    contributed: r.contributed === 1,
    costCent: r.cost_cent,
    includedVatCent: r.included_vat_cent,
    usefulLifeYears: r.useful_life_years,
    buildingRateBp: r.building_rate_bp,
    drive: r.drive,
    specialDepreciation: parseSpecial(r.special_depreciation),
    expenseId: r.expense_id,
    disposedOn: r.disposed_on,
    disposalKind: r.disposal_kind,
    disposalProceedsCent: r.disposal_proceeds_cent,
    disposalVatRate: r.disposal_vat_rate,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type AssetStatusFilter = "held" | "disposed" | "all";
export type AssetFilter = { status?: AssetStatusFilter; search?: string };

export async function listAssets(filter: AssetFilter = {}): Promise<AssetRecord[]> {
  const conditions: string[] = [];
  const binds: unknown[] = [];
  if (filter.status === "held") conditions.push("disposed_on IS NULL");
  if (filter.status === "disposed") conditions.push("disposed_on IS NOT NULL");
  const pattern = containsPattern(filter.search ?? "");
  if (pattern) {
    conditions.push("(name LIKE ? OR notes LIKE ?)");
    binds.push(pattern, pattern);
  }
  const rows = await select<AssetRow>(
    `SELECT * FROM assets
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY acquired_on DESC, id DESC`,
    binds,
  );
  return rows.map(mapAsset);
}

export async function getAsset(id: number): Promise<AssetRecord | null> {
  const [row] = await select<AssetRow>("SELECT * FROM assets WHERE id = ?", [id]);
  return row ? mapAsset(row) : null;
}

/** The assets bought with a supplier invoice. */
export async function listAssetsOfExpense(expenseId: number): Promise<AssetRecord[]> {
  const rows = await select<AssetRow>("SELECT * FROM assets WHERE expense_id = ? ORDER BY id", [expenseId]);
  return rows.map(mapAsset);
}

function columnValues(input: AssetInput): unknown[] {
  const [firstError] = Object.values(assetErrors(input));
  if (firstError) throw new Error(firstError);
  const a = normalizeAssetInput(input);
  return [
    a.name,
    a.group,
    a.method,
    a.acquiredOn,
    a.contributed ? 1 : 0,
    a.costCent,
    a.includedVatCent,
    a.usefulLifeYears,
    a.buildingRateBp,
    a.drive,
    JSON.stringify(a.specialDepreciation),
    a.expenseId,
    a.disposedOn,
    a.disposalKind,
    a.disposalProceedsCent,
    a.disposalVatRate,
    a.notes,
  ];
}

const COLUMNS = `name, asset_group, method, acquired_on, contributed, cost_cent, included_vat_cent,
  useful_life_years, building_rate_bp, drive, special_depreciation, expense_id, disposed_on,
  disposal_kind, disposal_proceeds_cent, disposal_vat_rate, notes`;

export async function createAsset(input: AssetInput): Promise<number> {
  return insert(`INSERT INTO assets (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, columnValues(input));
}

/** Its saved private use follows a change of the asset, as saving each entry again would. */
export async function updateAsset(id: number, input: AssetInput): Promise<void> {
  const values = columnValues(input);
  const privateUse = await privateUseAfterChange(id, normalizeAssetInput(input));
  const assignments = COLUMNS.split(",")
    .map((c) => `${c.trim()} = ?`)
    .join(", ");
  await execute(`UPDATE assets SET ${assignments}, updated_at = unixepoch() WHERE id = ?`, [...values, id]);
  for (const use of privateUse) {
    await execute(
      `UPDATE flat_rates SET amount_cent = ?, vat_base_cent = ?, updated_at = unixepoch()
       WHERE id = ? AND (amount_cent <> ? OR vat_base_cent <> ?)`,
      [use.amountCent, use.vatBaseCent, use.id, use.amountCent, use.vatBaseCent],
    );
  }
}

type PrivateUseRow = { id: number; entry_date: number; quantity: number; vat_on_use: number };

/** The amounts of the asset's private use with the changed asset; refuses a change an entry no longer fits. */
async function privateUseAfterChange(id: number, asset: AssetInput) {
  const rows = await select<PrivateUseRow>(
    "SELECT id, entry_date, quantity, vat_on_use FROM flat_rates WHERE asset_id = ? ORDER BY id",
    [id],
  );
  return rows.map((r) => {
    const entry: FlatRateInput = {
      type: "asset_private_use",
      entryDate: r.entry_date,
      quantity: r.quantity,
      distanceKm: null,
      listPriceCent: null,
      listPricePercent: null,
      workDays: null,
      assetId: id,
      vatOnPrivateUse: r.vat_on_use === 1,
      description: null,
      notes: null,
    };
    const [error] = Object.values(flatRateErrors(entry, asset));
    if (error) throw new Error(`Die Pauschale ${flatRateReference(r.id)} passt dann nicht mehr: ${error}`);
    const { amountCent, vatBaseCent } = computeFlatRateAmounts(entry, asset);
    return { id: r.id, amountCent, vatBaseCent };
  });
}

/** Deleting is logged like every change; a sold asset is recorded as a disposal instead. */
/** Refuses while a Pauschale records the asset's private use, which would lose its asset. */
export async function deleteAsset(id: number): Promise<void> {
  const [use] = await select<{ id: number }>("SELECT id FROM flat_rates WHERE asset_id = ? LIMIT 1", [id]);
  if (use) {
    throw new Error(`Die Pauschale ${flatRateReference(use.id)} erfasst die private Nutzung dieses Anlageguts; lösch sie zuerst.`);
  }
  await execute("DELETE FROM assets WHERE id = ?", [id]);
}

/** Every asset with the Kleinunternehmer status on its day of disposal; the reports pick their years. */
export async function loadReportAssets(): Promise<ReportAsset[]> {
  const rows = await select<AssetRow & { disposal_is_kleinunternehmer: number | null }>(
    `SELECT *, ${kleinunternehmerAtSql("disposed_on")} AS disposal_is_kleinunternehmer
     FROM assets ORDER BY acquired_on, id`,
  );
  return rows.map((r) => ({ ...mapAsset(r), disposalIsKleinunternehmer: r.disposal_is_kleinunternehmer === 1 }));
}
