import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { toUnix } from "$lib/utils/date";
import { loadUnpaidTaxPrepayments } from "./tax-prepayment-status";

const NOW = toUnix(new Date(2026, 10, 27, 12));
const at = (year: number, month: number, day: number) => toUnix(new Date(year, month - 1, day, 12));

function db(): SqliteDatabase {
  return sqlite.current!;
}

function seedTaxPayment(taxType: string, periodYear: number, periodQuarter: number | null, amountCent = 100_000): void {
  db()
    .prepare(
      `INSERT INTO transactions (kind, paid_at, amount_cent, tax_type, period_year, period_quarter, description)
       VALUES ('tax_payment', ?, ?, ?, ?, ?, 'Steuerzahlung')`,
    )
    .run(at(periodYear, 3, 9), amountCent, taxType, periodYear, periodQuarter);
}

const due = async () => (await loadUnpaidTaxPrepayments(NOW)).map((p) => `${p.tax} ${p.year}-${p.quarter}`);

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("loadUnpaidTaxPrepayments", () => {
  it("lists nothing for a user without a recorded Vorauszahlung", async () => {
    expect(await due()).toEqual([]);
  });

  it("ignores Umsatzsteuer payments and Nachzahlungen for the whole year", async () => {
    seedTaxPayment("vat", 2026, 1);
    seedTaxPayment("income_tax", 2026, null);
    seedTaxPayment("trade_tax", 2025, null);
    expect(await due()).toEqual([]);
  });

  it("ignores a Vorauszahlung older than the previous year", async () => {
    seedTaxPayment("income_tax", 2024, 4);
    expect(await due()).toEqual([]);
  });

  it("lists the unpaid quarters after a recorded Vorauszahlung, with its amount", async () => {
    seedTaxPayment("income_tax", 2026, 1, 250_000);
    seedTaxPayment("income_tax", 2026, 2);
    const items = await loadUnpaidTaxPrepayments(NOW);
    expect(items.map((p) => `${p.year}-${p.quarter}`)).toEqual(["2026-3", "2026-4"]);
    expect(items.map((p) => p.expectedCent)).toEqual([100_000, 100_000]);
  });

  it("dates the quarters by the Land of the Finanzamt in the tax settings", async () => {
    seedTaxPayment("trade_tax", 2025, 2);
    db().exec("UPDATE settings SET tax_office_state = 'SL' WHERE id = 1");
    const [q3] = await loadUnpaidTaxPrepayments(at(2025, 8, 1));
    expect(q3).toMatchObject({ quarter: 3, dueDate: toUnix(new Date(2025, 7, 18)) }); // 15.8.2025 is Mariä Himmelfahrt there
  });
});
