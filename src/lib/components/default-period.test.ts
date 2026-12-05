import { afterEach, describe, expect, it, vi } from "vitest";
import { periodCustom, periodForQuarter } from "$lib/dashboard/period";
import { loadDefaultPeriod, saveDefaultPeriod } from "./default-period";

function stubLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  });
  return store;
}

afterEach(() => vi.unstubAllGlobals());

describe("default period persistence", () => {
  it("round-trips a quarter", () => {
    stubLocalStorage();
    saveDefaultPeriod(periodForQuarter(2025, 3));
    expect(loadDefaultPeriod()).toEqual(periodForQuarter(2025, 3));
  });

  it("round-trips a custom period", () => {
    stubLocalStorage();
    const custom = periodCustom(1_700_000_000, 1_710_000_000);
    saveDefaultPeriod(custom);
    expect(loadDefaultPeriod()).toEqual(custom);
  });

  it("falls back to the current year on corrupt JSON", () => {
    stubLocalStorage({ dashboard_period_default: "{not json" });
    expect(loadDefaultPeriod().type).toBe("year");
  });

  it("falls back to the current year when storage is unavailable", () => {
    expect(loadDefaultPeriod().type).toBe("year");
  });
});
