import { describe, expect, it } from "vitest";
import type { ReportAsset } from "$lib/assets/aveur";
import { bookingsForAsset, SKR03_ASSETS, SKR04_ASSETS } from "./datev-assets";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;
const YEAR_2026 = { from: day(2026, 1, 1), to: day(2026, 12, 31) + 86_399 };

function asset(over: Partial<ReportAsset>): ReportAsset {
  return {
    id: 7,
    name: "Laptop",
    group: "other",
    method: "linear",
    acquiredOn: day(2025, 3, 15),
    contributed: false,
    costCent: 120_000,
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
    disposalIsKleinunternehmer: false,
    ...over,
  };
}

const ACCOUNTS = { assets: SKR03_ASSETS, bank: 1200, privateWithdrawal: 1800, privateDeposit: 1890 };
const rows = (a: ReportAsset, accounts = ACCOUNTS) =>
  bookingsForAsset(a, YEAR_2026.from, YEAR_2026.to, accounts).map((b) => [b.amountCents, b.debit, b.credit, b.date]);

describe("bookingsForAsset", () => {
  it("books the year's AfA on 31.12. against the asset account", () => {
    expect(rows(asset({}))).toEqual([[40_000, 4830, 490, day(2026, 12, 31)]]);
  });

  it("uses the Kfz, GWG and Sammelposten accounts, in SKR 04 too", () => {
    const car = asset({ group: "vehicle", drive: "combustion", costCent: 3_600_000, usefulLifeYears: 6, acquiredOn: day(2026, 1, 1) });
    expect(rows(car)).toEqual([[600_000, 4832, 320, day(2026, 12, 31)]]);
    expect(rows(car, { ...ACCOUNTS, assets: SKR04_ASSETS })).toEqual([[600_000, 6222, 520, day(2026, 12, 31)]]);
    const gwg = asset({ method: "gwg", usefulLifeYears: null, costCent: 70_000, acquiredOn: day(2026, 5, 2) });
    expect(rows(gwg)).toEqual([[70_000, 4855, 480, day(2026, 12, 31)]]);
    const pool = asset({ method: "pool", usefulLifeYears: null, costCent: 90_000, acquiredOn: day(2026, 5, 2) });
    expect(rows(pool)).toEqual([[18_000, 4862, 485, day(2026, 12, 31)]]);
  });

  it("books § 7g on its own account and a contribution against Privateinlagen", () => {
    const machine = asset({ acquiredOn: day(2026, 1, 15), costCent: 1_000_000, usefulLifeYears: 5, contributed: false, specialDepreciation: [{ year: 2026, amountCent: 400_000 }] });
    expect(rows(machine)).toEqual([
      [200_000, 4830, 490, day(2026, 12, 31)],
      [400_000, 4851, 490, day(2026, 12, 31)],
    ]);
    const desk = asset({ group: "office", contributed: true, acquiredOn: day(2026, 7, 1), costCent: 130_000, usefulLifeYears: 13 });
    expect(rows(desk)[0]).toEqual([130_000, 420, 1890, day(2026, 7, 1)]);
  });

  it("books a sale with loss: AfA and Restbuchwert on the day, gross proceeds on the bank", () => {
    const sold = asset({ disposedOn: day(2026, 6, 10), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19 });
    expect(rows(sold)).toEqual([
      [20_000, 4830, 490, day(2026, 6, 10)],
      [66_667, 2310, 490, day(2026, 6, 10)],
      [59_500, 1200, 8801, day(2026, 6, 10)],
    ]);
  });

  it("books a withdrawal with gain on Privatentnahmen at 19 %", () => {
    const car = asset({ group: "vehicle", drive: "combustion", costCent: 3_600_000, usefulLifeYears: 6, acquiredOn: day(2020, 1, 1), disposedOn: day(2026, 1, 20), disposalKind: "withdrawal", disposalProceedsCent: 1_000_000, disposalVatRate: 19 });
    expect(rows(car)).toEqual([[1_190_000, 1800, 8910, day(2026, 1, 20)]]);
  });

  it("books nothing outside the range", () => {
    expect(bookingsForAsset(asset({}), day(2026, 1, 1), day(2026, 6, 30), ACCOUNTS)).toEqual([]);
  });
});
