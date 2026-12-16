import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { version } from "../package.json";
import { assertNoServerRunning } from "./admin-client";
import { dataDirAt, type DataDir } from "./data-dir";
import { startServer, type RunningServer } from "./server";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";
import { fillDataDir, writeFileIn as write } from "./testing/update-fixture";
import { formatRollback, rollbackUpdate, takeSnapshot } from "./update-snapshot";

const NOW = new Date("2026-12-09T10:00:00.000Z");
const FROM = "0.32.0";

let dir: DataDir;
const read = (...parts: string[]) => readFileSync(join(...parts), "utf8");
const names = (...parts: string[]) => readdirSync(join(...parts)).sort();
const failedFolders = () => readdirSync(dir.updateSnapshots).filter((name) => name.startsWith("failed-"));

/** Moves a file or folder as the rollback does; the tests build the half-done states of an interrupted one with it. */
function move(from: string, to: string): void {
  mkdirSync(join(to, ".."), { recursive: true });
  renameSync(from, to);
}

/** What the new version leaves behind: another database with a WAL, other state, a new document. */
function runNewVersion(): void {
  write(join(dir.root, "zettel.db"), "migrierte Datenbank");
  write(join(dir.root, "zettel.db-wal"), "neues wal");
  write(join(dir.root, "zettel.db-shm"), "shm");
  write(join(dir.state, "devices.json"), "neue geräte");
  write(join(dir.state, "neu.json"), "nur in der neuen Version");
  write(join(dir.documents, "Rechnungen", "RE-2.pdf"), "pdf seit dem Update");
}

beforeEach(() => {
  dir = dataDirAt(join(mkdtempSync(join(tmpdir(), "zettel-rollback-")), "daten"));
  mkdirSync(dir.root, { recursive: true });
  fillDataDir(dir);
  takeSnapshot(dir, { from: FROM, to: "0.33.0" }, NOW);
});
afterEach(() => rmSync(join(dir.root, ".."), { recursive: true, force: true }));

describe("rollbackUpdate", () => {
  it("puts the snapshot's database files and state/ back, and moves what the failed update left to failed-<time>", () => {
    runNewVersion();

    const report = rollbackUpdate(dir, FROM, NOW);

    expect(report).toEqual({ snapshot: join(dir.updateSnapshots, "pre-0.32.0"), from: FROM, failed: join(dir.updateSnapshots, "failed-2026-12-09_10-00-00") });
    expect(read(dir.root, "zettel.db")).toBe("datenbank");
    expect(read(dir.root, "zettel.db-wal")).toBe("wal");
    expect(existsSync(join(dir.root, "zettel.db-shm"))).toBe(false);
    expect(read(dir.state, "devices.json")).toBe("geräte");
    expect(existsSync(join(dir.state, "neu.json"))).toBe(false);
    expect(read(report.failed, "zettel.db")).toBe("migrierte Datenbank");
    expect(read(report.failed, "zettel.db-shm")).toBe("shm");
    expect(read(report.failed, "state", "neu.json")).toBe("nur in der neuen Version");
  });

  it("never touches documents/ or the database's leftover of a restore", () => {
    runNewVersion();

    rollbackUpdate(dir, FROM, NOW);

    expect(names(dir.documents, "Rechnungen")).toEqual(["RE-1.pdf", "RE-2.pdf"]);
    expect(read(dir.root, "zettel.db.bak")).toBe("vor einer Wiederherstellung");
  });

  it("keeps the snapshot and ends with no half-done marker", () => {
    runNewVersion();

    rollbackUpdate(dir, FROM, NOW);

    expect(names(dir.updateSnapshots)).toEqual(["failed-2026-12-09_10-00-00", "pre-0.32.0"]);
  });

  it("refuses without a snapshot, and changes nothing", () => {
    rmSync(dir.updateSnapshots, { recursive: true });
    runNewVersion();

    expect(() => rollbackUpdate(dir, FROM, NOW)).toThrow(/keinen vollständigen Snapshot der Version 0\.32\.0.*keiner/);

    expect(read(dir.root, "zettel.db")).toBe("migrierte Datenbank");
  });

  it("refuses the snapshot of another version: only the image that took it may put it back", () => {
    runNewVersion();

    expect(() => rollbackUpdate(dir, "0.33.0", NOW)).toThrow(/Version 0\.33\.0.*vorhanden: pre-0\.32\.0/);

    expect(read(dir.root, "zettel.db")).toBe("migrierte Datenbank");
    expect(failedFolders()).toEqual([]);
  });

  it("refuses a snapshot that was never completed", () => {
    rmSync(join(dir.updateSnapshots, "pre-0.32.0", "snapshot.json"));

    expect(() => rollbackUpdate(dir, FROM, NOW)).toThrow(/keinen vollständigen Snapshot/);
  });

  it("leaves a rollback a second time as it is, once it has run through (a new failed-folder, the same data)", () => {
    runNewVersion();
    rollbackUpdate(dir, FROM, NOW);

    const again = rollbackUpdate(dir, FROM, new Date("2026-12-09T10:05:00.000Z"));

    expect(read(dir.root, "zettel.db")).toBe("datenbank");
    expect(read(dir.state, "devices.json")).toBe("geräte");
    expect(read(again.failed, "zettel.db")).toBe("datenbank");
  });

  it("prints what it did", () => {
    expect(formatRollback(rollbackUpdate(dir, FROM, NOW))).toMatch(/^Zurückgerollt auf Version 0\.32\.0: .*pre-0\.32\.0\.\nWas das gescheiterte Update hinterlassen hat, liegt in .*failed-2026-12-09_10-00-00\.$/);
  });
});

