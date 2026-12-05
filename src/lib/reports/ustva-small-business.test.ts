import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { ustvaFiledValues } from "$lib/elster/ustva-xml";
import { toUnix } from "$lib/utils/date";
import { loadUstvaPeriod } from "./ustva";
import type { VatPeriod } from "./vat-period";

const YEAR = 2025;
const Q2: VatPeriod = { year: YEAR, kind: "quarter", index: 2 };
const at = (month: number, date: number) => toUnix(new Date(YEAR, month - 1, date));

function db(): SqliteDatabase {
  return sqlite.current!;
}

/** An invoice without VAT; `kleinunternehmer` marks it as issued under § 19 UStG. */
function seedInvoice(issuedAt: number, net: number, { kleinunternehmer = true, reverseCharge = "none" } = {}): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total,
                             is_kleinunternehmer, reverse_charge_type)
       VALUES ('RE-' || (SELECT COUNT(*) + 1 FROM invoices), 1, '{"name":"Acme GmbH"}', ?, ?, 'sent', ?, 0, ?, ?, ?)`,
    )
    .run(issuedAt, issuedAt, net, net, kleinunternehmer ? 1 : 0, reverseCharge);
  db()
    .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Leistung', 0, ?)")
    .run(Number(lastInsertRowid), net);
}

/** A § 13b service from an EU supplier: the tax a Kleinunternehmer owes makes the Voranmeldung due. */
function seedReverseChargePurchase(issuedAt: number, net: number): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total, currency,
                             is_reverse_charge, reverse_charge_type, supply_kind)
       VALUES ('EX-' || (SELECT COUNT(*) + 1 FROM expenses), 1, ?, 'open', ?, 0, ?, 'EUR', 1, 'intra_eu', 'services')`,
    )
    .run(issuedAt, net, net);
  db()
    .prepare("INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Lizenz', 0, ?)")
    .run(Number(lastInsertRowid), net);
}

async function kz48(): Promise<number> {
  const { report } = await loadUstvaPeriod(Q2);
  return report.rows.find((row) => row.kz === "48")!.amount;
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'quarter' WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
});

describe("Kennzahl 48 (Umsätze nach § 19 Abs. 1 UStG)", () => {
  it("declares a Kleinunternehmer's Umsätze in whole euros when the period is due for § 13b tax", async () => {
    seedReverseChargePurchase(at(4, 7), 24_000);
    seedInvoice(at(5, 20), 64_099);
    seedInvoice(at(3, 31), 10_000);
    seedInvoice(at(6, 2), 20_000, { reverseCharge: "intra_eu" });
    db().exec(`INSERT INTO transactions (kind, description, paid_at, amount_cent, vat_rate, vat_cent) VALUES ('income', 'Honorar', ${at(6, 30)}, 5000, 0, 0)`);
    const loaded = await loadUstvaPeriod(Q2);

    expect(await kz48()).toBe(69_000);
    expect(ustvaFiledValues(loaded.report, loaded.summary)?.kennzahlen).toMatchObject({ "46": 24_000, "47": 4_560, "48": 69_000 });
  });

  it("stays empty for a Kleinunternehmer who files nothing for the period", async () => {
    seedInvoice(at(5, 20), 64_000);

    expect(await kz48()).toBe(0);
  });

  it("declares only the Umsätze from the time as Kleinunternehmer in the period of a switch", async () => {
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${at(5, 1)}, 0)`);
    seedInvoice(at(4, 15), 30_000);
    seedInvoice(at(5, 15), 40_000, { kleinunternehmer: false });

    expect(await kz48()).toBe(30_000);
  });
});
