import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { CHANGE_TOPICS } from "$lib/core/change-topics";
import { decode, encode } from "$lib/core/codec";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { version } from "../package.json";
import { RESTORE_REQUEST } from "./backups";
import { fakeZettelHost } from "./testing/fake-host";
import { backupFile, createBackup, formatBackups, formatRestore, listBackups, restoreBackup } from "./admin-client";
import { useServerWithPhone } from "./testing/server-fixture";
import { migrateDatabase } from "./zettel-host";

const MONDAY = Date.UTC(2026, 11, 7, 12);
const DAY = 86_400_000;
let clock = MONDAY;

const api = useServerWithPhone((db) => db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')"), {
  now: () => clock,
  changeHoldMs: 500,
});

const backups = () => join(api.state.dataDir, "documents", "Backups");
const dataFile = (...parts: string[]) => join(api.state.dataDir, ...parts);

function customerNames(path = dataFile("zettel.db")): string[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return (db.prepare("SELECT name FROM customers ORDER BY id").all() as { name: string }[]).map((c) => c.name);
  } finally {
    db.close();
  }
}

/**
 * Restores over the admin API. The test's own connection to the database is closed meanwhile and opened
 * again, as Windows does not rename a file that another connection holds open (the server's own is closed
 * by the restore itself).
 */
async function restore(file: string, password?: unknown) {
  api.state.db.close();
  try {
    return await api.admin("POST", "/api/restore", { file, password });
  } finally {
    api.state.db = new DatabaseSync(dataFile("zettel.db"));
  }
}

const addCustomer = (name: string) => api.state.db.prepare("INSERT INTO customers (customer_number, name) VALUES (?, ?)").run(`K-${name}`, name);
const customersOverHttp = async () => (await api.get("/api/v1/customers")).body.customers.map((c: { name: string }) => c.name);
const state = (...parts: string[]) => dataFile("state", ...parts);

/** A connected desktop app's change feed from now on: `changed()` gives the topics reported since. */
async function watchChanges() {
  const { token } = await api.pairDevice("desktop");
  const poll = (after?: string) => api.call("GET", `/api/core/events${after === undefined ? "" : `?after=${encodeURIComponent(after)}`}`, { token });
  const { cursor } = (await poll()).body as { cursor: string };
  return { changed: async () => (await poll(cursor)).body.topics as string[] };
}

