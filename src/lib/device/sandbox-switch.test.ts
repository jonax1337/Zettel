import { beforeEach, describe, expect, it, vi } from "vitest";

const relaunch = vi.hoisted(() => vi.fn(async () => {}));
const setSandbox = vi.hoisted(() => vi.fn(async (_enabled: boolean) => {}));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));
vi.mock("./data-set", () => ({ setSandbox }));

import { switchSandboxAndRelaunch } from "./sandbox-switch";

beforeEach(() => {
  relaunch.mockReset();
  setSandbox.mockReset();
});

describe("switching the sandbox with a restart", () => {
  it("reports a restart under way, so the caller stays locked until the process exits", async () => {
    await expect(switchSandboxAndRelaunch(true, false)).resolves.toEqual({ outcome: "restarting" });

    expect(setSandbox.mock.calls).toEqual([[true]]);
  });

  it("does not restart when the flag cannot be written", async () => {
    const error = new Error("Datei gesperrt");
    setSandbox.mockRejectedValueOnce(error);

    await expect(switchSandboxAndRelaunch(true, false)).resolves.toEqual({ outcome: "not-set", error });

    expect(relaunch).not.toHaveBeenCalled();
  });

  it("takes the flag back to this run's value when the restart fails", async () => {
    const error = new Error("kein Neustart");
    relaunch.mockRejectedValueOnce(error);

    await expect(switchSandboxAndRelaunch(true, false)).resolves.toEqual({
      outcome: "restart-failed",
      failed: { error, takenBack: true },
    });

    expect(setSandbox.mock.calls).toEqual([[true], [false]]);
  });
});
