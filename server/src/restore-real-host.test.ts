/**
 * Backup and restore with the real `zettel-host` (real ZIPs, the cipher, the schema, the documents), through the
 * admin API of a server, in the shape the desktop app makes its backups: a copy of the database by
 * `VACUUM INTO`, bundled by `bundle_backup` (plan 5.6). The other tests of the server use a stand-in that does
 * without ZIPs; the desktop side of the same format is tested in src-tauri/core/src/backup/portable_tests.rs.
 *
 * `ZETTEL_HOST` names the executable (`cargo build -p zettel-host`). Without it the tests are skipped, except in
 * CI, where a missing one fails: a wiring that rotted must not look like a pass.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "./server";
import { apiClient } from "./testing/api-client";
import { HostProcess, migrateDatabase, type HostLauncher } from "./zettel-host";

const HOST = process.env.ZETTEL_HOST;
const launcher: HostLauncher = { command: HOST ?? "" };

if (!HOST && process.env.CI) {
  it("has the zettel-host executable it needs in CI", () => {
    throw new Error("ZETTEL_HOST fehlt: der Test braucht das echte zettel-host (cargo build -p zettel-host).");
  });
}

/** The desktop app's side of a backup: its own data directory, written and read as the app does. */
const WINDOWS_PDF = String.raw`C:\Users\Jonas\Documents\Zettel\Rechnungen\2026\RE-2026-0009.pdf`;

describe.skipIf(!HOST)("with the real zettel-host", () => {
  let root: string;
  let server: RunningServer;
  const serverData = () => join(root, "server");
  const client = apiClient(() => server, () => join(serverData(), "state"));
  const serverDb = () => join(serverData(), "zettel.db");
  const serverBackups = () => join(serverData(), "documents", "Backups");

  const withDb = <T>(path: string, work: (db: DatabaseSync) => T): T => {
    const db = new DatabaseSync(path);
    try {
      return work(db);
    } finally {
      db.close();
    }
  };

  const addInvoice = (db: DatabaseSync, number: string, pdfPath: string) => {
    db.exec("INSERT OR IGNORE INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
    db.prepare("INSERT INTO invoices (number, customer_id, issue_date, due_date, status, total, pdf_path) VALUES (?, 1, 1, 1, 'sent', 10000, ?)").run(number, pdfPath);
  };

  const invoices = () => withDb(serverDb(), (db) => db.prepare("SELECT number, pdf_path FROM invoices ORDER BY id").all() as { number: string; pdf_path: string }[]);

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "zettel-real-host-"));
    server = await startServer({
      dataDir: serverData(),
      port: 0,
      adminPort: 0,
      transport: { kind: "proxy" },
      publicUrl: "https://zettel.example.test",
      zettelHost: launcher,
      log: () => {},
    });
  });

  afterEach(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("restores the ZIP the server made, documents included, and the restored database is sound and in WAL mode", async () => {
    const pdf = join(serverData(), "documents", "Rechnungen", "RE-2026-0001.pdf");
    mkdirSync(join(pdf, ".."), { recursive: true });
    writeFileSync(pdf, "%PDF-1.7 erste Rechnung");
    withDb(serverDb(), (db) => addInvoice(db, "RE-2026-0001", pdf));
    const { name } = (await client.admin("POST", "/api/backups")).body.backup;
    const zip = readFileSync(join(serverBackups(), name));
    expect(zip.subarray(0, 2).toString()).toBe("PK");
    expect(zip.includes("manifest.json")).toBe(true);
    rmSync(pdf);
    withDb(serverDb(), (db) => addInvoice(db, "RE-2026-0002", pdf));

    const restored = await client.admin("POST", "/api/restore", { file: name });

    expect(restored).toMatchObject({ status: 200, body: { restored: name, warnings: [] } });
    expect(invoices()).toEqual([{ number: "RE-2026-0001", pdf_path: pdf }]);
    expect(readFileSync(pdf, "utf8")).toBe("%PDF-1.7 erste Rechnung");
    withDb(serverDb(), (db) => {
      expect(db.prepare("PRAGMA integrity_check").all()).toEqual([{ integrity_check: "ok" }]);
      expect(db.prepare("PRAGMA journal_mode").all()).toEqual([{ journal_mode: "wal" }]);
    });
    expect((await client.admin("GET", "/api/backups")).body.backups.map((b: { kind: string }) => b.kind)).toContain("pre-restore");
  });

  it("restores a backup of another machine, encrypted: its rows point at the files restored here", async () => {
    // The app side: a database and documents of its own, with a path of a Windows machine in the row.
    const app = join(root, "app");
    const appDb = join(app, "zettel.db");
    mkdirSync(join(app, "documents", "Rechnungen", "2026"), { recursive: true });
    writeFileSync(join(app, "documents", "Rechnungen", "2026", "RE-2026-0009.pdf"), "%PDF-1.7 von der App");
    await migrateDatabase(launcher, appDb);
    withDb(appDb, (db) => addInvoice(db, "RE-2026-0009", WINDOWS_PDF));
    const appHost = HostProcess.start(launcher, app);
    try {
      const snapshot = String(await appHost.call("snapshot_db_path", {}));
      withDb(appDb, (db) => db.prepare("VACUUM INTO ?").run(snapshot));
      const target = String(await appHost.call("auto_backup_target", { filename: "von-der-app.zip" }));
      await appHost.call("bundle_backup", { snapshotPath: snapshot, targetZip: target, invoiceCount: null, dbSchemaVersion: userVersion(appDb), password: "geheim" });
      mkdirSync(serverBackups(), { recursive: true });
      copyFileSync(target, join(serverBackups(), "von-der-app.zip"));
    } finally {
      await appHost.stop();
    }
    withDb(serverDb(), (db) => addInvoice(db, "RE-2026-0100", join(serverData(), "documents", "Rechnungen", "RE-2026-0100.pdf")));

    const withoutPassword = await client.admin("POST", "/api/restore", { file: "von-der-app.zip" });
    const wrongPassword = await client.admin("POST", "/api/restore", { file: "von-der-app.zip", password: "falsch" });

    expect([withoutPassword.status, wrongPassword.status]).toEqual([422, 422]);
    expect(wrongPassword.body.error.message).toContain("Falsches Passwort");
    expect(invoices().map((i) => i.number)).toEqual(["RE-2026-0100"]);

    const restored = await client.admin("POST", "/api/restore", { file: "von-der-app.zip", password: "geheim" });

    const here = join(serverData(), "documents", "Rechnungen", "2026", "RE-2026-0009.pdf");
    expect(restored.status).toBe(200);
    expect(invoices()).toEqual([{ number: "RE-2026-0009", pdf_path: here }]);
    expect(existsSync(here) && readFileSync(here, "utf8")).toBe("%PDF-1.7 von der App");
  });
});

function userVersion(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return (db.prepare("PRAGMA user_version").all() as { user_version: number }[])[0].user_version;
  } finally {
    db.close();
  }
}
