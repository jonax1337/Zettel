/**
 * The move of a data set between the desktop app and the Zettel Server (plan 5.11), with the real
 * \`zettel-host\`: a data set with issued and sealed invoices and their PDFs, an expense with its receipt, the
 * logo, a receipt waiting in the Eingang and a filing protocol goes from the app to the server with
 * \`zettel-server restore <path>\` and from the server back with \`zettel-server backup\` and the app's restore.
 * Afterwards the app's integrity check (\`verifyInvoiceChain\`) finds nothing and every stored path leads to a
 * file of the side it is on.
 *
 * The app's side is a second \`zettel-host\` on a folder of its own, as in restore-real-host.test.ts: the format
 * and the restore are the core's (src-tauri/core/src/backup.rs), the app only keeps its documents elsewhere
 * and also carries files outside its documents root, which src-tauri/core/src/backup/portable_tests.rs covers.
 *
 * \`ZETTEL_HOST\` names the executable (\`cargo build -p zettel-host\`). Without it the tests are skipped, except in
 * CI, where a missing one fails.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setDbDriver } from "$lib/db/client";
import { nodeDriver, openNodeDatabase } from "$lib/db/driver-node";
import { issueInvoice } from "$lib/db/invoices";
import { verifyInvoiceChain } from "$lib/db/seals";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { createBackup, formatRestore, restoreBackup } from "./admin-client";
import { INTEGRITY_FINDINGS_EXIT_CODE, restoreExitCode } from "./backups";
import { startServer, type RunningServer } from "./server";
import { applyRestore, HostProcess, migrateDatabase, type HostLauncher } from "./zettel-host";

const HOST = process.env.ZETTEL_HOST;
const launcher: HostLauncher = { command: HOST ?? "" };

if (!HOST && process.env.CI) {
  it("has the zettel-host executable it needs in CI", () => {
    throw new Error("ZETTEL_HOST fehlt: der Test braucht das echte zettel-host (cargo build -p zettel-host).");
  });
}

/** 2026-12-01, the issue date of the invoices. */
const ISSUED = 1_796_083_200;

/** The files of a data set that no row names: they come along all the same. */
const UNNAMED_FILES = [
  ["Eingang", "foto.jpg"],
  ["Steuer", "UStVA", "2026", "protokoll.pdf"],
  ["Rechnungen", "2026", "Versionen", "RE-2026-0001__20261201-120000.pdf"],
];

/** One side of a move: a data directory as \`zettel-host serve --data\` keeps it. */
type Side = { data: string; database: string; documents: string };

const sideAt = (data: string): Side => ({ data, database: join(data, "zettel.db"), documents: join(data, "documents") });

/** Runs \`work\` with the db layer on the database at \`path\`; no server may run meanwhile, it binds the same driver. */
async function onDatabase<T>(path: string, work: () => Promise<T>): Promise<T> {
  const db = openNodeDatabase(path);
  setDbDriver(nodeDriver(db));
  try {
    return await work();
  } finally {
    setDbDriver(null);
    db.close();
  }
}

function writeFile(path: string, content: string): string {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
  return path;
}

const documentOf = (side: Side, ...parts: string[]) => join(side.documents, ...parts);

/**
 * The data set to move, written as the app writes it: two invoices issued by \`issueInvoice\` (which numbers and
 * seals them) with their PDFs, an expense with its receipt, the logo (\`documents/Logo\`, where the server keeps
 * one; the app's logo elsewhere is covered in Rust) and the files no row names.
 */
