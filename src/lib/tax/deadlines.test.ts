import { describe, expect, it } from "vitest";
import type { VatPeriod } from "$lib/reports/vat-period";
import { toUnix } from "$lib/utils/date";
import { easterSunday, isNationwideHoliday, specialPrepaymentDueDate, vatReturnDueDate, zmDueDate } from "./deadlines";

const day = (year: number, month: number, date: number) => toUnix(new Date(year, month - 1, date));
const month = (year: number, index: number): VatPeriod => ({ year, kind: "month", index });
const quarter = (year: number, index: number): VatPeriod => ({ year, kind: "quarter", index });

describe("easterSunday", () => {
  it("matches the calendar", () => {
    expect([2023, 2024, 2026, 2029].map((y) => easterSunday(y).toDateString())).toEqual([
      new Date(2023, 3, 9).toDateString(),
      new Date(2024, 2, 31).toDateString(),
      new Date(2026, 3, 5).toDateString(),
      new Date(2029, 3, 1).toDateString(),
    ]);
  });
});

describe("isNationwideHoliday", () => {
  it("knows the fixed and the Easter holidays, not the ones of single Länder", () => {
    expect(isNationwideHoliday(new Date(2026, 9, 3))).toBe(true);
    expect(isNationwideHoliday(new Date(2026, 3, 3))).toBe(true); // Karfreitag
    expect(isNationwideHoliday(new Date(2026, 4, 25))).toBe(true); // Pfingstmontag
    expect(isNationwideHoliday(new Date(2026, 5, 4))).toBe(false); // Fronleichnam, not nationwide
    expect(isNationwideHoliday(new Date(2026, 3, 10))).toBe(false);
  });
});

describe("vatReturnDueDate", () => {
  it("is the tenth of the month after the period", () => {
    expect(vatReturnDueDate(month(2026, 10), false)).toBe(day(2026, 11, 10));
    expect(vatReturnDueDate(quarter(2026, 4), false)).toBe(day(2027, 1, 11)); // 10.1.2027 is a Sunday
    expect(vatReturnDueDate(quarter(2026, 1), false)).toBe(day(2026, 4, 10));
  });

  it("moves from a weekend to the Monday", () => {
    expect(vatReturnDueDate(month(2026, 9), false)).toBe(day(2026, 10, 12)); // 10.10.2026 is a Saturday
  });

  it("moves from a holiday to the next working day", () => {
    expect(vatReturnDueDate(quarter(2023, 1), false)).toBe(day(2023, 4, 11)); // Ostermontag
    expect(vatReturnDueDate(month(2029, 4), false)).toBe(day(2029, 5, 11)); // Christi Himmelfahrt
  });
});

describe("vatReturnDueDate with a Dauerfristverlängerung", () => {
  it("is a month later, moved off weekends and holidays the same way", () => {
    expect(vatReturnDueDate(month(2026, 10), true)).toBe(day(2026, 12, 10));
    expect(vatReturnDueDate(month(2026, 11), true)).toBe(day(2027, 1, 11)); // 10.1.2027 is a Sunday
    expect(vatReturnDueDate(quarter(2026, 4), true)).toBe(day(2027, 2, 10));
  });
});

describe("specialPrepaymentDueDate", () => {
  it("is 10 February, or the next working day", () => {
    expect(specialPrepaymentDueDate(2027)).toBe(day(2027, 2, 10));
    expect(specialPrepaymentDueDate(2029)).toBe(day(2029, 2, 12)); // 10.2.2029 is a Saturday
  });
});

describe("zmDueDate", () => {
  it("is the 25th after the period, moved to the next working day", () => {
    // 25.4.2026 is a Saturday.
    expect(zmDueDate({ year: 2026, firstMonth: 1, lastMonth: 3 })).toBe(day(2026, 4, 27));
    expect(zmDueDate({ year: 2026, firstMonth: 5, lastMonth: 5 })).toBe(day(2026, 6, 25));
    expect(zmDueDate({ year: 2025, firstMonth: 10, lastMonth: 12 })).toBe(day(2026, 1, 26));
  });
});
