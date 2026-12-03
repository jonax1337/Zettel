import { describe, expect, it } from "vitest";
import type { UstvaReport, UstvaRow } from "$lib/reports/ustva";
import { isEmptyUstvaRow, isUstvaPeriodRunning, manualEntryHint, payableLabel } from "./ustva-view";

const quarter4: UstvaReport = { period: { year: 2026, kind: "quarter", index: 4 }, dateFrom: 0, dateTo: 0, vatAccounting: "accrual", rows: [] };
const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000);

describe("isUstvaPeriodRunning", () => {
  it("is true inside the quarter, also on its last day", () => {
    expect(isUstvaPeriodRunning(quarter4, at(2026, 11, 27))).toBe(true);
    expect(isUstvaPeriodRunning(quarter4, at(2026, 12, 31))).toBe(true);
  });

  it("ends a month on its last day", () => {
    const november: UstvaReport = { ...quarter4, period: { year: 2026, kind: "month", index: 11 } };
    expect(isUstvaPeriodRunning(november, at(2026, 11, 30))).toBe(true);
    expect(isUstvaPeriodRunning(november, at(2026, 12, 1))).toBe(false);
  });

  it("is false once the quarter is over or before it starts", () => {
    expect(isUstvaPeriodRunning(quarter4, at(2027, 1, 5))).toBe(false);
    expect(isUstvaPeriodRunning(quarter4, at(2026, 9, 30))).toBe(false);
  });
});

describe("payableLabel", () => {
  it("adds bisher only while running and names a refund Erstattung", () => {
    expect(payableLabel(100, true)).toBe("Zahllast bisher");
    expect(payableLabel(100, false)).toBe("Zahllast");
    expect(payableLabel(-100, true)).toBe("Erstattung bisher");
    expect(payableLabel(-100, false)).toBe("Erstattung");
  });
});

describe("isEmptyUstvaRow", () => {
  it("treats only zero amounts as empty", () => {
    const row = (amount: number): UstvaRow => ({ kz: "81", label: "", amount, wholeEuros: true, computedFrom: "" });
    expect(isEmptyUstvaRow(row(0))).toBe(true);
    expect(isEmptyUstvaRow(row(100))).toBe(false);
  });
});

describe("manualEntryHint", () => {
  it("names Kennzahl 48 for a Kleinunternehmer who has to file the period", () => {
    expect(manualEntryHint({ kind: "kleinunternehmerOwing", payableCent: 4_560 })).toContain("Kennzahl 48");
  });

  it.each([
    ["a Kleinunternehmer without a Voranmeldung", { kind: "kleinunternehmer" } as const],
    ["Regelbesteuerung", { kind: "computed", outputVatCent: 0, inputVatCent: 0, payableCent: 0 } as const],
  ])("says nothing under %s", (_, summary) => {
    expect(manualEntryHint(summary)).toBeNull();
  });
});
