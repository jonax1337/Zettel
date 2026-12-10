import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nowUnix, toIsoDate } from "$lib/utils/date";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { LOOPBACK, startServer, type RunningServer } from "./server";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";
import { SetupStore } from "./setup";
import { migrateDatabase } from "./zettel-host";

/** Companion mode: the server on the database and documents folder of a desktop app (plan 3.6). */
let root: string;
let dataDir: string;
let desktop: { database: string; documents: string };
let server: RunningServer | null;
let logged: string[];
const client = apiClient(() => server!, () => join(dataDir, "state"));

const setUserVersion = (version: number) => {
  const db = new DatabaseSync(desktop.database);
  db.exec(`PRAGMA user_version = ${version}`);
  db.close();
};

const userVersion = () => {
  const db = new DatabaseSync(desktop.database, { readOnly: true });
  const [{ user_version }] = db.prepare("PRAGMA user_version").all() as { user_version: number }[];
  db.close();
  return user_version;
};

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "zettel-companion-"));
  dataDir = join(root, "server");
  desktop = { database: join(root, "app", "zettel.db"), documents: join(root, "Dokumente", "Zettel") };
  mkdirSync(join(root, "app"));
  mkdirSync(desktop.documents, { recursive: true });
  await migrateDatabase(fakeZettelHost(), desktop.database);
  const db = new DatabaseSync(desktop.database);
  db.exec(`
    INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH');
    INSERT INTO projects (id, customer_id, name, hourly_rate_cent) VALUES (1, 1, 'Website', 9000);
  `);
  db.close();
  server = null;
  logged = [];
});

afterEach(async () => {
  await server?.close();
  rmSync(root, { recursive: true, force: true });
});

function start(mode: Parameters<typeof fakeZettelHost>[0] = "ok") {
  return startServer({
    dataDir,
    port: 0,
    adminPort: 0,
    transport: { kind: "proxy" },
    publicUrl: "https://zettel.example.test",
    zettelHost: fakeZettelHost(mode),
    desktop,
    log: (line) => logged.push(line),
  });
}

