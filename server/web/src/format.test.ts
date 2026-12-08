import { describe, expect, it } from "vitest";
import { countdown, durationText, formatBytes, relativeTime, uptimeText } from "./format";

const NOW = new Date("2026-12-08T12:00:00Z");
const ago = (seconds: number) => new Date(NOW.getTime() - seconds * 1000).toISOString();

describe("formatBytes", () => {
  it.each([
    [0, "0 B"],
    [1023, "1023 B"],
    [2048, "2 KB"],
    [5 * 1024 ** 2, "5 MB"],
    [1.5 * 1024 ** 3, "1,5 GB"],
    [96.43 * 1024 ** 3, "96,4 GB"],
  ])("%d bytes read %s", (bytes, text) => expect(formatBytes(bytes)).toBe(text));
});

describe("durationText", () => {
  it.each([
    [0.2, "1 Sekunde"],
    [30, "30 Sekunden"],
    [61, "2 Minuten"],
    [60, "1 Minute"],
    [3601, "2 Stunden"],
  ])("%d s reads %s, rounded up", (seconds, text) => expect(durationText(seconds)).toBe(text));
});

describe("relativeTime", () => {
  it.each([
    [10, "gerade eben"],
    [60, "vor 1 Minute"],
    [4 * 60, "vor 4 Minuten"],
    [3 * 3600, "vor 3 Stunden"],
    [24 * 3600, "vor 1 Tag"],
    [9 * 24 * 3600, "vor 9 Tagen"],
  ])("%d s ago reads %s", (seconds, text) => expect(relativeTime(ago(seconds), NOW)).toBe(text));

  it("never reads a time from the future", () => expect(relativeTime(ago(-500), NOW)).toBe("gerade eben"));
});

describe("uptimeText", () => {
  it("names the two largest units", () => {
    expect(uptimeText(ago(3 * 86400 + 4 * 3600 + 59), NOW)).toBe("3 Tage 4 Std.");
    expect(uptimeText(ago(4 * 3600 + 12 * 60), NOW)).toBe("4 Std. 12 Min.");
    expect(uptimeText(ago(12 * 60), NOW)).toBe("12 Min.");
    expect(uptimeText(ago(86400), NOW)).toBe("1 Tag 0 Std.");
  });
});

describe("countdown", () => {
  const in_ = (seconds: number) => new Date(NOW.getTime() + seconds * 1000).toISOString();
  it("counts down to zero and then ends", () => {
    expect(countdown(in_(600), NOW)).toBe("10:00");
    expect(countdown(in_(61), NOW)).toBe("1:01");
    expect(countdown(in_(5), NOW)).toBe("0:05");
    expect(countdown(in_(0), NOW)).toBeNull();
    expect(countdown(in_(-5), NOW)).toBeNull();
  });
});
