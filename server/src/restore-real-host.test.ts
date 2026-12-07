/**
 * Backup and restore with the real `zettel-host` (real ZIPs, the cipher, the schema, the documents), through the
 * admin API of a server, in the shape the desktop app makes its backups: a copy of the database by
 * `VACUUM INTO`, bundled by `bundle_backup` (plan 5.6). The other tests of the server use a stand-in that does
 * without ZIPs; the desktop side of the same format is tested in src-tauri/core/src/backup/portable_tests.rs.
 *
 * `ZETTEL_HOST` names the executable (`cargo build -p zettel-host`). Without it the tests are skipped, except in
 * CI, where a missing one fails: a wiring that rotted must not look like a pass.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decode, encode } from "$lib/core/codec";
import { version } from "../package.json";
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
      changeHoldMs: 500,
      log: () => {},
    });
  });

  afterEach(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("refuses a link in the Backup folder that points out of the data set (422)", async (context) => {
    const { name } = (await client.admin("POST", "/api/backups")).body.backup;
    const outside = join(root, "aussen.zip");
    copyFileSync(join(serverBackups(), name), outside);
    try {
      symlinkSync(outside, join(serverBackups(), "verweis.zip"), "file");
    } catch (e) {
      // A file link needs a privilege on Windows that a developer's machine may lack.
      if ((e as NodeJS.ErrnoException).code === "EPERM") context.skip();
      throw e;
    }

    const refused = await client.admin("POST", "/api/restore", { file: "verweis.zip" });

    expect([refused.status, refused.body.error.code]).toEqual([422, "BACKUP_REJECTED"]);
    expect(refused.body.error.message).toContain("liegt nicht im Datenbestand des Servers");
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

  it("restores the customers on a desktop app's call, on a second connection of zettel-host, tells the other desktop apps and keeps serving", async () => {
    withDb(serverDb(), (db) => db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')"));
    const { name } = (await client.admin("POST", "/api/backups")).body.backup;
    withDb(serverDb(), (db) => db.exec("UPDATE customers SET name = 'Geändert'; INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta KG')"));
    const { token } = await client.pairDevice("desktop");
    const { token: office } = await client.pairDevice("desktop");
    const changesSince = async (cursor?: string) =>
      (await client.call("GET", `/api/core/events${cursor === undefined ? "" : `?after=${encodeURIComponent(cursor)}`}`, { token: office })).body;
    const { cursor } = await changesSince();
    const customersOnly = { customers: true, invoices: false, settings: false };

    const reply = await client.call("POST", "/api/core/calls", {
      token,
      body: {
        version,
        calls: [
          { module: "utils/backup", name: "stageRestore", args: encode([join(serverBackups(), name), customersOnly, null]) },
          { module: "utils/backup", name: "applyPendingPartialRestore", args: encode([]) },
        ],
      },
    });

    expect(reply.body.results.map((r: { ok: boolean; message?: string }) => r.message ?? r.ok)).toEqual([true, true]);
    expect(decode(reply.body.results[0].value)).toEqual(expect.stringContaining("pending_restore"));
    withDb(serverDb(), (db) => {
      expect(db.prepare("SELECT name FROM customers ORDER BY id").all()).toEqual([{ name: "Acme GmbH" }]);
      expect(db.prepare("SELECT action, table_name FROM audit_log WHERE action = 'restore'").all()).toEqual([{ action: "restore", table_name: "backup" }]);
    });
    expect(existsSync(join(serverData(), "state", "RESTORE_PENDING"))).toBe(false);
    expect((await changesSince(cursor)).topics).toEqual(["customers"]);
    const { token: phone } = await client.pairDevice("phone");
    expect((await client.call("GET", "/api/v1/customers", { token: phone })).body.customers.map((c: { name: string }) => c.name)).toEqual(["Acme GmbH"]);
  });

  it("refuses to stage a full restore over a core call, whichever way it is asked for", async () => {
    const { name } = (await client.admin("POST", "/api/backups")).body.backup;
    const { token } = await client.pairDevice("desktop");
    const everything = { customers: true, invoices: true, settings: true };
    // zettel-host reads a list of three booleans as the selection, here every section.
    const asList = [true, true, true];

    const reply = await client.call("POST", "/api/core/calls", {
      token,
      body: {
        version,
        calls: [null, everything, asList].map((sections) => ({ module: "utils/backup", name: "stageRestore", args: encode([join(serverBackups(), name), sections, null]) })),
      },
    });

    expect(reply.body.results.map((r: { ok: boolean }) => r.ok)).toEqual([false, false, false]);
    expect(existsSync(join(serverData(), "state", "RESTORE_PENDING"))).toBe(false);
  });

  it("leaves a file outside the documents folder out of its backup, although a row names it", async () => {
    // A connected desktop app can store any path in a row; here a file of state/, next to the device tokens and the TLS key.
    const secret = join(serverData(), "state", "geheim.txt");
    writeFileSync(secret, "geheim");
    withDb(serverDb(), (db) => addInvoice(db, "RE-2026-0001", secret));

    const { name } = (await client.admin("POST", "/api/backups")).body.backup;

    expect(readFileSync(join(serverBackups(), name)).includes("geheim.txt")).toBe(false);
  });

  it("takes a connected app's safety backup in documents/Backups, or none at all", async () => {
    // The Gefahrenbereich of the app takes it before it deletes anything (src/routes/settings/danger-run.ts).
    const { token } = await client.pairDevice("desktop");
    const safetyBackup = async () => {
      const call = { module: "utils/backup", name: "writeSafetyBackup", args: encode(["pre-wipe"]) };
      return (await client.call("POST", "/api/core/calls", { token, body: { version, calls: [call] } })).body.results[0];
    };

    const taken = await safetyBackup();
    const path = resolve(decode<string>(taken.value));
    expect([dirname(path), basename(path)]).toEqual([resolve(serverBackups()), expect.stringMatching(/^pre-wipe-.+\.zip$/)]);
    expect(readFileSync(path).subarray(0, 2).toString()).toBe("PK");

    // A file where the folder belongs: the server cannot create it.
    rmSync(serverBackups(), { recursive: true });
    writeFileSync(serverBackups(), "kein Ordner");
    const refused = await safetyBackup();

    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining("Backup-Ordner") });
    expect(existsSync(join(serverData(), "state", "Backups"))).toBe(false);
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
