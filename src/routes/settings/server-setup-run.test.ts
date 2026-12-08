import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  writeSafetyBackup: vi.fn(),
  restoreServerFromFile: vi.fn(),
  readServerSetup: vi.fn(),
  changeServerSetup: vi.fn(),
  setConnectionMode: vi.fn(),
  nextConnectionMode: vi.fn(),
  relaunchOrTakeBack: vi.fn(),
  readServerSetupState: vi.fn(),
  coreServerAddress: vi.fn(),
  readSandboxFlag: vi.fn(),
}));
vi.mock("$lib/utils/backup", () => ({ writeSafetyBackup: mocks.writeSafetyBackup }));
vi.mock("$lib/device/server-admin", () => ({
  restoreServerFromFile: mocks.restoreServerFromFile,
  readServerSetup: mocks.readServerSetup,
  changeServerSetup: mocks.changeServerSetup,
}));
vi.mock("$lib/device/connection-mode", () => ({
  setConnectionMode: mocks.setConnectionMode,
  nextConnectionMode: mocks.nextConnectionMode,
}));
vi.mock("$lib/device/server-install", () => ({ readServerSetupState: mocks.readServerSetupState }));
vi.mock("$lib/device/core-server", () => ({ coreServerAddress: mocks.coreServerAddress }));
vi.mock("$lib/device/data-set", () => ({ readSandboxFlag: mocks.readSandboxFlag }));
vi.mock("$lib/device/relaunch", () => ({ relaunchOrTakeBack: mocks.relaunchOrTakeBack }));

import {
  RESTORE_RUNNING_MESSAGE,
  RestoreRunningError,
  connectAndRestart,
  readSetupFacts,
  settleNewServer,
  takeOverData,
  takeOverUnderway,
  waitForRestore,
  waitForServer,
} from "./server-setup-run";
import { resumeStep } from "./server-setup-state";

afterEach(() => vi.resetAllMocks());

const LOCAL = { sandbox: false, connected: false };
const SETUP_FILE = { version: 1, dataDir: "D:\\Zettel Server", port: 8420, task: "\\Zettel\\Server S-1" } as const;
const INSTALLED = {
  task: { ours: true, autostart: "boot", restarts: true },
  rule: { enabled: true, privateOnly: true, program: "C:\\Zettel\\server\\zettel-server.exe", port: 8420 },
  running: true,
  homeProfile: "private",
  setup: SETUP_FILE,
} as const;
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

  it("writes no backup and restores nothing while it is not known whether the sandbox is active", async () => {
    await expect(takeOverData({ sandbox: null, connected: false })).rejects.toThrow(/nicht feststellen/);

    expect(mocks.writeSafetyBackup).not.toHaveBeenCalled();
    expect(mocks.restoreServerFromFile).not.toHaveBeenCalled();
  });

  it("starts no second takeover while one runs, and hands the running one to whoever asks", async () => {
    let finish: (report: unknown) => void = () => {};
    mocks.writeSafetyBackup.mockResolvedValue(BACKUP);
    mocks.restoreServerFromFile.mockReturnValue(new Promise((resolve) => (finish = resolve)));

    const first = takeOverData(LOCAL);
    const again = takeOverData(LOCAL);
    expect(takeOverUnderway()).not.toBeNull();
    await Promise.resolve();
    finish({ restored: "ok" });

    expect(await again).toEqual(await first);
    expect(mocks.writeSafetyBackup).toHaveBeenCalledTimes(1);
    expect(mocks.restoreServerFromFile).toHaveBeenCalledTimes(1);
    expect(takeOverUnderway()).toBeNull();
  });

  it("allows a new takeover after one failed", async () => {
    mocks.writeSafetyBackup.mockResolvedValue(BACKUP);
    mocks.restoreServerFromFile.mockRejectedValueOnce(new Error("Backup abgelehnt")).mockResolvedValue({ restored: "ok" });

    await expect(takeOverData(LOCAL)).rejects.toThrow("Backup abgelehnt");
    expect(takeOverUnderway()).toBeNull();
    await expect(takeOverData(LOCAL)).resolves.toMatchObject({ report: { restored: "ok" } });
  });

  it("tells a restore that runs already (409 RESTORING) from any other refusal", async () => {
    mocks.writeSafetyBackup.mockResolvedValue(BACKUP);
    mocks.restoreServerFromFile.mockRejectedValue(RESTORE_RUNNING_MESSAGE);

    await expect(takeOverData(LOCAL)).rejects.toBeInstanceOf(RestoreRunningError);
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

    const failed = await connectAndRestart("local");

    expect(mocks.setConnectionMode.mock.calls).toEqual([["connected"], ["local"]]);
    expect(failed).toEqual({ error: "kaputt", takenBack: true });
  });

  it("takes the choice back to the mode the next start had, not always to local", async () => {
    mocks.relaunchOrTakeBack.mockImplementation(async (takeBack: () => Promise<unknown>) => {
      await takeBack();
      return { error: "kaputt", takenBack: true };
    });

    await connectAndRestart("connected");

    expect(mocks.setConnectionMode.mock.calls).toEqual([["connected"], ["connected"]]);
  });

  it("does not restart when the mode cannot be chosen", async () => {
    mocks.setConnectionMode.mockRejectedValue("Verbunden geht erst nach dem Koppeln.");

    await expect(connectAndRestart("local")).rejects.toBe("Verbunden geht erst nach dem Koppeln.");

    expect(mocks.relaunchOrTakeBack).not.toHaveBeenCalled();
  });
});