async function seedDataSet(side: Side): Promise<void> {
  mkdirSync(side.data, { recursive: true });
  await migrateDatabase(launcher, side.database);
  await onDatabase(side.database, async () => {
    const db = new DatabaseSync(side.database);
    try {
      db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
      for (const draft of ["DRAFT-a1", "DRAFT-b2"]) {
        const { lastInsertRowid } = db
          .prepare("INSERT INTO invoices (number, customer_id, issue_date, due_date, status, subtotal, vat_amount, total) VALUES (?, 1, ?, ?, 'draft', 10000, 1900, 11900)")
          .run(draft, ISSUED, ISSUED + 14 * 86_400);
        db.prepare("INSERT INTO invoice_items (invoice_id, position, description, quantity, unit_price, vat_rate, line_total) VALUES (?, 1, 'Beratung', 1, 10000, 19, 10000)").run(lastInsertRowid);
      }
    } finally {
      db.close();
    }
    for (const id of [1, 2]) await issueInvoice(id, ISSUED);
  });
  const db = new DatabaseSync(side.database);
  try {
    for (const { id, number } of db.prepare("SELECT id, number FROM invoices").all() as { id: number; number: string }[]) {
      const pdf = writeFile(documentOf(side, "Rechnungen", "2026", `${number}.pdf`), `PDF ${number}`);
      db.prepare("UPDATE invoices SET pdf_path = ? WHERE id = ?").run(pdf, id);
    }
    const receipt = writeFile(documentOf(side, "Eingangsrechnungen", "l-0001-buero", "beleg.pdf"), "Beleg Büro");
    db.exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Büro GmbH')");
    db.prepare("INSERT INTO expenses (internal_number, vendor_id, issue_date, pdf_path) VALUES ('EX-2026-0001', 1, ?, ?)").run(ISSUED, receipt);
    db.prepare("UPDATE settings SET logo_path = ?").run(writeFile(documentOf(side, "Logo", "firmenlogo.png"), "PNG Firmenlogo"));
  } finally {
    db.close();
  }
  for (const parts of UNNAMED_FILES) writeFile(documentOf(side, ...parts), parts.join("/"));
}

/** Every document path the data set stores, as (what, path). */
function storedPaths(side: Side): string[] {
  const db = new DatabaseSync(side.database, { readOnly: true });
  try {
    return [
      ...(db.prepare("SELECT pdf_path AS path FROM invoices UNION ALL SELECT pdf_path FROM expenses UNION ALL SELECT logo_path FROM settings").all() as { path: string }[]).map((r) => r.path),
    ];
  } finally {
    db.close();
  }
}

/** After a move: four stored paths, each leading to a file below this side's documents folder, and the unnamed files here too. */
function expectEverythingAt(side: Side): void {
  const paths = storedPaths(side);
  expect(paths).toHaveLength(4);
  for (const path of paths) expect([path.startsWith(side.documents), existsSync(path)]).toEqual([true, true]);
  for (const parts of UNNAMED_FILES) expect(readFileSync(documentOf(side, ...parts), "utf8")).toBe(parts.join("/"));
}

/** The app's backup of its data set, as \`bundle_backup\` writes it after \`VACUUM INTO\`. */
async function appBackup(app: Side, name: string, dbSchemaVersion = CURRENT_DB_SCHEMA_VERSION): Promise<string> {
  const host = HostProcess.start(launcher, app.data);
  try {
    const snapshot = String(await host.call("snapshot_db_path", {}));
    const db = new DatabaseSync(app.database);
    db.prepare("VACUUM INTO ?").run(snapshot);
    db.close();
    const target = String(await host.call("auto_backup_target", { filename: name }));
    await host.call("bundle_backup", { snapshotPath: snapshot, targetZip: target, invoiceCount: null, dbSchemaVersion, password: null });
    return target;
  } finally {
    await host.stop();
  }
}

/**
 * The app's full restore: staged by \`stage_restore\`, applied before its database opens. The app restores a file
 * of its own computer; the stand-in's \`zettel-host\` reads only from its own folders, so the backup comes into
 * its cache first, as a download does.
 */
async function appRestore(app: Side, zip: string): Promise<string[]> {
  const downloaded = join(app.data, "cache", basename(zip));
  mkdirSync(dirname(downloaded), { recursive: true });
  copyFileSync(zip, downloaded);
  const host = HostProcess.start(launcher, app.data);
  try {
    await host.call("stage_restore", { sourceZip: downloaded, sections: null, password: null });
  } finally {
    await host.stop();
  }
  const { applied, warnings } = await applyRestore(launcher, app.data);
  expect(applied).toBe(true);
  return warnings;
}

