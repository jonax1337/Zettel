import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { recordVatFiling } from "$lib/db/vat-filings";
import { ustvaFiledValues } from "$lib/elster/ustva-xml";
import { toUnix } from "$lib/utils/date";
import { loadUstvaPeriod } from "./ustva";
import { loadVatReturnStatus, loadVatReturnStatusOfYears } from "./vat-return-status";
import type { VatPeriod } from "./vat-period";

const NOW = toUnix(new Date(2026, 10, 27, 12));
const at = (year: number, month: number, day: number) => toUnix(new Date(year, month - 1, day, 12));
const quarter = (year: number, index: number): VatPeriod => ({ year, kind: "quarter", index });
const label = (p: VatPeriod) => `${p.year}-${p.index}`;

function db(): SqliteDatabase {
  return sqlite.current!;
}

function seedInvoice(issuedAt: number, net: number): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total)
       VALUES ('RE-' || (SELECT COUNT(*) + 1 FROM invoices), 1, '{"name":"Acme GmbH"}', ?, ?, 'sent', ?, ?, ?)`,
    )
    .run(issuedAt, issuedAt, net, net * 0.19, net * 1.19);
  db()
    .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Leistung', 19, ?)")
    .run(Number(lastInsertRowid), net);
}

function seedReverseChargePurchase(issuedAt: number, net: number): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total, currency,
                             is_reverse_charge, reverse_charge_type)
       VALUES ('EX-1', 1, ?, 'open', ?, 0, ?, 'EUR', 1, 'intra_eu')`,
    )
    .run(issuedAt, net, net);
  db()
    .prepare("INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Lizenz', 0, ?)")
    .run(Number(lastInsertRowid), net);
}

async function fileAsItIs(period: VatPeriod): Promise<void> {
  const { report, summary } = await loadUstvaPeriod(period);
  await recordVatFiling({
    ...ustvaFiledValues(report, summary)!,
    period,
    filedAt: at(2026, 10, 9),
    channel: "elster_upload",
    transferTicket: null,
    protocolPath: null,
    note: null,
  });
}

async function status() {
  const { unfiled, changed } = await loadVatReturnStatus(NOW);
  return { unfiled: unfiled.map((r) => label(r.period)), changed: changed.map(label) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'quarter' WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("loadVatReturnStatus", () => {
  it("asks for nothing while Zettel holds no Beleg", async () => {
    expect(await status()).toEqual({ unfiled: [], changed: [] });
  });

  it("lists every ended period without a filing from the first Beleg on, with its due date", async () => {
    seedInvoice(at(2025, 5, 20), 10_000);

    const { unfiled } = await loadVatReturnStatus(NOW);

    expect(unfiled.map((r) => label(r.period))).toEqual(["2025-2", "2025-3", "2025-4", "2026-1", "2026-2", "2026-3"]);
    expect(unfiled.at(-1)!.dueDate).toBe(toUnix(new Date(2026, 9, 12)));
  });

  it("looks back no further than the previous year", async () => {
    seedInvoice(at(2023, 5, 20), 10_000);

    expect((await status()).unfiled[0]).toBe("2025-1");
  });

  it("asks for nothing when the Finanzamt waived the Voranmeldungen", async () => {
    seedInvoice(at(2025, 5, 20), 10_000);
    db().exec("UPDATE settings SET vat_filing_period = 'none' WHERE id = 1");

    expect(await status()).toEqual({ unfiled: [], changed: [] });
  });

  it("drops a filed period and flags it once its figures change", async () => {
    seedInvoice(at(2026, 8, 3), 100_000);
    await fileAsItIs(quarter(2026, 3));

    expect((await status()).unfiled).not.toContain("2026-3");
    expect((await status()).changed).toEqual([]);

    seedInvoice(at(2026, 9, 20), 50_000);
    expect((await status()).changed).toEqual(["2026-3"]);
  });

  it("asks a Kleinunternehmer only for periods with § 13b tax", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedReverseChargePurchase(at(2026, 5, 4), 50_000);

    expect(await status()).toEqual({ unfiled: ["2026-2"], changed: [] });
  });
});

describe("loadVatReturnStatusOfYears", () => {
  it("looks at a year the to-do list has left behind", async () => {
    seedInvoice(at(2023, 2, 1), 10_000);
    await fileAsItIs(quarter(2023, 1));
    seedInvoice(at(2023, 3, 1), 5_000);

    const { unfiled, changed } = await loadVatReturnStatusOfYears([2023], NOW);

    expect(changed.map(label)).toEqual(["2023-1"]);
    expect(unfiled.map((r) => label(r.period))).toEqual(["2023-2", "2023-3", "2023-4"]);
    expect(await status()).toEqual({
      unfiled: ["2025-1", "2025-2", "2025-3", "2025-4", "2026-1", "2026-2", "2026-3"],
      changed: [],
    });
  });
});
