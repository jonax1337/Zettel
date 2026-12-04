import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyMigration, migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import type { AssetInput } from "$lib/assets/rules";
import { createAsset, deleteAsset, updateAsset } from "$lib/db/assets";
import { createFlatRate, getFlatRate, updateFlatRate } from "$lib/db/flat-rates";
import type { FlatRateInput } from "$lib/flat-rates/rules";
import { toUnix } from "$lib/utils/date";
import { buildEuerReport } from "./euer-load";
import { EUER_KZ } from "./euer-form";
import { loadUstvaPeriod } from "./ustva";
import { loadVatAnnualReturn } from "./vat-annual";

const YEAR = 2025;
const day = (month: number, date: number) => toUnix(new Date(YEAR, month - 1, date));

function db(): SqliteDatabase {
  return sqlite.current!;
}

/** 2.000 € net, bought 15 March 2025 with Vorsteuerabzug, linear over three years. */
const NOTEBOOK: AssetInput = {
  name: "Notebook",
  group: "office",
  method: "linear",
  acquiredOn: day(3, 15),
  contributed: false,
  costCent: 200_000,
  includedVatCent: 0,
  usefulLifeYears: 3,
  buildingRateBp: null,
  drive: null,
  specialDepreciation: [],
  expenseId: null,
  disposedOn: null,
  disposalKind: null,
  disposalProceedsCent: null,
  disposalVatRate: null,
  notes: null,
};

const privateUse = (assetId: number, overrides: Partial<FlatRateInput> = {}): FlatRateInput => ({
  type: "asset_private_use",
  entryDate: day(12, 31),
  quantity: 20,
  distanceKm: null,
  listPriceCent: null,
  listPricePercent: null,
  workDays: null,
  assetId,
  vatOnPrivateUse: true,
  description: null,
  notes: null,
  ...overrides,
});

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'quarter' WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

describe("the private use of an asset with Vorsteuerabzug", () => {
  // AfA 2025: 2.000 € × 10/36 = 555,56 €, private 20 % = 111,11 € (Kz 108).
  // VAT base: 2.000 € × 10/60 × 20 % = 66,67 €, VAT 19 % = 12,67 € (Kz 140); Entnahme 123,78 € (Kz 122).
  it("stores the value and the VAT base", async () => {
    const id = await createFlatRate(privateUse(await createAsset(NOTEBOOK)));

    expect(await getFlatRate(id)).toMatchObject({ amountCent: 11_111, vatBaseCent: 6_667, quantity: 20 });
  });

  it("fills Kz 108, the VAT in Kz 140 and the Entnahme in Kz 122 of the Anlage EÜR", async () => {
    await createFlatRate(privateUse(await createAsset(NOTEBOOK)));
    const report = await buildEuerReport(YEAR);
    const amountOf = (kz: string) => report.lines.find((line) => line.kz === kz)?.amountCent ?? 0;

    expect(amountOf(EUER_KZ.otherUseWithdrawals)).toBe(11_111);
    expect(amountOf(EUER_KZ.incomeVat)).toBe(1_267);
    expect(amountOf(EUER_KZ.withdrawals)).toBe(12_378);
  });

  it("taxes the base in Kz 81 of the Voranmeldung of its date and in Kz 179 of the Erklärung", async () => {
    await createFlatRate(privateUse(await createAsset(NOTEBOOK)));
    const q4 = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: 4 });
    const q3 = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: 3 });
    const annual = await loadVatAnnualReturn(YEAR);
    if (annual.kind !== "return") throw new Error("expected a return");

    expect(q4.report.rows.find((row) => row.kz === "81")!.amount).toBe(6_600);
    expect(q3.report.rows.find((row) => row.kz === "81")!.amount).toBe(0);
    expect(annual.sections.flatMap((s) => s.lines).find((line) => line.kz === "179")).toMatchObject({ baseCent: 6_600, amountCent: 1_254 });
  });

  it("owes no VAT without Vorsteuerabzug or as Kleinunternehmer, and keeps the Entnahme", async () => {
    const assetId = await createAsset(NOTEBOOK);
    await createFlatRate(privateUse(assetId, { vatOnPrivateUse: false }));
    expect((await buildEuerReport(YEAR)).lines.find((line) => line.kz === EUER_KZ.incomeVat)?.amountCent ?? 0).toBe(0);

    db().exec("DELETE FROM flat_rates");
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    await createFlatRate(privateUse(assetId));
    const report = await buildEuerReport(YEAR);
    expect(report.lines.find((line) => line.kz === EUER_KZ.withdrawals)!.amountCent).toBe(11_111);
    expect(report.lines.find((line) => line.kz === EUER_KZ.incomeVat)?.amountCent ?? 0).toBe(0);
  });
});

describe("saving the private use of an asset", () => {
  it.each([
    ["no asset", (assetId: number) => privateUse(assetId, { assetId: null }), "Bitte ein Anlagegut wählen."],
    ["a year without the asset", (assetId: number) => privateUse(assetId, { entryDate: day(1, 1) - 1 }), "gehört 2024 nicht zum Betrieb"],
    ["more than 100 %", (assetId: number) => privateUse(assetId, { quantity: 101 }), "Höchstens 100 %."],
  ])("refuses %s", async (_, entry, message) => {
    const assetId = await createAsset(NOTEBOOK);
    await expect(createFlatRate(entry(assetId))).rejects.toThrow(message);
  });

  it("refuses a car, which has the 1-%-Regel", async () => {
    const car = await createAsset({ ...NOTEBOOK, group: "vehicle", drive: "combustion", usefulLifeYears: 6 });
    await expect(createFlatRate(privateUse(car))).rejects.toThrow("1-%-Regel");
  });

  it("keeps the asset while an entry records its use", async () => {
    const assetId = await createAsset(NOTEBOOK);
    await createFlatRate(privateUse(assetId));

    await expect(deleteAsset(assetId)).rejects.toThrow("PA-0001");
    expect(db().prepare("SELECT COUNT(*) AS n FROM assets").all()).toEqual([{ n: 1 }]);
  });
});