describe.skipIf(!HOST)("moving a data set with the real zettel-host", () => {
  let root: string;
  let server: RunningServer | null;
  let app: Side;
  let onServer: Side;
  const serverState = () => join(onServer.data, "state");

  const start = async () => {
    server = await startServer({
      dataDir: onServer.data,
      port: 0,
      adminPort: 0,
      transport: { kind: "proxy" },
      publicUrl: "https://zettel.example.test",
      zettelHost: launcher,
      log: () => {},
    });
  };

  const stop = async () => {
    await server?.close();
    server = null;
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "zettel-move-"));
    server = null;
    app = sideAt(join(root, "app"));
    onServer = sideAt(join(root, "server"));
  });

  afterEach(async () => {
    await stop();
    rmSync(root, { recursive: true, force: true });
  });

  it("moves the app's data set to the server with restore <path>: the integrity check finds nothing, every file is there", async () => {
    await seedDataSet(app);
    // A backup the admin copied to the server, outside its Backup folder; the app's files stay where they are.
    const zip = await appBackup(app, "umzug.zip");
    await start();

    const report = await restoreBackup(serverState(), zip, null);

    expect(report).toMatchObject({
      kept: expect.stringMatching(/^import-.+\.zip$/),
      schema: { backup: CURRENT_DB_SCHEMA_VERSION, current: CURRENT_DB_SCHEMA_VERSION },
      warnings: [],
      integrity: { sealCount: 2, sealedInvoiceCount: 2, problems: [] },
    });
    expect(formatRestore(report)).toContain("Integritätsprüfung: ohne Befund (2 Siegel, 2 versiegelte Rechnungen).");
    expect(restoreExitCode(report)).toBe(0);
    expectEverythingAt(onServer);
  });

  it("moves the server's data set back into the app: the integrity check finds nothing, every file is there", async () => {
    await seedDataSet(onServer);
    await start();
    const { name } = await createBackup(serverState());
    await stop();

    const warnings = await appRestore(app, join(onServer.documents, "Backups", name));

    expect(warnings).toEqual([]);
    const report = await onDatabase(app.database, () => verifyInvoiceChain());
    expect(report).toMatchObject({ sealCount: 2, sealedInvoiceCount: 2, problems: [] });
    expectEverythingAt(app);
  });

  it("reports an issued invoice changed after it was sealed and ends with its own exit code", async () => {
    await seedDataSet(app);
    const db = new DatabaseSync(app.database);
    db.exec("UPDATE invoices SET total = total + 100 WHERE number = 'RE-2026-0002'");
    db.close();
    const zip = await appBackup(app, "umzug.zip");
    await start();

    const report = await restoreBackup(serverState(), zip, null);

    expect(report.integrity).toMatchObject({ problems: [{ kind: "content_changed", severity: "error", invoiceNumber: "RE-2026-0002" }] });
    expect(formatRestore(report).split("\n").slice(-2)).toEqual(["Integritätsprüfung: 1 Fehler, 0 Hinweise.", "  RE-2026-0002: Inhalt seit dem Versiegeln verändert."]);
    expect(restoreExitCode(report)).toBe(INTEGRITY_FINDINGS_EXIT_CODE);
  });

  it("refuses a backup whose database is newer than the server, whatever its manifest says, and changes nothing", async () => {
    await seedDataSet(app);
    const db = new DatabaseSync(app.database);
    db.exec(`PRAGMA user_version = ${CURRENT_DB_SCHEMA_VERSION + 1}`);
    db.close();
    const zip = await appBackup(app, "neuer.zip");
    await start();

    await expect(restoreBackup(serverState(), zip, null)).rejects.toThrow("neuer als die App-Version");

    const live = new DatabaseSync(onServer.database, { readOnly: true });
    expect(live.prepare("SELECT COUNT(*) AS n FROM invoices").all()).toEqual([{ n: 0 }]);
    live.close();
    expect(existsSync(join(serverState(), "pending_restore"))).toBe(false);
  });
});
