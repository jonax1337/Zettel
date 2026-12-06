import { describe, expect, it } from "vitest";
import type { Op } from "./api";
import { damagedNotice, isChangeable, isDiscardable, newOpId, retryDelaySeconds, RETRY_DELAYS_SECONDS } from "./outbox.svelte";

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

describe("isChangeable", () => {
  const op = (state: Op["state"], attempted: boolean) => ({ state, attempted }) as Op;

  it("lets the user change what the server never recorded", () => {
    expect(isChangeable(op("waiting", false))).toBe(true);
    expect(isChangeable(op("rejected", false))).toBe(true);
  });

  it("lets the user drop anything not being sent right now", () => {
    expect(isDiscardable(op("waiting", true))).toBe(true);
    expect(isDiscardable(op("rejected", false))).toBe(true);
    expect(isDiscardable(op("sending", true))).toBe(false);
    expect(isDiscardable(op("sent", true))).toBe(false);
  });

  it("keeps what may already be on the server", () => {
    expect(isChangeable(op("waiting", true))).toBe(false);
    expect(isChangeable(op("sending", true))).toBe(false);
    expect(isChangeable(op("sent", true))).toBe(false);
  });
});

describe("damagedNotice", () => {
  it("names what was lost", () => {
    expect(damagedNotice(["outbox.corrupt-5.json"])).toBe(
      "Der Ausgangskorb war beschädigt und ließ sich nicht lesen. Was darin wartete, ist verloren; bitte neu erfassen.",
    );
    expect(damagedNotice(["phone-timer.corrupt-5.json", "outbox.corrupt-6.json"])).toMatch(
      /^Der Ausgangskorb und der Timer dieses Telefons waren beschädigt/,
    );
  });

  it("says nothing without set-aside files of its own", () => {
    expect(damagedNotice([])).toBeNull();
    expect(damagedNotice(["readings.corrupt-1.json"])).toBeNull();
  });
});

describe("newOpId", () => {
  it("has the server's form and differs each time", () => {
    const id = newOpId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(newOpId()).not.toBe(id);
  });
});
