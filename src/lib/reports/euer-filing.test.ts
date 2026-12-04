import { describe, expect, it } from "vitest";
import type { EuerReport } from "./euer";
import { euerFiledValues, sameAnnualFiledValues } from "./euer-filing";

function reportWith(lines: [string, number | null][], surplusCent: number): EuerReport {
  return {
    lines: lines.map(([kz, amountCent]) => ({ kz, amountCent })),
    surplusCent,
  } as EuerReport;
}

describe("euerFiledValues", () => {
  it("keeps every Kennzahl with an amount, zero included, and the surplus as the result", () => {
    const report = reportWith(
      [
        ["112", 500_000],
        ["141", null],
        ["186", 0],
        ["199", 120_000],
      ],
      380_000,
    );

    expect(euerFiledValues(report)).toEqual({ resultCent: 380_000, kennzahlen: { "112": 500_000, "186": 0, "199": 120_000 } });
  });

  it("leaves out the Allgemeine Angaben, so a filing from before Kz 104 still matches", () => {
    const report: EuerReport = {
      ...reportWith([["112", 500_000]], 500_000),
      general: [{ key: "owner", line: "9", kz: "104", label: "Betriebsinhaber", amountCent: null, text: "1 = Steuerpflichtige Person" }],
    };

    expect(euerFiledValues(report).kennzahlen).toEqual({ "112": 500_000 });
  });
});

describe("sameAnnualFiledValues", () => {
  const filed = { resultCent: 380_000, kennzahlen: { "112": 500_000, "199": 120_000 } };

  it("accepts the same figures in another key order", () => {
    expect(sameAnnualFiledValues(filed, { resultCent: 380_000, kennzahlen: { "199": 120_000, "112": 500_000 } })).toBe(true);
  });

  it.each([
    ["a changed amount", { resultCent: 380_000, kennzahlen: { "112": 500_001, "199": 120_000 } }],
    ["a new Kennzahl", { resultCent: 380_000, kennzahlen: { "112": 500_000, "199": 120_000, "185": 0 } }],
    ["a missing Kennzahl", { resultCent: 380_000, kennzahlen: { "112": 500_000 } }],
    ["another result", { resultCent: 0, kennzahlen: { "112": 500_000, "199": 120_000 } }],
  ])("rejects %s", (_, current) => {
    expect(sameAnnualFiledValues(filed, current)).toBe(false);
  });

  it("does not count Kennzahl 236 as changed against a filing recorded before Zettel filled it", () => {
    const vatReturn = { resultCent: 4_560, kennzahlen: { "846": 24_000, "847": 4_560 } };
    const current = { resultCent: 4_560, kennzahlen: { "846": 24_000, "847": 4_560, "236": 824_500 } };

    expect(sameAnnualFiledValues(vatReturn, current)).toBe(true);
    expect(sameAnnualFiledValues(current, current)).toBe(true);
    expect(sameAnnualFiledValues(current, { ...current, kennzahlen: { ...current.kennzahlen, "236": 800_000 } })).toBe(false);
  });
});
