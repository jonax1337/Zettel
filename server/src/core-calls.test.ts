import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { decode, encode, MAX_CORE_BODY_BYTES } from "$lib/core/codec";
import { version } from "../package.json";
import type { CallQueue, CallRunner } from "$lib/db/driver-node";
import { ChangeFeed } from "./changes";
import { coreCalls, READ_CALLS } from "./core-calls";
import { CORE_TABLE } from "./core-table";
import { LOOPBACK } from "./server";
import { useServerWithPhone } from "./testing/server-fixture";

const PATH = "/api/core/calls";

const api = useServerWithPhone((db) => {
  db.exec(`
    INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH');
    INSERT INTO projects (id, customer_id, name, hourly_rate_cent) VALUES (1, 1, 'Website', 9000);
    INSERT INTO time_entries (project_id, entry_date, duration_minutes, description) VALUES (1, 1764633600, 90, 'Arbeit');
  `);
});

type Call = [module: string, name: string, args: unknown[]];

const customer = (name: string, notes: string | null = null) => ({ name, street: "Hauptstr. 1", postalCode: "10115", city: "Berlin", country: "DE", notes });

const body = (calls: Call[], sentVersion: unknown = version) => ({
  version: sentVersion,
  calls: calls.map(([module, name, args]) => ({ module, name, args: encode(args) })),
});

async function send(calls: Call[], options: { role?: "desktop" | "phone"; version?: unknown } = {}) {
  const token = options.role === "phone" ? api.state.token : (await api.pairDevice("desktop")).token;
  return api.call("POST", PATH, { token, body: body(calls, options.version ?? version) });
}

const customerCount = () => (api.state.db.prepare("SELECT COUNT(*) AS n FROM customers").get() as { n: number }).n;

describe("core calls", () => {
  it("run a call on the server's database and return its result as the core gave it", async () => {
    const { status, body: reply } = await send([
      ["db/project-overview", "loadProjectTimeFigures", []],
      ["db/queries", "listCustomers", [undefined]],
    ]);

    expect(status).toBe(200);
    const [figures, customers] = reply.results.map((r: { ok: boolean; value: string }) => (expect(r.ok).toBe(true), decode(r.value)));
    expect(figures).toBeInstanceOf(Map);
    expect([...(figures as Map<number, unknown>).keys()]).toEqual([1]);
    expect((customers as { name: string }[]).map((c) => c.name)).toEqual(["Acme GmbH"]);
  });

  it("keep what a call writes", async () => {
    const { body: reply } = await send([["db/queries", "createCustomer", [customer("Beta KG")]]]);

    expect(reply.results[0]).toEqual({ ok: true, value: expect.any(String) });
    const id = decode<number>(reply.results[0].value);
    expect(api.state.db.prepare("SELECT name FROM customers WHERE id = ?").get(id)).toEqual({ name: "Beta KG" });
  });

  it("answer a call the core rejects with its message and still run the calls after it", async () => {
    const { status, body: reply } = await send([
      ["db/invoices", "cancelInvoice", [999]],
      ["db/queries", "listCustomers", []],
    ]);

    expect(status).toBe(200);
    expect(reply.results[0]).toEqual({ ok: false, message: "Rechnung 999 nicht gefunden." });
    expect(reply.results[1].ok).toBe(true);
  });

  it("refuse a host path outside the data set and take one inside it", async () => {
    const documents = join(api.state.dataDir, "documents");
    mkdirSync(documents, { recursive: true });
    writeFileSync(join(documents, "scan.pdf"), "%PDF-1.7");

    const { body: reply } = await send([
      ["inbox", "addToInbox", [[join(api.state.dataDir, "state", "devices.json")]]],
      ["inbox", "addToInbox", [[join(documents, "scan.pdf")]]],
    ]);

    expect(reply.results[0]).toEqual({ ok: false, message: expect.stringMatching(/liegt nicht im Datenbestand des Servers/) });
    expect(reply.results[1].ok).toBe(true);
  });

  it("keep the phones' uploads out of the desktop app's reach", async () => {
    const uploads = join(api.state.dataDir, "state", "uploads", "offen");
    mkdirSync(uploads, { recursive: true });
    writeFileSync(join(uploads, "beleg.pdf"), "%PDF-1.7");

    const { body: reply } = await send([["inbox", "addToInbox", [[join(uploads, "beleg.pdf")]]]]);

    expect(reply.results[0]).toEqual({ ok: false, message: expect.stringMatching(/liegt nicht im Datenbestand des Servers/) });
  });

  it("are for the desktop app only", async () => {
    const { status, body: reply } = await send([["db/queries", "listCustomers", []]], { role: "phone" });

    expect(status).toBe(403);
    expect(reply.error.code).toBe("FORBIDDEN");
  });

  it("refuse an app of another version", async () => {
    const other = await send([["db/queries", "listCustomers", []]], { version: "0.0.1" });
    const missing = await send([["db/queries", "listCustomers", []]], { version: 30 });

    expect(other).toMatchObject({ status: 409, body: { error: { code: "VERSION_MISMATCH" } } });
    expect(other.body.error.message).toContain(version);
    expect(missing.status).toBe(400);
  });

  it.each<[string, Call]>([
    ["an unknown module", ["db/nope", "listCustomers", []]],
    ["a module outside the core", ["mail/send", "sendMail", []]],
    ["an unknown export", ["db/queries", "dropEverything", []]],
    ["a synchronous export", ["db/invoices", "displayInvoiceNumber", ["RE-1"]]],
    ["an inherited property", ["db/queries", "constructor", []]],
    ["the prototype", ["db/queries", "__proto__", []]],
  ])("refuse %s and run nothing of the request", async (_, wrong) => {
    const before = customerCount();

    const { status, body: reply } = await send([["db/queries", "createCustomer", [customer("Gamma AG")]], wrong]);

    expect(status).toBe(400);
    expect(reply.error.message).toMatch(/Unbekannter Kern-Aufruf/);
    expect(customerCount()).toBe(before);
  });

  it("refuse arguments that are no encoded list", async () => {
    const { token } = await api.pairDevice("desktop");
    const sent = (args: unknown) => api.call("POST", PATH, { token, body: { version, calls: [{ module: "db/queries", name: "listCustomers", args }] } });

    for (const args of [encode("nur Text"), "{kaputt", 42]) expect((await sent(args)).status, String(args)).toBe(400);
  });

  it("take a request far above the Mobile API's limit and refuse one above their own", async () => {
    const notes = "x".repeat(200_000);
    const { body: reply } = await send([["db/queries", "createCustomer", [customer("Delta", notes)]]]);
    expect(reply.results[0].ok).toBe(true);

    const { token } = await api.pairDevice("desktop");
    const status = await new Promise<number>((resolve, reject) => {
      const headers = { "content-type": "application/json", authorization: `Bearer ${token}`, "content-length": MAX_CORE_BODY_BYTES + 1 };
      const req = request({ host: LOOPBACK, port: api.state.server.port, path: PATH, method: "POST", headers }, (res) => {
        res.resume();
        resolve(res.statusCode!);
        req.destroy();
      }).on("error", reject);
      // Announced, not sent: the server answers from the length alone.
      req.write("{");
    });
    expect(status).toBe(413);
  });
});

