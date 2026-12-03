import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { recordAnnualFiling, type AnnualReturnKind } from "$lib/db/annual-filings";
import { toUnix } from "$lib/utils/date";
import { loadUnfiledAnnualReturns } from "./annual-return-status";

const NOW = toUnix(new Date(2026, 2, 15, 12));
const at = (year: number, month: number, day: number) => toUnix(new Date(year, month - 1, day, 12));

function db(): SqliteDatabase {
  return sqlite.current!;
}

/** An invoice at 19 %, so the year has Umsatzsteuer to declare. */
function seedInvoice(issuedAt: number, net = 1_000_000): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total)
       VALUES ('RE-' || (SELECT COUNT(*) + 1 FROM invoices), 1, '{"name":"Acme GmbH"}', ?, ?, 'sent', ?, ?, ?)`,
    )
    .run(issuedAt, issuedAt, net, Math.round(net * 0.19), Math.round(net * 1.19));
  db()
    .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Leistung', 19, ?)")
    .run(Number(lastInsertRowid), net);
}

async function file(kind: AnnualReturnKind, year: number): Promise<void> {
  await recordAnnualFiling({
    kind,
    year,
    filedAt: at(year + 1, 2, 9),
    channel: "elster_form",
    resultCent: 0,
    kennzahlen: {},
    transferTicket: null,
    protocolPath: null,
    note: null,
  });
}

const unfiled = async (now = NOW) => (await loadUnfiledAnnualReturns(now)).map((r) => `${r.kind} ${r.year}`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'month' WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("loadUnfiledAnnualReturns", () => {
  it("asks for the Anlage EÜR and the Umsatzsteuererklärung of the previous year, due on 31 July", async () => {
    seedInvoice(at(2025, 6, 10));
    expect(await loadUnfiledAnnualReturns(NOW)).toEqual([
      { kind: "euer", year: 2025, dueDate: toUnix(new Date(2026, 6, 31)) },
      { kind: "vat_return", year: 2025, dueDate: toUnix(new Date(2026, 6, 31)) },
    ]);
  });

  it("stops asking for a return once it has a filing record", async () => {
    seedInvoice(at(2025, 6, 10));
    await file("euer", 2025);
    expect(await unfiled()).toEqual(["vat_return 2025"]);
    await file("vat_return", 2025);
    expect(await unfiled()).toEqual([]);
  });

  it("does not take a filing of another year for the previous one", async () => {
    seedInvoice(at(2025, 6, 10));
    await file("euer", 2024);
    expect(await unfiled()).toEqual(["euer 2025", "vat_return 2025"]);
  });

  it("asks for no Umsatzsteuererklärung of a year that needs none", async () => {
    seedInvoice(at(2025, 6, 10));
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    expect(await unfiled()).toEqual(["euer 2025"]);
  });

  it("asks for nothing without a Beleg or Vorgang, or when the first one is after the year", async () => {
    expect(await unfiled()).toEqual([]);
    seedInvoice(at(2026, 1, 5));
    expect(await unfiled()).toEqual([]);
  });

  it("asks for nothing for the years with longer deadlines", async () => {
    seedInvoice(at(2023, 6, 10));
    expect(await unfiled(at(2024, 3, 15))).toEqual([]);
    expect(await unfiled(at(2025, 3, 15))).toEqual(["euer 2024", "vat_return 2024"]);
  });
});
