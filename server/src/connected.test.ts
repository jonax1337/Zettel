/**
 * The desktop app connected to a Zettel Server (plan 5.2), end to end. This file imports the core
 * as the app does, through the wrappers of `core/wrappers.ts` (Vitest project "connected"), and sends
 * the calls over HTTP to a server bundle in its own process, on its own database file. This process
 * has no database: whatever the wrappers do not send fails instead of reaching one.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { CallResult, WireCall } from "$lib/core/codec";
import { LOCAL_ONLY_MESSAGE, useCoreTransport, type CoreSend } from "$lib/core/transport";
import { guardCoreSend, NOTHING_SENT, type ConnectionView } from "$lib/device/connection-state";
import { writeDatabaseCopy } from "$lib/db/database-copy";
import { listYears } from "$lib/db/doc-queries";
import { cancelInvoice, getInvoiceYears } from "$lib/db/invoices";
import { loadProjectTimeFigures } from "$lib/db/project-overview";
import { createCustomer, listCustomers } from "$lib/db/queries";
import { runDangerAction } from "../../src/routes/settings/danger-run";
import { version } from "../package.json";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";

const here = import.meta.dirname;
let tempDir: string;
let server: ChildProcess;
let send: CoreSend;
const requests: WireCall[][] = [];

/** Builds `testing/connected-server.ts` like the server bundle and starts it; resolves its port and a desktop token. */
async function startServerProcess(): Promise<{ port: number; token: string }> {
  const config = serverBuildConfig(join(tempDir, "bundle"));
  await build({ ...config, build: { ...config.build, ssr: resolve(here, "testing/connected-server.ts") } });
  server = spawn(process.execPath, [join(tempDir, "bundle", BUNDLE_NAME), join(tempDir, "daten"), resolve(here, "testing/fake-zettel-host.mjs")], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const [line] = await Promise.race([
    createInterface({ input: server.stdout! })[Symbol.asyncIterator]().next().then((r) => [r.value as string]),
    new Promise<never>((_, reject) => server.once("exit", (code) => reject(new Error(`Server beendet (${code})`)))),
  ]);
  return JSON.parse(line);
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "zettel-connected-"));
  const { port, token } = await startServerProcess();
  send = async (calls) => {
    requests.push(calls);
    const res = await fetch(`http://127.0.0.1:${port}/api/core/calls`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ version, calls }),
    });
    const body = (await res.json()) as { results: CallResult[]; error: { message: string } };
    if (!res.ok) throw new Error(body.error.message);
    return body.results;
  };
});

afterAll(async () => {
  if (server && server.exitCode === null) {
    const exited = new Promise((resolve) => server.once("exit", resolve));
    server.stdin!.end();
    await exited;
  }
  rmSync(tempDir, { recursive: true, force: true });
});

afterEach(() => {
  useCoreTransport(null);
  requests.length = 0;
});

const customer = (name: string) => ({
  name,
  street: "Hauptstr. 1",
  postalCode: "10115",
  city: "Berlin",
  country: "DE",
  contactPerson: null,
  email: null,
  phone: null,
  vatId: null,
  notes: null,
});

