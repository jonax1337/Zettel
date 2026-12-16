import { describe, expect, it } from "vitest";
import { compareVersions, parseVersion, versionLabel } from "./version-order";

describe("parseVersion", () => {
  it.each(["0.32.0", "1.0.0-rc.1", "10.20.30", "1.2.3-beta", "1.2.3-0.x-y.7", "1.2.3+build.5", "1.2.3-rc.1+build"])("reads %s", (version) => {
    expect(parseVersion(version)).not.toBeNull();
  });

  it.each(["", "latest", "1", "1.2", "v1.2.3", "01.2.3", "1.02.3", "1.2.3-", "1.2.3-01", "1.2.3-rc..1", "1.2.3.4", " 1.2.3", "1.2.3\n", "1.2.3+", "<b>"])(
    "rejects %j",
    (version) => {
      expect(parseVersion(version)).toBeNull();
    },
  );

  it("keeps numbers apart from words and does not lose digits of large numbers", () => {
    expect(parseVersion("1.2.3-rc.10")?.pre).toEqual(["rc", 10n]);
    expect(parseVersion("9007199254740993.0.0")?.core[0]).toBe(9007199254740993n);
  });
});

describe("compareVersions", () => {
  it("orders by major, minor and patch as numbers", () => {
    expect(compareVersions("0.32.0", "0.31.0")).toBeGreaterThan(0);
    expect(compareVersions("0.9.0", "0.10.0")).toBeLessThan(0);
    expect(compareVersions("1.0.0", "0.99.99")).toBeGreaterThan(0);
    expect(compareVersions("0.31.1", "0.31.0")).toBeGreaterThan(0);
    expect(compareVersions("0.31.0", "0.31.0")).toBe(0);
  });

  it("puts a pre-release before the release of its version and after the release before", () => {
    expect(compareVersions("0.32.0-rc.1", "0.32.0")).toBeLessThan(0);
    expect(compareVersions("0.32.0", "0.32.0-rc.3")).toBeGreaterThan(0);
    expect(compareVersions("0.32.0-rc.1", "0.31.9")).toBeGreaterThan(0);
  });

  it("orders the parts of a pre-release one by one, numbers as numbers and before words", () => {
    expect(compareVersions("1.0.0-rc.2", "1.0.0-rc.10")).toBeLessThan(0);
    expect(compareVersions("1.0.0-alpha", "1.0.0-beta")).toBeLessThan(0);
    expect(compareVersions("1.0.0-1", "1.0.0-alpha")).toBeLessThan(0);
    expect(compareVersions("1.0.0-rc", "1.0.0-rc.1")).toBeLessThan(0);
  });

  it("does not count build metadata", () => {
    expect(compareVersions("1.2.3+a", "1.2.3+b")).toBe(0);
  });

  it("is the order update-feed.yml sorts the beta feed by", () => {
    const ascending = ["0.31.0", "0.32.0-beta.1", "0.32.0-rc.1", "0.32.0-rc.2", "0.32.0-rc.10", "0.32.0", "0.32.1-rc.1", "0.32.1", "0.100.0"];
    const shuffled = [...ascending].reverse();
    expect(shuffled.sort(compareVersions)).toEqual(ascending);
  });

  it("refuses what is no version, whichever side it is on", () => {
    expect(() => compareVersions("latest", "1.0.0")).toThrow('"latest" ist keine Version.');
    expect(() => compareVersions("1.0.0", "1.0")).toThrow('"1.0" ist keine Version.');
  });
});

describe("versionLabel", () => {
  it("names a release by its version and marks a pre-release", () => {
    expect(versionLabel("0.32.0")).toBe("v0.32.0");
    expect(versionLabel("0.32.0-rc.1")).toBe("v0.32.0-rc.1 (Vorabversion)");
  });
});
