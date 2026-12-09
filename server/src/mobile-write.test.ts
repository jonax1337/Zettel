import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { IncomingMessage, request } from "node:http";
import { Socket } from "node:net";
import { join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { addDaysUnix, nowUnix, startOfDayUnix, toIsoDate } from "$lib/utils/date";
import { drain, MAX_DESCRIPTION_LENGTH, MAX_RECEIPT_BYTES, receiveFile, sizeText } from "./mobile-write";
import { LOOPBACK } from "./server";
import { useServerWithPhone } from "./testing/server-fixture";

const NOW = nowUnix();
const TODAY = startOfDayUnix(new Date(NOW * 1000));
const DATE = toIsoDate(TODAY);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01]);

const { state, call, get, post, pairDevice } = useServerWithPhone((db) => {
  db.exec(`
    INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH');
    INSERT INTO projects (id, customer_id, name, hourly_rate_cent, archived) VALUES (1, 1, 'Website', 9000, 0), (2, 1, 'Alt', 5000, 1);
    INSERT INTO invoices (id, number, customer_id, issue_date, due_date, status) VALUES (1, 'RE-2026-0001', 1, 1, 2, 'sent');
  `);
});

const count = (sql: string) => (state.db.prepare(sql).all()[0] as { n: number }).n;
const op = (kind: string, payload: unknown, opId = randomUUID()) => post("/api/v1/ops", { opId, kind, payload });
const seedEntry = (minutes: number | null, options: { invoiceId?: number; startedAt?: number } = {}) =>
  Number(
    state.db
      .prepare("INSERT INTO time_entries (project_id, entry_date, started_at, duration_minutes, description, invoice_id) VALUES (1, ?, ?, ?, 'Arbeit', ?)")
      .run(TODAY, options.startedAt ?? null, minutes, options.invoiceId ?? null).lastInsertRowid,
  );

