import { beforeEach, describe, expect, it, vi } from "vitest";

const relaunch = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch }));

import { relaunchOrTakeBack } from "./relaunch";

beforeEach(() => relaunch.mockReset());

describe("restarting to apply a choice for the next start", () => {
  it("keeps the choice when the restart goes ahead", async () => {
    const takeBack = vi.fn(async () => {});

    await expect(relaunchOrTakeBack(takeBack)).resolves.toBeNull();

    expect(takeBack).not.toHaveBeenCalled();
  });

  it("takes the choice back when the restart fails, so no later start applies it", async () => {
    const failure = new Error("kein Neustart");
    relaunch.mockRejectedValueOnce(failure);
    const takeBack = vi.fn(async () => {});

    await expect(relaunchOrTakeBack(takeBack)).resolves.toEqual({ error: failure, takenBack: true });

    expect(takeBack).toHaveBeenCalledOnce();
  });

  it("says so when taking the choice back fails too", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    relaunch.mockRejectedValueOnce(new Error("kein Neustart"));

    const failed = await relaunchOrTakeBack(async () => {
      throw new Error("Datei gesperrt");
    });

    expect(failed?.takenBack).toBe(false);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});
