import { describe, expect, it } from "vitest";
import { assetSchedule, assetYear } from "./depreciation";
import type { AssetInput } from "./rules";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;

function asset(over: Partial<AssetInput>): AssetInput {
  return {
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
    ...over,
  };
}

const afaByYear = (a: AssetInput, last: number) => [...assetSchedule(a, last)].map(([year, y]) => [year, y.afaCent]);

describe("linear AfA", () => {
  it("counts the month of purchase and ends after the useful life", () => {
    // 1.200 € over 36 months from March: 10, 12, 12 and 2 months.
    expect(afaByYear(asset({}), 2029)).toEqual([
      [2025, 33_333],
      [2026, 40_000],
      [2027, 40_000],
      [2028, 6_667],
      [2029, 0],
    ]);
  });

  it("reports the year of purchase as an addition and later years with the cost", () => {
    const a = asset({});
    expect(assetYear(a, 2025)).toEqual({
      costCent: 0,
      startBookCent: 0,
      additionCent: 120_000,
      specialCent: 0,
      afaCent: 33_333,
      disposalCent: 0,
      endBookCent: 86_667,
    });
    expect(assetYear(a, 2026)).toMatchObject({ costCent: 120_000, startBookCent: 86_667, additionCent: 0, endBookCent: 46_667 });
    expect(assetYear(a, 2024)).toBeNull();
  });

  it("depreciates up to and including the month of disposal and lets the rest leave as Restbuchwert", () => {
    const a = asset({ disposedOn: day(2026, 6, 10), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19 });
    // January to June 2026: cumulative 16 of 36 months minus 10 of 36.
    expect(assetYear(a, 2026)).toMatchObject({ afaCent: 20_000, disposalCent: 66_667, endBookCent: 0 });
    expect(assetYear(a, 2027)).toBeNull();
  });
});

describe("degressive AfA", () => {
  it("applies 30 % of the book value and switches to linear once that is higher", () => {
    // 10.000 €, ten years, July 2025; hand-computed, the switch comes in 2033.
    const a = asset({ method: "degressive", acquiredOn: day(2025, 7, 10), costCent: 1_000_000, usefulLifeYears: 10 });
    const afa = afaByYear(a, 2035);
    expect(afa).toEqual([
      [2025, 150_000],
      [2026, 255_000],
      [2027, 178_500],
      [2028, 124_950],
      [2029, 87_465],
      [2030, 61_226],
      [2031, 42_858],
      [2032, 30_000],
      [2033, 28_000],
      [2034, 28_001],
      [2035, 14_000],
    ]);
    expect(afa.reduce((sum, [, cents]) => sum + cents, 0)).toBe(1_000_000);
  });
});

describe("§ 7 Abs. 2a electric cars", () => {
  it("takes 75 % in the year of purchase without pro rata, then 10, 5, 5, 3 and the rest", () => {
    const a = asset({ group: "vehicle", drive: "electric", method: "electric", acquiredOn: day(2026, 9, 1), costCent: 5_000_000, usefulLifeYears: null });
    expect(afaByYear(a, 2032)).toEqual([
      [2026, 3_750_000],
      [2027, 500_000],
      [2028, 250_000],
      [2029, 250_000],
      [2030, 150_000],
      [2031, 100_000],
      [2032, 0],
    ]);
  });
});

describe("immediate write-off, GWG and Sammelposten", () => {
  it("writes computer hardware off in the year of purchase, even in December", () => {
    const a = asset({ method: "immediate", acquiredOn: day(2026, 12, 20), costCent: 200_000, usefulLifeYears: null });
    expect(assetYear(a, 2026)).toMatchObject({ additionCent: 200_000, afaCent: 200_000, endBookCent: 0 });
    expect(assetYear(a, 2027)).toMatchObject({ costCent: 200_000, startBookCent: 0, afaCent: 0, endBookCent: 0 });
  });

  it("dissolves the Sammelposten by a fifth a year, a disposal does not stop it", () => {
    const a = asset({
      method: "pool",
      acquiredOn: day(2026, 11, 2),
      costCent: 90_000,
      usefulLifeYears: null,
      disposedOn: day(2027, 3, 1),
      disposalKind: "sale",
      disposalProceedsCent: 10_000,
      disposalVatRate: 19,
    });
    expect(afaByYear(a, 2031)).toEqual([
      [2026, 18_000],
      [2027, 18_000],
      [2028, 18_000],
      [2029, 18_000],
      [2030, 18_000],
    ]);
    expect(assetYear(a, 2027)).toMatchObject({ disposalCent: 0, endBookCent: 54_000 });
  });
});

describe("buildings and land", () => {
  it("depreciates a study's building share at the fixed rate, monthly in the first year", () => {
    const a = asset({ group: "office_building", method: "building", acquiredOn: day(2025, 4, 1), costCent: 6_000_000, usefulLifeYears: null, buildingRateBp: 300 });
    expect(afaByYear(a, 2026)).toEqual([
      [2025, 135_000],
      [2026, 180_000],
    ]);
  });

  it("keeps land at its cost until it leaves", () => {
    const a = asset({ group: "land", method: "none", costCent: 2_000_000, usefulLifeYears: null, disposedOn: day(2026, 5, 4), disposalKind: "sale", disposalProceedsCent: 3_000_000, disposalVatRate: 0 });
    expect(assetYear(a, 2025)).toMatchObject({ afaCent: 0, endBookCent: 2_000_000 });
    expect(assetYear(a, 2026)).toMatchObject({ afaCent: 0, disposalCent: 2_000_000, endBookCent: 0 });
  });
});

describe("§ 7g special depreciation", () => {
  it("adds to the linear AfA on the cost within the five years", () => {
    const a = asset({ acquiredOn: day(2026, 1, 15), costCent: 1_000_000, usefulLifeYears: 5, specialDepreciation: [{ year: 2026, amountCent: 400_000 }] });
    expect(assetYear(a, 2026)).toMatchObject({ afaCent: 200_000, specialCent: 400_000, endBookCent: 400_000 });
    expect(afaByYear(a, 2029)).toEqual([
      [2026, 200_000],
      [2027, 200_000],
      [2028, 200_000],
      [2029, 0],
    ]);
  });

  it("spreads the rest over the remaining life after the five years (§ 7a Abs. 9)", () => {
    const a = asset({ acquiredOn: day(2026, 1, 15), costCent: 1_000_000, usefulLifeYears: 10, specialDepreciation: [{ year: 2026, amountCent: 100_000 }] });
    // 2026–2030: 100.000 a year on the cost; then 400.000 over the last 60 months.
    expect(assetYear(a, 2030)).toMatchObject({ afaCent: 100_000, endBookCent: 400_000 });
    expect(assetYear(a, 2031)).toMatchObject({ afaCent: 80_000, endBookCent: 320_000 });
  });
});
