import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startOfWeekUnix } from "$lib/dashboard/weeks";
import { countOverdueInvoices, listOverdueInvoices } from "$lib/db/reminders";
import { addDaysUnix, nowUnix, SECONDS_PER_DAY, startOfDayUnix, toIsoDate } from "$lib/utils/date";
import { MAX_RANGE_DAYS } from "./mobile-read";
import { useServerWithPhone } from "./testing/server-fixture";

// The core reads the real clock (nowUnix), so the fixtures are placed relative to it.
const NOW = nowUnix();
const TODAY = startOfDayUnix(new Date(NOW * 1000));
const MONDAY = startOfWeekUnix(TODAY);
const dueIn = (days: number) => NOW + days * SECONDS_PER_DAY;

let invoiceCounter = 0;
const { state, get } = useServerWithPhone((db) => {
  invoiceCounter = 0;
  db.exec(`
    INSERT INTO customers (id, customer_number, name, contact_person, street, postal_code, city, email, phone, vat_id, notes)
    VALUES (1, 'K-0001', 'Acme GmbH', 'Erika Muster', 'Hauptstr. 1', '10115', 'Berlin', 'info@acme.test', '030 123', 'DE123456789', 'intern'),
           (2, 'K-0002', 'Beta KG', NULL, '', '', 'Hamburg', NULL, NULL, NULL, NULL);
  `);
});

type InvoiceSeed = {
  status?: string;
  customerId?: number;
  dueDate?: number;
  total: number;
  eurTotalCent?: number;
  amountPaidCent?: number;
  currency?: string;
  creditNoteOf?: number;
};

