/**
 * The desktop app connected to a Zettel Server (plan 5.2), end to end. This file imports the core
 * as the app does, through the wrappers of `core/wrappers.ts` (Vitest project "connected"), and sends
 * the calls over HTTP to a server bundle in its own process, on its own database file. This process
 * has no database: whatever the wrappers do not send fails instead of reaching one.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { CallResult, WireCall } from "$lib/core/codec";
import { LOCAL_ONLY_MESSAGE, useCoreTransport, type CoreSend } from "$lib/core/transport";
import { guardCoreSend, NOTHING_SENT, type ConnectionView } from "$lib/device/connection-state";
import { writeDatabaseCopy } from "$lib/db/database-copy";
import { DatabaseSync } from "node:sqlite";
import { listYears } from "$lib/db/doc-queries";
import { cancelInvoice, createInvoice, getInvoiceYears } from "$lib/db/invoices";
import { loadProjectTimeFigures } from "$lib/db/project-overview";
import { createCustomer, listCustomers } from "$lib/db/queries";
import { previewInvoicePdf } from "$lib/sidecar/invoice";
import { version } from "../package.json";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";

const here = import.meta.dirname;
let tempDir: string;
let server: ChildProcess;
let send: CoreSend;
let serverPort: number;
let serverToken: string;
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
  [serverPort, serverToken] = [port, token];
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

/** What the server holds: every row of every table of its database, and the files below its data directory. */
function serverContent(): string {
  const db = new DatabaseSync(join(tempDir, "daten", "zettel.db"), { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[];
    const rows = tables.map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all()]);
    const files = (readdirSync(join(tempDir, "daten", "documents"), { recursive: true }) as string[]).sort();
    return JSON.stringify([rows, files], (_key, value) => (typeof value === "bigint" ? value.toString() : value));
  } finally {
    db.close();
  }
}

/** What the app's Rust command does: asks for the file by the path the core returned. */
async function download(path: string): Promise<{ status: number; bytes: Buffer }> {
  const res = await fetch(`http://127.0.0.1:${serverPort}/api/core/files`, {
    method: "POST",
    headers: { authorization: `Bearer ${serverToken}`, "content-type": "application/json" },
    body: JSON.stringify({ path }),
  });
  return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
}

describe("the PDF preview of a connected app", () => {
  const ISSUE_DATE = 1_750_000_000;

  it("comes down from the server by the path the core returned, and the preview changes nothing there", async () => {
    const seed = new DatabaseSync(join(tempDir, "daten", "zettel.db"));
    seed.exec(`
      INSERT OR IGNORE INTO settings (id) VALUES (1);
      UPDATE settings SET company_name = 'Muster GmbH', street = 'Hauptstr. 1', postal_code = '10115', city = 'Berlin', tax_number = '12/345/67890', is_kleinunternehmer = 0 WHERE id = 1;
    `);
    seed.close();
    useCoreTransport(send);
    const customerId = await createCustomer(customer("Vorschau GmbH"));
    const id = await createInvoice({
      customerId,
      issueDate: ISSUE_DATE,
      deliveryDate: null,
      dueDate: ISSUE_DATE,
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none",
      supplyKind: "services",
      items: [{ description: "Beratung", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
    });
    const before = serverContent();

    const response = await previewInvoicePdf(id);

    expect(response).toMatchObject({ success: true, pdfPath: expect.stringMatching(/Vorschau-Rechnung-\d+\.pdf$/) });
    const { pdfPath } = response as { pdfPath: string };
    const file = await download(pdfPath);
    expect(file.status).toBe(200);
    expect(file.bytes.toString("latin1")).toBe("%PDF-1.7\n\u0000\u00ff Vorschau\n");
    expect(serverContent()).toBe(before);

    // Not a check that cannot fail: discarding the same draft does change what the server holds.
    await cancelInvoice(id);
    expect(serverContent()).not.toBe(before);
  });

  it("is the only kind of file the app gets by a path: the server's database stays where it is", async () => {
    const refused = await download(join(tempDir, "daten", "zettel.db"));

    expect(refused.status).toBe(403);
  });
});
