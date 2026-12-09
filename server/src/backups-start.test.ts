import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PENDING_MARKER, RESTORE_REQUEST } from "./backups";
import { startServer, type RunningServer, type ServerOptions } from "./server";
import { fakeZettelHost } from "./testing/fake-host";

/** The server started and stopped on one data directory, as a service is. */
let root: string;
let logged: string[];
let server: RunningServer | null;
const dataDir = () => join(root, "daten");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "zettel-backups-"));
  logged = [];
  server = null;
});

afterEach(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true });
});

async function start(extra: Partial<ServerOptions> = {}): Promise<RunningServer> {
  server = await startServer({
    dataDir: dataDir(),
    port: 0,
    adminPort: 0,
    transport: { kind: "proxy" },
    publicUrl: "https://zettel.example.test",
    zettelHost: fakeZettelHost(),
    log: (line) => logged.push(line),
    ...extra,
  });
  return server;
}

async function stop(): Promise<void> {
  await server?.close();
  server = null;
}

function customers(): string[] {
  const db = new DatabaseSync(join(dataDir(), "zettel.db"), { readOnly: true });
  try {
    return (db.prepare("SELECT name FROM customers ORDER BY id").all() as { name: string }[]).map((c) => c.name);
  } finally {
    db.close();
  }
}

function addCustomer(name: string): void {
  const db = new DatabaseSync(join(dataDir(), "zettel.db"));
  db.prepare("INSERT INTO customers (customer_number, name) VALUES (?, ?)").run(`K-${name}`, name);
  db.close();
}

const stateFile = (name: string) => join(dataDir(), "state", name);

/** What a restore leaves staged for the next start (the server's own, stopped in the middle, or a tool's). */
function stage(backup: string): void {
  mkdirSync(stateFile("pending_restore"), { recursive: true });
  copyFileSync(backup, join(stateFile("pending_restore"), "zettel.db"));
  writeFileSync(stateFile(PENDING_MARKER), "pending");
}

/** What the admin's restore leaves once it saved the data set as it was. */
const request = (safetyBackup: string) => writeFileSync(stateFile(RESTORE_REQUEST), JSON.stringify({ safetyBackup }));

/** A backup with Acme GmbH, Beta KG added after it, the server stopped; the backup's path. */
async function backupThenChange(): Promise<string> {
  const first = await start();
  addCustomer("Acme GmbH");
  const { name } = await first.backups!.create();
  addCustomer("Beta KG");
  await stop();
  return join(dataDir(), "documents", "Backups", name);
}

describe("a restore staged while the server was stopped", () => {
  it("is finished before the database opens when the admin asked for it and the data set as it was is saved", async () => {
    const backup = await backupThenChange();
    stage(backup);
    request(backup);

    await start();

    expect(customers()).toEqual(["Acme GmbH"]);
    expect(logged).toContain("Ein vorbereitetes Backup wurde wiederhergestellt; die bisherige Datenbank liegt als zettel.db.bak daneben.");
    expect(logged).toContain("Integritätsprüfung: ohne Befund (0 Siegel, 0 versiegelte Rechnungen).");
    expect([PENDING_MARKER, RESTORE_REQUEST].filter((name) => existsSync(stateFile(name)))).toEqual([]);
  });

  it("is discarded, not applied, when nobody asked for it: the server stopped before it saved the data set", async () => {
    stage(await backupThenChange());

    await start();

    expect(customers()).toEqual(["Acme GmbH", "Beta KG"]);
    expect(logged.some((line) => line.startsWith("Ein vorbereitetes Backup wird verworfen, nicht eingespielt: Die Verwaltung hat sie nicht angestoßen"))).toBe(true);
    // Nothing was restored, so there is nothing to check.
    expect(logged.filter((line) => line.startsWith("Integritätsprüfung"))).toEqual([]);
    expect([PENDING_MARKER, "pending_restore"].filter((name) => existsSync(stateFile(name)))).toEqual([]);
  });

  it("is discarded, not applied, when the safety backup it names is gone", async () => {
    stage(await backupThenChange());
    request(join(dataDir(), "documents", "Backups", "pre-restore-geloescht.zip"));

    await start();

    expect(customers()).toEqual(["Acme GmbH", "Beta KG"]);
    expect(logged.some((line) => line.startsWith("Ein vorbereitetes Backup wird verworfen, nicht eingespielt: Die Sicherung des Stands davor fehlt"))).toBe(true);
    expect([PENDING_MARKER, RESTORE_REQUEST].filter((name) => existsSync(stateFile(name)))).toEqual([]);
  });

  it("that cannot be applied is discarded: the server starts on the database it has, and so does the next start", async () => {
    const backup = await backupThenChange();
    stage(backup);
    request(backup);

    await start({ zettelHost: fakeZettelHost("fail-restore") });
    await stop();
    const left = [PENDING_MARKER, RESTORE_REQUEST, "pending_restore"].filter((name) => existsSync(stateFile(name)));
    await start();

    expect(left).toEqual([]);
    expect(customers()).toEqual(["Acme GmbH", "Beta KG"]);
    expect(logged.some((line) => line.startsWith("Ein vorbereitetes Backup ließ sich nicht wiederherstellen; es wird verworfen,"))).toBe(true);
  });
});

describe("a restore request without a staged restore", () => {
  it("is removed at the start, so it cannot let a later one through", async () => {
    const backup = await backupThenChange();
    request(backup);

    await start();

    expect(existsSync(stateFile(RESTORE_REQUEST))).toBe(false);
    expect(customers()).toEqual(["Acme GmbH", "Beta KG"]);
  });
});

describe("the schedule of the automatic backup", () => {
  const MONDAY = Date.UTC(2026, 11, 7, 12);
  const autoFiles = () => (existsSync(join(dataDir(), "documents", "Backups")) ? readdirSync(join(dataDir(), "documents", "Backups")) : []);

  async function until(done: () => boolean): Promise<void> {
    for (const started = Date.now(); !done(); await new Promise((resolve) => setTimeout(resolve, 20))) {
      if (Date.now() - started > 8000) throw new Error("Auto-Backup wurde nicht gemacht.");
    }
  }

  it("looks at the start whether a backup is due and logs the one it made", async () => {
    await start({ autoBackupEveryMs: 3_600_000, now: () => MONDAY });

    await until(() => autoFiles().includes("auto-mon.zip"));
    await stop();

    expect(logged.some((line) => line.startsWith("Auto-Backup: Backup gespeichert:"))).toBe(true);
  });

  it("makes none unless it is asked to", async () => {
    await start({ now: () => MONDAY });
    await stop();

    expect(autoFiles()).toEqual([]);
  });
});
