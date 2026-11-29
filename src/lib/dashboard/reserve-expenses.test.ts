import { describe, expect, it } from "vitest";
import { deductibleExpenseCent, deductsExpensesGross } from "./reserve-expenses";

const sums = { netCent: 10_000, netWithKleinunternehmerGrossCent: 11_900 };

describe("deductibleExpenseCent", () => {
  it("deducts net by default", () => {
    expect(deductibleExpenseCent(sums, false)).toBe(10_000);
  });

  it("deducts the expenses from the time as Kleinunternehmer gross when opted in", () => {
    expect(deductibleExpenseCent(sums, true)).toBe(11_900);
  });
});

describe("deductsExpensesGross", () => {
  it("ignores the gross option for a regular VAT payer", () => {
    expect(deductsExpensesGross({ isKleinunternehmer: false, taxReserveExpensesGross: true })).toBe(false);
    expect(deductsExpensesGross({ isKleinunternehmer: true, taxReserveExpensesGross: true })).toBe(true);
  });
});
