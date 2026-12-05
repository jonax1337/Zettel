/**
 * The reading half of the Mobile API v1 (docs/server-und-mobile.md, "Mobile-API v1"), built on the core's
 * own queries. Each reply names its fields one by one: within v1 fields only get added, and nothing
 * reaches the phone by accident (notes, VAT ids, snapshots). Money in cents, points in time as Unix
 * seconds, calendar days as YYYY-MM-DD in the server's time zone, like the desktop app.
 */
import { listOpenInvoices, type OpenInvoice } from "$lib/dashboard/queries";
import { startOfWeekUnix } from "$lib/dashboard/weeks";
import type { CallQueue } from "$lib/db/driver-node";
import { listProjects } from "$lib/db/projects";
import { getCustomer, listCustomers } from "$lib/db/queries";
import { listOverdueInvoices } from "$lib/db/reminders";
import { getRunningTimer, listTimeEntries, type TimeEntryListRow } from "$lib/db/time-entries";
import { listInbox } from "$lib/inbox";
import { summarizeEntries } from "$lib/time/summary";
import { addDaysUnix, fromIsoDate, nowUnix, startOfDayUnix, toIsoDate } from "$lib/utils/date";
import { error, HttpError, type Reply } from "./reply";

/** The longest period `time-entries` returns at once, in days. */
export const MAX_RANGE_DAYS = 366;
const DAYS_PER_WEEK = 7;
const CALENDAR_DAY = /^\d{4}-\d{2}-\d{2}$/;
const INVOICE_FILTERS = ["open", "overdue"] as const;

const ok = (body: unknown): Reply => ({ status: 200, body });
const badRequest = (message: string) => new HttpError(error(400, "BAD_REQUEST", message));

/** Overdue as the sidebar counts it (`overdue-count`); every overdue invoice is also open. */
async function overdueInvoiceIds(): Promise<Set<number>> {
  return new Set((await listOverdueInvoices()).map(({ invoice }) => invoice.id));
}

function invoiceOut(invoice: OpenInvoice, overdue: Set<number>) {
  return {
    id: invoice.id,
    number: invoice.number,
    customerId: invoice.customerId,
    customerName: invoice.customerName,
    status: invoice.status,
    dueDate: toIsoDate(invoice.dueDate),
    overdue: overdue.has(invoice.id),
    currency: invoice.currency,
    totalCent: invoice.total,
    openCent: invoice.openCent,
    openEurCent: invoice.openEurCent,
  };
}

const sumEurCent = (invoices: OpenInvoice[]) => invoices.reduce((sum, invoice) => sum + invoice.openEurCent, 0);

/** Minutes of the finished entries on the work days in [start, end); a running timer counts once stopped. */
async function workedMinutes(start: number, end: number): Promise<number> {
  return summarizeEntries(await listTimeEntries({ period: { start, end } })).totalMinutes;
}

export async function overview(core: CallQueue): Promise<Reply> {
  // A zettel-host call, so outside the database transaction.
  const receiptsToRecord = (await listInbox()).length;
  return core.read(async () => {
    const open = await listOpenInvoices();
    const overdueIds = await overdueInvoiceIds();
    const today = startOfDayUnix(new Date(nowUnix() * 1000));
    const monday = startOfWeekUnix(today);
    return ok({
      invoices: {
        open: { count: open.length, openEurCent: sumEurCent(open) },
        overdue: { count: overdueIds.size, openEurCent: sumEurCent(open.filter((i) => overdueIds.has(i.id))) },
      },
      time: {
        todayMinutes: await workedMinutes(today, addDaysUnix(today, 1)),
        weekMinutes: await workedMinutes(monday, addDaysUnix(monday, DAYS_PER_WEEK)),
      },
      receipts: { toRecord: receiptsToRecord },
    });
  });
}

/** The active projects, as the phone's copy to pick from. */
export function projects(core: CallQueue): Promise<Reply> {
  return core.read(async () =>
    ok({
      projects: (await listProjects()).map((p) => ({
        id: p.id,
        name: p.name,
        customerId: p.customerId,
        customerName: p.customerName,
        hourlyRateCent: p.hourlyRateCent,
      })),
    }),
  );
}

