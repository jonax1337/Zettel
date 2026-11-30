import { describe, expect, it } from "vitest";
import { toUnix } from "$lib/utils/date";
import {
  elsterZeitraum,
  vatPeriodContaining,
  vatPeriodKind,
  vatPeriodLabel,
  vatPeriodPhrase,
  vatPeriodsOfYear,
  vatPeriodSpan,
} from "./vat-period";

describe("VAT periods", () => {
  it("shows quarters unless the Voranmeldung is monthly", () => {
    expect(vatPeriodKind("month")).toBe("month");
    expect(vatPeriodKind("quarter")).toBe("quarter");
    expect(vatPeriodKind("none")).toBe("quarter");
  });

  it("codes months as 01 to 12 and quarters as 41 to 44, as ELSTER does", () => {
    expect(vatPeriodsOfYear(2026, "month").map(elsterZeitraum)).toEqual([
      "01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12",
    ]);
    expect(vatPeriodsOfYear(2026, "quarter").map(elsterZeitraum)).toEqual(["41", "42", "43", "44"]);
  });

  it("finds the period a day falls in", () => {
    const day = new Date(2026, 10, 30);
    expect(vatPeriodContaining(day, "month")).toEqual({ year: 2026, kind: "month", index: 11 });
    expect(vatPeriodContaining(day, "quarter")).toEqual({ year: 2026, kind: "quarter", index: 4 });
  });

  it("spans a month or a quarter in local time", () => {
    expect(vatPeriodSpan({ year: 2026, kind: "month", index: 2 })).toMatchObject({
      start: toUnix(new Date(2026, 1, 1)),
      end: toUnix(new Date(2026, 2, 1)),
    });
    expect(vatPeriodSpan({ year: 2026, kind: "quarter", index: 4 })).toMatchObject({
      start: toUnix(new Date(2026, 9, 1)),
      end: toUnix(new Date(2027, 0, 1)),
    });
  });

  it("names the period for labels and running text", () => {
    expect(vatPeriodLabel({ year: 2026, kind: "month", index: 3 })).toBe("März 2026");
    expect(vatPeriodLabel({ year: 2026, kind: "quarter", index: 1 })).toBe("Q1 2026");
    expect(vatPeriodPhrase({ year: 2026, kind: "month", index: 3 })).toBe("im März");
    expect(vatPeriodPhrase({ year: 2026, kind: "quarter", index: 2 })).toBe("im 2. Quartal");
  });
});
