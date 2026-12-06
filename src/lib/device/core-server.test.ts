import { describe, expect, it } from "vitest";
import { timeZoneNotice } from "./core-server";

describe("timeZoneNotice", () => {
  it("is silent when server and computer share the time zone", () => {
    expect(timeZoneNotice("Europe/Berlin", "Europe/Berlin")).toBeNull();
  });

  it("names both time zones when they differ", () => {
    expect(timeZoneNotice("UTC", "Europe/Berlin")).toBe(
      "Der Zettel Server rechnet in der Zeitzone UTC, dieser Rechner in Europe/Berlin. Tagesgrenzen wie Fälligkeiten und Zeiträume richten sich nach dem Server.",
    );
  });

  it("cannot compare without the server's time zone", () => {
    expect(timeZoneNotice(null, "Europe/Berlin")).toBeNull();
  });
});
