import { describe, expect, it } from "vitest";
import type { ReportAsset } from "./aveur";
import { assetReserveEffect, vehicleAfaUntil } from "./reserve";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;

function asset(over: Partial<ReportAsset>): ReportAsset {
  return {
    id: 1,
    name: "Gut",
    group: "other",
    method: "linear",
    acquiredOn: day(2026, 1, 1),
    contributed: false,
    costCent: 1_200_000,
    includedVatCent: 0,
    usefulLifeYears: 6,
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

describe("assetReserveEffect", () => {
  it("counts monthly AfA up to the cutoff's month and one-off write-offs in full", () => {
    const machine = asset({});
    const gwg = asset({ method: "gwg", usefulLifeYears: null, costCent: 70_000, acquiredOn: day(2026, 3, 1) });
    // January to June: 6 of 72 months of 12.000 €.
    expect(assetReserveEffect([machine, gwg], 2026, day(2026, 6, 30))).toEqual({ profitCent: -100_000 - 70_000, vatCent: 0 });
  });

  it("leaves out what comes after the cutoff", () => {
    const later = asset({ acquiredOn: day(2026, 9, 1) });
    const sold = asset({ disposedOn: day(2026, 9, 1), disposalKind: "sale", disposalProceedsCent: 500_000, disposalVatRate: 19 });
    expect(assetReserveEffect([later], 2026, day(2026, 6, 30))).toEqual({ profitCent: 0, vatCent: 0 });
    expect(assetReserveEffect([sold], 2026, day(2026, 6, 30)).vatCent).toBe(0);
  });
});

describe("vehicleAfaUntil", () => {
  it("adds up the cars' AfA up to the cutoff, not the whole year", () => {
    const car = asset({ group: "vehicle", drive: "combustion" });
    expect(vehicleAfaUntil([car, asset({})], 2026, day(2026, 6, 30))).toEqual({ afaCent: 100_000, vehicles: 1 });
    expect(vehicleAfaUntil([car], 2026, day(2026, 12, 31))).toEqual({ afaCent: 200_000, vehicles: 1 });
  });
});
