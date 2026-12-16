import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { compareVersions, isStrictVersion } from "./versions";

const script = resolve(import.meta.dirname, "../../../.github/scripts/version-newer.mjs");

const PAIRS: [string, string][] = [
  ["0.33.0", "0.32.0"],
  ["0.32.1", "0.32.0"],
  ["1.0.0", "0.99.99"],
  ["0.10.0", "0.9.0"],
  ["0.32.0", "0.32.0-rc.1"],
  ["0.32.0-rc.2", "0.32.0-rc.1"],
  ["0.32.0-rc.10", "0.32.0-rc.9"],
  ["0.32.0-rc.1", "0.32.0-beta.7"],
  ["0.32.0-rc.1.1", "0.32.0-rc.1"],
  ["0.32.0-1", "0.32.0-alpha"],
  ["0.32.0", "0.32.0"],
  ["0.32.0-rc.1", "0.32.0-rc.1"],
];

describe("compareVersions", () => {
  it.each(PAIRS)("orders %s against %s as .github/scripts/version-newer.mjs does", (a, b) => {
    const newer = (candidate: string, current: string) => execFileSync(process.execPath, [script, candidate, current], { encoding: "utf8" }).trim() === "true";

    expect(compareVersions(a, b) > 0).toBe(newer(a, b));
    expect(compareVersions(b, a) > 0).toBe(newer(b, a));
  });

  it("is zero for the same version and refuses what is no version", () => {
    expect(compareVersions("0.32.0", "0.32.0")).toBe(0);
    expect(() => compareVersions("0.32", "0.32.0")).toThrow("keine Version");
  });
});

describe("isStrictVersion", () => {
  it.each(["0.33.0", "10.20.30", "0.33.0-rc.1", "1.0.0-0"])("takes %s", (value) => expect(isStrictVersion(value)).toBe(true));
  it.each(["", "0.33", "v0.33.0", "01.2.3", "1.2.3\n", "1.2.3 ", "1.2.3+build", "1.2.3-", "../1.2.3", 3, null, `1.0.0-${"x".repeat(64)}`])("refuses %j", (value) => expect(isStrictVersion(value)).toBe(false));
});
