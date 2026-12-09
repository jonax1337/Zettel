import { describe, expect, it } from "vitest";
import {
  allowsPrivateUse,
  hadInputVatDeduction,
  heldInYear,
  privateUseValueCent,
  privateUseVatBaseOfAssetCent,
  type PrivateUseAsset,
} from "./asset-private-use";

const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

/** 2.000 € net, bought 15 March 2025 with Vorsteuerabzug, linear over three years. */
const notebook = (overrides: Partial<PrivateUseAsset> = {}): PrivateUseAsset => ({
  group: "office",
  method: "linear",
  acquiredOn: at(2025, 3, 15),
  contributed: false,
  costCent: 200_000,
  includedVatCent: 0,
  usefulLifeYears: 3,
  buildingRateBp: null,
  specialDepreciation: [],
  disposedOn: null,
  ...overrides,
});

describe("privateUseValueCent", () => {
  it("takes the private share of the year's AfA", () => {
    // AfA 2025: 2.000 € × 10/36 = 555,56 €, 20 % = 111,11 €; 2026: 666,66 € (12/36, cumulative rounding), 20 % = 133,33 €
    expect(privateUseValueCent(notebook(), 2025, 20)).toBe(11_111);
    expect(privateUseValueCent(notebook(), 2026, 20)).toBe(13_333);
  });

  it("is 0 once the asset is written off", () => {
    expect(privateUseValueCent(notebook(), 2029, 20)).toBe(0);
  });
});

describe("privateUseVatBaseOfAssetCent", () => {
  it("spreads a purchase from 500 € over the five years of § 15a UStG, not over the useful life", () => {
    // 2.000 € × 10/60 × 20 % = 66,67 €; a full year 2.000 € × 12/60 × 20 % = 80,00 €
    expect(privateUseVatBaseOfAssetCent(notebook(), 2025, 20)).toBe(6_667);
    expect(privateUseVatBaseOfAssetCent(notebook(), 2026, 20)).toBe(8_000);
  });

  it("ends with the 60th month and with the month of disposal", () => {
    // March 2025 to February 2030: two months in 2030
    expect(privateUseVatBaseOfAssetCent(notebook(), 2030, 20)).toBe(1_333);
    expect(privateUseVatBaseOfAssetCent(notebook(), 2031, 20)).toBe(0);
    // Sold in June 2026: January to June
    expect(privateUseVatBaseOfAssetCent(notebook({ disposedOn: at(2026, 6, 10) }), 2026, 20)).toBe(4_000);
  });

  it("counts a purchase below 500 € net in the year of purchase only", () => {
    const camera = notebook({ costCent: 49_999, method: "gwg", usefulLifeYears: null });
    expect(privateUseVatBaseOfAssetCent(camera, 2025, 20)).toBe(10_000);
    expect(privateUseVatBaseOfAssetCent(camera, 2026, 20)).toBe(0);
  });

  it("leaves out the VAT that is part of the cost", () => {
    const withVat = notebook({ costCent: 238_000, includedVatCent: 38_000 });
    expect(privateUseVatBaseOfAssetCent(withVat, 2026, 20)).toBe(8_000);
  });
});

describe("hadInputVatDeduction", () => {
  it("assumes Vorsteuerabzug for a purchase without VAT in the cost", () => {
    expect(hadInputVatDeduction(notebook())).toBe(true);
    expect(hadInputVatDeduction(notebook({ includedVatCent: 22_990 }))).toBe(false);
    expect(hadInputVatDeduction(notebook({ contributed: true }))).toBe(false);
  });
});

describe("allowsPrivateUse and heldInYear", () => {
  it.each([
    ["office", true],
    ["other", true],
    ["vehicle", false],
    ["intangible", false],
    ["office_building", false],
  ] as const)("%s: %s", (group, allowed) => {
    expect(allowsPrivateUse({ group })).toBe(allowed);
  });

  it("holds the asset from the year of purchase to the year of disposal", () => {
    const sold = notebook({ disposedOn: at(2027, 1, 31) });
    expect([2024, 2025, 2027, 2028].map((year) => heldInYear(sold, year))).toEqual([false, true, true, false]);
  });
});
