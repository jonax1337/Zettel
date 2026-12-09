import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { version } from "../package.json";
import { checkHealth } from "./admin-client";
import { UPDATE_BACKUP_PREFIX } from "./backups";
import { useServerWithPhone } from "./testing/server-fixture";
import { isVersion, requiredUpdateBytes, UPDATE_RESERVE_BYTES } from "./update-prepare";

const MONDAY = Date.UTC(2026, 11, 7, 12);
const MB = 1024 ** 2;
const GB = 1024 ** 3;
const TO = "0.33.0";

/** One customer, which the copy of the database must have. */
const seed = (db: DatabaseSync) => db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");

describe("requiredUpdateBytes", () => {
  it("is the backup (the data plus a tenth), the copy of the database and the reserve", () => {
    expect(requiredUpdateBytes(0, 0)).toBe(UPDATE_RESERVE_BYTES);
    expect(requiredUpdateBytes(100 * MB, 900 * MB)).toBe(1100 * MB + 100 * MB + 512 * MB);
  });

  it("rounds a fraction of a byte up", () => expect(requiredUpdateBytes(5, 0)).toBe(6 + 5 + UPDATE_RESERVE_BYTES));

  it("grows with each of them", () => {
    expect(requiredUpdateBytes(2 * GB, 0)).toBeGreaterThan(requiredUpdateBytes(GB, 0));
    expect(requiredUpdateBytes(0, 2 * GB)).toBeGreaterThan(requiredUpdateBytes(0, GB));
    expect(requiredUpdateBytes(GB, 0)).toBeGreaterThan(requiredUpdateBytes(0, GB));
  });
});

describe("isVersion", () => {
  it.each(["0.33.0", "1.0.0", "0.33.0-rc.1", "10.20.30-beta"])("takes %s", (value) => expect(isVersion(value)).toBe(true));
  it.each(["", "0.33", "v0.33.0", "../0.33.0", "0.33.0/x", "0.33.0 ", "0.33.0-", 33, null, `1.0.0-${"x".repeat(64)}`])("refuses %j", (value) => expect(isVersion(value)).toBe(false));
});

