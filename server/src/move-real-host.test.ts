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
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { verifyInvoiceChain } from "$lib/db/seals";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { createBackup, restoreBackup } from "./admin-client";
import { formatRestore, INTEGRITY_FINDINGS_EXIT_CODE, restoreExitCode } from "./backups";
import { startServer, type RunningServer } from "./server";
import { appBackup, expectEverythingAt, onDatabase, seedDataSet, sideAt, type Side } from "./testing/data-set";
import { applyRestore, HostProcess, type HostLauncher } from "./zettel-host";

const HOST = process.env.ZETTEL_HOST;
const launcher: HostLauncher = { command: HOST ?? "" };

if (!HOST && process.env.CI) {
  it("has the zettel-host executable it needs in CI", () => {
    throw new Error("ZETTEL_HOST fehlt: der Test braucht das echte zettel-host (cargo build -p zettel-host).");
  });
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
    await seedDataSet(launcher, app);
    // A backup the admin copied to the server, outside its Backup folder; the app's files stay where they are.
    const zip = await appBackup(launcher, app, "umzug.zip");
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
    await seedDataSet(launcher, onServer);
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
    await seedDataSet(launcher, app);
    const db = new DatabaseSync(app.database);
    db.exec("UPDATE invoices SET total = total + 100 WHERE number = 'RE-2026-0002'");
    db.close();
    const zip = await appBackup(launcher, app, "umzug.zip");
    await start();

    const report = await restoreBackup(serverState(), zip, null);

    expect(report.integrity).toMatchObject({ problems: [{ kind: "content_changed", severity: "error", invoiceNumber: "RE-2026-0002" }] });
    expect(formatRestore(report).split("\n").slice(-2)).toEqual(["Integritätsprüfung: 1 Fehler, 0 Hinweise.", "  RE-2026-0002: Inhalt seit dem Versiegeln verändert."]);
    expect(restoreExitCode(report)).toBe(INTEGRITY_FINDINGS_EXIT_CODE);
  });

  it("refuses a backup whose database is newer than the server, whatever its manifest says, and changes nothing", async () => {
    await seedDataSet(launcher, app);
    const db = new DatabaseSync(app.database);
    db.exec(`PRAGMA user_version = ${CURRENT_DB_SCHEMA_VERSION + 1}`);
    db.close();
    const zip = await appBackup(launcher, app, "neuer.zip");
    await start();

    await expect(restoreBackup(serverState(), zip, null)).rejects.toThrow("neuer als die App-Version");

    const live = new DatabaseSync(onServer.database, { readOnly: true });
    expect(live.prepare("SELECT COUNT(*) AS n FROM invoices").all()).toEqual([{ n: 0 }]);
    live.close();
    expect(existsSync(join(serverState(), "pending_restore"))).toBe(false);
  });
});
