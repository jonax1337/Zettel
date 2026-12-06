import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { encode } from "$lib/core/codec";
import { version } from "../package.json";
import { restoreBackup } from "./admin-client";
import { PENDING_MARKER, refusedStagedRestore, RESTORE_REQUEST } from "./backups";
import { fakeZettelHost } from "./testing/fake-host";
import { useServerWithPhone } from "./testing/server-fixture";

// zettel-host waits in its migration of the staged database until the test lets it go: the restore has
// checked and staged the backup and not yet replaced anything.
const api = useServerWithPhone((db) => db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')"), {
  zettelHost: fakeZettelHost("slow-migrate"),
});

const state = (name: string) => join(api.state.dataDir, "state", name);
const release = () => writeFileSync(state("continue-migrate"), "go");
const customers = async () => (await api.get("/api/v1/customers")).body.customers.map((c: { name: string }) => c.name);

async function untilStaged(): Promise<void> {
  for (const started = Date.now(); !existsSync(state(PENDING_MARKER)); await new Promise((resolve) => setTimeout(resolve, 20))) {
    if (Date.now() - started > 8000) throw new Error("Die Wiederherstellung wurde nicht vorbereitet.");
  }
}

/**
 * A backup with Acme GmbH and Beta KG added after it. The test's own connection is closed until `reopen`, as
 * Windows renames no file that another connection holds open.
 */
async function backupThenChange(): Promise<string> {
  const { name } = (await api.admin("POST", "/api/backups")).body.backup;
  api.state.db.exec("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta KG')");
  api.state.db.close();
  return name;
}

const reopen = () => (api.state.db = new DatabaseSync(join(api.state.dataDir, "zettel.db")));

describe("while a restore checks and stages its backup", () => {
  it("a device's own restore calls are refused, so none can change or discard what the restore staged", async () => {
    const { token } = await api.pairDevice("desktop");
    const name = await backupThenChange();
    const zip = join(api.state.dataDir, "documents", "Backups", name);
    const restoring = api.admin("POST", "/api/restore", { file: name });
    await untilStaged();
    // Stopped now, before the data set as it was is saved, the server would discard the staged restore at its next start.
    expect(refusedStagedRestore(join(api.state.dataDir, "state"))).not.toBeNull();

    const calls: [string, unknown[]][] = [
      ["stageRestore", [zip, { customers: true, invoices: false, settings: false }, null]],
      ["discardPendingRestore", []],
      ["applyPendingPartialRestore", []],
    ];
    const reply = await api.call("POST", "/api/core/calls", {
      token,
      body: { version, calls: calls.map(([fn, args]) => ({ module: "utils/backup", name: fn, args: encode(args) })) },
    });
    release();
    const restored = await restoring;
    reopen();

    expect(reply.body.results).toEqual(calls.map(() => ({ ok: false, message: expect.stringContaining("stellt gerade ein Backup wieder her") })));
    expect(restored.status).toBe(200);
    expect(await customers()).toEqual(["Acme GmbH"]);
  });

  it("a staged restore gone before it is applied fails the restore with RESTORE_FAILED and keeps the data set", async () => {
    const name = await backupThenChange();
    const restoring = api.admin("POST", "/api/restore", { file: name });
    await untilStaged();

    rmSync(state(PENDING_MARKER));
    release();
    const failed = await restoring;
    reopen();

    expect(failed.status).toBe(500);
    expect(failed.body.error.code).toBe("RESTORE_FAILED");
    expect(await customers()).toEqual(["Acme GmbH", "Beta KG"]);
    expect(existsSync(state(RESTORE_REQUEST))).toBe(false);
  });
});

describe("the restore command", () => {
  it("waits for the answer however long the restore takes", async () => {
    const name = await backupThenChange();
    // fetch brings undici's time limits (300 s for the answer's headers by default); one of 200 ms stands
    // in for them here, and a restore held for longer for one that takes minutes.
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => realFetch(input, { ...init, signal: AbortSignal.timeout(200) }));
    try {
      const restoring = restoreBackup(join(api.state.dataDir, "state"), name, null);
      await untilStaged();
      await new Promise((resolve) => setTimeout(resolve, 500));
      release();
      const report = await restoring;

      expect(report.restored).toBe(name);
    } finally {
      vi.unstubAllGlobals();
      reopen();
    }
    expect(await customers()).toEqual(["Acme GmbH"]);
  });
});
