import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { encode } from "$lib/core/codec";
import { version } from "../package.json";
import { refusedStagedRestore } from "./backups";
import { LOOPBACK } from "./server";
import { fakeZettelHost } from "./testing/fake-host";
import { useServerWithPhone } from "./testing/server-fixture";

// zettel-host waits in its apply-restore until the test lets it go, which holds the restore at the
// moment the database is closed.
const api = useServerWithPhone((db) => db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')"), {
  zettelHost: fakeZettelHost("slow-restore"),
});

/** A request that is given up on when the server neither answers nor refuses it. */
const request = (path: string, init: RequestInit = {}) =>
  fetch(`http://${LOOPBACK}:${api.state.server.port}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${api.state.token}`, ...init.headers },
    signal: AbortSignal.timeout(1500),
  });

async function untilRefused(): Promise<Response> {
  for (const started = Date.now(); Date.now() - started < 8000; ) {
    const res = await request("/api/v1/customers");
    if (res.status === 503) return res;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Der Server hat keine Anfrage während der Wiederherstellung abgewiesen.");
}

async function untilFinishable(): Promise<void> {
  for (const started = Date.now(); refusedStagedRestore(join(api.state.dataDir, "state")) !== null; await new Promise((resolve) => setTimeout(resolve, 25))) {
    if (Date.now() - started > 8000) throw new Error("Die Wiederherstellung hat ihren Auftrag samt Sicherung nicht hinterlegt.");
  }
}

describe("requests during a restore", () => {
  it("are answered 503 RESTORING in German, none from the file that is being replaced, and the server serves the restored data after", async () => {
    const backup = (await api.admin("POST", "/api/backups")).body.backup.name as string;
    const desktop = (await api.pairDevice("desktop")).token;
    api.state.db.exec("INSERT INTO customers (customer_number, name) VALUES ('K-0002', 'Beta KG')");
    api.state.db.close();

    const restoring = api.admin("POST", "/api/restore", { file: backup });
    const refused = await untilRefused();

    expect(await refused.json()).toEqual({ error: { code: "RESTORING", message: expect.stringContaining("stellt gerade ein Backup wieder her") } });
    const call = await request("/api/core/calls", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${desktop}` },
      body: JSON.stringify({ version, calls: [{ module: "db/queries", name: "listCustomers", args: encode([]) }] }),
    });
    expect(await call.json()).toEqual({ results: [{ ok: false, message: expect.stringContaining("stellt gerade ein Backup wieder her") }] });
    expect((await api.admin("GET", "/api/backups")).status).toBe(200);
    // Held in apply-restore, after the data set as it was is saved: stopped now, the server would finish the restore at its next start.
    await untilFinishable();

    writeFileSync(join(api.state.dataDir, "state", "continue-restore"), "go");
    expect((await restoring).status).toBe(200);
    api.state.db = new DatabaseSync(join(api.state.dataDir, "zettel.db"));
    const served = await request("/api/v1/customers");
    expect(served.status).toBe(200);
    expect(((await served.json()) as { customers: { name: string }[] }).customers.map((c) => c.name)).toEqual(["Acme GmbH"]);
  });
});