describe("restore over the admin API", () => {
  it("replaces the data of the server with the backup's and saves the data it had before", async () => {
    clock = MONDAY;
    const made = await api.admin("POST", "/api/backups");
    expect(made).toMatchObject({ status: 201, body: { backup: { kind: "manual" } } });
    const backup = made.body.backup.name as string;
    expect(backup).toBe("manual-2026-12-07_12-00-00.zip");
    addCustomer("Beta KG");
    expect(await customersOverHttp()).toEqual(["Acme GmbH", "Beta KG"]);

    clock = MONDAY + 60_000;
    const restored = await restore(backup);

    expect(restored).toEqual({
      status: 200,
      body: { restored: backup, safetyBackup: expect.stringMatching(/pre-restore-2026-12-07_12-01-00\.zip$/), warnings: [] },
    });
    expect(await customersOverHttp()).toEqual(["Acme GmbH"]);
    const listed = (await api.admin("GET", "/api/backups")).body.backups as { name: string; kind: string }[];
    expect(listed.map((b) => [b.name, b.kind])).toEqual([
      ["pre-restore-2026-12-07_12-01-00.zip", "pre-restore"],
      [backup, "manual"],
    ]);
    // The state before the restore is a backup like any other, and the old file stays beside the new one.
    expect(customerNames(join(backups(), "pre-restore-2026-12-07_12-01-00.zip"))).toEqual(["Acme GmbH", "Beta KG"]);
    expect(customerNames(dataFile("zettel.db.bak"))).toEqual(["Acme GmbH", "Beta KG"]);
    expect([state("RESTORE_PENDING"), state(RESTORE_REQUEST)].filter(existsSync)).toEqual([]);
  });

  it("tells the connected desktop apps that anything may have changed", async () => {
    const { name } = (await api.admin("POST", "/api/backups")).body.backup;
    const office = await watchChanges();

    expect((await restore(name)).status).toBe(200);

    expect(await office.changed()).toEqual([...CHANGE_TOPICS]);
  });

  it("does not restore when it cannot save the data as they are first", async () => {
    const made = (await api.admin("POST", "/api/backups")).body.backup.name as string;
    const elsewhere = dataFile("anderswo.zip");
    copyFileSync(join(backups(), made), elsewhere);
    addCustomer("Beta KG");
    // A file where the backups folder belongs: the safety backup cannot be written.
    rmSync(backups(), { recursive: true });
    writeFileSync(backups(), "kein Ordner");

    const refused = await restore(elsewhere);

    expect(refused).toMatchObject({ status: 500, body: { error: { code: "RESTORE_FAILED" } } });
    expect(customerNames()).toEqual(["Acme GmbH", "Beta KG"]);
    expect([state("RESTORE_PENDING"), state(RESTORE_REQUEST), state("pending_restore")].filter(existsSync)).toEqual([]);
    rmSync(backups());
  });

  it("refuses a backup it cannot read or open, and changes nothing", async () => {
    mkdirSync(backups(), { recursive: true });
    writeFileSync(join(backups(), "kein-backup.zip"), "kein Backup");
    api.state.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    const sealed = readFileSync(dataFile("zettel.db"));
    writeFileSync(join(backups(), "verschluesselt.zip"), Buffer.concat([Buffer.from("FAKE-ENC:geheim\n"), sealed]));
    addCustomer("Beta KG");

    const refusals = [
      await restore("kein-backup.zip"),
      await restore("verschluesselt.zip"),
      await restore("verschluesselt.zip", "falsch"),
    ];

    expect(refusals.map((r) => [r.status, r.body.error.code])).toEqual([[422, "BACKUP_REJECTED"], [422, "BACKUP_REJECTED"], [422, "BACKUP_REJECTED"]]);
    expect(refusals.map((r) => r.body.error.message)).toEqual(["Das ist kein Zettel-Backup.", "Dieses Backup ist verschlüsselt. Bitte das Passwort angeben.", "Falsches Passwort oder beschädigtes Backup."]);
    expect(await customersOverHttp()).toEqual(["Acme GmbH", "Beta KG"]);
    expect(existsSync(state("RESTORE_PENDING"))).toBe(false);
    expect(readdirSync(backups()).filter((name) => name.startsWith("pre-restore"))).toEqual([]);

    const opened = await restore("verschluesselt.zip", "geheim");
    expect(opened.status).toBe(200);
    expect(await customersOverHttp()).toEqual(["Acme GmbH"]);
  });

  it("brings a backup of an older version to the current schema before it replaces anything", async () => {
    mkdirSync(backups(), { recursive: true });
    const older = join(backups(), "aelter.zip");
    expect((await migrateDatabase(fakeZettelHost("stale"), older)).latest).toBe(CURRENT_DB_SCHEMA_VERSION - 1);

    const restored = await restore("aelter.zip");

    const db = new DatabaseSync(dataFile("zettel.db"), { readOnly: true });
    expect(restored.status).toBe(200);
    expect(db.prepare("PRAGMA user_version").all()).toEqual([{ user_version: CURRENT_DB_SCHEMA_VERSION }]);
    db.close();
    expect(await customersOverHttp()).toEqual([]);
  });

  it("takes a backup by its name in the Backup folder or by an absolute path, and nothing else", async () => {
    const { name } = (await api.admin("POST", "/api/backups")).body.backup;
    const elsewhere = dataFile("state", "mitgebracht.zip");
    writeFileSync(elsewhere, readFileSync(join(backups(), name)));

    const answers = [
      await restore("gibt-es-nicht.zip"),
      await restore("../zettel.db"),
      await restore(""),
      await restore(name, 7),
      await restore(elsewhere),
    ];

    expect(answers.map((a) => a.status)).toEqual([404, 400, 400, 400, 200]);
  });

  it("is for the admin: without the key nothing is listed, made or restored", async () => {
    const { token } = api.state;
    const refused = await Promise.all([
      api.call("GET", "/api/backups", { token }),
      api.call("POST", "/api/backups", { token, body: {} }),
      api.call("POST", "/api/restore", { token, body: { file: "x.zip" } }),
    ]);

    expect(refused.map((r) => r.status)).toEqual([404, 404, 404]);
    expect(existsSync(backups())).toBe(false);
  });
});

