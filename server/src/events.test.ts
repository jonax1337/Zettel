import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { decode, encode } from "$lib/core/codec";
import { version } from "../package.json";
import { CORE_TABLE } from "./core-table";
import { MAX_WAITING_PER_DEVICE } from "./changes";
import { INBOX_CHANGES } from "./core-calls";
import { LOOPBACK, startServer } from "./server";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";
import { useServerWithPhone } from "./testing/server-fixture";

/** Short enough that a poll for nothing answers within a test, long enough that a change during it arrives. */
const HOLD_MS = 1500;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const api = useServerWithPhone(
  (db) => {
    db.exec(`
      INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH');
      INSERT INTO invoices (id, number, customer_id, issue_date, due_date, status, subtotal, total, eur_total_cent)
        VALUES (1, 'RE-2026-0001', 1, 1, 2, 'sent', 10000, 10000, 10000);
    `);
  },
  { changeHoldMs: HOLD_MS },
);

type Call = [module: string, name: string, args: unknown[]];

/** A second computer: a desktop app of its own, sending core calls. */
async function desktop() {
  const { token, id } = await api.pairDevice("desktop");
  return {
    token,
    id,
    async calls(...calls: Call[]): Promise<unknown[]> {
      const body = { version, calls: calls.map(([module, name, args]) => ({ module, name, args: encode(args) })) };
      const reply = await api.call("POST", "/api/core/calls", { token, body });
      expect(reply.status).toBe(200);
      return reply.body.results.map((r: { ok: boolean; value: string; message: string }) => {
        if (!r.ok) throw new Error(r.message);
        return decode(r.value);
      });
    },
    poll: (after?: string) => api.call("GET", `/api/core/events${after === undefined ? "" : `?after=${encodeURIComponent(after)}`}`, { token }),
  };
}

/** The desktop app's first poll: where it starts, without topics. */
async function cursorOf(app: Awaited<ReturnType<typeof desktop>>): Promise<string> {
  const { status, body } = await app.poll();
  expect(status).toBe(200);
  expect(body.topics).toEqual([]);
  return body.cursor;
}

function uploadReceipt(opId = randomUUID()) {
  return fetch(`http://${LOOPBACK}:${api.state.server.port}/api/v1/receipts?opId=${opId}`, {
    method: "POST",
    headers: { authorization: `Bearer ${api.state.token}`, "content-type": "application/octet-stream" },
    body: JPEG,
  });
}

