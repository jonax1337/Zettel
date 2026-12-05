import { getAsset } from "./assets";
import { containsPattern, execute, insert, select } from "./client";
import { kleinunternehmerAtSql } from "./kleinunternehmer";
import type { FlatRate, FlatRateType } from "./schema";
import type { FlatRateEntry } from "$lib/flat-rates/effects";
import {
  computeFlatRateAmounts,
  flatRateErrors,
  flatRateReference,
  FLAT_RATE_TYPE_LABELS,
  normalizeFlatRateInput,
  usesAsset,
  yearOf,
  type FlatRateInput,
} from "$lib/flat-rates/rules";

type FlatRateRow = {
  id: number;
  type: FlatRateType;
  entry_date: number;
  quantity: number;
  distance_km: number | null;
  list_price_cent: number | null;
  list_price_percent: number | null;
  amount_cent: number;
  work_days: number | null;
  allowance_cent: number | null;
  description: string | null;
  notes: string | null;
  asset_id: number | null;
  vat_base_cent: number | null;
  vat_on_use: number | null;
  created_at: number;
  updated_at: number;
};

function mapFlatRate(r: FlatRateRow): FlatRate {
  return {
    id: r.id,
    type: r.type,
    entryDate: r.entry_date,
    quantity: r.quantity,
    distanceKm: r.distance_km,
    listPriceCent: r.list_price_cent,
    listPricePercent: r.list_price_percent,
    amountCent: r.amount_cent,
    workDays: r.work_days,
    allowanceCent: r.allowance_cent,
    description: r.description,
    notes: r.notes,
    assetId: r.asset_id,
    vatBaseCent: r.vat_base_cent,
    vatOnUse: r.vat_on_use === null ? null : r.vat_on_use === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export type FlatRateFilter = { year?: number | "all"; search?: string };

const LOCAL_YEAR_SQL = "CAST(strftime('%Y', entry_date, 'unixepoch', 'localtime') AS INTEGER)";

/** Types whose label matches the search, so "Homeoffice" finds entries without a description too. */
function typesMatching(search: string): FlatRateType[] {
  const needle = search.trim().toLocaleLowerCase("de-DE");
  if (!needle) return [];
  return (Object.keys(FLAT_RATE_TYPE_LABELS) as FlatRateType[]).filter((type) =>
    FLAT_RATE_TYPE_LABELS[type].toLocaleLowerCase("de-DE").includes(needle),
  );
}

export async function listFlatRates(filter: FlatRateFilter = {}): Promise<FlatRate[]> {
  const conditions: string[] = [];
  const binds: unknown[] = [];
  if (filter.year && filter.year !== "all") {
    conditions.push(`${LOCAL_YEAR_SQL} = ?`);
    binds.push(filter.year);
  }
  const pattern = containsPattern(filter.search ?? "");
  if (pattern) {
    const types = typesMatching(filter.search ?? "");
    const typeCondition = types.length ? ` OR type IN (${types.map(() => "?").join(", ")})` : "";
    conditions.push(`(description LIKE ? OR notes LIKE ?${typeCondition})`);
    binds.push(pattern, pattern, ...types);
  }
  const rows = await select<FlatRateRow>(
    `SELECT * FROM flat_rates
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY entry_date DESC, id DESC`,
    binds,
  );
  return rows.map(mapFlatRate);
}

export async function getFlatRate(id: number): Promise<FlatRate | null> {
  const [row] = await select<FlatRateRow>("SELECT * FROM flat_rates WHERE id = ?", [id]);
  return row ? mapFlatRate(row) : null;
}

/** Years in local time that have an entry, newest first. */
export async function getFlatRateYears(): Promise<number[]> {
  const rows = await select<{ y: number }>(`SELECT DISTINCT ${LOCAL_YEAR_SQL} AS y FROM flat_rates ORDER BY y DESC`);
  return rows.map((r) => r.y).filter((y) => Number.isFinite(y));
}

/** An entry for the private use of an asset covers its whole year, so a second one would count it twice. */
async function sameYearEntryError(input: FlatRateInput, ownId: number | null): Promise<string | null> {
  if (!usesAsset(input.type) || input.assetId === null) return null;
  const rows = await select<{ id: number; entry_date: number }>(
    "SELECT id, entry_date FROM flat_rates WHERE type = 'asset_private_use' AND asset_id = ? AND id IS NOT ?",
    [input.assetId, ownId],
  );
  const year = yearOf(input.entryDate);
  const other = rows.find((r) => yearOf(r.entry_date) === year);
  return other ? `Die Pauschale ${flatRateReference(other.id)} erfasst die private Nutzung dieses Anlageguts ${year} schon.` : null;
}

/** The values to store; the private use of an asset reads the asset as it is now. */
async function columnValues(input: FlatRateInput, ownId: number | null): Promise<unknown[]> {
  const t = normalizeFlatRateInput(input);
  const asset = t.assetId === null ? null : await getAsset(t.assetId);
  const [firstError] = Object.values(flatRateErrors(t, asset));
  if (firstError) throw new Error(firstError);
  const duplicate = await sameYearEntryError(t, ownId);
  if (duplicate) throw new Error(duplicate);
  const { amountCent, allowanceCent, vatBaseCent } = computeFlatRateAmounts(t, asset);
  return [
    t.type,
    t.entryDate,
    t.quantity,
    t.distanceKm,
    t.listPriceCent,
    t.listPricePercent,
    amountCent,
    t.workDays,
    allowanceCent,
    t.description,
    t.notes,
    t.assetId,
    vatBaseCent,
    usesAsset(t.type) ? Number(t.vatOnPrivateUse) : null,
  ];
}

export async function createFlatRate(input: FlatRateInput): Promise<number> {
  return insert(
    `INSERT INTO flat_rates (type, entry_date, quantity, distance_km, list_price_cent, list_price_percent,
       amount_cent, work_days, allowance_cent, description, notes, asset_id, vat_base_cent, vat_on_use)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    await columnValues(input, null),
  );
}

/** Saving again recomputes the amount with the rates of the entry's year and the asset as it is now. */
export async function updateFlatRate(id: number, input: FlatRateInput): Promise<void> {
  await execute(
    `UPDATE flat_rates SET type = ?, entry_date = ?, quantity = ?, distance_km = ?, list_price_cent = ?,
       list_price_percent = ?, amount_cent = ?, work_days = ?, allowance_cent = ?, description = ?, notes = ?,
       asset_id = ?, vat_base_cent = ?, vat_on_use = ?, updated_at = unixepoch()
     WHERE id = ?`,
    [...(await columnValues(input, id)), id],
  );
}

/** Deleting is logged like every change. */
export async function deleteFlatRate(id: number): Promise<void> {
  await execute("DELETE FROM flat_rates WHERE id = ?", [id]);
}

/** An entry as the reports need it, with the Kleinunternehmer status on its day. */
export type ReportFlatRate = FlatRate & FlatRateEntry;

/**
 * Entries dated in [from, toExclusive) with the Kleinunternehmer status on their day. The
 * Höchstbeträge apply per calendar year, so callers that cap pass whole years.
 */
export async function loadFlatRatesBetween(from: number, toExclusive: number): Promise<ReportFlatRate[]> {
  const rows = await select<FlatRateRow & { is_kleinunternehmer: number }>(
    `SELECT *, ${kleinunternehmerAtSql("entry_date")} AS is_kleinunternehmer
     FROM flat_rates
     WHERE entry_date >= ? AND entry_date < ?
     ORDER BY entry_date, id`,
    [from, toExclusive],
  );
  return rows.map((r) => ({ ...mapFlatRate(r), isKleinunternehmer: r.is_kleinunternehmer === 1 }));
}