describe("rollbackUpdate, run again after it was interrupted", () => {
  const marker = (moved: boolean) => write(join(dir.updateSnapshots, "rollback.json"), JSON.stringify({ failed: "failed-eben", moved }));
  const failed = (...parts: string[]) => join(dir.updateSnapshots, "failed-eben", ...parts);

  it("carries on after the failed data was moved and nothing was put back yet", () => {
    runNewVersion();
    mkdirSync(failed(), { recursive: true });
    for (const name of ["zettel.db", "zettel.db-wal", "zettel.db-shm", "state"]) move(join(dir.root, name), failed(name));
    marker(true);

    const report = rollbackUpdate(dir, FROM, NOW);

    expect(report.failed).toBe(failed());
    expect(read(dir.root, "zettel.db")).toBe("datenbank");
    expect(read(dir.state, "devices.json")).toBe("geräte");
    expect(read(failed("zettel.db"))).toBe("migrierte Datenbank");
    expect(failedFolders()).toEqual(["failed-eben"]);
  });

  it("does not move what it put back before it stopped, over the failed data", () => {
    runNewVersion();
    mkdirSync(failed(), { recursive: true });
    move(join(dir.root, "zettel.db"), failed("zettel.db"));
    move(join(dir.root, "zettel.db-wal"), failed("zettel.db-wal"));
    move(join(dir.root, "zettel.db-shm"), failed("zettel.db-shm"));
    move(dir.state, failed("state"));
    // Put back: the database and its WAL; state/ is still missing.
    write(join(dir.root, "zettel.db"), "datenbank");
    write(join(dir.root, "zettel.db-wal"), "wal");
    marker(true);

    rollbackUpdate(dir, FROM, NOW);

    expect(read(failed("zettel.db"))).toBe("migrierte Datenbank");
    expect(read(failed("zettel.db-wal"))).toBe("neues wal");
    expect(read(dir.root, "zettel.db")).toBe("datenbank");
    expect(read(dir.state, "devices.json")).toBe("geräte");
  });

  it("moves what is left to move when it stopped in the middle of moving", () => {
    runNewVersion();
    mkdirSync(failed(), { recursive: true });
    move(join(dir.root, "zettel.db"), failed("zettel.db"));
    marker(false);

    rollbackUpdate(dir, FROM, NOW);

    expect(read(failed("zettel.db"))).toBe("migrierte Datenbank");
    expect(read(failed("zettel.db-wal"))).toBe("neues wal");
    expect(read(failed("state", "neu.json"))).toBe("nur in der neuen Version");
    expect(read(dir.root, "zettel.db")).toBe("datenbank");
    expect(failedFolders()).toEqual(["failed-eben"]);
  });

  it("replaces a copy that was cut off in the middle of writing", () => {
    runNewVersion();
    mkdirSync(failed(), { recursive: true });
    for (const name of ["zettel.db", "zettel.db-wal", "zettel.db-shm", "state"]) move(join(dir.root, name), failed(name));
    marker(true);
    write(join(dir.root, "zettel.db.restoring"), "halb");
    write(join(dir.root, "state.restoring", "devices.json"), "halb");

    rollbackUpdate(dir, FROM, NOW);

    expect(read(dir.root, "zettel.db")).toBe("datenbank");
    expect(names(dir.state)).toEqual(["devices.json", "tls"]);
    expect(names(dir.root).filter((name) => name.endsWith(".restoring"))).toEqual([]);
  });
});

