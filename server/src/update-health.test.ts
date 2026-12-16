import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { checkHealth } from "./admin-client";
import { PENDING_MARKER } from "./backups";
import { fakeZettelHost } from "./testing/fake-host";
import { useServerWithPhone } from "./testing/server-fixture";

/**
 * The container's health check while the core's call queue is held. A backup, a restore or an import holds it for minutes, and a
 * check that waited in line would call a server unhealthy that is busy, which makes the updater roll back for nothing.
 */

// zettel-host waits in the migration of the staged database until the test lets it go, with the restore inside `replace`.
const api = useServerWithPhone(undefined, { zettelHost: fakeZettelHost("slow-migrate") });
const state = (name: string) => join(api.state.dataDir, "state", name);
const SLOW_ANSWER = "no answer";

async function untilStaged(): Promise<void> {
  for (const started = Date.now(); !existsSync(state(PENDING_MARKER)); await new Promise((resolve) => setTimeout(resolve, 20))) {
    if (Date.now() - started > 8000) throw new Error("Die Wiederherstellung wurde nicht vorbereitet.");
  }
}

describe("the health check during a restore", () => {
  it("answers healthy at once, without waiting for the restore that holds the call queue and has the database closed", async () => {
    const { name } = (await api.admin("POST", "/api/backups")).body.backup;
    api.state.db.close();
    const restoring = api.admin("POST", "/api/restore", { file: name });
    await untilStaged();

    const answer = await Promise.race([api.admin("GET", "/api/health"), new Promise<string>((resolve) => setTimeout(() => resolve(SLOW_ANSWER), 3000))]);
    const command = await Promise.race([checkHealth(state("")).then(() => "healthy"), new Promise<string>((resolve) => setTimeout(() => resolve(SLOW_ANSWER), 3000))]);
    writeFileSync(state("continue-migrate"), "go");
    await restoring;
    api.state.db = new DatabaseSync(join(api.state.dataDir, "zettel.db"));

    expect(answer).toEqual({ status: 200, body: { ok: true } });
    expect(command).toBe("healthy");
  });
});