export function customers(core: CallQueue): Promise<Reply> {
  return core.read(async () =>
    ok({
      customers: (await listCustomers()).map((c) => ({
        id: c.id,
        number: c.customerNumber,
        name: c.name,
        city: c.city,
        email: c.email,
        phone: c.phone,
      })),
    }),
  );
}

export function customer(core: CallQueue, id: number): Promise<Reply> {
  return core.read(async () => {
    const found = Number.isSafeInteger(id) ? await getCustomer(id) : null;
    if (!found) return error(404, "CUSTOMER_NOT_FOUND", "Diesen Kunden gibt es nicht.");
    const overdueIds = await overdueInvoiceIds();
    const open = (await listOpenInvoices()).filter((invoice) => invoice.customerId === found.id);
    return ok({
      customer: {
        id: found.id,
        number: found.customerNumber,
        name: found.name,
        contactPerson: found.contactPerson,
        email: found.email,
        phone: found.phone,
        address: { street: found.street, postalCode: found.postalCode, city: found.city, country: found.country },
      },
      openInvoices: open.map((invoice) => invoiceOut(invoice, overdueIds)),
    });
  });
}

/** `filter=open` (default) or `overdue`, earliest due date first. */
export async function invoices(core: CallQueue, query: URLSearchParams): Promise<Reply> {
  const filter = query.get("filter") ?? "open";
  if (!(INVOICE_FILTERS as readonly string[]).includes(filter)) throw badRequest('filter muss "open" oder "overdue" sein.');
  return core.read(async () => {
    const overdueIds = await overdueInvoiceIds();
    const open = await listOpenInvoices();
    const shown = filter === "overdue" ? open.filter((invoice) => overdueIds.has(invoice.id)) : open;
    return ok({ invoices: shown.map((invoice) => invoiceOut(invoice, overdueIds)) });
  });
}

function calendarDay(query: URLSearchParams, name: string): number {
  const value = query.get(name);
  if (value === null || !CALENDAR_DAY.test(value) || toIsoDate(fromIsoDate(value)) !== value) {
    throw badRequest(`${name} muss ein Kalendertag im Format JJJJ-MM-TT sein.`);
  }
  return fromIsoDate(value);
}

function entryStatus(entry: TimeEntryListRow): "running" | "open" | "billed" {
  if (entry.durationMinutes === null) return "running";
  return entry.invoiceId === null ? "open" : "billed";
}

function entryOut(entry: TimeEntryListRow) {
  return {
    id: entry.id,
    projectId: entry.projectId,
    projectName: entry.projectName,
    customerName: entry.customerName,
    date: toIsoDate(entry.entryDate),
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    durationMinutes: entry.durationMinutes,
    description: entry.description,
    status: entryStatus(entry),
  };
}

/** The entries on the work days `from` to `to`, both included, at most MAX_RANGE_DAYS. */
export async function timeEntries(core: CallQueue, query: URLSearchParams): Promise<Reply> {
  const from = calendarDay(query, "from");
  const to = calendarDay(query, "to");
  if (to < from) throw badRequest("to darf nicht vor from liegen.");
  if (to >= addDaysUnix(from, MAX_RANGE_DAYS)) throw badRequest(`Höchstens ${MAX_RANGE_DAYS} Tage auf einmal.`);
  return core.read(async () =>
    ok({ entries: (await listTimeEntries({ period: { start: from, end: addDaysUnix(to, 1) } })).map(entryOut) }),
  );
}

/** The timer running on the server (started at a desktop app), or null. */
export function timer(core: CallQueue): Promise<Reply> {
  return core.read(async () => {
    const running = await getRunningTimer();
    return ok({
      timer: running && {
        id: running.id,
        projectId: running.projectId,
        projectName: running.projectName,
        customerName: running.customerName,
        date: toIsoDate(running.entryDate),
        startedAt: running.startedAt,
        description: running.description,
      },
    });
  });
}
