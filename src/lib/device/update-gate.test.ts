import { describe, expect, it } from "vitest";
import type { ConnectionView } from "./connection-state";
import { updateCheckReady, updateTarget, type UpdateTarget } from "./update-gate";

const APP = "0.31.0";
const info = (version: string | null) => ({ address: "https://zettel.example", name: "nas", version, timeZone: null, deviceId: "d1" });
const connected = (version: string | null): ConnectionView => ({ state: "connected", info: info(version) });
const mismatch = (serverVersion: string): ConnectionView => ({ state: "versionMismatch", message: "Andere Version", serverVersion });

describe("updateTarget", () => {
  it("leaves a local app to the feed, whatever the link says", () => {
    expect(updateTarget("local", { state: "checking" }, APP)).toEqual({ kind: "feed" });
    expect(updateTarget("local", mismatch("0.32.0"), APP)).toEqual({ kind: "feed" });
  });

  it.each<[string, ConnectionView, Pick<UpdateTarget, "kind">]>([
    ["a server newer than the app", mismatch("0.32.0"), { kind: "exact" }],
    ["a server newer by a patch", mismatch("0.31.1"), { kind: "exact" }],
    ["a server that runs a pre-release of the next version", mismatch("0.32.0-rc.1"), { kind: "exact" }],
    ["a connected server on the app's version", connected(APP), { kind: "inform" }],
    ["a server older than the app", mismatch("0.30.0"), { kind: "hold" }],
    ["a server on the pre-release of the app's version", mismatch("0.31.0-rc.2"), { kind: "hold" }],
    ["a connected server that names no version", connected(null), { kind: "hold" }],
    ["a connected server whose version is no version", connected("latest"), { kind: "hold" }],
    ["a server version with a path in it", mismatch("0.32.0/../x"), { kind: "hold" }],
    ["a link that is still being checked", { state: "checking" }, { kind: "hold" }],
    ["a server out of reach", { state: "unreachable", message: "" }, { kind: "hold" }],
    ["a locked device", { state: "locked", message: "" }, { kind: "hold" }],
    ["an unpaired device", { state: "unpaired", message: "" }, { kind: "hold" }],
    ["a refusal", { state: "refused", message: "" }, { kind: "hold" }],
  ])("connected to %s: %j", (_name, view, expected) => {
    expect(updateTarget("connected", view, APP).kind).toBe(expected.kind);
  });

  it("installs exactly the server's version", () => {
    expect(updateTarget("connected", mismatch("0.32.0-rc.1"), APP)).toEqual({ kind: "exact", version: "0.32.0-rc.1" });
  });

  it("tells a server that is older which version to update it to", () => {
    const target = updateTarget("connected", mismatch("0.30.2"), APP);
    expect(target).toMatchObject({ kind: "hold" });
    expect((target as { reason: string }).reason).toBe("Zettel Server auf v0.31.0 aktualisieren: Er läuft mit v0.30.2, diese App mit v0.31.0.");
  });

  it("says why nothing is installed while the server's version is unknown", () => {
    for (const view of [connected(null), { state: "locked", message: "" } as const]) {
      expect((updateTarget("connected", view, APP) as { reason: string }).reason).toMatch(/^Version des Servers unbekannt/);
    }
  });

  it("holds when the app's own version is no version, rather than comparing with it", () => {
    expect(updateTarget("connected", mismatch("0.32.0"), "dev").kind).toBe("hold");
  });
});

describe("updateCheckReady", () => {
  it("lets a local app check at once", () => {
    expect(updateCheckReady("local", { state: "checking" })).toBe(true);
  });

  it.each<[string, ConnectionView]>([
    ["connected", connected(APP)],
    ["of another version", mismatch("0.32.0")],
  ])("lets a connected app check once the server is %s", (_name, view) => {
    expect(updateCheckReady("connected", view)).toBe(true);
  });

  it.each<ConnectionView>([
    { state: "checking" },
    { state: "unreachable", message: "" },
    { state: "locked", message: "" },
    { state: "unpaired", message: "" },
    { state: "refused", message: "" },
  ])("keeps a connected app from checking while the link is %j", (view) => {
    expect(updateCheckReady("connected", view)).toBe(false);
  });
});
