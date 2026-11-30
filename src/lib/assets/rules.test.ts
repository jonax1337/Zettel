import { describe, expect, it } from "vitest";
import { assetErrors, degressiveRateBp, methodsFor, normalizeAssetInput, type AssetInput } from "./rules";

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;

function input(over: Partial<AssetInput>): AssetInput {
  return {
    name: "Maschine",
    group: "other",
    method: "linear",
    acquiredOn: day(2026, 2, 1),
    contributed: false,
    costCent: 500_000,
    includedVatCent: 0,
    usefulLifeYears: 5,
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

describe("degressiveRateBp", () => {
  it.each([
    ["2021-06-01", 10, 2_500],
    ["2022-12-31", 4, 2_500],
    ["2024-05-01", 5, 2_000],
    ["2025-07-01", 13, 2_307],
    ["2027-12-31", 3, 3_000],
  ])("allows the window's multiple and cap on %s with %i years", (date, years, expected) => {
    const [y, m, d] = date.split("-").map(Number);
    expect(degressiveRateBp(day(y, m, d), years)).toBe(expected);
  });

  it.each(["2023-06-01", "2024-03-31", "2025-06-30", "2028-01-01"])("allows nothing on %s", (date) => {
    const [y, m, d] = date.split("-").map(Number);
    expect(degressiveRateBp(day(y, m, d), 10)).toBeNull();
  });
});

describe("methodsFor", () => {
  it("offers no AfA for land, the fixed rate for buildings and the electric schedule only for cars", () => {
    expect(methodsFor("land")).toEqual(["none"]);
    expect(methodsFor("office_building")).toEqual(["building"]);
    expect(methodsFor("intangible")).toEqual(["linear", "immediate"]);
    expect(methodsFor("vehicle")).toEqual(["linear", "degressive", "electric", "gwg", "pool"]);
    expect(methodsFor("other")).toEqual(["linear", "degressive", "immediate", "gwg", "pool"]);
  });
});

describe("assetErrors", () => {
  it("accepts a complete linear asset", () => {
    expect(assetErrors(input({}))).toEqual({});
  });

  it("asks for name, cost and useful life", () => {
    expect(assetErrors(input({ name: " ", costCent: 0 }))).toMatchObject({ name: expect.any(String), costCent: expect.any(String) });
    expect(assetErrors(input({ usefulLifeYears: null }))).toHaveProperty("usefulLifeYears");
  });

  it("allows degressive only in the windows and not for a contribution", () => {
    expect(assetErrors(input({ method: "degressive", acquiredOn: day(2023, 5, 1) }))).toHaveProperty("method");
    expect(assetErrors(input({ method: "degressive", acquiredOn: day(2025, 8, 1), contributed: true }))).toHaveProperty("method");
    expect(assetErrors(input({ method: "degressive", acquiredOn: day(2025, 8, 1) }))).toEqual({});
  });

  it("allows the electric schedule only for pure electric cars bought from 1.7.2025 to 31.12.2027", () => {
    const car = { group: "vehicle" as const, method: "electric" as const, usefulLifeYears: null };
    expect(assetErrors(input({ ...car, drive: "hybrid", acquiredOn: day(2026, 1, 1) }))).toHaveProperty("method");
    expect(assetErrors(input({ ...car, drive: "electric", acquiredOn: day(2025, 6, 30) }))).toHaveProperty("method");
    expect(assetErrors(input({ ...car, drive: "electric", acquiredOn: day(2025, 7, 1) }))).toEqual({});
  });

  it("tests the GWG and Sammelposten limits without the included VAT", () => {
    // 900 € gross with 143,70 € VAT a Kleinunternehmer could not deduct: 756,30 € net.
    expect(assetErrors(input({ method: "gwg", usefulLifeYears: null, costCent: 90_000, includedVatCent: 14_370 }))).toEqual({});
    expect(assetErrors(input({ method: "gwg", usefulLifeYears: null, costCent: 80_001 }))).toHaveProperty("costCent");
    expect(assetErrors(input({ method: "pool", usefulLifeYears: null, costCent: 25_000 }))).toHaveProperty("costCent");
    expect(assetErrors(input({ method: "pool", usefulLifeYears: null, costCent: 25_001 }))).toEqual({});
    expect(assetErrors(input({ method: "pool", usefulLifeYears: null, costCent: 100_001 }))).toHaveProperty("costCent");
  });

  it("limits § 7g to 40 % (20 % before 2024) within five years", () => {
    const special = (year: number, amountCent: number) => [{ year, amountCent }];
    expect(assetErrors(input({ specialDepreciation: special(2026, 200_000) }))).toEqual({});
    expect(assetErrors(input({ specialDepreciation: special(2026, 200_001) }))).toHaveProperty("specialDepreciation");
    expect(assetErrors(input({ specialDepreciation: special(2031, 1_000) }))).toHaveProperty("specialDepreciation");
    expect(
      assetErrors(input({ acquiredOn: day(2023, 3, 1), specialDepreciation: special(2023, 100_001) })),
    ).toHaveProperty("specialDepreciation");
  });

  it("wants a disposal after the purchase, with proceeds and a VAT rate for a sale", () => {
    expect(assetErrors(input({ disposedOn: day(2026, 1, 31), disposalKind: "scrapped" }))).toHaveProperty("disposedOn");
    expect(assetErrors(input({ disposedOn: day(2027, 1, 31), disposalKind: "sale" }))).toHaveProperty("disposalProceedsCent");
    expect(
      assetErrors(input({ disposedOn: day(2027, 1, 31), disposalKind: "sale", disposalProceedsCent: 1_000, disposalVatRate: 7 })),
    ).toHaveProperty("disposalVatRate");
  });
});

describe("normalizeAssetInput", () => {
  it("drops what the method and the disposal do not use", () => {
    const n = normalizeAssetInput(
      input({ method: "gwg", usefulLifeYears: 5, buildingRateBp: 300, specialDepreciation: [{ year: 2026, amountCent: 1 }], disposedOn: day(2027, 1, 1), disposalKind: "scrapped", disposalProceedsCent: 5, disposalVatRate: 19 }),
    );
    expect(n).toMatchObject({ usefulLifeYears: null, buildingRateBp: null, specialDepreciation: [], disposalProceedsCent: null, disposalVatRate: null });
  });

  it("gives a car a drive and takes it from anything else", () => {
    expect(normalizeAssetInput(input({ group: "vehicle" })).drive).toBe("combustion");
    expect(normalizeAssetInput(input({ drive: "electric" })).drive).toBeNull();
  });
});
