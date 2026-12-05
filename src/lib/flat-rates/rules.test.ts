import { describe, expect, it } from "vitest";
import {
  commuteDayCent,
  computeFlatRateAmounts,
  flatRateErrors,
  listPriceBasisCent,
  normalizeFlatRateInput,
  ratesFor,
  type FlatRateInput,
} from "./rules";

const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

const input = (overrides: Partial<FlatRateInput> = {}): FlatRateInput => ({
  type: "home_office_day",
  entryDate: at(2026, 6, 30),
  quantity: 1,
  distanceKm: null,
  listPriceCent: null,
  listPricePercent: null,
  workDays: null,
  assetId: null,
  vatOnPrivateUse: false,
  description: null,
  notes: null,
  ...overrides,
});

describe("computeFlatRateAmounts", () => {
  it.each([
    ["home_office_day", 10, 6_000],
    ["study_annual", 12, 126_000],
    ["meals_partial", 3, 4_200],
    ["meals_full", 2, 5_600],
    ["private_car_trips", 250, 7_500],
  ] as const)("computes %s from its quantity", (type, quantity, expected) => {
    expect(computeFlatRateAmounts(input({ type, quantity })).amountCent).toBe(expected);
  });

  it("computes the Entfernungspauschale 2026 with 0,38 € from the first kilometre", () => {
    expect(computeFlatRateAmounts(input({ type: "commute", quantity: 10, distanceKm: 25 })).amountCent).toBe(10 * 25 * 38);
  });

  it("computes the Entfernungspauschale 2025 with 0,30 € up to 20 km and 0,38 € beyond", () => {
    const entry = input({ type: "commute", entryDate: at(2025, 6, 30), quantity: 10, distanceKm: 25 });
    expect(computeFlatRateAmounts(entry).amountCent).toBe(10 * (20 * 30 + 5 * 38));
  });

  it("uses only the lower rate up to the threshold", () => {
    expect(commuteDayCent(20, ratesFor(2025).rates)).toBe(600);
    expect(commuteDayCent(21, ratesFor(2025).rates)).toBe(638);
  });

  it("computes the private use as 1 % of the list price per month, rounded down to full 100 €", () => {
    const entry = input({ type: "company_car_private_use", quantity: 12, listPriceCent: 4_005_000, listPricePercent: 100 });
    expect(computeFlatRateAmounts(entry).amountCent).toBe(480_000);
  });

  it("rounds down after taking the quarter of an electric car's list price", () => {
    expect(listPriceBasisCent(8_030_000, 25)).toBe(2_000_000);
    expect(listPriceBasisCent(5_999_900, 50)).toBe(2_990_000);
  });

  it("computes the 0,03 % reduction and the Entfernungspauschale of the company car", () => {
    const entry = input({
      type: "company_car_commute",
      quantity: 12,
      distanceKm: 20,
      listPriceCent: 3_000_000,
      listPricePercent: 100,
      workDays: 220,
    });
    expect(computeFlatRateAmounts(entry)).toEqual({ amountCent: 216_000, allowanceCent: 220 * 20 * 38, vatBaseCent: null });
  });
});

describe("ratesFor", () => {
  it("knows 2025 and 2026 and falls back to the nearest year for others", () => {
    expect(ratesFor(2025)).toMatchObject({ year: 2025, exact: true });
    expect(ratesFor(2027)).toMatchObject({ year: 2026, exact: false });
    expect(ratesFor(2020)).toMatchObject({ year: 2025, exact: false });
  });
});

describe("flatRateErrors", () => {
  it("accepts a complete entry", () => {
    expect(flatRateErrors(input())).toEqual({});
  });

  it("asks for a whole positive quantity and at most twelve months", () => {
    expect(flatRateErrors(input({ quantity: 0 })).quantity).toBeDefined();
    expect(flatRateErrors(input({ type: "study_annual", quantity: 13 })).quantity).toMatch(/12 Monate/);
    expect(flatRateErrors(input({ type: "home_office_day", quantity: 200 })).quantity).toBeUndefined();
  });

  it("asks for at most 366 days, also at the place of business", () => {
    expect(flatRateErrors(input({ quantity: 367 })).quantity).toMatch(/366 Tage/);
    expect(flatRateErrors(input({ type: "private_car_trips", quantity: 12_000 })).quantity).toBeUndefined();
    const car = input({ type: "company_car_commute", quantity: 12, distanceKm: 10, listPriceCent: 3_000_000, listPricePercent: 100, workDays: 400 });
    expect(flatRateErrors(car).workDays).toMatch(/366 Tage/);
  });

  it("asks for the distance, the list price and the work days where the type needs them", () => {
    expect(flatRateErrors(input({ type: "commute" })).distanceKm).toBeDefined();
    const car = flatRateErrors(input({ type: "company_car_commute", distanceKm: 10 }));
    expect([car.listPriceCent, car.workDays]).toEqual([expect.any(String), expect.any(String)]);
  });

  it("refuses a list price that rounds down to nothing", () => {
    const entry = input({ type: "company_car_private_use", listPriceCent: 5_000, listPricePercent: 100 });
    expect(flatRateErrors(entry).listPriceCent).toMatch(/100 €/);
  });
});

describe("normalizeFlatRateInput", () => {
  it("drops the fields another type left behind", () => {
    const entry = normalizeFlatRateInput(
      input({ distanceKm: 30, listPriceCent: 3_000_000, listPricePercent: 50, workDays: 10, description: "  " }),
    );
    expect(entry).toMatchObject({ distanceKm: null, listPriceCent: null, listPricePercent: null, workDays: null, description: null });
  });

  it("defaults the share of the list price to the full price", () => {
    expect(normalizeFlatRateInput(input({ type: "company_car_private_use", listPriceCent: 1 })).listPricePercent).toBe(100);
  });
});
