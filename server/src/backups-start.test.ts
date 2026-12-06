import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PENDING_MARKER } from "./backups";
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

/** What a tool leaves when it stages a restore for the next start (the desktop app, an interrupted restore). */
function stage(backup: string): void {
  mkdirSync(join(dataDir(), "state", "pending_restore"), { recursive: true });
  copyFileSync(backup, join(dataDir(), "state", "pending_restore", "zettel.db"));
  writeFileSync(join(dataDir(), "state", PENDING_MARKER), "pending");
}

describe("a restore staged while the server was stopped", () => {
  it("is applied before the database opens", async () => {
    const first = await start();
    addCustomer("Acme GmbH");
    const { name } = await first.backups!.create();
    addCustomer("Beta KG");
    await stop();
    stage(join(dataDir(), "documents", "Backups", name));

    await start();

    expect(customers()).toEqual(["Acme GmbH"]);
    expect(logged).toContain("Ein vorbereitetes Backup wurde wiederhergestellt; die bisherige Datenbank liegt als zettel.db.bak daneben.");
    expect(existsSync(join(dataDir(), "state", PENDING_MARKER))).toBe(false);
  });

  it("that cannot be applied is logged, and the server starts on the database it has", async () => {
    await start();
    addCustomer("Acme GmbH");
    await stop();
    writeFileSync(join(dataDir(), "state", PENDING_MARKER), "pending");

    await start();

    expect(customers()).toEqual(["Acme GmbH"]);
    expect(logged.some((line) => line.startsWith("Ein vorbereitetes Backup ließ sich nicht wiederherstellen, der Server startet mit der vorhandenen Datenbank:"))).toBe(true);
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