describe("change events", () => {
  it("bring a receipt from the phone to a waiting desktop app as inbox", async () => {
    const office = await desktop();
    const poll = office.poll(await cursorOf(office));

    expect((await uploadReceipt()).status).toBe(200);

    const { status, body } = await poll;
    expect(status).toBe(200);
    expect(body.topics).toEqual(["inbox"]);
    const [inbox] = await office.calls(["inbox", "listInbox", []]);
    expect(inbox).toHaveLength(1);
  });

  it("let the overdue count of one desktop app follow a payment made on a second one", async () => {
    const office = await desktop();
    const laptop = await desktop();
    expect(await office.calls(["db/reminders", "countOverdueInvoices", []])).toEqual([1]);
    const poll = office.poll(await cursorOf(office));

    await laptop.calls(["db/invoices", "markPaid", [1]]);

    expect((await poll).body.topics).toEqual(["invoices"]);
    expect(await office.calls(["db/reminders", "countOverdueInvoices", []])).toEqual([0]);
  });

  it("report the changes made while the app was not waiting, by its cursor", async () => {
    const office = await desktop();
    const laptop = await desktop();
    const cursor = await cursorOf(office);

    await laptop.calls(["db/queries", "createCustomer", [{ name: "Beta KG", street: "", postalCode: "", city: "", country: "DE", notes: null }]]);
    expect((await uploadReceipt()).status).toBe(200);

    expect((await office.poll(cursor)).body.topics).toEqual(["customers", "inbox"]);
  });

  it("report an inbox call of a desktop app as inbox", async () => {
    const office = await desktop();
    const laptop = await desktop();
    const documents = join(api.state.dataDir, "documents");
    mkdirSync(documents, { recursive: true });
    writeFileSync(join(documents, "scan.pdf"), "%PDF-1.7");
    const poll = office.poll(await cursorOf(office));

    await laptop.calls(["inbox", "addToInbox", [[join(documents, "scan.pdf")]]]);

    expect((await poll).body.topics).toEqual(["inbox"]);
  });

  it("report nothing for an inbox call that failed", async () => {
    const office = await desktop();
    const laptop = await desktop();
    const poll = office.poll(await cursorOf(office));

    await expect(laptop.calls(["inbox", "addToInbox", [[join(api.state.dataDir, "fehlt.pdf")]]])).rejects.toThrow();

    expect((await poll).body.topics).toEqual([]);
  });

  it("report nothing for a receipt the phone sends again with the same operation", async () => {
    const office = await desktop();
    const opId = randomUUID();
    expect((await uploadReceipt(opId)).status).toBe(200);
    const poll = office.poll(await cursorOf(office));

    const again = await uploadReceipt(opId);

    expect(await again.json()).toMatchObject({ status: "duplicate" });
    expect((await poll).body.topics).toEqual([]);
  });

  it("report nothing for calls that only read, or whose writes change nothing", async () => {
    const office = await desktop();
    const laptop = await desktop();
    const poll = office.poll(await cursorOf(office));

    await laptop.calls(
      ["db/invoices", "listInvoices", [{}]],
      ["db/reminders", "countOverdueInvoices", []],
      ["db/offers", "expireDueOffers", []],
      ["inbox", "listInbox", []],
    );

    const { status, body } = await poll;
    expect(status).toBe(200);
    expect(body.topics).toEqual([]);
  });

  it("tell a device locked while its poll waited that it is locked", async () => {
    const office = await desktop();
    const laptop = await desktop();
    const poll = office.poll(await cursorOf(office));

    expect((await api.call("POST", `/api/v1/devices/${office.id}/lock`, { token: laptop.token })).status).toBe(200);

    expect(await poll).toMatchObject({ status: 401, body: { error: { code: "DEVICE_LOCKED" } } });
  });

  it("are for the desktop app only", async () => {
    const { status, body } = await api.get("/api/core/events");

    expect(status).toBe(403);
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("answer a cursor of another start with every topic, because what changed is unknown", async () => {
    const office = await desktop();

    const { body } = await office.poll("0123abcd.7");

    expect(body.topics).toContain("invoices");
    expect(body.topics).toContain("inbox");
    expect(body.cursor).not.toBe("0123abcd.7");
  });
});

describe("inbox calls", () => {
  it("are each either reported or known to only read", () => {
    const READING = ["inboxContains", "listInbox"];
    const names = [...CORE_TABLE.get("inbox")!.keys()];

    expect(names.filter((name) => !READING.includes(name)).map((name) => `inbox.${name}`).sort()).toEqual([...INBOX_CHANGES].sort());
  });
});

/** A server that holds a poll for a minute, so a test sees what happens while one waits. */
async function withLongHold(test: (close: () => Promise<void>, client: ReturnType<typeof apiClient>, port: number) => Promise<void>) {
  const dataDir = join(mkdtempSync(join(tmpdir(), "zettel-events-")), "daten");
  const server = await startServer({
    dataDir,
    port: 0,
    adminPort: 0,
    transport: { kind: "proxy" },
    publicUrl: "https://zettel.example.test",
    zettelHost: fakeZettelHost(),
    log: () => {},
    changeHoldMs: 60_000,
  });
  let closing: Promise<void> | undefined;
  const close = () => (closing ??= server.close());
  try {
    await test(close, apiClient(() => server, () => join(dataDir, "state")), server.port);
  } finally {
    await close();
    rmSync(join(dataDir, ".."), { recursive: true, force: true });
  }
}

describe("a waiting poll", () => {
  it("does not hold up the core calls of the same desktop app", async () => {
    await withLongHold(async (_close, client) => {
      const { token } = await client.pairDevice("desktop");
      const { cursor } = (await client.call("GET", "/api/core/events", { token })).body;
      let answered = false;
      void client.call("GET", `/api/core/events?after=${cursor}`, { token }).then(() => (answered = true));
      await sleep(200);

      const body = { version, calls: [{ module: "db/reminders", name: "countOverdueInvoices", args: encode([]) }] };
      const reply = await client.call("POST", "/api/core/calls", { token, body });

      expect(reply.status).toBe(200);
      expect(answered).toBe(false);
    });
  });

  it("ends with its connection, so polls the app gave up do not use up the places of the device", async () => {
    await withLongHold(async (_close, client, port) => {
      const { token } = await client.pairDevice("desktop");
      const { cursor } = (await client.call("GET", "/api/core/events", { token })).body;
      const abandoned = Array.from({ length: MAX_WAITING_PER_DEVICE }, () =>
        request({ host: LOOPBACK, port, path: `/api/core/events?after=${cursor}`, headers: { authorization: `Bearer ${token}` } })
          .on("error", () => {})
          .end(),
      );
      await sleep(300);
      for (const poll of abandoned) poll.destroy();
      await sleep(300);

      let answered = false;
      void client.call("GET", `/api/core/events?after=${cursor}`, { token }).then(() => (answered = true));
      await sleep(300);

      expect(answered).toBe(false);
    });
  });

  it("is answered when the server closes, instead of waiting for it", async () => {
    await withLongHold(async (close, client) => {
      const { token } = await client.pairDevice("desktop");
      const { cursor } = (await client.call("GET", "/api/core/events", { token })).body;
      const poll = client.call("GET", `/api/core/events?after=${cursor}`, { token });
      await sleep(200);

      const started = Date.now();
      await close();

      expect((await poll).body.topics).toEqual([]);
      expect(Date.now() - started).toBeLessThan(10_000);
    });
  });
});