describe("migration 0051", () => {
  it("keeps every entry with its id, writes no audit rows and never hands out a deleted id again", () => {
    sqlite.current = migratedDatabase("0051");
    db().exec(`INSERT INTO flat_rates (type, entry_date, quantity, amount_cent) VALUES
      ('home_office_day', ${day(3, 31)}, 10, 6000), ('meals_partial', ${day(4, 2)}, 2, 2800), ('meals_full', ${day(4, 3)}, 1, 2800)`);
    db().exec("DELETE FROM flat_rates WHERE id = 3");
    const auditRows = () => (db().prepare("SELECT COUNT(*) AS n FROM audit_log").all() as { n: number }[])[0].n;
    const before = auditRows();

    applyMigration(db(), "0051");

    expect(db().prepare("SELECT id, type, amount_cent FROM flat_rates ORDER BY id").all()).toEqual([
      { id: 1, type: "home_office_day", amount_cent: 6000 },
      { id: 2, type: "meals_partial", amount_cent: 2800 },
    ]);
    expect(auditRows()).toBe(before);
    db().exec(`INSERT INTO flat_rates (type, entry_date, quantity, amount_cent) VALUES ('meals_full', ${day(5, 1)}, 1, 2800)`);
    expect(db().prepare("SELECT MAX(id) AS id FROM flat_rates").all()).toEqual([{ id: 4 }]);
    expect(auditRows()).toBe(before + 1);
  });
});

describe("years without AfA and repeated entries", () => {
  /** Computer hardware written off in full in 2025 (BMF 22.02.2022): no AfA from 2026 on. */
  const HARDWARE: AssetInput = { ...NOTEBOOK, name: "Workstation", method: "immediate", costCent: 120_000, usefulLifeYears: null };
  const in2026 = toUnix(new Date(2026, 11, 31));

  // VAT base 2026: 1.200 € × 12/60 × 20 % = 48,00 €, VAT 9,12 €; no Selbstkosten left, so no Kz 108.
  it("records the VAT of a year without AfA and leaves Kz 108 empty", async () => {
    const id = await createFlatRate(privateUse(await createAsset(HARDWARE), { entryDate: in2026 }));
    const report = await buildEuerReport(2026);
    const amountOf = (kz: string) => report.lines.find((line) => line.kz === kz)?.amountCent ?? null;

    expect(await getFlatRate(id)).toMatchObject({ amountCent: 0, vatBaseCent: 4_800 });
    expect([amountOf(EUER_KZ.otherUseWithdrawals), amountOf(EUER_KZ.incomeVat), amountOf(EUER_KZ.withdrawals)]).toEqual([
      null,
      912,
      912,
    ]);
  });

  it("refuses a year with neither AfA nor VAT", async () => {
    const assetId = await createAsset(HARDWARE);

    await expect(createFlatRate(privateUse(assetId, { entryDate: in2026, vatOnPrivateUse: false }))).rejects.toThrow(
      "weder AfA noch Umsatzsteuer",
    );
  });

  it("refuses a second entry for the same asset and year, but not an edit or another year", async () => {
    const assetId = await createAsset(NOTEBOOK);
    const first = await createFlatRate(privateUse(assetId));

    await expect(createFlatRate(privateUse(assetId, { entryDate: day(6, 30) }))).rejects.toThrow(
      "Die Pauschale PA-0001 erfasst die private Nutzung dieses Anlageguts 2025 schon.",
    );
    await updateFlatRate(first, privateUse(assetId, { quantity: 30 }));
    await createFlatRate(privateUse(assetId, { entryDate: in2026 }));

    expect((await getFlatRate(first))?.quantity).toBe(30);
  });
});

describe("a change of the asset", () => {
  const end2026 = toUnix(new Date(2026, 11, 31));

  // Sold end of June 2026: AfA for six months 333,33 €, private 20 % = 66,67 €; base 2.000 € × 6/60 × 20 % = 40,00 €.
  it("recomputes the saved private use when a later sale is recorded", async () => {
    const assetId = await createAsset(NOTEBOOK);
    const id = await createFlatRate(privateUse(assetId, { entryDate: end2026 }));

    await updateAsset(assetId, {
      ...NOTEBOOK,
      disposedOn: toUnix(new Date(2026, 5, 30)),
      disposalKind: "scrapped",
    });

    expect(await getFlatRate(id)).toMatchObject({ amountCent: 6_667, vatBaseCent: 4_000 });
  });

  it("refuses a change the entries no longer fit and keeps the asset as it was", async () => {
    const assetId = await createAsset(NOTEBOOK);
    await createFlatRate(privateUse(assetId));

    await expect(updateAsset(assetId, { ...NOTEBOOK, group: "vehicle", drive: "combustion", usefulLifeYears: 6 })).rejects.toThrow(
      "Die Pauschale PA-0001 passt dann nicht mehr: Nur für Büroausstattung",
    );
    expect(db().prepare("SELECT asset_group FROM assets").all()).toEqual([{ asset_group: "office" }]);
  });

  it("keeps the choice against VAT when it recomputes", async () => {
    const assetId = await createAsset(NOTEBOOK);
    const id = await createFlatRate(privateUse(assetId, { vatOnPrivateUse: false }));

    await updateAsset(assetId, { ...NOTEBOOK, costCent: 240_000 });

    expect(await getFlatRate(id)).toMatchObject({ vatOnUse: false, vatBaseCent: 0, amountCent: 13_333 });
  });
});
