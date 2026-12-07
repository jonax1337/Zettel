import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  writeSafetyBackup: vi.fn(),
  restoreServerFromFile: vi.fn(),
  readServerSetup: vi.fn(),
  changeServerSetup: vi.fn(),
  setConnectionMode: vi.fn(),
  relaunchOrTakeBack: vi.fn(),
}));
vi.mock("$lib/utils/backup", () => ({ writeSafetyBackup: mocks.writeSafetyBackup }));
vi.mock("$lib/device/server-admin", () => ({
  restoreServerFromFile: mocks.restoreServerFromFile,
  readServerSetup: mocks.readServerSetup,
  changeServerSetup: mocks.changeServerSetup,
}));
vi.mock("$lib/device/connection-mode", () => ({ setConnectionMode: mocks.setConnectionMode }));
vi.mock("$lib/device/relaunch", () => ({ relaunchOrTakeBack: mocks.relaunchOrTakeBack }));

import { connectAndRestart, settleNewServer, takeOverData, waitForServer } from "./server-setup-run";

afterEach(() => vi.resetAllMocks());

const LOCAL = { sandbox: false, connected: false };
const BACKUP = "C:\\Users\\x\\Documents\\Zettel\\Backups\\server-move-2026-12-07_10-00-00.zip";

describe("takeOverData", () => {
  it("writes the backup first and restores that same file by its path, without a password", async () => {
    const order: string[] = [];
    mocks.writeSafetyBackup.mockImplementation(async () => {
      order.push("backup");
      return BACKUP;
    });
    mocks.restoreServerFromFile.mockImplementation(async () => {
      order.push("restore");
      return { restored: "ok" };
    });

    const taken = await takeOverData(LOCAL);

    expect(order).toEqual(["backup", "restore"]);
    expect(mocks.restoreServerFromFile).toHaveBeenCalledWith(BACKUP, null);
    expect(mocks.writeSafetyBackup).toHaveBeenCalledWith("server-move");
    expect(taken).toEqual({ backupPath: BACKUP, report: { restored: "ok" } });
  });

  it("does not touch the server when the backup fails", async () => {
    mocks.writeSafetyBackup.mockRejectedValue(new Error("Datenträger voll"));

    await expect(takeOverData(LOCAL)).rejects.toThrow("Datenträger voll");

    expect(mocks.restoreServerFromFile).not.toHaveBeenCalled();
  });

  it("lets a failed restore through; the backup stays as the safety copy", async () => {
    mocks.writeSafetyBackup.mockResolvedValue(BACKUP);
    mocks.restoreServerFromFile.mockRejectedValue(new Error("Backup abgelehnt"));

    await expect(takeOverData(LOCAL)).rejects.toThrow("Backup abgelehnt");
  });

  it("writes no backup and restores nothing from the sandbox", async () => {
    await expect(takeOverData({ sandbox: true, connected: false })).rejects.toThrow(/Sandbox/);

    expect(mocks.writeSafetyBackup).not.toHaveBeenCalled();
    expect(mocks.restoreServerFromFile).not.toHaveBeenCalled();
  });

  it("writes no backup and restores nothing from a connected app, whose backup would be the server's", async () => {
    await expect(takeOverData({ sandbox: false, connected: true })).rejects.toThrow(/Zettel Servers/);

    expect(mocks.writeSafetyBackup).not.toHaveBeenCalled();
    expect(mocks.restoreServerFromFile).not.toHaveBeenCalled();
  });
});

describe("waitForServer", () => {
  const noWait = { sleep: async () => {} };

  it("returns the setup of a server that answers at once", async () => {
    mocks.readServerSetup.mockResolvedValue({ name: "BUERO-PC" });

    expect(await waitForServer({ read: mocks.readServerSetup, ...noWait })).toEqual({ name: "BUERO-PC" });
    expect(mocks.readServerSetup).toHaveBeenCalledTimes(1);
  });

  it("asks again until the starting server answers", async () => {
    mocks.readServerSetup
      .mockRejectedValueOnce("Verbindung abgelehnt")
      .mockRejectedValueOnce("Verbindung abgelehnt")
      .mockResolvedValue({ name: "BUERO-PC" });
    const waits: number[] = [];

    const info = await waitForServer({ read: mocks.readServerSetup, delayMs: 250, sleep: async (ms) => void waits.push(ms) });

    expect(info).toEqual({ name: "BUERO-PC" });
    expect(waits).toEqual([250, 250]);
  });

  it("gives up after the attempts and says why the last one failed", async () => {
    mocks.readServerSetup.mockRejectedValue("Verbindung abgelehnt");

    await expect(waitForServer({ read: mocks.readServerSetup, attempts: 3, ...noWait })).rejects.toThrow(
      "Der Server antwortet noch nicht: Verbindung abgelehnt",
    );
    expect(mocks.readServerSetup).toHaveBeenCalledTimes(3);
  });
});

describe("settleNewServer", () => {
  const wait = { read: mocks.readServerSetup, sleep: async () => {} };

  it("gives the running server the address chosen before the elevated step", async () => {
    mocks.readServerSetup.mockResolvedValue({ address: null });
    mocks.changeServerSetup.mockResolvedValue({ address: "https://192.168.178.32:8420" });

    const info = await settleNewServer("https://192.168.178.32:8420", wait);

    expect(mocks.changeServerSetup).toHaveBeenCalledWith({ address: "https://192.168.178.32:8420" });
    expect(info).toEqual({ address: "https://192.168.178.32:8420" });
  });

  it("leaves an address that is stored already", async () => {
    mocks.readServerSetup.mockResolvedValue({ address: "https://192.168.178.32:8420" });

    await settleNewServer("https://192.168.178.32:8420", wait);

    expect(mocks.changeServerSetup).not.toHaveBeenCalled();
  });

  it("changes no address when none was chosen", async () => {
    mocks.readServerSetup.mockResolvedValue({ address: null });

    await settleNewServer(null, wait);

    expect(mocks.changeServerSetup).not.toHaveBeenCalled();
  });
});

describe("connectAndRestart", () => {
  it("chooses connected, restarts, and takes the choice back when the restart fails", async () => {
    mocks.relaunchOrTakeBack.mockImplementation(async (takeBack: () => Promise<unknown>) => {
      await takeBack();
      return { error: "kaputt", takenBack: true };
    });

    const failed = await connectAndRestart();

    expect(mocks.setConnectionMode.mock.calls).toEqual([["connected"], ["local"]]);
    expect(failed).toEqual({ error: "kaputt", takenBack: true });
  });

  it("does not restart when the mode cannot be chosen", async () => {
    mocks.setConnectionMode.mockRejectedValue("Verbunden geht erst nach dem Koppeln.");

    await expect(connectAndRestart()).rejects.toBe("Verbunden geht erst nach dem Koppeln.");

    expect(mocks.relaunchOrTakeBack).not.toHaveBeenCalled();
  });
});