describe("waitForRestore", () => {
  const noWait = { sleep: async () => {} };

  it("returns the setup once the restore ended it", async () => {
    mocks.readServerSetup
      .mockResolvedValueOnce({ state: "open" })
      .mockRejectedValueOnce("Verbindung abgelehnt")
      .mockResolvedValue({ state: "done" });

    expect(await waitForRestore({ read: mocks.readServerSetup, ...noWait })).toEqual({ state: "done" });
    expect(mocks.readServerSetup).toHaveBeenCalledTimes(3);
  });

  it("gives up after the attempts and says that the restore is still going on", async () => {
    mocks.readServerSetup.mockResolvedValue({ state: "open" });

    await expect(waitForRestore({ read: mocks.readServerSetup, attempts: 3, ...noWait })).rejects.toThrow(/dauert noch/);
    expect(mocks.readServerSetup).toHaveBeenCalledTimes(3);
  });
});

describe("readSetupFacts and where the assistant resumes", () => {
  const THIS_SERVER = "https://127.0.0.1:8420/";
  const OPEN = { name: "BUERO-PC", address: "https://192.168.178.32:8420", addressOverridden: false, state: "open" };

  function pc(patch: { server?: unknown; paired?: string | null; sandbox?: unknown } = {}) {
    mocks.readServerSetupState.mockResolvedValue(INSTALLED);
    mocks.readServerSetup.mockImplementation(() => (patch.server === undefined ? Promise.resolve(OPEN) : Promise.reject(patch.server)));
    mocks.coreServerAddress.mockResolvedValue(patch.paired ?? null);
    mocks.nextConnectionMode.mockResolvedValue("local");
    mocks.readSandboxFlag.mockImplementation(() => (patch.sandbox === undefined ? Promise.resolve(false) : Promise.reject(patch.sandbox)));
  }

  it("takes the data from an open server although this app holds a pairing for its address (left from a removed server)", async () => {
    pc({ paired: THIS_SERVER });

    expect(resumeStep(await readSetupFacts())).toBe("data");
  });

  it("goes to the pairing, which checks the pairing, once the server's setup is done", async () => {
    pc({ paired: THIS_SERVER });
    mocks.readServerSetup.mockResolvedValue({ ...OPEN, state: "done" });

    expect(resumeStep(await readSetupFacts())).toBe("pairing");
  });

  it("asks for the address of an open server that has none, as a run ended before it was given", async () => {
    pc();
    mocks.readServerSetup.mockResolvedValue({ ...OPEN, address: null });

    expect(resumeStep(await readSetupFacts())).toBe("address");
  });

  it("reads no setup of the server where no setup file says where its key is", async () => {
    mocks.readServerSetupState.mockResolvedValue({ ...INSTALLED, setup: null });
    mocks.coreServerAddress.mockResolvedValue(null);
    mocks.nextConnectionMode.mockResolvedValue("local");
    mocks.readSandboxFlag.mockResolvedValue(false);

    const facts = await readSetupFacts();

    expect(facts.server).toBeNull();
    expect(mocks.readServerSetup).not.toHaveBeenCalled();
  });

  it("treats a server that does not answer as not running", async () => {
    pc({ server: "Verbindung abgelehnt" });

    expect((await readSetupFacts()).server).toBeNull();
  });

  it("does not assume \"no sandbox\" when the flag cannot be read", async () => {
    pc({ sandbox: "Zugriff verweigert" });

    expect((await readSetupFacts()).sandbox).toBeNull();
  });

  it("passes on that the sandbox is active", async () => {
    pc();
    mocks.readSandboxFlag.mockResolvedValue(true);

    expect((await readSetupFacts()).sandbox).toBe(true);
  });
});

describe("RESTORE_RUNNING_MESSAGE", () => {
  it("is the text with which the server answers a second restore (409 RESTORING)", () => {
    const backups = readFileSync(new URL("../../../server/src/backups.ts", import.meta.url), "utf8");

    expect(backups).toContain(`error(409, "RESTORING", "${RESTORE_RUNNING_MESSAGE}")`);
  });
});