describe("companion mode", () => {
  it("lets no desktop app connect: the one on this machine works on the database itself", async () => {
    server = await start();
    const { token } = await client.pairDevice("desktop");

    const reply = await client.call("POST", "/api/core/calls", { token, body: { version: "0.0.0", calls: [] } });
    const events = await client.call("GET", "/api/core/events", { token });

    expect(reply).toMatchObject({ status: 409, body: { error: { code: "COMPANION_MODE" } } });
    expect(events).toMatchObject({ status: 409, body: { error: { code: "COMPANION_MODE" } } });
    const files = await client.call("POST", "/api/core/files", { token, body: { path: join(desktop.documents, "a.pdf") } });
    expect(files).toMatchObject({ status: 409, body: { error: { code: "COMPANION_MODE" } } });
  });

  it("gives no setup link and no setup page, even where the data directory says its setup is open", async () => {
    mkdirSync(join(dataDir, "state"), { recursive: true });
    writeFileSync(join(dataDir, "state", "setup.json"), JSON.stringify({ version: 1, name: "Alt", address: null, state: "open" }));

    server = await start();

    expect(logged.filter((line) => line.startsWith("Einrichtung im Browser"))).toEqual([]);
    expect((await client.call("GET", "/setup")).status).toBe(404);
    expect((await client.call("GET", "/api/setup")).status).toBe(404);
  });

  it("tells a desktop app why its link does not work instead of describing the server, and still describes it to a phone", async () => {
    server = await start();
    const desktopToken = (await client.pairDevice("desktop")).token;
    const phoneToken = (await client.pairDevice("phone")).token;

    const forDesktop = await client.call("GET", "/api/v1/meta", { token: desktopToken });
    const forPhone = await client.call("GET", "/api/v1/meta", { token: phoneToken });
    const unnamed = await client.call("GET", "/api/v1/meta", {});

    expect(forDesktop).toMatchObject({ status: 409, body: { error: { code: "COMPANION_MODE", message: expect.stringContaining("verbinden kann sie sich nicht") } } });
    expect(forPhone).toMatchObject({ status: 200, body: { role: "phone" } });
    expect(unnamed).toMatchObject({ status: 200, body: { apiVersions: expect.any(Array) } });
  });

  it("keeps no setup.json, and a restart reads the setup as done even with a paired desktop app", async () => {
    server = await start();
    await client.pairDevice("desktop");

    const setupFile = join(dataDir, "state", "setup.json");
    expect(existsSync(setupFile)).toBe(false);
    expect(SetupStore.open(setupFile).state).toBe("done");
  });

  it("writes no setup.json when the desktop app's database is missing and the start fails", async () => {
    rmSync(desktop.database);

    await expect(start()).rejects.toThrow("Begleitbetrieb: Die Datenbank");

    expect(existsSync(join(dataDir, "state", "setup.json"))).toBe(false);
  });

  it("makes and restores no backups: the desktop app does, on its own files", async () => {
    server = await start();

    const answers = [await client.admin("GET", "/api/backups"), await client.admin("POST", "/api/backups", {}), await client.admin("POST", "/api/restore", { file: "auto-mon.zip" })];

    expect(server.backups).toBeNull();
    expect(answers.map((a) => [a.status, a.body.error.code])).toEqual([[409, "COMPANION"], [409, "COMPANION"], [409, "COMPANION"]]);
  });

  it("does not update itself: there is no data set of its own to replace", async () => {
    server = await start();

    const asked = await client.admin("POST", "/api/update/install", { version: "0.99.0" });
    const run = await client.admin("GET", "/api/update/run");

    expect(asked).toMatchObject({ status: 409, body: { error: { code: "SELF_UPDATE_OFF" } } });
    expect(run).toMatchObject({ status: 200, body: { enabled: false } });
    expect(existsSync(join(dataDir, "state", "update-runs.json"))).toBe(false);
  });

  it("takes no upload from a desktop app either", async () => {
    server = await start();
    const { token } = await client.pairDevice("desktop");

    const reply = await client.call("POST", "/api/desktop/uploads?purpose=document&name=a.pdf", { token });

    expect(reply).toMatchObject({ status: 409, body: { error: { code: "COMPANION_MODE" } } });
    expect(existsSync(join(dataDir, "cache", "uploads"))).toBe(false);
  });

  it("works on the desktop app's files and keeps only its own state in the data directory", async () => {
    server = await start();
    const { token } = await client.pairDevice("phone");

    const op = await client.call("POST", "/api/v1/ops", {
      token,
      body: { opId: randomUUID(), kind: "time.create", payload: { projectId: 1, date: toIsoDate(nowUnix()), minutes: 30 } },
    });
    const receipt = await fetch(`http://${LOOPBACK}:${server.port}/api/v1/receipts?opId=${randomUUID()}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: "%PDF-1.7 Beleg",
    });

    expect(op.status).toBe(200);
    expect(receipt.status).toBe(200);
    const db = new DatabaseSync(desktop.database, { readOnly: true });
    expect(db.prepare("SELECT duration_minutes FROM time_entries").all()).toEqual([{ duration_minutes: 30 }]);
    db.close();
    expect(readdirSync(join(desktop.documents, "Eingang"))).toHaveLength(1);
    expect(readdirSync(dataDir).sort()).toEqual(["cache", "state"]);
    expect(logged).toContain("Begleitbetrieb (Vorschau): Datenbank und Dokumente der Desktop-App, keine Migration.");
    expect(logged).toContain(`Dokumente: ${desktop.documents}`);
    expect(logged.some((line) => line.startsWith("Datenbank auf Schema") || line.startsWith("Datenbank aktuell"))).toBe(false);
  });

  it("does not migrate an older database, but asks to update the desktop app", async () => {
    setUserVersion(CURRENT_DB_SCHEMA_VERSION - 1);

    await expect(start()).rejects.toThrow(
      `Die Datenbank der Desktop-App hat Schema ${CURRENT_DB_SCHEMA_VERSION - 1}, dieser Server erwartet ${CURRENT_DB_SCHEMA_VERSION}. Die Desktop-App aktualisieren und einmal starten`,
    );
    expect(userVersion()).toBe(CURRENT_DB_SCHEMA_VERSION - 1);
  });

  it("asks to update the server for a newer database", async () => {
    setUserVersion(CURRENT_DB_SCHEMA_VERSION + 1);

    await expect(start()).rejects.toThrow("Den Server auf das Release der Desktop-App aktualisieren");
  });

  it("creates neither a missing database nor a missing documents folder", async () => {
    const missing = join(root, "anderswo", "zettel.db");
    desktop = { ...desktop, database: missing };
    await expect(start()).rejects.toThrow(`Begleitbetrieb: Die Datenbank ${missing} gibt es nicht.`);
    expect(existsSync(missing)).toBe(false);

    desktop = { database: join(root, "app", "zettel.db"), documents: join(root, "fehlt") };
    await expect(start()).rejects.toThrow(`Begleitbetrieb: Den Ordner ${join(root, "fehlt")} gibt es nicht.`);
  });

  it("does not start where the app's documents would hold its state, and creates nothing there", async () => {
    dataDir = desktop.documents;

    await expect(start()).rejects.toThrow(`Die Ordner des Servers überschneiden sich: ${join(dataDir, "state")} liegt in ${desktop.documents}.`);
    expect(readdirSync(desktop.documents)).toEqual([]);
  });

  it("stops answering with data once the desktop app migrated the file under it", async () => {
    server = await start();
    const { token } = await client.pairDevice("phone");

    setUserVersion(CURRENT_DB_SCHEMA_VERSION + 1);
    const reply = await client.call("GET", "/api/v1/overview", { token });

    expect(reply).toMatchObject({ status: 503, body: { error: { code: "SCHEMA_CHANGED" } } });
    expect(reply.body.error.message).toContain("Den Server auf das Release der Desktop-App aktualisieren");
  });

  it("keeps no receipt it could not record, so that sending it again leaves one file", async () => {
    server = await start();
    const { token } = await client.pairDevice("phone");
    const opId = randomUUID();
    const upload = () =>
      fetch(`http://${LOOPBACK}:${server!.port}/api/v1/receipts?opId=${opId}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: "%PDF-1.7 Beleg" });
    const app = new DatabaseSync(desktop.database);
    app.exec("BEGIN IMMEDIATE");

    const busy = await upload();
    app.exec("ROLLBACK");
    app.close();
    const inboxAfterBusy = readdirSync(join(desktop.documents, "Eingang"));
    const again = await upload();

    expect(busy.status).toBe(503);
    expect(inboxAfterBusy).toEqual([]);
    expect(again.status).toBe(200);
    expect(readdirSync(join(desktop.documents, "Eingang"))).toHaveLength(1);
  });

  it("answers 503 with Retry-After when the desktop app holds the file longer than the server waits", async () => {
    server = await start();
    const { token } = await client.pairDevice("phone");
    const app = new DatabaseSync(desktop.database);
    app.exec("BEGIN IMMEDIATE");

    const reply = await client.call("POST", "/api/v1/ops", {
      token,
      body: { opId: randomUUID(), kind: "time.create", payload: { projectId: 1, date: toIsoDate(nowUnix()), minutes: 5 } },
    });
    app.exec("ROLLBACK");
    app.close();

    expect(reply).toMatchObject({ status: 503, body: { error: { code: "BUSY" } } });
    expect(reply.headers.get("retry-after")).toBe("2");
  });
});
