import { describe, expect, it } from "vitest";
import { FAILURE_WINDOW_MS, FailureLimiter, MAX_FAILURES, MAX_TRACKED_ADDRESSES } from "./attempts";

const T0 = Date.UTC(2026, 11, 5, 12);

function failTimes(limiter: FailureLimiter, address: string, times: number, at = T0) {
  for (let i = 0; i < times; i++) limiter.fail(address, at);
}

describe("FailureLimiter", () => {
  it("turns an address away after ten failures for the rest of the window", () => {
    const limiter = new FailureLimiter();
    failTimes(limiter, "203.0.113.7", MAX_FAILURES - 1);
    expect(limiter.retryAfter("203.0.113.7", T0)).toBe(0);

    limiter.fail("203.0.113.7", T0);

    expect(MAX_FAILURES).toBe(10);
    expect(limiter.retryAfter("203.0.113.7", T0 + 60_000)).toBe(FAILURE_WINDOW_MS / 1000 - 60);
    expect(limiter.retryAfter("203.0.113.8", T0)).toBe(0);
  });

  it("forgets the failures when the window has passed", () => {
    const limiter = new FailureLimiter();
    failTimes(limiter, "203.0.113.7", MAX_FAILURES);

    expect(limiter.retryAfter("203.0.113.7", T0 + FAILURE_WINDOW_MS)).toBe(0);
    limiter.fail("203.0.113.7", T0 + FAILURE_WINDOW_MS);
    expect(limiter.retryAfter("203.0.113.7", T0 + FAILURE_WINDOW_MS)).toBe(0);
  });

  it("gives a reserved attempt back: the right password after a reservation leaves no failure", () => {
    const limiter = new FailureLimiter();
    failTimes(limiter, "203.0.113.7", MAX_FAILURES);

    limiter.forgive("203.0.113.7");

    expect(limiter.retryAfter("203.0.113.7", T0)).toBe(0);
    limiter.forgive("unknown");
    limiter.fail("203.0.113.7", T0);
    expect(limiter.retryAfter("203.0.113.7", T0)).toBeGreaterThan(0);
  });

  it("forgets every address at once, as after a reset of the password", () => {
    const limiter = new FailureLimiter();
    failTimes(limiter, "a", MAX_FAILURES);
    failTimes(limiter, "b", MAX_FAILURES);

    limiter.clear();

    expect([limiter.retryAfter("a", T0), limiter.retryAfter("b", T0), limiter.tracked]).toEqual([0, 0, 0]);
  });

  it("keeps its table bounded, dropping the oldest address first", () => {
    const limiter = new FailureLimiter();
    failTimes(limiter, "first", MAX_FAILURES);
    for (let i = 1; i < MAX_TRACKED_ADDRESSES; i++) limiter.fail(`10.0.${i >> 8}.${i & 255}`, T0 + 1);
    expect(limiter.tracked).toBe(MAX_TRACKED_ADDRESSES);

    limiter.fail("one more", T0 + 2);

    expect(limiter.tracked).toBe(MAX_TRACKED_ADDRESSES);
    expect(limiter.retryAfter("first", T0 + 2)).toBe(0);
  });

  describe("that refuses when its table is full", () => {
    const fillWithActive = (limiter: FailureLimiter) => {
      failTimes(limiter, "first", MAX_FAILURES, T0);
      for (let i = 1; i < MAX_TRACKED_ADDRESSES; i++) limiter.fail(`10.0.${i >> 8}.${i & 255}`, T0 + i);
    };

    it("turns a new address away while every entry is inside its window, and keeps the old ones as they are", () => {
      const limiter = new FailureLimiter({ onFull: "refuse" });
      fillWithActive(limiter);
      const now = T0 + MAX_TRACKED_ADDRESSES;

      expect(limiter.retryAfter("one more", now)).toBe(Math.ceil((T0 + FAILURE_WINDOW_MS - now) / 1000));
      limiter.fail("one more", now);

      expect(limiter.retryAfter("one more", now)).toBeGreaterThan(0);
      expect(limiter.tracked).toBe(MAX_TRACKED_ADDRESSES);
      expect(limiter.retryAfter("first", now)).toBeGreaterThan(0);
      expect(limiter.retryAfter("10.0.0.1", now)).toBe(0);
      limiter.fail("10.0.0.1", now);
      expect(limiter.tracked).toBe(MAX_TRACKED_ADDRESSES);
    });

    it("accepts new addresses again once the window of the oldest entries is over, dropping only the expired", () => {
      const limiter = new FailureLimiter({ onFull: "refuse" });
      fillWithActive(limiter);
      const later = T0 + FAILURE_WINDOW_MS;

      expect(limiter.retryAfter("one more", later)).toBe(0);
      limiter.fail("one more", later);

      // The expired entry made room for it and nothing else was dropped: the table is full again, of active entries.
      expect(limiter.tracked).toBe(MAX_TRACKED_ADDRESSES);
      expect(limiter.retryAfter("first", later)).toBeGreaterThan(0);
      limiter.fail("10.0.0.1", later);
      expect(limiter.tracked).toBe(MAX_TRACKED_ADDRESSES);
    });
  });
});
