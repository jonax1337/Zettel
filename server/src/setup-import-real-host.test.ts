/**
 * The backup upload of the setup page (plan 6.3) with the real `zettel-host`: a backup of the app, written as the app
 * writes it (`testing/data-set.ts`), goes through `POST /api/setup/backup` and `/api/setup/restore` into a new
 * server. Afterwards the integrity check finds nothing and every stored path leads to a file of the server. What the
 * route decides from the headers and the stand-in's refusals are in setup-import-http.test.ts.
 *
 * `ZETTEL_HOST` names the executable (`cargo build -p zettel-host`). Without it the tests are skipped, except in
 * CI, where a missing one fails.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { startServer, type RunningServer } from "./server";
import { apiClient } from "./testing/api-client";
import { appBackup, expectEverythingAt, seedDataSet, sideAt, type Side } from "./testing/data-set";
import { setupClient } from "./testing/setup-client";
import type { HostLauncher } from "./zettel-host";

const HOST = process.env.ZETTEL_HOST;
const launcher: HostLauncher = { command: HOST ?? "" };

if (!HOST && process.env.CI) {
  it("has the zettel-host executable it needs in CI", () => {
    throw new Error("ZETTEL_HOST fehlt: der Test braucht das echte zettel-host (cargo build -p zettel-host).");
  });
}

const ZIP_SIGNATURE = "PK\x03\x04";
const ENCRYPTED_SIGNATURE = "ZETTEL-ENC-1";

describe.skipIf(!HOST)("importing an app's backup over the setup page's API with the real zettel-host", () => {
  let root: string;
  let app: Side;
  let onServer: Side;
  let server: RunningServer;
  let logged: string[];
  const client = setupClient(() => server, () => logged);
  const { admin } = apiClient(() => server, () => join(onServer.data, "state"));
  const folder = () => join(onServer.documents, "Backups");
  const imports = () => (existsSync(folder()) ? readdirSync(folder()).filter((name) => name.startsWith("import-")) : []);
  const invoicesOnServer = () => {
    const db = new DatabaseSync(onServer.database, { readOnly: true });
    try {
      return (db.prepare("SELECT COUNT(*) AS n FROM invoices").get() as { n: number }).n;
    } finally {
      db.close();
    }
  };

  /** The upload and the restore the page makes, one after the other. */
  async function importFile(path: string, password?: string) {
    const uploaded = await client.upload(readFileSync(path));
    expect(uploaded.status).toBe(201);
    return client.call("POST", "/api/setup/restore", { name: uploaded.body.name, password });
  }

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "zettel-setup-import-"));
    logged = [];
    app = sideAt(join(root, "app"));
    onServer = sideAt(join(root, "server"));
    await seedDataSet(launcher, app);
    server = await startServer({
      dataDir: onServer.data,
      port: 0,
      adminPort: 0,
      transport: { kind: "proxy" },
      publicUrl: "https://zettel.example.test",
      zettelHost: launcher,
      log: (line) => logged.push(line),
      // The disk of the machine that runs the test is not what is tested here.
      freeBytes: async () => Number.MAX_SAFE_INTEGER,
    });
    await client.openSession();
  });

  afterEach(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("moves the app's data set into the server: the integrity check finds nothing, every file is there, the setup is still open", async () => {
    const zip = await appBackup(launcher, app, "umzug.zip");
    expect(readFileSync(zip).subarray(0, ZIP_SIGNATURE.length).toString("latin1")).toBe(ZIP_SIGNATURE);

    const restored = await importFile(zip);

    expect(restored).toMatchObject({
      status: 200,
      body: {
        restored: expect.stringMatching(/^import-.+\.zip$/),
        schema: { backup: CURRENT_DB_SCHEMA_VERSION, current: CURRENT_DB_SCHEMA_VERSION },
        warnings: [],
        integrity: { sealCount: 2, sealedInvoiceCount: 2, problems: [] },
      },
    });
    expect(restored.body.kept).toBe(restored.body.restored);
    expect(restored.body.text).toContain("Integritätsprüfung: ohne Befund (2 Siegel, 2 versiegelte Rechnungen).");
    expectEverythingAt(onServer);
    expect(imports()).toEqual([restored.body.restored]);
    expect(await client.call("GET", "/api/setup")).toMatchObject({ status: 200, body: { state: "open", setupLink: { import: true } } });
    expect((await admin("GET", "/api/backups")).body.backups).toContainEqual(expect.objectContaining({ name: restored.body.restored, kind: "import" }));
  });

  it("takes an encrypted backup by its signature; a wrong password is 422 and leaves no file, the right one then restores", async () => {
    const zip = await appBackup(launcher, app, "geheim.zip", "richtig");
    expect(readFileSync(zip).subarray(0, ENCRYPTED_SIGNATURE.length).toString("latin1")).toBe(ENCRYPTED_SIGNATURE);

    const wrong = await importFile(zip, "falsch");

    expect(wrong).toMatchObject({ status: 422, body: { error: { code: "BACKUP_REJECTED" } } });
    expect(imports()).toEqual([]);
    expect(invoicesOnServer()).toBe(0);

    const right = await importFile(zip, "richtig");

    expect(right).toMatchObject({ status: 200, body: { integrity: { sealCount: 2, problems: [] } } });
    expectEverythingAt(onServer);
  });

  it("refuses a backup whose database is newer than the server, deletes it and changes nothing", async () => {
    const db = new DatabaseSync(app.database);
    db.exec(`PRAGMA user_version = ${CURRENT_DB_SCHEMA_VERSION + 1}`);
    db.close();

    const restored = await importFile(await appBackup(launcher, app, "neuer.zip"));

    expect(restored).toMatchObject({ status: 422, body: { error: { code: "BACKUP_REJECTED", message: expect.stringContaining("neuer als die App-Version") } } });
    expect(imports()).toEqual([]);
    expect(invoicesOnServer()).toBe(0);
  });
});
