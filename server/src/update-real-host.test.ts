/**
 * The preparation for an update and its way back with the real `zettel-host`: a real backup (ZIP) written before the
 * update, the copy of the database, and a rollback after which a new server serves the data of the old one. `ZETTEL_HOST`
 * names the executable (`cargo build -p zettel-host`); without it the tests are skipped, except in CI, where a missing
 * one fails (as in `restore-real-host.test.ts`).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { version } from "../package.json";
import { dataDirAt } from "./data-dir";
import { startServer, type RunningServer } from "./server";
import { apiClient } from "./testing/api-client";
import type { HostLauncher } from "./zettel-host";
import { rollbackUpdate } from "./update-snapshot";

const HOST = process.env.ZETTEL_HOST;
const launcher: HostLauncher = { command: HOST ?? "" };

if (!HOST && process.env.CI) {
  it("has the zettel-host executable it needs in CI", () => {
    throw new Error("ZETTEL_HOST fehlt: der Test braucht das echte zettel-host (cargo build -p zettel-host).");
  });
}

describe.skipIf(!HOST)("an update with the real zettel-host", () => {
  let root: string;
  let server: RunningServer;
  const dir = () => dataDirAt(join(root, "server"));
  const client = apiClient(() => server, () => dir().state);
  const start = () =>
    startServer({ dataDir: dir().root, port: 0, adminPort: 0, transport: { kind: "proxy" }, publicUrl: "https://zettel.example.test", zettelHost: launcher, freeBytes: async () => 50 * 1024 ** 3, log: () => {} });
  const names = (path = join(dir().root, "zettel.db")) => {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return (db.prepare("SELECT name FROM customers ORDER BY id").all() as { name: string }[]).map((c) => c.name);
    } finally {
      db.close();
    }
  };

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "zettel-update-real-host-"));
    server = await start();
  });
  afterEach(async () => {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("writes a real backup as one of the update, copies the data, and after a rollback the next server serves what the old one had", async () => {
    const desktop = await client.pairDevice("desktop");
    const db = new DatabaseSync(dir().database);
    db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
    db.close();
    mkdirSync(join(dir().documents, "Rechnungen"), { recursive: true });
    writeFileSync(join(dir().documents, "Rechnungen", "RE-1.pdf"), "%PDF-1.7 Beleg");

    const prepared = await client.admin("POST", "/api/update/prepare", { to: "0.99.0" });

    expect(prepared.status, JSON.stringify(prepared.body)).toBe(200);
    const backup = join(dir().documents, "Backups", prepared.body.backup.name);
    expect(prepared.body.backup.name).toMatch(new RegExp(`^pre-update-${version.replaceAll(".", "\\.")}-`));
    expect(readFileSync(backup).subarray(0, 2).toString()).toBe("PK");
    expect((await client.admin("GET", "/api/backups")).body.backups).toMatchObject([{ name: prepared.body.backup.name, kind: "pre-update" }]);
    expect(names(join(prepared.body.snapshot, "zettel.db"))).toEqual(["Acme GmbH"]);
    expect((await client.call("GET", "/api/v1/customers", { token: desktop.token })).body).toMatchObject({ error: { code: "UPDATING" } });

    await server.close();
    const migrated = new DatabaseSync(dir().database);
    migrated.exec("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta KG')");
    migrated.close();
    rollbackUpdate(dir(), version, new Date());
    server = await start();

    expect(names()).toEqual(["Acme GmbH"]);
    expect((await client.call("GET", "/api/v1/customers", { token: desktop.token })).body.customers.map((c: { name: string }) => c.name)).toEqual(["Acme GmbH"]);
    expect(existsSync(join(dir().documents, "Rechnungen", "RE-1.pdf"))).toBe(true);
    expect(await client.admin("GET", "/api/health")).toEqual({ status: 200, body: { ok: true } });
  });
});