describe("the long calls that write nothing", () => {
  const dataVersion = () => (api.state.db.prepare("PRAGMA data_version").get() as { data_version: number }).data_version;
  const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const invoiceXml = () => {
    const xml = join(api.state.dataDir, "documents", "Rechnungen", "RE-1.xml");
    mkdirSync(join(api.state.dataDir, "documents", "Rechnungen"), { recursive: true });
    writeFileSync(xml, "<Invoice/>");
    return xml;
  };

  it("run against the database as reads and change nothing in it", async () => {
    const xml = invoiceXml();
    const pdf = xml.replace(/\.xml$/, ".pdf");
    writeFileSync(pdf, "%PDF-1.7");
    const archive = join(api.state.dataDir, "cache", "archives", "Jahresarchiv-2025.zip");
    const before = { version: dataVersion(), customers: customerCount() };

    const { body: reply } = await send([
      ["validator", "getValidatorStatus", []],
      ["validator", "validateXml", [xml]],
      ["validator", "validatePdf", [pdf]],
      ["reports/year-archive", "writeYearArchive", [archive, 2025, new Date(Date.UTC(2026, 0, 2)), false]],
    ]);

    expect(reply.results.map((r: { ok: boolean; message?: string }) => (r.ok ? "ok" : r.message))).toEqual(["ok", "ok", "ok", "ok"]);
    expect(decode(reply.results[3].value)).toMatchObject({ missing: [] });
    expect(readFileSync(archive, "utf8")).toBe("ZIP");
    expect({ version: dataVersion(), customers: customerCount() }).toEqual(before);
  });

  it("leave the write lock to another process while a validation runs", async () => {
    const xml = invoiceXml();
    writeFileSync(`${xml}.slow`, "");
    const running = send([["validator", "validateXml", [xml]]]);
    while (!existsSync(`${xml}.received`)) await sleep(20);

    // A second connection without a busy timeout, as the desktop app's or the CLI's would be: it fails at once when the server holds the lock.
    expect(() => api.state.db.exec("BEGIN IMMEDIATE; COMMIT")).not.toThrow();

    const { body: reply } = await running;
    expect(reply.results[0].ok).toBe(true);
  });
});

describe("the queue a core call runs in", () => {
  const spyQueue = () => {
    const used: string[] = [];
    // Answers without running the call: only the queue it was given to matters here.
    const runner =
      (kind: string): CallRunner =>
      async () => {
        used.push(kind);
        return encodedNothing as never;
      };
    const queue: CallQueue = { write: runner("write"), read: runner("read"), exclusive: runner("exclusive") };
    return { queue, used };
  };
  const encodedNothing = encode(null);
  const requestOf = (calls: Call[]) => body(calls) as Record<string, unknown>;

  it.each<[string, Call]>([
    ["the validator's status", ["validator", "getValidatorStatus", []]],
    ["the validation of a PDF", ["validator", "validatePdf", ["a.pdf"]]],
    ["the validation of an XML", ["validator", "validateXml", ["a.xml"]]],
    ["the Jahresarchiv", ["reports/year-archive", "writeYearArchive", ["archiv.zip", 2025, new Date(0), false]]],
  ])("is read for %s, so the long run holds no write lock", async (_, call) => {
    const { queue, used } = spyQueue();

    await coreCalls(queue, requestOf([call]), version, new ChangeFeed());

    expect(used).toEqual(["read"]);
  });

  it("is write for every other call", async () => {
    const { queue, used } = spyQueue();

    await coreCalls(queue, requestOf([["db/queries", "createCustomer", [customer("Beta KG")]]]), version, new ChangeFeed());

    expect(used).toEqual(["write"]);
  });

  it("names only calls that exist", () => {
    for (const key of READ_CALLS) {
      const [module, name] = key.split(".");
      expect(CORE_TABLE.get(module)?.has(name), key).toBe(true);
    }
  });
});
