import { describe, expect, it } from "vitest";
import { freshnessText } from "./freshness";

const FETCHED = 1_765_000_000; // 06.12.2025, 06:46 in Berlin

describe("freshnessText", () => {
  it("says how long ago the data came, in the largest whole unit", () => {
    expect(freshnessText(FETCHED, FETCHED)).toBe("Stand: gerade eben");
    expect(freshnessText(FETCHED, FETCHED + 59)).toBe("Stand: gerade eben");
    expect(freshnessText(FETCHED, FETCHED + 60)).toBe("Stand: vor 1 Minute");
    expect(freshnessText(FETCHED, FETCHED + 59 * 60 + 59)).toBe("Stand: vor 59 Minuten");
    expect(freshnessText(FETCHED, FETCHED + 3600)).toBe("Stand: vor 1 Stunde");
    expect(freshnessText(FETCHED, FETCHED + 23 * 3600)).toBe("Stand: vor 23 Stunden");
  });

  it("names the time from a day on", () => {
    expect(freshnessText(FETCHED, FETCHED + 24 * 3600)).toBe("Stand: 06.12.2025, 06:46");
  });

  it("treats a clock set back as just now", () => {
    expect(freshnessText(FETCHED, FETCHED - 300)).toBe("Stand: gerade eben");
  });
});
