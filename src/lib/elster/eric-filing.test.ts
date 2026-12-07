import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import { annualEricFiling, zmEricFiling, type EricSubmission } from "./eric";

const SUBMISSION: EricSubmission = {
  return: { kind: "ust", year: 2025 },
  payload: "<E50/>",
  taxOffice: "1197",
  supplier: "Müller IT-Services",
};

describe("annualEricFiling", () => {
  it("sends what the page built and records its figures as an annual return", () => {
    const values = { resultCent: 179_976, kennzahlen: { "816": 179_976 } };
    const filing = annualEricFiling({ kind: "vat_return", year: 2025, values, isCorrection: true }, () => SUBMISSION);

    expect(filing.submission("00000")).toBe(SUBMISSION);
    expect(filing.record).toEqual({
      table: "annual",
      filing: { kind: "vat_return", year: 2025, resultCent: 179_976, kennzahlen: { "816": 179_976 }, isCorrection: true },
    });
  });
});

describe("zmEricFiling", () => {
  it("records every line the BZSt has after the send", () => {
    const period = { year: 2025, firstMonth: 7, lastMonth: 9 };
    const lines = [{ countryCode: "PL", vatNumber: "5630292567", kind: "L" as const, amountCent: 1_234_500 }];
    const report = { period, lines, problems: [], periodHints: [] };
    const first = zmEricFiling({ report, filedLines: null, settings: {} as Settings });
    const correction = zmEricFiling({ report, filedLines: [], settings: {} as Settings });

    expect(first.record).toEqual({ table: "zm", filing: { period, lines, isCorrection: false } });
    expect(correction.record).toMatchObject({ filing: { isCorrection: true } });
  });
});