describe("the commands backups, backup and restore", () => {
  it("list, make and restore through the running server and print what a person reads", async () => {
    const stateDir = state();
    expect(formatBackups(await listBackups(stateDir))).toBe("Noch kein Backup.");

    const made = await createBackup(stateDir);
    addCustomer("Beta KG");
    api.state.db.close();
    const report = await restoreBackup(stateDir, made.name, null);
    api.state.db = new DatabaseSync(dataFile("zettel.db"));

    expect(made).toMatchObject({ kind: "manual", size: expect.any(Number) });
    expect(formatBackups(await listBackups(stateDir)).split("\n")[0]).toMatch(/^Datei +Art +Größe +Stand$/);
    expect(formatBackups(await listBackups(stateDir))).toContain("vor einer Wiederherstellung");
    expect(formatRestore(report)).toBe(`Wiederhergestellt: ${made.name}\nDer Stand davor liegt als Backup bereit: ${report.safetyBackup}`);
    expect(await customersOverHttp()).toEqual(["Acme GmbH"]);
  });

  it("refuse with the server's message, and name a file relative to where they run", async () => {
    await expect(restoreBackup(state(), "gibt-es-nicht.zip", null)).rejects.toThrow("Das Backup gibt-es-nicht.zip gibt es nicht.");
    expect(backupFile("auto-mon.zip")).toBe("auto-mon.zip");
    expect(backupFile(join("sicherungen", "a.zip"))).toBe(join(process.cwd(), "sicherungen", "a.zip"));
    expect(backupFile(dataFile("a.zip"))).toBe(dataFile("a.zip"));
  });
});

describe("automatic backup", () => {
  const sendClock = async (offsetMs: number) => {
    clock = MONDAY + offsetMs;
    return api.state.server.backups!.autoBackup();
  };
  const autoFiles = () => (existsSync(backups()) ? readdirSync(backups()).filter((name) => name.startsWith("auto-")) : []);

  it("is made when due on the server's clock, into the weekday's slot, daily unless the settings say otherwise", async () => {
    expect(await sendClock(0)).toMatchObject({ status: "ran" });
    expect(autoFiles()).toEqual(["auto-mon.zip"]);

    expect(await sendClock(23 * 3_600_000)).toMatchObject({ status: "skipped" });
    expect(await sendClock(DAY + 60_000)).toMatchObject({ status: "ran" });
    expect(autoFiles()).toEqual(["auto-mon.zip", "auto-tue.zip"]);

    api.state.db.exec("UPDATE settings SET auto_backup_interval_days = 7");
    expect(await sendClock(4 * DAY)).toMatchObject({ status: "skipped" });
    expect(await sendClock(9 * DAY)).toMatchObject({ status: "ran" });
    expect(autoFiles()).toEqual(["auto-mon.zip", "auto-tue.zip", "auto-wed.zip"]);
  });

  it("tells the connected desktop apps of the time it noted in the settings", async () => {
    const office = await watchChanges();

    expect(await sendClock(0)).toMatchObject({ status: "ran" });

    expect(await office.changed()).toEqual(["settings"]);
  });

  it("keeps one backup per weekday: the week after overwrites the slot", async () => {
    await sendClock(0);
    const first = readFileSync(join(backups(), "auto-mon.zip"));
    addCustomer("Beta KG");

    await sendClock(7 * DAY);

    expect(autoFiles()).toEqual(["auto-mon.zip"]);
    expect(customerNames(join(backups(), "auto-mon.zip"))).toEqual(["Acme GmbH", "Beta KG"]);
    expect(first.equals(readFileSync(join(backups(), "auto-mon.zip")))).toBe(false);
  });

  it("is a backup that a restore can use", async () => {
    await sendClock(0);
    addCustomer("Beta KG");

    const restored = await restore("auto-mon.zip");

    expect(restored.status).toBe(200);
    expect(await customersOverHttp()).toEqual(["Acme GmbH"]);
  });
});

