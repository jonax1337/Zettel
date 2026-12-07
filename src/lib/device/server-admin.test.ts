import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import {
  changeServerSetup,
  finishServerSetup,
  issuePhoneCode,
  pairThisAppWithLocalServer,
  readServerSetup,
  restoreServerFromFile,
} from "./server-admin";

afterEach(() => invoke.mockReset());

describe("the server on this PC", () => {
  it("reads and finishes the setup without arguments", async () => {
    invoke.mockResolvedValue({ name: "Büro-PC" });

    await readServerSetup();
    await finishServerSetup();

    expect(invoke.mock.calls).toEqual([["server_admin_setup"], ["server_admin_finish_setup"]]);
  });

  it("sends a change as it is, a cleared address as null and a left-out one not at all", async () => {
    invoke.mockResolvedValue({});

    await changeServerSetup({ address: null });
    await changeServerSetup({ name: "Büro-PC" });

    expect(invoke.mock.calls).toEqual([
      ["server_admin_change_setup", { change: { address: null } }],
      ["server_admin_change_setup", { change: { name: "Büro-PC" } }],
    ]);
  });

  it("restores from a path, with the password or none", async () => {
    invoke.mockResolvedValue({});

    await restoreServerFromFile("C:\\Sicherungen\\zettel.zip", null);
    await restoreServerFromFile("C:\\Sicherungen\\zettel.zip", "geheim");

    expect(invoke.mock.calls).toEqual([
      ["server_admin_restore", { path: "C:\\Sicherungen\\zettel.zip", password: null }],
      ["server_admin_restore", { path: "C:\\Sicherungen\\zettel.zip", password: "geheim" }],
    ]);
  });

  it("asks for a phone's code and pairs this app under its device name", async () => {
    invoke.mockResolvedValue({});

    await issuePhoneCode();
    await pairThisAppWithLocalServer("Dieser PC");

    expect(invoke.mock.calls).toEqual([["server_admin_phone_code"], ["server_admin_pair_this_app", { deviceName: "Dieser PC" }]]);
  });
});
