import { describe, expect, it } from "vitest";
import type { ServerDevice } from "$lib/device/core-server";
import { deviceRows } from "./server-devices";

const device = (id: string, over: Partial<ServerDevice> = {}): ServerDevice => ({
  id,
  name: `Gerät ${id}`,
  role: "phone",
  platform: "android",
  created: "2026-12-01T10:00:00.000Z",
  lastSeen: null,
  locked: false,
  ...over,
});

describe("deviceRows", () => {
  it("offers no lock for this app's own device, since the server would refuse it", () => {
    const rows = deviceRows([device("me", { role: "desktop" }), device("phone")], "me");

    expect(rows.map((r) => [r.device.id, r.own, r.action])).toEqual([
      ["me", true, null],
      ["phone", false, "lock"],
    ]);
  });

  it("offers to unlock a locked device", () => {
    expect(deviceRows([device("phone", { locked: true })], "me")[0].action).toBe("unlock");
  });

  it("offers a lock everywhere when the server did not name this app's device, and leaves the refusal to the server", () => {
    expect(deviceRows([device("a"), device("b")], null).map((r) => r.action)).toEqual(["lock", "lock"]);
  });

  it("words role and last seen", () => {
    const [row] = deviceRows([device("d", { role: "desktop", lastSeen: "2026-12-05T08:30:00.000Z" })], null);

    expect(row.roleLabel).toBe("Desktop");
    expect(row.lastSeen).toMatch(/05\.12\.2026/);
    expect(deviceRows([device("p")], null)[0].lastSeen).toBe("noch nie");
  });
});
