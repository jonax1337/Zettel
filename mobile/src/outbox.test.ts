import { describe, expect, it } from "vitest";
import { retryDelaySeconds, RETRY_DELAYS_SECONDS } from "./outbox.svelte";

describe("retryDelaySeconds", () => {
  it("grows with each failed run and stays at the last pause", () => {
    expect([1, 2, 3, 4, 5, 6].map(retryDelaySeconds)).toEqual(RETRY_DELAYS_SECONDS);
    expect(retryDelaySeconds(7)).toBe(300);
    expect(retryDelaySeconds(50)).toBe(300);
  });

  it("starts with the first pause", () => {
    expect(retryDelaySeconds(0)).toBe(5);
  });
});
