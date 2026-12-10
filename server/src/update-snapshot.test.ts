import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { dataDirAt, type DataDir } from "./data-dir";
import { fillDataDir, writeFileIn } from "./testing/update-fixture";
import { DATABASE_FILES, retireSnapshot, snapshotName, takeSnapshot } from "./update-snapshot";

const NOW = new Date("2026-12-09T10:00:00.000Z");

let dir: DataDir;
const read = (...parts: string[]) => readFileSync(join(...parts), "utf8");

beforeEach(() => {
  dir = dataDirAt(join(mkdtempSync(join(tmpdir(), "zettel-snapshot-")), "daten"));
  mkdirSync(dir.root, { recursive: true });
  fillDataDir(dir);
});
afterEach(() => rmSync(join(dir.root, ".."), { recursive: true, force: true }));

describe("takeSnapshot", () => {
  it("copies the database files and state/ into pre-<version>, and nothing of documents/ or the restore's leftover", () => {
    const snapshot = takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW);

    expect(snapshot).toBe(join(dir.updateSnapshots, snapshotName("0.32.0")));
    expect(readdirSync(snapshot).sort()).toEqual(["snapshot.json", "state", "zettel.db", "zettel.db-wal"]);
    expect(read(snapshot, "zettel.db")).toBe("datenbank");
    expect(read(snapshot, "state", "devices.json")).toBe("geräte");
    expect(read(snapshot, "state", "tls", "key.pem")).toBe("schlüssel");
    expect(JSON.parse(read(snapshot, "snapshot.json"))).toEqual({ version: 1, from: "0.32.0", to: "0.33.0", createdAt: NOW.toISOString() });
  });

  it("leaves out what only the running process needs: its admin key and files that are being written", () => {
    const snapshot = takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW);

    expect(readdirSync(join(snapshot, "state")).sort()).toEqual(["devices.json", "tls"]);
  });

  it("leaves the data directory as it was", () => {
    takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW);

    for (const name of DATABASE_FILES) expect(existsSync(join(dir.root, name))).toBe(name === "zettel.db" || name === "zettel.db-wal");
    expect(existsSync(join(dir.state, "admin.json"))).toBe(true);
  });

  it("replaces an older snapshot, and clears what an interrupted one left", () => {
    takeSnapshot(dir, { from: "0.31.0", to: "0.32.0" }, NOW);
    mkdirSync(join(dir.updateSnapshots, ".tmp-0123456789ab"));
    writeFileIn(join(dir.root, "zettel.db"), "neuer");

    const snapshot = takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW);

    expect(readdirSync(dir.updateSnapshots)).toEqual(["pre-0.32.0"]);
    expect(read(snapshot, "zettel.db")).toBe("neuer");
  });

  it("keeps the older snapshot when the new one cannot be made, and leaves no temporary folder", () => {
    takeSnapshot(dir, { from: "0.31.0", to: "0.32.0" }, NOW);
    rmSync(dir.state, { recursive: true });

    expect(() => takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW)).toThrow();

    expect(readdirSync(dir.updateSnapshots)).toEqual(["pre-0.31.0"]);
  });

  it.skipIf(process.platform === "win32")("is private to the server's user, as state/ is", () => {
    takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW);

    expect(statSync(dir.updateSnapshots).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir.updateSnapshots, "pre-0.32.0")).mode & 0o077).toBe(0);
  });
});

describe("retireSnapshot", () => {
  it("renames the snapshot of the version to stale-pre-<version>-<time>, with its content", () => {
    takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW);

    const stale = retireSnapshot(dir, "0.32.0", NOW);

    expect(stale).toBe(join(dir.updateSnapshots, "stale-pre-0.32.0-2026-12-09_10-00-00"));
    expect(readdirSync(dir.updateSnapshots)).toEqual(["stale-pre-0.32.0-2026-12-09_10-00-00"]);
    expect(read(stale!, "zettel.db")).toBe("datenbank");
  });

  it("keeps one stale snapshot at most: the newer replaces the older", () => {
    takeSnapshot(dir, { from: "0.32.0", to: "0.33.0" }, NOW);
    retireSnapshot(dir, "0.32.0", NOW);
    takeSnapshot(dir, { from: "0.32.0", to: "0.33.1" }, NOW);

    retireSnapshot(dir, "0.32.0", new Date("2026-12-10T08:30:00.000Z"));

    expect(readdirSync(dir.updateSnapshots)).toEqual(["stale-pre-0.32.0-2026-12-10_08-30-00"]);
  });

  it("does nothing without a snapshot of that version, and leaves other folders alone", () => {
    takeSnapshot(dir, { from: "0.31.0", to: "0.32.0" }, NOW);
    mkdirSync(join(dir.updateSnapshots, "failed-2026-12-01_10-00-00"));

    expect(retireSnapshot(dir, "0.32.0", NOW)).toBeNull();
    expect(retireSnapshot({ ...dir, updateSnapshots: join(dir.root, "nirgends") }, "0.32.0", NOW)).toBeNull();

    expect(readdirSync(dir.updateSnapshots).sort()).toEqual(["failed-2026-12-01_10-00-00", "pre-0.31.0"]);
  });
});
