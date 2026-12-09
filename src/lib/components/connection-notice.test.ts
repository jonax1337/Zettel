import { describe, expect, it } from "vitest";
import type { ConnectionView } from "$lib/device/connection-state";
import { connectionNotice } from "./connection-notice";

const problem = (state: "unreachable" | "locked" | "unpaired" | "refused"): ConnectionView => ({ state, message: `Grund (${state})` });

describe("connectionNotice", () => {
  it("says nothing while the link is usable or not known yet", () => {
    expect(connectionNotice({ state: "checking" })).toBeNull();
    const info = { address: "https://zettel.example", name: null, version: null, timeZone: null, deviceId: null };
    expect(connectionNotice({ state: "connected", info })).toBeNull();
  });

  it.each(["unreachable", "locked", "unpaired", "refused"] as const)("names the reason of a %s link", (state) => {
    expect(connectionNotice(problem(state))?.message).toBe(`Grund (${state})`);
  });

  it.each(["locked", "unpaired"] as const)("lands a %s device back at pairing", (state) => {
    expect(connectionNotice(problem(state))?.pairing).toBe(true);
  });

  it.each(["unreachable", "refused"] as const)("keeps a %s server's device out of pairing: its pairing is fine", (state) => {
    expect(connectionNotice(problem(state))?.pairing).toBe(false);
  });

  it("shows its hints as plain text, without Markdown quoting", () => {
    for (const state of ["unreachable", "locked", "unpaired", "refused"] as const) {
      expect(connectionNotice(problem(state))?.hint).not.toContain("`");
    }
  });

  it("points a locked device to the server's administration, not to another paired computer", () => {
    const hint = connectionNotice(problem("locked"))?.hint;
    expect(hint).not.toContain("anderen gekoppelten Rechner");
    expect(hint).toContain("Verwaltung des Servers");
    expect(hint).toContain("zettel-server devices --unlock");
  });

  it("offers no retry where asking again could only be turned away", () => {
    expect(connectionNotice(problem("unpaired"))?.retry).toBeNull();
    expect(connectionNotice(problem("locked"))?.retry).toBe("Erneut prüfen");
    expect(connectionNotice(problem("unreachable"))?.retry).toBe("Jetzt versuchen");
  });
});