describe("operations", () => {
  it("applies the same operation once, also when the phone sends it again", async () => {
    const opId = randomUUID();
    const create = { projectId: 1, date: DATE, description: "Besprechung", minutes: 45 };

    const first = await op("time.create", create, opId);
    const again = await op("time.create", create, opId);

    expect(first).toMatchObject({ status: 200, body: { status: "applied", result: { entry: { projectId: 1, date: DATE, durationMinutes: 45, description: "Besprechung", status: "open" } } } });
    expect(again).toMatchObject({ status: 200, body: { status: "duplicate", result: first.body.result } });
    expect(count("SELECT COUNT(*) AS n FROM time_entries")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM client_ops")).toBe(1);
  });

  it("takes a description of the longest length in any characters", async () => {
    const description = "€\u0001".repeat(MAX_DESCRIPTION_LENGTH / 2);

    const reply = await op("time.create", { projectId: 1, date: DATE, description, minutes: 5 });

    expect(reply).toMatchObject({ status: 200, body: { status: "applied", result: { entry: { description } } } });
  });

  it("answers a repetition from its record before it checks the payload again", async () => {
    const opId = randomUUID();
    const first = await op("time.create", { projectId: 1, date: DATE, description: "", minutes: 30 }, opId);

    // As if the server checked more strictly since the first send.
    const again = await op("time.create", { projectId: "1", date: DATE, minutes: 30 }, opId);

    expect(again).toMatchObject({ status: 200, body: { status: "duplicate", result: first.body.result } });
    expect(count("SELECT COUNT(*) AS n FROM time_entries")).toBe(1);
  });

  it("takes a timer run on the phone as start and end", async () => {
    const startedAt = TODAY + 9 * 3600;
    const { body } = await op("time.create", { projectId: 1, date: DATE, description: "", startedAt, endedAt: startedAt + 5400 });

    expect(body.result.entry).toMatchObject({ startedAt, endedAt: startedAt + 5400, durationMinutes: 90 });
  });

  it("rejects editing and deleting a billed entry with 409 and the reason, and records nothing", async () => {
    const billed = seedEntry(30, { invoiceId: 1 });

    const update = await op("time.update", { id: billed, projectId: 1, date: DATE, description: "geändert", minutes: 60 });
    const remove = await op("time.delete", { id: billed });

    for (const reply of [update, remove]) {
      expect(reply).toMatchObject({ status: 409, body: { error: { code: "REJECTED", message: "Abgerechnete Einträge können nicht geändert oder gelöscht werden." } } });
    }
    expect(state.db.prepare("SELECT description, duration_minutes FROM time_entries").all()).toEqual([{ description: "Arbeit", duration_minutes: 30 }]);
    expect(count("SELECT COUNT(*) AS n FROM client_ops")).toBe(0);
  });

  it("rejects an entry on an archived project", async () => {
    const reply = await op("time.create", { projectId: 2, date: DATE, minutes: 10 });

    expect(reply).toMatchObject({ status: 409, body: { error: { code: "REJECTED", message: "Das Projekt ist archiviert. Bitte ein aktives Projekt wählen." } } });
    expect(count("SELECT COUNT(*) AS n FROM time_entries")).toBe(0);
  });

  it("edits an open entry keeping its timing, and deletes it", async () => {
    const id = seedEntry(30);

    const updated = await op("time.update", { id, projectId: 1, date: DATE, description: "Neu" });
    const removed = await op("time.delete", { id });

    expect(updated.body.result.entry).toMatchObject({ id, description: "Neu", durationMinutes: 30 });
    expect(removed.body).toEqual({ status: "applied", result: { id } });
    expect(count("SELECT COUNT(*) AS n FROM time_entries")).toBe(0);
  });

  it("stops the timer the phone shows, and no other", async () => {
    // Against the clock now, not at load time: under load the test may start long after NOW.
    const running = seedEntry(null, { startedAt: nowUnix() - 600 });

    expect(await op("timer.stop", { id: running + 1 })).toMatchObject({ status: 409, body: { error: { message: "Dieser Timer läuft nicht mehr." } } });
    const stopped = await op("timer.stop", { id: running });

    expect(stopped.body.result.entry).toMatchObject({ id: running, status: "open", durationMinutes: 10 });
    expect((await get("/api/v1/timer")).body).toEqual({ timer: null });
  });

  it("refuses an opId used for another kind or by another device", async () => {
    const opId = randomUUID();
    await op("time.delete", { id: 99 }, opId);
    const other = await pairDevice("phone", "Zweites Handy");

    expect(await op("time.create", { projectId: 1, date: DATE, minutes: 5 }, opId)).toMatchObject({ status: 409, body: { error: { code: "OP_ID_REUSED" } } });
    expect(
      await call("POST", "/api/v1/ops", { token: other.token, body: { opId, kind: "time.delete", payload: { id: 99 } } }),
    ).toMatchObject({ status: 409, body: { error: { code: "OP_ID_REUSED" } } });
  });

  it.each([
    ["an unknown kind", { opId: "a", kind: "invoice.issue", payload: {} }],
    ["no opId", { kind: "time.delete", payload: { id: 1 } }],
    ["an opId with other characters", { opId: "a/b", kind: "time.delete", payload: { id: 1 } }],
    ["no payload object", { opId: "a", kind: "time.delete", payload: [1] }],
    ["a day that does not exist", { opId: "a", kind: "time.create", payload: { projectId: 1, date: "2026-02-30", minutes: 5 } }],
    ["minutes and a range at once", { opId: "a", kind: "time.create", payload: { projectId: 1, date: DATE, minutes: 5, startedAt: NOW, endedAt: NOW } }],
    ["a new entry without timing", { opId: "a", kind: "time.create", payload: { projectId: 1, date: DATE } }],
    ["a description that is too long", { opId: "a", kind: "time.create", payload: { projectId: 1, date: DATE, minutes: 5, description: "x".repeat(2001) } }],
  ])("answers 400 to %s", async (_, body) => {
    expect(await post("/api/v1/ops", body)).toMatchObject({ status: 400, body: { error: { code: "BAD_REQUEST" } } });
    expect(count("SELECT COUNT(*) AS n FROM client_ops")).toBe(0);
  });
});

async function upload(body: Buffer | string, query: string) {
  const res = await fetch(`http://${LOOPBACK}:${state.server.port}/api/v1/receipts?${query}`, {
    method: "POST",
    headers: { authorization: `Bearer ${state.token}`, "content-type": "application/octet-stream" },
    body,
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
}

const inbox = () => join(state.dataDir, "documents", "Eingang");
const inboxFiles = () => (existsSync(inbox()) ? readdirSync(inbox()) : []);

describe("receipts", () => {
  it("puts a photo into the Eingang folder once, under a name the server gives it", async () => {
    const opId = randomUUID();
    const capturedAt = Math.floor(new Date(2026, 11, 6, 14, 32, 5).getTime() / 1000);

    const first = await upload(JPEG, `opId=${opId}&capturedAt=${capturedAt}&name=../../evil.exe`);
    const again = await upload(JPEG, `opId=${opId}&capturedAt=${capturedAt}`);

    expect(first).toEqual({ status: 200, body: { status: "applied", result: { name: "Handy 2026-12-06 14-32-05.jpg" } } });
    expect(again).toEqual({ status: 200, body: { status: "duplicate", result: { name: "Handy 2026-12-06 14-32-05.jpg" } } });
    expect(inboxFiles()).toEqual(["Handy 2026-12-06 14-32-05.jpg"]);
    expect(readFileSync(join(inbox(), "Handy 2026-12-06 14-32-05.jpg"))).toEqual(JPEG);
    expect((await get("/api/v1/overview")).body.receipts).toEqual({ toRecord: 1 });
    expect(readdirSync(join(state.dataDir, "state", "uploads"))).toEqual([]);
  });

  it("answers a repeated large receipt after reading it, so the phone sees the answer", async () => {
    const opId = randomUUID();
    const photo = Buffer.concat([JPEG, Buffer.alloc(8 * 1024 * 1024, 0x55)]);
    const first = await upload(photo, `opId=${opId}&capturedAt=${NOW}`);

    const again = await upload(photo, `opId=${opId}&capturedAt=${NOW}`);

    expect(again).toEqual({ status: 200, body: { status: "duplicate", result: first.body.result } });
    expect(inboxFiles()).toHaveLength(1);
  });

  it("recognizes a PDF by its content, whatever the phone calls it", async () => {
    const { body } = await upload("%PDF-1.7\n1 0 obj", `opId=${randomUUID()}&capturedAt=${NOW}`);

    expect(body.result.name).toMatch(/^Handy \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}\.pdf$/);
  });

  it.each([
    ["a text file", "Hallo", 415, "UNSUPPORTED_FILE"],
    ["an empty file", "", 400, "BAD_REQUEST"],
    ["an executable", Buffer.from("MZ\x90\x00\x03"), 415, "UNSUPPORTED_FILE"],
  ])("refuses %s and records nothing", async (_, content, status, code) => {
    expect(await upload(content as Buffer | string, `opId=${randomUUID()}`)).toMatchObject({ status, body: { error: { code } } });
    expect(inboxFiles()).toEqual([]);
    expect(count("SELECT COUNT(*) AS n FROM client_ops")).toBe(0);
  });

  it("refuses a file over the limit that comes without Content-Length, and still answers", async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        { host: LOOPBACK, port: state.server.port, path: `/api/v1/receipts?opId=${randomUUID()}`, method: "POST", headers: { authorization: `Bearer ${state.token}` } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      ).on("error", reject);
      const megabyte = Buffer.alloc(1024 * 1024, 0xff);
      for (let written = 0; written <= MAX_RECEIPT_BYTES; written += megabyte.length) req.write(megabyte);
      req.end();
    });

    expect(status).toBe(413);
    expect(inboxFiles()).toEqual([]);
  });

  it("frees the opId of an upload the phone broke off, so that it can send it again", async () => {
    const opId = randomUUID();
    await new Promise<void>((resolve) => {
      const req = request({
        host: LOOPBACK,
        port: state.server.port,
        path: `/api/v1/receipts?opId=${opId}`,
        method: "POST",
        headers: { authorization: `Bearer ${state.token}`, "content-length": "1000" },
      }).on("error", () => resolve());
      req.write(JPEG, () => setTimeout(() => req.destroy(), 200));
    });
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(await upload(JPEG, `opId=${opId}`)).toMatchObject({ status: 200, body: { status: "applied" } });
    expect(readdirSync(join(state.dataDir, "state", "uploads"))).toEqual([]);
  });

  it("refuses an opId that is not one", async () => {
    expect((await upload(JPEG, "opId=..%2F..%2Fx")).status).toBe(400);
    expect((await upload(JPEG, "capturedAt=1")).status).toBe(400);
  });
});

