import { describe, expect, it } from "vitest";
import { CURRENT_YEAR_LIMIT_CENT, limitState, percentOfLimit, PRIOR_YEAR_LIMIT_CENT } from "./kleinunternehmer-limits";

describe("limitState", () => {
  it.each([
    [PRIOR_YEAR_LIMIT_CENT, 1_999_999, "below"],
    [PRIOR_YEAR_LIMIT_CENT, 2_000_000, "near"],
    [PRIOR_YEAR_LIMIT_CENT, 2_500_000, "near"],
    [PRIOR_YEAR_LIMIT_CENT, 2_500_001, "exceeded"],
    [CURRENT_YEAR_LIMIT_CENT, 7_999_999, "below"],
    [CURRENT_YEAR_LIMIT_CENT, 10_000_000, "near"],
    [CURRENT_YEAR_LIMIT_CENT, 10_000_001, "exceeded"],
  ])("against %i cents, %i cents is %s", (limit, turnover, state) => {
    expect(limitState(turnover, limit)).toBe(state);
  });
});

describe("percentOfLimit", () => {
  it("rounds down, so 100 % only shows on the limit", () => {
    expect(percentOfLimit(9_999_999, CURRENT_YEAR_LIMIT_CENT)).toBe(99);
    expect(percentOfLimit(10_000_000, CURRENT_YEAR_LIMIT_CENT)).toBe(100);
  });
});
