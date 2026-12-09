import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  loadSettings: vi.fn(),
  saveLastAutoBackupAt: vi.fn(async () => {}),
  saveSettings: vi.fn(async () => {}),
  writeBackupZip: vi.fn(async () => {}),
  invoke: vi.fn(async () => "C:/Dokumente/Zettel/Backups/auto-mon.zip"),
}));

vi.mock("$lib/db/queries", () => ({
  loadSettings: mocks.loadSettings,
  saveLastAutoBackupAt: mocks.saveLastAutoBackupAt,
  saveSettings: mocks.saveSettings,
}));
vi.mock("./backup", () => ({ writeBackupZip: mocks.writeBackupZip }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

const { maybeRunAutoBackup } = await import("./auto-backup");

const DUE = { autoBackupIntervalDays: 7, lastAutoBackupAt: null, invoiceNumberCounter: 3 };

describe("maybeRunAutoBackup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("stamps only the backup time, never the whole settings row with its counters", async () => {
    mocks.loadSettings.mockResolvedValue(DUE);

    const outcome = await maybeRunAutoBackup();

    expect(outcome.status).toBe("ran");
    expect(mocks.saveLastAutoBackupAt).toHaveBeenCalledOnce();
    expect(mocks.saveSettings).not.toHaveBeenCalled();
  });

  it("reports a failed backup", async () => {
    mocks.loadSettings.mockResolvedValue(DUE);
    mocks.writeBackupZip.mockRejectedValueOnce(new Error("Datenträger voll"));

    const failed = await maybeRunAutoBackup();

    expect(failed).toEqual({ status: "failed", message: "Datenträger voll" });
    expect(mocks.saveLastAutoBackupAt).not.toHaveBeenCalled();
  });

  it("takes its time from the clock it is given: the due date and the weekday slot", async () => {
    const monday = Date.UTC(2026, 11, 7, 12);
    const stamped = monday / 1000 - 3 * 86_400;
    mocks.loadSettings.mockResolvedValue({ ...DUE, lastAutoBackupAt: stamped });

    expect((await maybeRunAutoBackup({ nowMs: monday })).status).toBe("skipped");
    const later = await maybeRunAutoBackup({ nowMs: monday + 5 * 86_400_000 });

    expect(later.status).toBe("ran");
    expect(mocks.invoke).toHaveBeenCalledWith("auto_backup_target", { filename: "auto-sat.zip" });
    expect(mocks.saveLastAutoBackupAt).toHaveBeenCalledWith(monday / 1000 + 5 * 86_400);
  });

  it("backs up at the fallback interval when the settings switch it off, and still not without one", async () => {
    const nowMs = Date.UTC(2026, 11, 7, 12);
    mocks.loadSettings.mockResolvedValue({ ...DUE, autoBackupIntervalDays: 0, lastAutoBackupAt: nowMs / 1000 - 2 * 86_400 });

    expect((await maybeRunAutoBackup({ nowMs })).status).toBe("skipped");
    expect((await maybeRunAutoBackup({ nowMs, fallbackIntervalDays: 1 })).status).toBe("ran");
    expect((await maybeRunAutoBackup({ nowMs, fallbackIntervalDays: 3 })).status).toBe("skipped");
  });

  it("is due when the last backup lies in the future, as a clock that ran fast leaves it", async () => {
    const nowMs = Date.UTC(2026, 11, 7, 12);
    mocks.loadSettings.mockResolvedValue({ ...DUE, lastAutoBackupAt: nowMs / 1000 + 30 * 86_400 });

    const outcome = await maybeRunAutoBackup({ nowMs });

    expect(outcome.status).toBe("ran");
    expect(mocks.saveLastAutoBackupAt).toHaveBeenCalledWith(nowMs / 1000);
  });

  it("skips when auto-backup is switched off", async () => {
    mocks.loadSettings.mockResolvedValue({ ...DUE, autoBackupIntervalDays: 0 });

    const outcome = await maybeRunAutoBackup();

    expect(outcome.status).toBe("skipped");
    expect(mocks.writeBackupZip).not.toHaveBeenCalled();
  });
});
