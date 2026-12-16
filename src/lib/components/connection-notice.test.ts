import { describe, expect, it } from "vitest";
import type { ConnectionView } from "$lib/device/connection-state";
import { connectionNotice } from "./connection-notice";

const APP = "0.31.0";
const notice = (view: ConnectionView) => connectionNotice(view, APP);
const problem = (state: "unreachable" | "locked" | "unpaired" | "refused"): ConnectionView => ({ state, message: `Grund (${state})` });
const otherVersion = (serverVersion: string): ConnectionView => ({ state: "versionMismatch", message: "Grund (versionMismatch)", serverVersion });

describe("connectionNotice", () => {
  it("says nothing while the link is usable or not known yet", () => {
    expect(notice({ state: "checking" })).toBeNull();
    const info = { address: "https://zettel.example", name: null, version: null, timeZone: null, deviceId: null };
    expect(notice({ state: "connected", info })).toBeNull();
  });

  it.each(["unreachable", "locked", "unpaired", "refused"] as const)("names the reason of a %s link", (state) => {
    expect(notice(problem(state))?.message).toBe(`Grund (${state})`);
  });

  it.each(["locked", "unpaired"] as const)("lands a %s device back at pairing", (state) => {
    expect(notice(problem(state))?.pairing).toBe(true);
  });

  it.each(["unreachable", "refused"] as const)("keeps a %s server's device out of pairing: its pairing is fine", (state) => {
    expect(notice(problem(state))?.pairing).toBe(false);
  });

  it("shows its hints as plain text, without Markdown quoting", () => {
    for (const view of [problem("unreachable"), problem("locked"), problem("unpaired"), problem("refused"), otherVersion("0.32.0"), otherVersion("0.30.0")]) {
      expect(notice(view)?.hint).not.toContain("`");
    }
  });

  it("points a locked device to the server's administration, not to another paired computer", () => {
    const hint = notice(problem("locked"))?.hint;
    expect(hint).not.toContain("anderen gekoppelten Rechner");
    expect(hint).toContain("Verwaltung des Servers");
    expect(hint).toContain("zettel-server devices --unlock");
  });

  it("offers no retry where asking again could only be turned away", () => {
    expect(notice(problem("unpaired"))?.retry).toBeNull();
    expect(notice(problem("locked"))?.retry).toBe("Erneut prüfen");
    expect(notice(problem("unreachable"))?.retry).toBe("Jetzt versuchen");
  });

  it("offers no update for the problems an update does not fix", () => {
    for (const state of ["unreachable", "locked", "unpaired", "refused"] as const) expect(notice(problem(state))?.remedy).toBeNull();
  });

  describe("of another version", () => {
    it("has the app update to a server that is newer, to exactly its version", () => {
      const newer = notice(otherVersion("0.32.0-rc.1"));
      expect(newer?.remedy).toEqual({ kind: "update-app", version: "0.32.0-rc.1" });
      expect(newer?.hint).toContain("v0.32.0-rc.1 (Vorabversion)");
      expect(newer?.message).toBe("Grund (versionMismatch)");
    });

    it("has the server updated when it is older, and does not offer the app a downgrade", () => {
      const older = notice(otherVersion("0.30.0"));
      expect(older?.remedy).toEqual({ kind: "update-server" });
      expect(older?.title).toBe("Der Zettel Server muss aktualisiert werden");
      expect(older?.hint).toContain("Zettel Server auf v0.31.0 aktualisieren");
    });

    it("keeps the device out of pairing and lets the user ask again", () => {
      for (const view of [otherVersion("0.32.0"), otherVersion("0.30.0")]) {
        expect(notice(view)?.pairing).toBe(false);
        expect(notice(view)?.retry).toBe("Erneut prüfen");
      }
    });
  });
});
