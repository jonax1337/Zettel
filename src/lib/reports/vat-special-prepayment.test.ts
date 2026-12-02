import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { recordAnnualFiling } from "$lib/db/annual-filings";
import { ustvaFiledValues } from "$lib/elster/ustva-xml";
import { toUnix } from "$lib/utils/date";
import { loadUstvaPeriod, payableOf, sumUstvaPayableOfYear } from "./ustva";
import { loadDueSpecialPrepayment, loadSpecialPrepaymentProposal, specialPrepaymentOf } from "./vat-special-prepayment";
import type { VatPeriod } from "./vat-period";

const NOW = toUnix(new Date(2026, 0, 20, 12));
const at = (year: number, month: number, day: number) => toUnix(new Date(year, month - 1, day, 12));
const december = (year: number): VatPeriod => ({ year, kind: "month", index: 12 });

function db(): SqliteDatabase {
  return sqlite.current!;
}

/** An invoice at 19 %, so the month's Zahllast is 19 % of `net`. */
function seedInvoice(issuedAt: number, net: number): void {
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

async function announce(year: number, amountCent: number): Promise<void> {
  await recordAnnualFiling({
    kind: "vat_special_prepayment",
    year,
    filedAt: at(year, 2, 9),
    channel: "elster_form",
    resultCent: amountCent,
    kennzahlen: { "38": amountCent },
    transferTicket: null,
    protocolPath: null,
    note: null,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'month', vat_deadline_extension = 1 WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("specialPrepaymentOf", () => {
  it("is one eleventh in whole euros, as in the example of the official Anleitung", () => {
    expect(specialPrepaymentOf(4_400_000)).toBe(400_000);
    expect(specialPrepaymentOf(1_000_000)).toBe(90_900); // 909,09 € cut to 909 €
  });

  it("is 0 for a surplus or no Vorauszahlungen", () => {
    expect(specialPrepaymentOf(-50_000)).toBe(0);
    expect(specialPrepaymentOf(0)).toBe(0);
  });
});

describe("loadSpecialPrepaymentProposal", () => {
  it("sums the previous year's Voranmeldungen before their own Sondervorauszahlung was deducted", async () => {
    seedInvoice(at(2025, 3, 10), 1_000_000); // 1.900 € in March
    seedInvoice(at(2025, 12, 10), 1_000_000); // 1.900 € in December, of which 2025's Sondervorauszahlung is deducted
    await announce(2025, 30_000);

    const proposal = await loadSpecialPrepaymentProposal(2026);

    expect(proposal).toEqual({ year: 2026, baseCent: 380_000, amountCent: 34_500, dueDate: toUnix(new Date(2026, 1, 10)) });
  });
});

describe("Kennzahl 39 in the last Voranmeldung", () => {
  it("deducts the recorded Sondervorauszahlung from Kennzahl 83, not from the year's tax", async () => {
    seedInvoice(at(2026, 12, 10), 1_000_000);
    await announce(2026, 34_500);

    const { report, summary } = await loadUstvaPeriod(december(2026));

    expect(report.rows.find((row) => row.kz === "39")?.amount).toBe(34_500);
    expect(payableOf(summary)).toBe(190_000);
    expect(ustvaFiledValues(report, summary)).toEqual({
      kennzahlen: { "39": 34_500, "81": 1_000_000 },
      payableCent: 190_000 - 34_500,
    });
    expect(await sumUstvaPayableOfYear(2026, at(2026, 12, 31))).toBe(190_000);
  });

  it("shows 0 with a hint while the Anmeldung is not recorded, and leaves other months alone", async () => {
    const { report } = await loadUstvaPeriod(december(2026));
    const row = report.rows.find((r) => r.kz === "39");
    expect(row?.amount).toBe(0);
    expect(row?.computedFrom).toContain("keine Anmeldung der Sondervorauszahlung vermerkt");

    const november = await loadUstvaPeriod({ year: 2026, kind: "month", index: 11 });
    expect(november.report.rows.some((r) => r.kz === "39")).toBe(false);
  });

  it("has no Kennzahl 39 without a Dauerfristverlängerung and without a recorded Sondervorauszahlung", async () => {
    db().exec("UPDATE settings SET vat_deadline_extension = 0 WHERE id = 1");
    const { report } = await loadUstvaPeriod(december(2026));
    expect(report.rows.some((row) => row.kz === "39")).toBe(false);
  });
});

describe("loadDueSpecialPrepayment", () => {
  it("is due for a monthly filer with Dauerfristverlängerung until its Anmeldung is recorded", async () => {
    expect(await loadDueSpecialPrepayment(NOW)).toEqual({ year: 2026, dueDate: toUnix(new Date(2026, 1, 10)) });
    await announce(2026, 0);
    expect(await loadDueSpecialPrepayment(NOW)).toBeNull();
  });

  it("is never due for a quarterly filer", async () => {
    db().exec("UPDATE settings SET vat_filing_period = 'quarter' WHERE id = 1");
    expect(await loadDueSpecialPrepayment(NOW)).toBeNull();
  });
});