function seedInvoice(inv: InvoiceSeed): number {
  invoiceCounter += 1;
  const result = state.db
    .prepare(
      `INSERT INTO invoices (number, customer_id, issue_date, due_date, status, subtotal, total, eur_total_cent,
                             amount_paid_cent, currency, is_credit_note, corrects_invoice_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      inv.status === "draft" ? `DRAFT-${invoiceCounter}` : `RE-${invoiceCounter}`,
      inv.customerId ?? 1,
      dueIn(-40),
      inv.dueDate ?? dueIn(10),
      inv.status ?? "sent",
      inv.total,
      inv.total,
      inv.eurTotalCent ?? null,
      inv.amountPaidCent ?? 0,
      inv.currency ?? "EUR",
      inv.creditNoteOf === undefined ? 0 : 1,
      inv.creditNoteOf ?? null,
    );
  return Number(result.lastInsertRowid);
}

/** One of each kind that decides "open" and "overdue"; returns the ids of the overdue ones. */
function seedEveryInvoiceKind() {
  const overdue = seedInvoice({ total: 10_000, dueDate: dueIn(-3) });
  const partial = seedInvoice({ status: "partial", total: 20_000, amountPaidCent: 5_000, dueDate: dueIn(-10), customerId: 2 });
  const foreign = seedInvoice({ total: 119_000, eurTotalCent: 100_000, currency: "USD", dueDate: dueIn(-1) });
  const notYetDue = seedInvoice({ total: 4_000, dueDate: dueIn(3) });
  const settled = seedInvoice({ total: 5_000, dueDate: dueIn(-20) });
  seedInvoice({ total: -5_000, creditNoteOf: settled, dueDate: dueIn(-20) });
  const partlyCredited = seedInvoice({ total: 8_000, dueDate: dueIn(-5) });
  seedInvoice({ total: -3_000, creditNoteOf: partlyCredited, dueDate: dueIn(-5) });
  seedInvoice({ status: "paid", total: 7_000, amountPaidCent: 7_000, dueDate: dueIn(-30) });
  seedInvoice({ status: "draft", total: 9_000, dueDate: dueIn(-30) });
  seedInvoice({ status: "cancelled", total: 9_000, dueDate: dueIn(-30) });
  return { overdue, partial, foreign, notYetDue, partlyCredited };
}

function seedProjects(): void {
  state.db.exec(`
    INSERT INTO projects (id, customer_id, name, hourly_rate_cent, archived) VALUES
      (1, 1, 'Website', 9_000, 0), (2, 2, 'Shop', 8_000, 0), (3, 1, 'Alt', 5_000, 1);
  `.replace(/(\d)_(\d)/g, "$1$2"));
}

function seedEntry(day: number, minutes: number | null, options: { invoiceId?: number; startedAt?: number } = {}): number {
  const result = state.db
    .prepare("INSERT INTO time_entries (project_id, entry_date, started_at, duration_minutes, description, invoice_id) VALUES (1, ?, ?, ?, 'Arbeit', ?)")
    .run(day, options.startedAt ?? null, minutes, options.invoiceId ?? null);
  return Number(result.lastInsertRowid);
}

/** Where the fake zettel-host notes each request with its caller (set before the server of a test starts it). */
let hostCalls: string;
beforeAll(() => {
  hostCalls = join(mkdtempSync(join(tmpdir(), "zettel-host-calls-")), "calls.jsonl");
  vi.stubEnv("FAKE_HOST_CALLS", hostCalls);
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(join(hostCalls, ".."), { recursive: true, force: true });
});

describe("overview", () => {
  it("asks zettel-host as a device would: a phone's request is no call of the server's own", async () => {
    writeFileSync(hostCalls, "");

    await get("/api/v1/overview");

    const calls = readFileSync(hostCalls, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    expect(calls).toEqual([{ command: "list_inbox", caller: "device" }]);
  });

  it("counts open and overdue invoices, the time of today and this week, and the receipts to record", async () => {
    seedEveryInvoiceKind();
    seedProjects();
    seedEntry(TODAY, 30);
    seedEntry(MONDAY, 45);
    seedEntry(addDaysUnix(MONDAY, -1), 60);
    seedEntry(TODAY, null, { startedAt: NOW - 600 });
    const inbox = join(state.dataDir, "documents", "Eingang");
    mkdirSync(join(inbox, "Aussortiert"), { recursive: true });
    writeFileSync(join(inbox, "a.pdf"), "%PDF-1.7");
    writeFileSync(join(inbox, "b.jpg"), "jpg");
    writeFileSync(join(inbox, "Aussortiert", "c.pdf"), "%PDF-1.7");

    const { status, body } = await get("/api/v1/overview");

    expect(status).toBe(200);
    expect(body).toEqual({
      invoices: {
        // 100,00 + 150,00 + 1000,00 (USD at its frozen rate) + 40,00 + 50,00 (after the partial credit note)
        open: { count: 5, openEurCent: 134_000 },
        overdue: { count: 4, openEurCent: 130_000 },
      },
      time: { todayMinutes: TODAY === MONDAY ? 75 : 30, weekMinutes: 75 },
      receipts: { toRecord: 2 },
    });
  });

  it("calls overdue what the sidebar counts", async () => {
    seedEveryInvoiceKind();

    const { body } = await get("/api/v1/overview");
    const sidebar = await countOverdueInvoices();

    expect(sidebar).toBe(4);
    expect(body.invoices.overdue.count).toBe(sidebar);
  });
});

describe("invoices", () => {
  it("lists the overdue invoices the sidebar counts, earliest due date first", async () => {
    const ids = seedEveryInvoiceKind();

    const { body } = await get("/api/v1/invoices?filter=overdue");

    expect(body.invoices.map((i: { id: number }) => i.id)).toEqual([ids.partial, ids.partlyCredited, ids.overdue, ids.foreign]);
    expect(body.invoices).toHaveLength(await countOverdueInvoices());
    expect(new Set(body.invoices.map((i: { id: number }) => i.id))).toEqual(new Set((await listOverdueInvoices()).map((o) => o.invoice.id)));
  });

  it("lists the open ones with these fields and nothing else", async () => {
    const ids = seedEveryInvoiceKind();

    const { body } = await get("/api/v1/invoices");

    expect(body.invoices.map((i: { id: number }) => i.id)).toEqual([ids.partial, ids.partlyCredited, ids.overdue, ids.foreign, ids.notYetDue]);
    expect(body.invoices.find((i: { id: number }) => i.id === ids.foreign)).toEqual({
      id: ids.foreign,
      number: `RE-${ids.foreign}`,
      customerId: 1,
      customerName: "Acme GmbH",
      status: "sent",
      dueDate: toIsoDate(dueIn(-1)),
      overdue: true,
      currency: "USD",
      totalCent: 119_000,
      openCent: 119_000,
      openEurCent: 100_000,
    });
  });

  it("refuses an unknown filter", async () => {
    expect(await get("/api/v1/invoices?filter=paid")).toMatchObject({ status: 400, body: { error: { code: "BAD_REQUEST" } } });
  });
});

describe("customers", () => {
  it("lists contact data without notes or VAT id", async () => {
    const { body } = await get("/api/v1/customers");

    expect(body.customers).toEqual([
      { id: 1, number: "K-0001", name: "Acme GmbH", city: "Berlin", email: "info@acme.test", phone: "030 123" },
      { id: 2, number: "K-0002", name: "Beta KG", city: "Hamburg", email: null, phone: null },
    ]);
  });

  it("shows one customer with address and their open invoices", async () => {
    const ids = seedEveryInvoiceKind();

    const { status, body } = await get("/api/v1/customers/2");

    expect(status).toBe(200);
    expect(body.customer).toEqual({
      id: 2,
      number: "K-0002",
      name: "Beta KG",
      contactPerson: null,
      email: null,
      phone: null,
      address: { street: "", postalCode: "", city: "Hamburg", country: "DE" },
    });
    expect(body.openInvoices.map((i: { id: number }) => i.id)).toEqual([ids.partial]);
  });

  it("answers 404 for a customer that does not exist", async () => {
    expect(await get("/api/v1/customers/99")).toMatchObject({ status: 404, body: { error: { code: "CUSTOMER_NOT_FOUND" } } });
    expect((await get("/api/v1/customers/99999999999999999999")).status).toBe(404);
  });
});

describe("projects", () => {
  it("lists the active projects with their customer", async () => {
    seedProjects();

    const { body } = await get("/api/v1/projects");

    expect(body.projects).toEqual([
      { id: 1, name: "Website", customerId: 1, customerName: "Acme GmbH", hourlyRateCent: 9000 },
      { id: 2, name: "Shop", customerId: 2, customerName: "Beta KG", hourlyRateCent: 8000 },
    ]);
  });
});

describe("time entries", () => {
  it("lists the entries of the days from and to, both included, with their status", async () => {
    seedProjects();
    const invoice = seedInvoice({ total: 100 });
    const from = addDaysUnix(TODAY, -2);
    const billed = seedEntry(from, 30, { invoiceId: invoice });
    const open = seedEntry(TODAY, 15);
    const running = seedEntry(TODAY, null, { startedAt: NOW - 60 });
    seedEntry(addDaysUnix(from, -1), 10);
    seedEntry(addDaysUnix(TODAY, 1), 10);

    const { body } = await get(`/api/v1/time-entries?from=${toIsoDate(from)}&to=${toIsoDate(TODAY)}`);

    expect(body.entries.map((e: { id: number; status: string }) => [e.id, e.status])).toEqual([
      [running, "running"],
      [open, "open"],
      [billed, "billed"],
    ]);
    expect(body.entries.find((e: { id: number }) => e.id === billed)).toEqual({
      id: billed,
      projectId: 1,
      projectName: "Website",
      customerName: "Acme GmbH",
      date: toIsoDate(from),
      startedAt: null,
      endedAt: null,
      durationMinutes: 30,
      description: "Arbeit",
      status: "billed",
    });
  });

  it("takes at most a year at once, a leap year included", async () => {
    expect(MAX_RANGE_DAYS).toBe(366);
    expect((await get("/api/v1/time-entries?from=2028-01-01&to=2028-12-31")).status).toBe(200);
    expect(await get("/api/v1/time-entries?from=2028-01-01&to=2029-01-01")).toMatchObject({ status: 400, body: { error: { code: "BAD_REQUEST" } } });
  });

  it.each([
    ["without to", "from=2026-12-01"],
    ["with a day that does not exist", "from=2026-02-30&to=2026-03-01"],
    ["with another format", "from=1.12.2026&to=2026-12-07"],
    ["with to before from", "from=2026-12-07&to=2026-12-01"],
  ])("refuses a period %s", async (_, query) => {
    expect((await get(`/api/v1/time-entries?${query}`)).status).toBe(400);
  });
});

describe("timer", () => {
  it("is null while none runs and shows the running one", async () => {
    seedProjects();
    expect((await get("/api/v1/timer")).body).toEqual({ timer: null });

    const id = seedEntry(TODAY, null, { startedAt: NOW - 60 });

    expect((await get("/api/v1/timer")).body).toEqual({
      timer: { id, projectId: 1, projectName: "Website", customerName: "Acme GmbH", date: toIsoDate(TODAY), startedAt: NOW - 60, description: "Arbeit" },
    });
  });
});

/** The field names of a reply, nested; an array by its first item, a value by nothing. */
function fieldsOf(value: unknown): unknown {
  if (Array.isArray(value)) return [fieldsOf(value[0])];
  if (value === null || typeof value !== "object") return null;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, fieldsOf((value as Record<string, unknown>)[key])]),
  );
}

describe("the phone app's demo", () => {
  // The demo answers in the server's place on the phone (mobile/src-tauri/src/demo.rs); a Rust test
  // holds its replies to this file.
  const demoReplies: unknown = JSON.parse(
    readFileSync(new URL("../../mobile/src-tauri/tests/fixtures/demo-replies.json", import.meta.url), "utf8"),
  );

  it("answers with the fields the server answers with", async () => {
    seedEveryInvoiceKind();
    seedProjects();
    seedEntry(TODAY, 30);
    const today = toIsoDate(TODAY);

    const replies = {
      overview: (await get("/api/v1/overview")).body,
      customers: (await get("/api/v1/customers")).body,
      customer: (await get("/api/v1/customers/1")).body,
      invoices: (await get("/api/v1/invoices?filter=open")).body,
      projects: (await get("/api/v1/projects")).body,
      timeEntries: (await get(`/api/v1/time-entries?from=${today}&to=${today}`)).body,
    };

    expect(fieldsOf(demoReplies)).toEqual(fieldsOf(replies));
  });
});