describe("a connected desktop app", () => {
  it("runs the core's calls on the server and gets back what the core returned", async () => {
    useCoreTransport(send);

    const id = await createCustomer(customer("Acme GmbH"));

    expect(typeof id).toBe("number");
    expect((await listCustomers()).map((c) => c.name)).toContain("Acme GmbH");
    expect(await loadProjectTimeFigures()).toBeInstanceOf(Map);
  });

  it("sends the calls of one tick in one request", async () => {
    useCoreTransport(send);

    await Promise.all([listCustomers(), getInvoiceYears(), loadProjectTimeFigures()]);

    expect(requests.map((r) => r.map((c) => c.name))).toEqual([["listCustomers", "getInvoiceYears", "loadProjectTimeFigures"]]);
  });

  it("gets the core's message for a call it rejects", async () => {
    useCoreTransport(send);

    await expect(cancelInvoice(999)).rejects.toThrow("Rechnung 999 nicht gefunden.");
  });

  it("reaches no database with a call the wrappers do not send", async () => {
    useCoreTransport(send);

    await expect(listYears("invoices")).rejects.toThrow("Keine Datenbank verbunden.");
    expect(requests).toEqual([]);
  });

  it("keeps a call that needs this device's database off the server", async () => {
    useCoreTransport(send);

    await expect(writeDatabaseCopy(join(tempDir, "kopie.db"))).rejects.toThrow(LOCAL_ONLY_MESSAGE);
    expect(requests).toEqual([]);
  });

  it("calls locally again without the transport, where this process has no database", async () => {
    await expect(listCustomers()).rejects.toThrow("Keine Datenbank verbunden.");
    expect(requests).toEqual([]);
  });
});

describe("the Gefahrenbereich of a connected desktop app", () => {
  const backups = () => join(tempDir, "daten", "documents", "Backups");

  it("deletes nothing when the server cannot take the safety backup", async () => {
    useCoreTransport(send);
    await createCustomer(customer("Bleibt GmbH"));
    // A file where the folder belongs: the server cannot create it.
    rmSync(backups(), { recursive: true, force: true });
    writeFileSync(backups(), "kein Ordner");
    const backedUp: string[] = [];

    try {
      await expect(runDangerAction({ kind: "wipeAll" }, (path) => backedUp.push(path))).rejects.toThrow();
    } finally {
      rmSync(backups(), { force: true });
    }

    expect(backedUp).toEqual([]);
    expect(requests.flat().map((call) => call.module)).not.toContain("db/danger");
    expect((await listCustomers()).map((c) => c.name)).toContain("Bleibt GmbH");
  });

  it("takes the safety backup into the server's backups folder, then deletes", async () => {
    useCoreTransport(send);
    await createCustomer(customer("Weg GmbH"));
    const backedUp: string[] = [];

    await runDangerAction({ kind: "wipeAll" }, (path) => backedUp.push(path));

    expect(backedUp.map((path) => resolve(dirname(path)))).toEqual([resolve(backups())]);
    expect(existsSync(backedUp[0])).toBe(true);
    expect(await listCustomers()).toEqual([]);
  });
});

describe("a connected desktop app whose link to the server is not usable", () => {
  const statusOf = (view: ConnectionView) => ({ known: async () => view, requestFailed: () => undefined });
  const PROBLEMS: ConnectionView[] = [
    { state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." },
    { state: "locked", message: "Diese Desktop-App ist am Zettel Server gesperrt." },
    { state: "unpaired", message: "Der Zettel Server kennt diese Desktop-App nicht mehr. Bitte neu koppeln." },
  ];

  it.each(PROBLEMS)("writes nothing while the link is $state: the action fails with the reason and no request leaves", async (problem) => {
    const name = `Nie gespeichert (${problem.state})`;
    useCoreTransport(guardCoreSend(send, statusOf(problem)));

    await expect(createCustomer(customer(name))).rejects.toThrow(`${NOTHING_SENT} ${"message" in problem ? problem.message : ""}`);
    await expect(cancelInvoice(1)).rejects.toThrow(NOTHING_SENT);

    expect(requests).toEqual([]);
    useCoreTransport(send);
    expect((await listCustomers()).map((c) => c.name)).not.toContain(name);
  });

  it("writes as before once the link is usable again", async () => {
    useCoreTransport(guardCoreSend(send, statusOf({ state: "connected", info: { address: "https://zettel.example.test", name: null, version: null, timeZone: null, deviceId: null } })));

    await createCustomer(customer("Wieder da GmbH"));

    expect((await listCustomers()).map((c) => c.name)).toContain("Wieder da GmbH");
  });
});