describe("preparing the server for an update", () => {
  const logged: string[] = [];
  let clock = MONDAY;
  const api = useServerWithPhone(seed, { now: () => clock, changeHoldMs: 30_000, freeBytes: async () => 100 * GB, log: (line) => logged.push(line) });
  const dataFile = (...parts: string[]) => join(api.state.dataDir, ...parts);
  const server = () => api.state.server;
  const customers = async () => (await api.get("/api/v1/customers")).body.customers?.map((c: { name: string }) => c.name);

  /** The test's own connection is closed meanwhile, so that no reader holds the WAL, and opened again (the server closed its own). */
  async function prepare(body: object = { to: TO }) {
    api.state.db.close();
    try {
      return await api.admin("POST", "/api/update/prepare", body);
    } finally {
      api.state.db = new DatabaseSync(dataFile("zettel.db"));
    }
  }

  /** The events of the update the log has, from the file. */
  const events = () =>
    (JSON.parse(readFileSync(dataFile("state", "admin-events.json"), "utf8")).events as { action: string; detail: unknown; via: string }[])
      .filter(({ action }) => action.startsWith("update"))
      .map(({ action, detail, via }) => ({ action, detail, via }));
  const finishSetup = () => api.pairDevice("desktop");

  it("waits for the setup: a server that is still being set up is not updated", async () => {
    const refused = await prepare();

    expect(refused).toMatchObject({ status: 409, body: { error: { code: "SETUP_OPEN" } } });
    expect(server().maintenance.active).toBe(false);
    expect(await customers()).toEqual(["Acme GmbH"]);
    expect(events()).toEqual([]);
  });

  it("makes the backup, closes the database, copies it and state/, and holds the server in maintenance", async () => {
    const { token } = await finishSetup();

    const prepared = await prepare();

    expect(prepared).toEqual({
      status: 200,
      body: {
        from: version,
        to: TO,
        backup: { name: `pre-update-${version}-2026-12-07_12-00-00.zip`, size: expect.any(Number) },
        snapshot: dataFile("update-snapshots", `pre-${version}`),
      },
    });
    expect(server().maintenance.active).toBe(true);
    const snapshot = dataFile("update-snapshots", `pre-${version}`);
    expect(readdirSync(snapshot).sort()).toEqual(["snapshot.json", "state", "zettel.db"]);
    const copy = new DatabaseSync(join(snapshot, "zettel.db"), { readOnly: true });
    expect(copy.prepare("SELECT name FROM customers").all()).toEqual([{ name: "Acme GmbH" }]);
    copy.close();
    expect(readdirSync(join(snapshot, "state"))).toContain("devices.json");
    expect(JSON.parse(readFileSync(join(snapshot, "snapshot.json"), "utf8"))).toEqual({ version: 1, from: version, to: TO, createdAt: new Date(MONDAY).toISOString() });
    // The device that was paired is in the copy: a rollback brings it back.
    expect(readFileSync(join(snapshot, "state", "devices.json"), "utf8")).toContain("Gerät desktop");
    expect((await api.call("GET", "/api/v1/customers", { token })).status).toBe(503);
  });

  it("lists the backup as one of an update, and the rotation of the automatic backup does not replace it", async () => {
    await finishSetup();
    const { backup } = (await prepare()).body;

    // Monday's automatic backup, as the server makes one every day.
    writeFileSync(dataFile("documents", "Backups", "auto-mon.zip"), "alt");
    const listed = (await api.admin("GET", "/api/backups")).body.backups as { name: string; kind: string }[];

    expect(listed.map((b) => [b.name, b.kind]).sort()).toEqual([
      ["auto-mon.zip", "auto"],
      [backup.name, "pre-update"],
    ]);
    expect(backup.name.startsWith(UPDATE_BACKUP_PREFIX)).toBe(true);
  });

  it("answers the devices 503 UPDATING with Retry-After, and the administration stays reachable", async () => {
    const { token } = await finishSetup();
    await prepare();

    const refused = await api.call("GET", "/api/v1/customers", { token });

    expect(refused.status).toBe(503);
    expect(refused.body).toEqual({ error: { code: "UPDATING", message: expect.stringContaining("aktualisiert") } });
    expect(refused.headers.get("retry-after")).toBe("30");
    expect((await api.admin("GET", "/api/backups")).status).toBe(200);
    expect((await api.admin("GET", "/api/devices")).status).toBe(200);
  });

  it("ends the polls for changes that a desktop app has waiting, and does not hold them for their whole time", async () => {
    const { token } = await finishSetup();
    const poll = (after?: string) => api.call("GET", `/api/core/events${after === undefined ? "" : `?after=${encodeURIComponent(after)}`}`, { token });
    const { cursor } = (await poll()).body as { cursor: string };
    const waiting = poll(cursor);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const started = Date.now();

    await prepare();
    const answer = await waiting;

    expect(answer).toMatchObject({ status: 503, body: { error: { code: "UPDATING" } } });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("refuses a restore, a backup and a second preparation meanwhile", async () => {
    await finishSetup();
    await prepare();

    expect(await api.admin("POST", "/api/backups")).toMatchObject({ status: 503, body: { error: { code: "UPDATING" } } });
    const backup = readdirSync(dataFile("documents", "Backups"))[0];
    expect(await api.admin("POST", "/api/restore", { file: backup })).toMatchObject({ status: 503, body: { error: { code: "UPDATING" } } });
    expect(await prepare()).toMatchObject({ status: 409, body: { error: { code: "UPDATE_RUNNING" } } });
  });

  it("records that the update was asked for, by the command line", async () => {
    await finishSetup();
    await prepare();

    expect(events()).toEqual([{ action: "update-requested", detail: { from: version, to: TO }, via: "cli" }]);
    expect(logged.some((line) => line.includes(`Update von ${version} auf ${TO} angefordert über die Kommandozeile`))).toBe(true);
  });

  it.each([undefined, "", "0.33", "../x", 33])("refuses the version %j as a bad request, and stays as it was", async (to) => {
    await finishSetup();

    expect(await prepare({ to })).toMatchObject({ status: 400, body: { error: { code: "BAD_REQUEST" } } });

    expect(server().maintenance.active).toBe(false);
  });

  describe("when it fails", () => {
    it("before the database is closed leaves maintenance, serves as before, and records the failure with its phase", async () => {
      const { token } = await finishSetup();
      vi.spyOn(server().backups!, "writeUpdateBackup").mockRejectedValueOnce(new Error("Platte voll"));

      const failed = await prepare();

      expect(failed).toMatchObject({ status: 500, body: { error: { code: "UPDATE_PREPARE_FAILED", message: expect.stringMatching(/\(backup\): Platte voll.*unverändert weiter/) } } });
      expect(server().maintenance.active).toBe(false);
      expect((await api.call("GET", "/api/v1/customers", { token })).status).toBe(200);
      expect(existsSync(dataFile("update-snapshots"))).toBe(false);
      expect(events()).toEqual([
        { action: "update-requested", detail: { from: version, to: TO }, via: "cli" },
        { action: "update-failed", detail: { from: version, to: TO, phase: "backup" }, via: "cli" },
      ]);
    });

    it("after the database is closed opens it again, so that the server goes on as before", async () => {
      const { token } = await finishSetup();
      // A file where the folder of the snapshots belongs: the copy fails once the database is closed.
      writeFileSync(dataFile("update-snapshots"), "im Weg");

      const failed = await prepare();

      expect(failed).toMatchObject({ status: 500, body: { error: { code: "UPDATE_PREPARE_FAILED", message: expect.stringContaining("(snapshot)") } } });
      expect(server().maintenance.active).toBe(false);
      expect(await api.call("GET", "/api/v1/customers", { token })).toMatchObject({ status: 200, body: { customers: [{ name: "Acme GmbH" }] } });
      expect(events().at(-1)).toMatchObject({ action: "update-failed", detail: { phase: "snapshot" } });
      // Writing works too: the connection is a live one.
      expect((await api.admin("POST", "/api/backups")).status).toBe(201);
    });

    it("can be tried again once what failed is out of the way", async () => {
      await finishSetup();
      vi.spyOn(server().backups!, "writeUpdateBackup").mockRejectedValueOnce(new Error("einmal"));
      expect((await prepare()).status).toBe(500);

      expect((await prepare()).status).toBe(200);
    });
  });

  describe("refuses before it changes anything", () => {
    it("while a restore or an import is running", async () => {
      await finishSetup();
      vi.spyOn(server().backups!, "restoring", "get").mockReturnValue(true);

      expect(await prepare()).toMatchObject({ status: 409, body: { error: { code: "IMPORT_BUSY" } } });

      expect(server().maintenance.active).toBe(false);
      expect(events()).toEqual([]);
    });
  });

  it("is healthy before, and unhealthy while it is held in maintenance", async () => {
    await finishSetup();
    expect(await api.admin("GET", "/api/health")).toEqual({ status: 200, body: { ok: true } });
    await expect(checkHealth(dataFile("state"))).resolves.toBeUndefined();

    await prepare();

    expect(await api.admin("GET", "/api/health")).toMatchObject({ status: 503, body: { error: { code: "UNHEALTHY", message: expect.stringContaining("aktualisiert") } } });
    await expect(checkHealth(dataFile("state"))).rejects.toThrow(/aktualisiert/);
  });

  it("keeps the two newest backups of updates when it prunes, and no other kind", async () => {
    const folder = dataFile("documents", "Backups");
    const backups = server().backups!;
    await finishSetup();
    await api.admin("POST", "/api/backups");
    const made = (name: string, daysAgo: number) => {
      writeFileSync(join(folder, name), "zip");
      const at = new Date(MONDAY - daysAgo * 86_400_000);
      utimesSync(join(folder, name), at, at);
    };
    made("pre-update-0.30.0-2026-11-01_10-00-00.zip", 30);
    made("pre-update-0.31.0-2026-11-20_10-00-00.zip", 17);
    made("pre-update-0.32.0-2026-12-01_10-00-00.zip", 6);
    made("pre-restore-2026-10-01_10-00-00.zip", 60);

    expect(backups.pruneUpdateBackups()).toEqual(["pre-update-0.30.0-2026-11-01_10-00-00.zip"]);
    expect(backups.pruneUpdateBackups()).toEqual([]);

    expect(readdirSync(folder).sort()).toEqual([
      expect.stringMatching(/^manual-/),
      "pre-restore-2026-10-01_10-00-00.zip",
      "pre-update-0.31.0-2026-11-20_10-00-00.zip",
      "pre-update-0.32.0-2026-12-01_10-00-00.zip",
    ]);
  });
});

describe("a server without room", () => {
  const api = useServerWithPhone(seed, { freeBytes: async () => 100 * MB });

  it("says what it needs and what it has, and is not put into maintenance", async () => {
    await api.pairDevice("desktop");

    const refused = await api.admin("POST", "/api/update/prepare", { to: TO });

    expect(refused).toMatchObject({ status: 409, body: { error: { code: "NO_ROOM", message: expect.stringMatching(/braucht 5\d\d MB frei.*er hat 100 MB/) } } });
    expect(api.state.server.maintenance.active).toBe(false);
  });
});

