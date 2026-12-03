import { describe, expect, it } from "vitest";
import { toUnix } from "$lib/utils/date";
import { prepaymentLabel, unpaidTaxPrepayments, type PrepaymentTax, type RecordedPrepayment } from "./prepayments";

const day = (year: number, month: number, date: number) => toUnix(new Date(year, month - 1, date));

const paid = (
  tax: PrepaymentTax,
  year: number,
  quarter: number,
  amountCent = 100_000,
  paidAt = day(year, quarter * 3, 8),
): RecordedPrepayment => ({ tax, year, quarter, paidAt, amountCent });

const unpaid = (recorded: RecordedPrepayment[], state = "") =>
  unpaidTaxPrepayments(recorded, 2026, state).map((p) => `${p.tax} ${p.year}-${p.quarter}`);

describe("unpaidTaxPrepayments", () => {
  it("lists nothing without a recorded Vorauszahlung", () => {
    expect(unpaid([])).toEqual([]);
  });

  it("lists nothing for a tax whose only Vorauszahlungen are older than the previous year", () => {
    expect(unpaid([paid("income_tax", 2024, 4)])).toEqual([]);
  });

  it("lists the quarters after a recorded one that have no payment", () => {
    expect(unpaid([paid("income_tax", 2026, 1)])).toEqual(["income_tax 2026-2", "income_tax 2026-3"]);
  });

  it("stops two quarters after the newest recorded one: +2 is shown, +3 is not", () => {
    const quarters = unpaid([paid("income_tax", 2026, 1)]);
    expect(quarters).toContain("income_tax 2026-3");
    expect(quarters).not.toContain("income_tax 2026-4");
  });

  it("counts the two quarters from the newest recorded one across the turn of the year", () => {
    expect(unpaid([paid("income_tax", 2025, 4)])).toEqual(["income_tax 2026-1", "income_tax 2026-2"]);
  });

  it("keeps showing a gap between recorded quarters", () => {
    expect(unpaid([paid("income_tax", 2025, 2), paid("income_tax", 2026, 1)])).toEqual([
      "income_tax 2025-3",
      "income_tax 2025-4",
      "income_tax 2026-2",
      "income_tax 2026-3",
    ]);
  });

  it("counts a quarter as paid once a payment for that year and quarter exists", () => {
    expect(unpaid([paid("income_tax", 2026, 1), paid("income_tax", 2026, 2), paid("income_tax", 2026, 4)])).toEqual([
      "income_tax 2026-3",
    ]);
  });

  it("starts at the first recorded quarter of the previous year, not before", () => {
    expect(unpaid([paid("income_tax", 2025, 3)])).toEqual(["income_tax 2025-4", "income_tax 2026-1"]);
  });

  it("continues across the turn of the year", () => {
    expect(unpaid([paid("income_tax", 2025, 4), paid("income_tax", 2026, 1)])).toEqual([
      "income_tax 2026-2",
      "income_tax 2026-3",
    ]);
  });

  it("keeps the two taxes apart, ordered by due date, so a tax without Vorauszahlungen never shows up", () => {
    const recorded = [paid("trade_tax", 2026, 2)];
    expect(unpaid(recorded)).toEqual(["trade_tax 2026-3", "trade_tax 2026-4"]);
    expect(unpaid([...recorded, paid("income_tax", 2026, 1)])).toEqual([
      "income_tax 2026-2", // 10.6.
      "trade_tax 2026-3", // 15.8.
      "income_tax 2026-3", // 10.9.
      "trade_tax 2026-4", // 15.11.
    ]);
  });

  it("expects the amount of the most recent Vorauszahlung of the same tax", () => {
    const recorded = [
      paid("income_tax", 2025, 4, 150_000),
      paid("income_tax", 2026, 1, 200_000),
      paid("trade_tax", 2026, 1, 40_000),
    ];
    const byTax = Object.fromEntries(unpaidTaxPrepayments(recorded, 2026, "").map((p) => [p.tax, p.expectedCent]));
    expect(byTax).toEqual({ income_tax: 200_000, trade_tax: 40_000 });
  });

  it("finds the most recent Vorauszahlung whatever order they are recorded in", () => {
    const recorded = [paid("income_tax", 2026, 2, 250_000), paid("income_tax", 2025, 4, 150_000), paid("income_tax", 2026, 1, 200_000)];
    expect(unpaidTaxPrepayments(recorded, 2026, "")[0].expectedCent).toBe(250_000);
  });

  it("takes the later payment when two are recorded for the same quarter", () => {
    const recorded = [
      paid("income_tax", 2026, 1, 100_000, day(2026, 3, 10)),
      paid("income_tax", 2026, 1, 120_000, day(2026, 3, 20)),
    ];
    expect(unpaidTaxPrepayments(recorded, 2026, "")[0].expectedCent).toBe(120_000);
  });

  it("dates each by the Land of the Finanzamt", () => {
    const [q3] = unpaidTaxPrepayments([paid("trade_tax", 2025, 2)], 2025, "");
    const [q3InSaarland] = unpaidTaxPrepayments([paid("trade_tax", 2025, 2)], 2025, "SL");
    expect(q3).toMatchObject({ quarter: 3, dueDate: day(2025, 8, 15) });
    expect(q3InSaarland).toMatchObject({ quarter: 3, dueDate: day(2025, 8, 18) }); // Mariä Himmelfahrt
  });

  it("is ordered by due date across the taxes", () => {
    const dates = unpaidTaxPrepayments([paid("income_tax", 2026, 1), paid("trade_tax", 2026, 1)], 2026, "").map((p) => p.dueDate);
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
  });
});

describe("prepaymentLabel", () => {
  it("names the tax, the quarter and the year", () => {
    expect(prepaymentLabel("income_tax", 2026, 1)).toBe("ESt-Vorauszahlung 1. Quartal 2026");
    expect(prepaymentLabel("trade_tax", 2026, 4)).toBe("GewSt-Vorauszahlung 4. Quartal 2026");
  });
});
