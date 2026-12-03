import { describe, expect, it } from "vitest";
import type { VatPeriod } from "$lib/reports/vat-period";
import { toUnix } from "$lib/utils/date";
import {
  annualReturnDueDate,
  specialPrepaymentDueDate,
  taxPrepaymentDueDate,
  vatReturnDueDate,
  zmDueDate,
} from "./deadlines";

const day = (year: number, month: number, date: number) => toUnix(new Date(year, month - 1, date));
const month = (year: number, index: number): VatPeriod => ({ year, kind: "month", index });
const quarter = (year: number, index: number): VatPeriod => ({ year, kind: "quarter", index });

describe("vatReturnDueDate", () => {
  it("is the tenth of the month after the period", () => {
    expect(vatReturnDueDate(month(2026, 10), false, "")).toBe(day(2026, 11, 10));
    expect(vatReturnDueDate(quarter(2026, 4), false, "")).toBe(day(2027, 1, 11)); // 10.1.2027 is a Sunday
    expect(vatReturnDueDate(quarter(2026, 1), false, "")).toBe(day(2026, 4, 10));
  });

  it("moves from a weekend to the Monday", () => {
    expect(vatReturnDueDate(month(2026, 9), false, "")).toBe(day(2026, 10, 12)); // 10.10.2026 is a Saturday
  });

  it("moves from a holiday to the next working day", () => {
    expect(vatReturnDueDate(quarter(2023, 1), false, "")).toBe(day(2023, 4, 11)); // Ostermontag
    expect(vatReturnDueDate(month(2029, 4), false, "")).toBe(day(2029, 5, 11)); // Christi Himmelfahrt
  });
});

describe("vatReturnDueDate with a Dauerfristverlängerung", () => {
  it("is a month later, moved off weekends and holidays the same way", () => {
    expect(vatReturnDueDate(month(2026, 10), true, "")).toBe(day(2026, 12, 10));
    expect(vatReturnDueDate(month(2026, 11), true, "")).toBe(day(2027, 1, 11)); // 10.1.2027 is a Sunday
    expect(vatReturnDueDate(quarter(2026, 4), true, "")).toBe(day(2027, 2, 10));
  });
});

describe("specialPrepaymentDueDate", () => {
  it("is 10 February, or the next working day", () => {
    expect(specialPrepaymentDueDate(2027, "")).toBe(day(2027, 2, 10));
    expect(specialPrepaymentDueDate(2029, "")).toBe(day(2029, 2, 12)); // 10.2.2029 is a Saturday
  });
});

describe("zmDueDate", () => {
  it("is the 25th after the period, moved to the next working day", () => {
    // 25.4.2026 is a Saturday.
    expect(zmDueDate({ year: 2026, firstMonth: 1, lastMonth: 3 }, "")).toBe(day(2026, 4, 27));
    expect(zmDueDate({ year: 2026, firstMonth: 5, lastMonth: 5 }, "")).toBe(day(2026, 6, 25));
    expect(zmDueDate({ year: 2025, firstMonth: 10, lastMonth: 12 }, "")).toBe(day(2026, 1, 26));
  });
});

describe("taxPrepaymentDueDate", () => {
  it("is 10 March, June, September and December for Einkommensteuer (§ 37 Abs. 1 EStG)", () => {
    expect([1, 2, 3, 4].map((q) => taxPrepaymentDueDate("income_tax", 2026, q, ""))).toEqual([
      day(2026, 3, 10),
      day(2026, 6, 10),
      day(2026, 9, 10),
      day(2026, 12, 10),
    ]);
  });

  it("is 15 February, May, August and November for Gewerbesteuer (§ 19 Abs. 1 GewStG), moved off weekends", () => {
    expect([1, 2, 3, 4].map((q) => taxPrepaymentDueDate("trade_tax", 2026, q, ""))).toEqual([
      day(2026, 2, 16), // 15.2.2026 is a Sunday
      day(2026, 5, 15),
      day(2026, 8, 17), // 15.8.2026 is a Saturday
      day(2026, 11, 16), // 15.11.2026 is a Sunday
    ]);
  });

  it("moves an Einkommensteuer date from a Saturday to the Monday", () => {
    expect(taxPrepaymentDueDate("income_tax", 2029, 1, "")).toBe(day(2029, 3, 12)); // 10.3.2029 is a Saturday
  });
});

describe("annualReturnDueDate", () => {
  it("is 31 July of the following year (§ 149 Abs. 2 Satz 1 AO), as the Finanzministerium Rheinland-Pfalz lists it", () => {
    expect(annualReturnDueDate(2024, "")).toBe(day(2025, 7, 31));
    expect(annualReturnDueDate(2025, "")).toBe(day(2026, 7, 31));
  });

  it("moves from a Saturday to the Monday", () => {
    expect(annualReturnDueDate(2026, "")).toBe(day(2027, 8, 2)); // 31.7.2027 is a Saturday
  });
});

describe("a holiday of the Land of the Finanzamt", () => {
  it("moves the Gewerbesteuer date of 15 August in the Saarland, where it is Mariä Himmelfahrt", () => {
    expect(taxPrepaymentDueDate("trade_tax", 2025, 3, "")).toBe(day(2025, 8, 15)); // a Friday
    expect(taxPrepaymentDueDate("trade_tax", 2025, 3, "SL")).toBe(day(2025, 8, 18));
    expect(taxPrepaymentDueDate("trade_tax", 2029, 3, "SL")).toBe(day(2029, 8, 16)); // 15.8.2029 is a Wednesday
  });

  it("keeps it in Bavaria, where Mariä Himmelfahrt holds only in some Gemeinden", () => {
    expect(taxPrepaymentDueDate("trade_tax", 2025, 3, "BY")).toBe(day(2025, 8, 15));
  });

  it("keeps the date in a Land without a holiday that day and without a Land", () => {
    expect(taxPrepaymentDueDate("trade_tax", 2025, 3, "BE")).toBe(day(2025, 8, 15));
    expect(taxPrepaymentDueDate("trade_tax", 2025, 3, "XX")).toBe(day(2025, 8, 15));
  });

  // Fronleichnam falls on the 10th of June in 2066 and on the 25th of May in 2062.
  it("moves a Voranmeldung, a Vorauszahlung and a Zusammenfassende Meldung off Fronleichnam in BW, BY, HE, NW, RP and SL", () => {
    for (const state of ["BW", "BY", "HE", "NW", "RP", "SL"]) {
      expect(vatReturnDueDate(month(2066, 5), false, state)).toBe(day(2066, 6, 11));
      expect(taxPrepaymentDueDate("income_tax", 2066, 2, state)).toBe(day(2066, 6, 11));
      expect(zmDueDate({ year: 2062, firstMonth: 4, lastMonth: 4 }, state)).toBe(day(2062, 5, 26));
    }
    expect(vatReturnDueDate(month(2066, 5), false, "")).toBe(day(2066, 6, 10));
    expect(taxPrepaymentDueDate("income_tax", 2066, 2, "SN")).toBe(day(2066, 6, 10));
    expect(zmDueDate({ year: 2062, firstMonth: 4, lastMonth: 4 }, "")).toBe(day(2062, 5, 25));
  });

  it("moves the Sondervorauszahlung the same way", () => {
    expect(specialPrepaymentDueDate(2027, "BW")).toBe(day(2027, 2, 10));
  });
});