describe("core calls of a desktop app", () => {
  const send = async (calls: [string, string, unknown[]][]) => {
    const { token } = await api.pairDevice("desktop");
    const reply = await api.call("POST", "/api/core/calls", {
      token,
      body: { version, calls: calls.map(([module, name, args]) => ({ module, name, args: encode(args) })) },
    });
    return reply.body.results as { ok: boolean; value?: string; message?: string }[];
  };

  it("take a backup outside a transaction, which VACUUM INTO needs", async () => {
    mkdirSync(backups(), { recursive: true });
    const target = join(backups(), "von-der-app.zip");

    const [result] = await send([["utils/backup", "writeBackupZip", [target, null]]]);

    expect(result).toEqual({ ok: true, value: expect.any(String) });
    expect(customerNames(target)).toEqual(["Acme GmbH"]);
  });

  it("cannot run the automatic backup, which would overwrite the weekday backups with a clock of its own", async () => {
    const [result] = await send([["utils/auto-backup", "maybeRunAutoBackup", [{ nowMs: MONDAY + 3 * DAY }]]]);

    expect(result).toEqual({ ok: false, message: "Automatische Backups macht der Server selbst, nach seinem eigenen Zeitplan." });
    expect(existsSync(backups()) ? readdirSync(backups()) : []).toEqual([]);
  });

  it("cannot write a backup over one the server has", async () => {
    mkdirSync(backups(), { recursive: true });
    const existing = join(backups(), "pre-restore-2026-12-07_12-00-00.zip");
    writeFileSync(existing, "Stand vor der Wiederherstellung");

    const [result] = await send([["utils/backup", "writeBackupZip", [existing, null]]]);

    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("nur neue Backups anlegen") });
    expect(readFileSync(existing, "utf8")).toBe("Stand vor der Wiederherstellung");
  });

  it("take the safety backup the app takes before a change that overwrites data", async () => {
    const [result] = await send([["utils/backup", "writeSafetyBackup", ["vor-dem-update"]]]);

    expect(result.ok).toBe(true);
    expect(readdirSync(backups()).filter((name) => name.startsWith("vor-dem-update-"))).toHaveLength(1);
  });

  it("stage the customers alone, in the shape the app sends, and discard them again", async () => {
    mkdirSync(backups(), { recursive: true });
    const { name } = (await api.admin("POST", "/api/backups")).body.backup;

    const [staged, discarded] = await send([
      ["utils/backup", "stageRestore", [join(backups(), name), { customers: true, invoices: false, settings: false }, null]],
      ["utils/backup", "discardPendingRestore", []],
    ]);

    expect([staged.ok, discarded.ok]).toEqual([true, true]);
    expect(existsSync(state("RESTORE_PENDING"))).toBe(false);
  });

  it("cannot stage a selection in any other shape: the core would read some of them as a full restore", async () => {
    mkdirSync(backups(), { recursive: true });
    const { name } = (await api.admin("POST", "/api/backups")).body.backup;
    const zip = join(backups(), name);
    const shapes: unknown[] = [
      [true, true, true],
      [true, false, false],
      new Map(Object.entries({ customers: true, invoices: false, settings: false })),
      { customers: true, invoices: false, settings: false, extra: false },
      { customers: true, invoices: false },
      { customers: true },
      { customers: 1, invoices: 0, settings: 0 },
      { customers: "true", invoices: false, settings: false },
      { customers: false, invoices: false, settings: false },
      "customers",
      true,
    ];

    const results = await send(shapes.map((sections) => ["utils/backup", "stageRestore", [zip, sections, null]]));

    expect(results).toEqual(shapes.map(() => ({ ok: false, message: expect.stringContaining("nur auf Anweisung seiner Verwaltung") })));
    expect(existsSync(state("RESTORE_PENDING"))).toBe(false);
  });

  it("cannot stage a full restore, which only the admin may start", async () => {
    mkdirSync(backups(), { recursive: true });
    const { name } = (await api.admin("POST", "/api/backups")).body.backup;
    addCustomer("Beta KG");

    const zip = join(backups(), name);
    const everything = { customers: true, invoices: true, settings: true };

    // The core reads "no selection" and "every section" alike as a full restore.
    const [none, all] = await send([
      ["utils/backup", "stageRestore", [zip, null, null]],
      ["utils/backup", "stageRestore", [zip, everything, null]],
    ]);

    expect(none).toEqual({ ok: false, message: expect.stringContaining("nur auf Anweisung seiner Verwaltung") });
    expect(all).toEqual(none);
    expect(existsSync(state("RESTORE_PENDING"))).toBe(false);
    expect(await customersOverHttp()).toEqual(["Acme GmbH", "Beta KG"]);
  });
});
