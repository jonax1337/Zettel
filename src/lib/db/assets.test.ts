import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyMigration, migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { createAsset, deleteAsset, getAsset, listAssets, listAssetsOfExpense, loadReportAssets, updateAsset } from "./assets";
import type { AssetInput } from "$lib/assets/rules";

const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

const input = (overrides: Partial<AssetInput> = {}): AssetInput => ({
  name: "Notebook",
  group: "other",
  method: "linear",
  acquiredOn: at(2026, 2, 3),
  contributed: false,
  costCent: 150_000,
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
  ...overrides,
});

const db = () => sqlite.current!;

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().prepare("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0 WHERE valid_from = 0").run();
});

describe("createAsset and updateAsset", () => {
  it("stores the asset with its § 7g amounts and reads it back", async () => {
    const id = await createAsset(input({ specialDepreciation: [{ year: 2026, amountCent: 60_000 }] }));

    expect(await getAsset(id)).toMatchObject({ name: "Notebook", costCent: 150_000, specialDepreciation: [{ year: 2026, amountCent: 60_000 }] });
  });

  it("drops what the method does not use before saving", async () => {
    const id = await createAsset(input({ method: "gwg", costCent: 70_000, usefulLifeYears: 3 }));

    expect(await getAsset(id)).toMatchObject({ method: "gwg", usefulLifeYears: null });
  });

  it("refuses an invalid asset with the message of the first error", async () => {
    await expect(createAsset(input({ method: "gwg", costCent: 90_000 }))).rejects.toThrow("Als GWG höchstens 800 €");
  });

  it("records a disposal on update and logs every change", async () => {
    const id = await createAsset(input());
    await updateAsset(id, input({ disposedOn: at(2026, 9, 1), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19 }));

    expect(await getAsset(id)).toMatchObject({ disposalKind: "sale", disposalProceedsCent: 50_000 });
    const actions = db().prepare("SELECT action FROM audit_log WHERE table_name = 'assets' ORDER BY id").all();
    expect(actions).toEqual([{ action: "insert" }, { action: "update" }]);
  });

  it("deletes an asset, the audit log keeps it", async () => {
    const id = await createAsset(input());
    await deleteAsset(id);

    expect(await getAsset(id)).toBeNull();
    expect(db().prepare("SELECT COUNT(*) AS n FROM audit_log WHERE table_name = 'assets' AND action = 'delete'").all()).toEqual([{ n: 1 }]);
  });
});

describe("listAssets", () => {
  it("filters by holding status and search, newest first", async () => {
    await createAsset(input({ name: "Schreibtisch", acquiredOn: at(2025, 5, 1) }));
    await createAsset(input({ name: "Notebook alt", disposedOn: at(2026, 6, 1), disposalKind: "scrapped" }));
    await createAsset(input({ name: "Notebook neu", acquiredOn: at(2026, 7, 1) }));

    expect((await listAssets({ status: "held" })).map((a) => a.name)).toEqual(["Notebook neu", "Schreibtisch"]);
    expect((await listAssets({ status: "disposed" })).map((a) => a.name)).toEqual(["Notebook alt"]);
    expect((await listAssets({ status: "all", search: "notebook" })).map((a) => a.name)).toEqual(["Notebook neu", "Notebook alt"]);
  });
});

describe("assets bought with an expense", () => {
  function seedExpense(): number {
    db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
    return Number(
      db().prepare("INSERT INTO expenses (internal_number, vendor_id, issue_date, status) VALUES ('EX-0001', 1, ?, 'open')").run(at(2026, 2, 3)).lastInsertRowid,
    );
  }

  it("lists them per expense and lets them outlive a deleted expense", async () => {
    const expenseId = seedExpense();
    const id = await createAsset(input({ expenseId }));

    expect((await listAssetsOfExpense(expenseId)).map((a) => a.id)).toEqual([id]);
    db().exec("PRAGMA foreign_keys = ON");
    db().prepare("DELETE FROM expenses WHERE id = ?").run(expenseId);
    expect((await getAsset(id))?.expenseId).toBeNull();
  });
});

describe("loadReportAssets", () => {
  it("carries the Kleinunternehmer status on the day of disposal", async () => {
    db().prepare("INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (?, 1)").run(at(2026, 7, 1));
    await createAsset(input({ disposedOn: at(2026, 6, 30), disposalKind: "sale", disposalProceedsCent: 1_000, disposalVatRate: 19 }));
    await createAsset(input({ disposedOn: at(2026, 7, 1), disposalKind: "sale", disposalProceedsCent: 1_000, disposalVatRate: 19 }));
    await createAsset(input());

    expect((await loadReportAssets()).map((a) => a.disposalIsKleinunternehmer)).toEqual([false, true, false]);
  });
});

describe("migration 0038", () => {
  const assetCategories = (d: ReturnType<typeof migratedDatabase>) =>
    d.prepare("SELECT name, datev_account_skr03, datev_account_skr04, builtin FROM expense_categories WHERE euer_kz = 'AV'").all();

  it("adds the category for fixed asset purchases", () => {
    expect(assetCategories(migratedDatabase())).toEqual([
      { name: "Anlagegut (wird abgeschrieben)", datev_account_skr03: "0490", datev_account_skr04: "0690", builtin: 1 },
    ]);
  });

  it("leaves a category of the same name alone", () => {
    const before = migratedDatabase("0038");
    before.prepare("INSERT INTO expense_categories (name, euer_kz) VALUES ('ANLAGEGUT (wird abgeschrieben)', '183')").run();

    applyMigration(before, "0038");

    expect(assetCategories(before)).toEqual([]);
  });
});
