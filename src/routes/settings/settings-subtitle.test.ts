import { describe, expect, it } from "vitest";
import type { ConnectionView } from "$lib/device/connection-state";
import { settingsSubtitle } from "./settings-subtitle";

const connectedTo = (name: string | null): ConnectionView => ({
  state: "connected",
  info: { address: "https://zettel.example:8420/", name, version: "1.0.0", timeZone: null, deviceId: "d1" },
});

describe("settingsSubtitle", () => {
  it("says the data is local when the app is not connected", () => {
    expect(settingsSubtitle("1.0.0", false, { state: "checking" })).toBe("Zettel v1.0.0, lokal auf diesem Rechner");
  });

  it("names the server when connected", () => {
    expect(settingsSubtitle("1.0.0", true, connectedTo("nas"))).toBe("Zettel v1.0.0, verbunden mit nas");
  });

  it("names the address when the server has no name", () => {
    expect(settingsSubtitle("1.0.0", true, connectedTo(null))).toBe("Zettel v1.0.0, verbunden mit https://zettel.example:8420/");
  });

  it.each(["checking", "unreachable", "locked"] as const)("never claims local data while connected and %s", (state) => {
    const view: ConnectionView = state === "checking" ? { state } : { state, message: "x" };
    expect(settingsSubtitle("1.0.0", true, view)).toBe("Zettel v1.0.0, Daten auf dem Zettel Server");
  });
});