describe("a server's update and its way back", () => {
  let server: RunningServer;
  const start = () =>
    startServer({ dataDir: dir.root, port: 0, adminPort: 0, transport: { kind: "proxy" }, publicUrl: "https://zettel.example.test", zettelHost: fakeZettelHost(), changeHoldMs: 500, freeBytes: async () => 10 * 1024 ** 3, log: () => {} });
  const customers = (path = join(dir.root, "zettel.db")) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return (db.prepare("SELECT name FROM customers ORDER BY id").all() as { name: string }[]).map((c) => c.name);
    } finally {
      db.close();
    }
  };
  afterEach(async () => {
    await server?.close();
  });

  it("brings back the data and the paired devices of the version that took the snapshot, and the old server serves them again", async () => {
    rmSync(dir.root, { recursive: true });
    server = await start();
    const client = apiClient(() => server, () => dir.state);
    const desktop = await client.pairDevice("desktop");
    const seed = new DatabaseSync(join(dir.root, "zettel.db"));
    seed.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
    seed.close();

    const prepared = await client.admin("POST", "/api/update/prepare", { to: "0.33.0" });
    expect(prepared.status).toBe(200);
    await server.close();
    // The new version runs: it writes to the database, which no longer fits the old one.
    const migrated = new DatabaseSync(join(dir.root, "zettel.db"));
    migrated.exec("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta KG')");
    migrated.close();
    expect(customers()).toEqual(["Acme GmbH", "Beta KG"]);

    rollbackUpdate(dir, version, new Date());

    expect(customers()).toEqual(["Acme GmbH"]);
    server = await start();
    const again = apiClient(() => server, () => dir.state);
    expect((await again.call("GET", "/api/v1/customers", { token: desktop.token })).body.customers.map((c: { name: string }) => c.name)).toEqual(["Acme GmbH"]);
    expect(failedFolders()).toHaveLength(1);
    // The old version runs again: the snapshot it took is of no use any more.
    expect(names(dir.updateSnapshots).filter((name) => name.startsWith("pre-"))).toEqual([]);
    expect(names(dir.updateSnapshots).filter((name) => name.startsWith("stale-pre-"))).toHaveLength(1);
  });

  it("is not rolled back to when the old container was simply started again (the way to abort an update), because that start retires the snapshot", async () => {
    rmSync(dir.root, { recursive: true });
    server = await start();
    await apiClient(() => server, () => dir.state).pairDevice("desktop");
    expect((await apiClient(() => server, () => dir.state).admin("POST", "/api/update/prepare", { to: "0.33.0" })).status).toBe(200);
    expect(names(dir.updateSnapshots)).toEqual([`pre-${version}`]);
    await server.close();

    server = await start();

    expect(names(dir.updateSnapshots)).toEqual([expect.stringMatching(new RegExp(`^stale-pre-${version.replaceAll(".", "\\.")}-\\d{4}-\\d{2}-\\d{2}_\\d{2}-\\d{2}-\\d{2}$`))]);
    expect(() => rollbackUpdate(dir, version, new Date())).toThrow(/keinen vollständigen Snapshot/);
  });

  it("does not retire a snapshot of another version, which a server of this one never took", async () => {
    rmSync(dir.root, { recursive: true });
    await (await start()).close();
    takeSnapshot(dir, { from: "0.1.0", to: "0.2.0" }, NOW);

    server = await start();

    expect(names(dir.updateSnapshots)).toEqual(["pre-0.1.0"]);
  });

  describe("the command that rolls back", () => {
    it("refuses while a server runs on the directory, and says what to do", async () => {
      rmSync(dir.root, { recursive: true });
      server = await start();

      await expect(assertNoServerRunning(dir.state)).rejects.toThrow(/läuft ein Server \(Steuerkanal 127\.0\.0\.1:\d+\).*gestopptem Server.*beenden/);
    });

    it("goes ahead without a state/admin.json, and with one that nothing answers (a server that did not end cleanly)", async () => {
      rmSync(dir.root, { recursive: true });
      server = await start();
      const access = readFileSync(join(dir.state, "admin.json"), "utf8");
      await server.close();
      expect(existsSync(join(dir.state, "admin.json"))).toBe(false);

      await expect(assertNoServerRunning(dir.state)).resolves.toBeUndefined();
      writeFileSync(join(dir.state, "admin.json"), access);
      await expect(assertNoServerRunning(dir.state)).resolves.toBeUndefined();

      server = await start();
    });
  });
});
