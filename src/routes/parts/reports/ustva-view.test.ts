import { describe, expect, it } from "vitest";
import type { LoadedUstva, UstvaReport, UstvaRow, UstvaSummary } from "$lib/reports/ustva";
import { directFilingBlock, isEmptyUstvaRow, isUstvaPeriodRunning, manualEntryHint, payableLabel } from "./ustva-view";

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
  /** A period whose Kennzahlen are zero except the given ones. */
  const loaded = (summary: UstvaSummary, amounts: Record<string, number> = {}, partlyKleinunternehmer = false): LoadedUstva => ({
    report: {
      ...quarter4,
      rows: ["47", "85", "89", "93", "66"].map((kz) => ({ kz, label: "", amount: amounts[kz] ?? 0, wholeEuros: false, computedFrom: "" })),
    },
    summary,
    partlyKleinunternehmer,
  });
  const owing = (payableCent: number): UstvaSummary => ({ kind: "kleinunternehmerOwing", payableCent });
  const computed: UstvaSummary = { kind: "computed", outputVatCent: 0, inputVatCent: 0, payableCent: 0 };

  it.each([
    ["§ 13b tax from the EU", "47"],
    ["§ 13b tax from a third country", "85"],
    ["an Erwerb at 19 %", "89"],
    ["an Erwerb at 7 %", "93"],
  ])("names Kennzahl 48 for a Kleinunternehmer who files the period for %s", (_, kz) => {
    expect(manualEntryHint(loaded(owing(4_560), { [kz]: 4_560 }))).toContain("in Kennzahl 48 (hier deine Umsätze als Kleinunternehmer:in)");
  });

  it("names Kennzahl 48 for a period with both § 13b tax and a Skonto", () => {
    expect(manualEntryHint(loaded(owing(9_462), { "47": 9_500, "66": -38 }))).toContain("Kennzahl 48");
  });

  it("names Kennzahl 48 for the Umsätze before or after a change of status within the period", () => {
    expect(manualEntryHint(loaded(computed, {}, true))).toContain("in Kennzahl 48 (hier die Umsätze aus der Zeit als Kleinunternehmer:in)");
  });

  it.each([
    ["a Kleinunternehmer without a Voranmeldung", loaded({ kind: "kleinunternehmer" })],
    ["a Kleinunternehmer filing only for Vorsteuer a Skonto takes back (§ 17 UStG)", loaded(owing(38), { "66": -38 })],
    ["Regelbesteuerung throughout", loaded(computed)],
  ])("says nothing for %s", (_, period) => {
    expect(manualEntryHint(period)).toBeNull();
  });

  it("blocks a direct send to ELSTER exactly when Kennzahl 48 needs hand entry", () => {
    expect(directFilingBlock(loaded(computed, {}, true))).toContain("Kennzahl 48");
    expect(directFilingBlock(loaded(computed))).toBeNull();
  });
});
