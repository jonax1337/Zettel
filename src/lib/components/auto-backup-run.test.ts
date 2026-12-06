import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AutoBackupOutcome } from "$lib/utils/auto-backup";

const maybeRunAutoBackup = vi.hoisted(() => vi.fn<() => Promise<AutoBackupOutcome>>());
vi.mock("$lib/utils/auto-backup", () => ({ maybeRunAutoBackup }));

const { backsUpLocally, lastAutoBackupFailure, runAutoBackup } = await import("./auto-backup-run");

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, value),
  };
}

describe("runAutoBackup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("localStorage", memoryStorage());
  });

  it("remembers a failed backup until the next success", async () => {
    maybeRunAutoBackup.mockResolvedValueOnce({ status: "failed", message: "Datenträger voll" });
    expect(await runAutoBackup()).toEqual({ status: "failed", message: "Datenträger voll" });
    expect(lastAutoBackupFailure()?.message).toBe("Datenträger voll");

    maybeRunAutoBackup.mockResolvedValueOnce({ status: "skipped", message: "Nächstes Auto-Backup in ~3 h." });
    await runAutoBackup();
    expect(lastAutoBackupFailure()?.message).toBe("Datenträger voll");

    maybeRunAutoBackup.mockResolvedValueOnce({ status: "ran", message: "Backup gespeichert" });
    await runAutoBackup();
    expect(lastAutoBackupFailure()).toBeNull();
  });
});

describe("backsUpLocally", () => {
  it("backs up only a local run on real data", () => {
    expect(backsUpLocally(false, false)).toBe(true);
    expect(backsUpLocally(true, false)).toBe(false);
    expect(backsUpLocally(false, true)).toBe(false);
    expect(backsUpLocally(true, true)).toBe(false);
  });
});