describe("a receipt body", () => {
  it("ends reading when the phone broke off before the server got to it, so the opId is freed", async () => {
    const req = new IncomingMessage(new Socket());
    req.destroy();

    await expect(receiveFile(req, join(state.dataDir, "never"), MAX_RECEIPT_BYTES)).rejects.toThrow("aborted");
    expect(await drain(req)).toBe(false);
  });

  it("is not taken when its file cannot be written", async () => {
    const body = Object.assign(Readable.from([JPEG]), { headers: {}, complete: true }) as unknown as IncomingMessage;

    await expect(receiveFile(body, join(state.dataDir, "missing-dir", "upload"), MAX_RECEIPT_BYTES)).rejects.toThrow("ENOENT");
  });

  it("is received up to the limit the caller names, and names it in the 413", async () => {
    const file = join(state.dataDir, "limited");
    const body = (chunks: Buffer[]) => Object.assign(Readable.from(chunks), { headers: {}, complete: true }) as unknown as IncomingMessage;

    expect(await receiveFile(body([Buffer.alloc(10)]), file, 10)).toMatchObject({ size: 10 });
    await expect(receiveFile(body([Buffer.alloc(11)]), file, 10)).rejects.toMatchObject({ reply: { status: 413 } });
    expect([42_199, 10 * 1024 * 1024, 8 * 1024 ** 3, 1.5 * 1024 ** 3].map(sizeText)).toEqual(["41 KB", "10 MB", "8 GB", "1.5 GB"]);
  });

  it("is drained only up to the limit", async () => {
    const body = Readable.from([Buffer.alloc(MAX_RECEIPT_BYTES), Buffer.alloc(1)]) as unknown as IncomingMessage;

    expect(await drain(body)).toBe(false);
  });
});

describe("a day boundary", () => {
  it("checks that a range lies on the entry's day", async () => {
    const yesterday = toIsoDate(addDaysUnix(TODAY, -1));
    const reply = await op("time.create", { projectId: 1, date: yesterday, startedAt: TODAY + 3600, endedAt: TODAY + 7200 });

    expect(reply).toMatchObject({ status: 409, body: { error: { message: "Beginn und Ende müssen am Tag des Eintrags liegen." } } });
  });
});
