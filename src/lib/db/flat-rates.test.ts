import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyMigration, migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import {
  createFlatRate,
  deleteFlatRate,
  getFlatRate,
  getFlatRateYears,
  listFlatRates,
  loadFlatRatesBetween,
  updateFlatRate,
} from "./flat-rates";
import type { FlatRateInput } from "$lib/flat-rates/rules";

const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

const input = (overrides: Partial<FlatRateInput> = {}): FlatRateInput => ({
  type: "home_office_day",
  entryDate: at(2026, 3, 31),
  quantity: 12,
  distanceKm: null,
  listPriceCent: null,
  listPricePercent: null,
  workDays: null,
  assetId: null,
  vatOnPrivateUse: false,
  description: "März",
  notes: null,
  ...overrides,
});

const db = () => sqlite.current!;

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().prepare("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0 WHERE valid_from = 0").run();
});

describe("createFlatRate", () => {
  it("stores the amount computed with the rates of the entry's year", async () => {
    const id = await createFlatRate(input());

    expect(await getFlatRate(id)).toMatchObject({ type: "home_office_day", quantity: 12, amountCent: 7_200, allowanceCent: null });
  });

  it("stores the 0,03 % reduction and the Entfernungspauschale of a company car", async () => {
    const id = await createFlatRate(
      input({ type: "company_car_commute", quantity: 6, distanceKm: 15, listPriceCent: 4_000_050, listPricePercent: 100, workDays: 110 }),
    );

    // 40.000 € × 0,03 % × 15 km × 6 months; 110 days × 15 km × 0,38 €
    expect(await getFlatRate(id)).toMatchObject({ amountCent: 108_000, allowanceCent: 62_700, listPriceCent: 4_000_050 });
  });

  it("refuses an incomplete entry with the message of the first error", async () => {
    await expect(createFlatRate(input({ type: "commute", distanceKm: null }))).rejects.toThrow(/Entfernung/);
  });

  it("is logged in the audit log", async () => {
    const id = await createFlatRate(input());

    expect(db().prepare("SELECT action FROM audit_log WHERE table_name = 'flat_rates' AND row_id = ?").all(id)).toEqual([{ action: "insert" }]);
  });

  it("is guarded by the table's checks against fields of another type", () => {
    expect(() =>
      db()
        .prepare("INSERT INTO flat_rates (type, entry_date, quantity, amount_cent, distance_km) VALUES ('home_office_day', 1, 1, 600, 10)")
        .run(),
    ).toThrow(/CHECK/);
  });
});

describe("updateFlatRate and deleteFlatRate", () => {
  it("recomputes the amount and clears the fields the new type does not use", async () => {
    const id = await createFlatRate(input({ type: "commute", quantity: 10, distanceKm: 30 }));

    await updateFlatRate(id, input({ type: "meals_full", quantity: 2, distanceKm: 30 }));

    expect(await getFlatRate(id)).toMatchObject({ type: "meals_full", amountCent: 5_600, distanceKm: null });
  });

  it("deletes an entry", async () => {
    const id = await createFlatRate(input());
    await deleteFlatRate(id);
    expect(await getFlatRate(id)).toBeNull();
  });
});

describe("listFlatRates and loadFlatRatesBetween", () => {
  beforeEach(async () => {
    await createFlatRate(input({ description: "März" }));
    await createFlatRate(input({ type: "meals_partial", quantity: 2, description: "Messe Köln", entryDate: at(2026, 5, 2) }));
    await createFlatRate(input({ description: null, entryDate: at(2025, 12, 31) }));
  });

  it("lists newest first, filters by year and finds the type's label too", async () => {
    expect((await listFlatRates()).map((e) => e.description)).toEqual(["Messe Köln", "März", null]);
    expect(await listFlatRates({ year: 2025 })).toHaveLength(1);
    expect((await listFlatRates({ search: "köln" })).map((e) => e.type)).toEqual(["meals_partial"]);
    expect(await listFlatRates({ search: "homeoffice" })).toHaveLength(2);
    expect(await getFlatRateYears()).toEqual([2026, 2025]);
  });

  it("loads the entries of a range with the Kleinunternehmer status on their day", async () => {
    const entries = await loadFlatRatesBetween(at(2026, 1, 1), at(2027, 1, 1));

    expect(entries.map((e) => [e.type, e.isKleinunternehmer])).toEqual([
      ["home_office_day", false],
      ["meals_partial", false],
    ]);
  });
});

describe("migration 0036", () => {
  const categoryNames = (d: ReturnType<typeof migratedDatabase>) =>
    (d.prepare("SELECT name FROM expense_categories ORDER BY id").all() as { name: string }[]).map((r) => r.name);

  it("adds the categories for the restricted lines and the car after the existing ones", () => {
    const names = categoryNames(migratedDatabase());
    const first = names.indexOf("Bewirtung");

    expect(names.slice(first, first + 7)).toEqual([
      "Bewirtung",
      "Geschenke bis 50 €",
      "Geschenke über 50 €",
      "Kfz-Leasing",
      "Kfz-Steuer",
      "Kfz-Versicherung",
      "Kfz-Betriebskosten und Reparaturen",
    ]);
  });

  it("leaves a category the user already has alone, in any case and even archived", () => {
    const before = migratedDatabase("0036");
    before.prepare("INSERT INTO expense_categories (name, euer_kz, archived) VALUES ('BEWIRTUNG', '183', 1)").run();

    applyMigration(before, "0036");

    const bewirtung = before.prepare("SELECT name, euer_kz FROM expense_categories WHERE lower(name) = 'bewirtung'").all();
    expect(bewirtung).toEqual([{ name: "BEWIRTUNG", euer_kz: "183" }]);
  });
});
