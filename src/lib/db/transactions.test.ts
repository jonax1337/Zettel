import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyMigration, migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { recordKleinunternehmerChange } from "./kleinunternehmer";
import {
  createTransaction,
  deleteTransaction,
  getTransaction,
  getTransactionYears,
  listTransactions,
  loadTransactionsPaidBetween,
  sumTaxPaidForPeriodYear,
  updateTransaction,
} from "./transactions";
import type { TransactionInput } from "$lib/transactions/rules";

const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

const input = (overrides: Partial<TransactionInput> = {}): TransactionInput => ({
  kind: "expense",
  paidAt: at(2026, 3, 4),
  amountCent: 1_190,
  vatRate: 19,
  categoryId: 1,
  taxType: null,
  periodYear: null,
  periodQuarter: null,
  booksInPriorYear: false,
  paymentMethod: "cash",
  counterparty: "Parkhaus",
  description: "Parken",
  notes: null,
  pdfPath: null,
  ...overrides,
});

const db = () => sqlite.current!;
const setKleinunternehmerFromTheBeginning = (value: 0 | 1) =>
  db().prepare("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = ? WHERE valid_from = 0").run(value);

beforeEach(() => {
  sqlite.current = migratedDatabase();
  setKleinunternehmerFromTheBeginning(0);
});

describe("createTransaction", () => {
  it("stores the VAT contained in the gross amount", async () => {
    const id = await createTransaction(input());

    expect(await getTransaction(id)).toMatchObject({ kind: "expense", amountCent: 1_190, vatRate: 19, vatCent: 190, categoryId: 1 });
  });

  it("refuses VAT on income dated in the time as Kleinunternehmer", async () => {
    await recordKleinunternehmerChange(at(2026, 1, 1));
    setKleinunternehmerFromTheBeginning(0);
    db().prepare("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1 WHERE valid_from > 0").run();

    await expect(createTransaction(input({ kind: "income", categoryId: null, paidAt: at(2026, 2, 1) }))).rejects.toThrow(/Kleinunternehmer/);
    await expect(createTransaction(input({ kind: "income", categoryId: null, paidAt: at(2025, 12, 1) }))).resolves.toBeGreaterThan(0);
  });

  it("is logged in the audit log", async () => {
    const id = await createTransaction(input());

    expect(db().prepare("SELECT action FROM audit_log WHERE table_name = 'transactions' AND row_id = ?").all(id)).toEqual([{ action: "insert" }]);
  });
});

describe("updateTransaction and deleteTransaction", () => {
  it("rewrites every column and clears what the new kind does not use", async () => {
    const id = await createTransaction(input());

    await updateTransaction(id, input({ kind: "tax_payment", taxType: "vat", periodYear: 2026, periodQuarter: 1, amountCent: 5_000 }));

    expect(await getTransaction(id)).toMatchObject({ kind: "tax_payment", vatRate: 0, vatCent: 0, categoryId: null, taxType: "vat", periodQuarter: 1, amountCent: 5_000 });
  });

  it("stores the Beleg and forgets the path again", async () => {
    const id = await createTransaction(input({ pdfPath: "/docs/Vorgaenge/2026/bon.jpg" }));
    expect((await getTransaction(id))?.pdfPath).toBe("/docs/Vorgaenge/2026/bon.jpg");

    await updateTransaction(id, input({ pdfPath: "/docs/Vorgaenge/2026/bon-2.jpg" }));
    expect((await getTransaction(id))?.pdfPath).toBe("/docs/Vorgaenge/2026/bon-2.jpg");

    await updateTransaction(id, input({ pdfPath: null }));
    expect((await getTransaction(id))?.pdfPath).toBeNull();
  });

  it("logs a changed Beleg in the audit log", async () => {
    const id = await createTransaction(input());

    await updateTransaction(id, input({ pdfPath: "/docs/Vorgaenge/2026/bon.jpg" }));

    const [update] = db().prepare("SELECT old_values, new_values FROM audit_log WHERE table_name = 'transactions' AND row_id = ? AND action = 'update'").all(id) as { old_values: string; new_values: string }[];
    expect(JSON.parse(update.old_values)).toEqual({ pdf_path: null });
    expect(JSON.parse(update.new_values)).toEqual({ pdf_path: "/docs/Vorgaenge/2026/bon.jpg" });
  });

  it("deletes a Vorgang", async () => {
    const id = await createTransaction(input());
    await deleteTransaction(id);
    expect(await getTransaction(id)).toBeNull();
  });
});

describe("listTransactions", () => {
  beforeEach(async () => {
    await createTransaction(input({ description: "Parken", paidAt: at(2026, 3, 4) }));
    await createTransaction(input({ kind: "income", categoryId: null, description: "Vortrag", counterparty: "VHS", paidAt: at(2026, 5, 1) }));
    await createTransaction(input({ kind: "private_withdrawal", description: "Entnahme", paidAt: at(2025, 7, 1) }));
    await createTransaction(input({ kind: "tax_payment", taxType: "income_tax", periodYear: 2026, description: "ESt-VZ", paidAt: at(2026, 3, 10) }));
  });

  it("lists newest first with the category name", async () => {
    const rows = await listTransactions();
    expect(rows.map((r) => r.description)).toEqual(["Vortrag", "ESt-VZ", "Parken", "Entnahme"]);
    expect(rows.find((r) => r.description === "Parken")?.categoryName).toBe("Software / SaaS");
  });

  it("filters by kind group, year and search in description or counterparty", async () => {
    const descriptions = async (filter: Parameters<typeof listTransactions>[0]) => (await listTransactions(filter)).map((r) => r.description);
    expect(await descriptions({ group: "tax" })).toEqual(["ESt-VZ"]);
    expect(await descriptions({ group: "private" })).toEqual(["Entnahme"]);
    expect(await descriptions({ year: 2025 })).toEqual(["Entnahme"]);
    expect(await descriptions({ search: "vhs" })).toEqual(["Vortrag"]);
    expect(await getTransactionYears()).toEqual([2026, 2025]);
  });
});

describe("report loaders", () => {
  it("loads Vorgänge of a range with the Kleinunternehmer status on their day and the category's EÜR line", async () => {
    await createTransaction(input({ paidAt: at(2026, 3, 4) }));
    await createTransaction(input({ paidAt: at(2027, 1, 1) }));

    const rows = await loadTransactionsPaidBetween(at(2026, 1, 1), at(2027, 1, 1));

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ isKleinunternehmer: false, euerKz: "228" });
  });

  it("sums tax paid minus refunds per tax type for a period year, up to the cutoff", async () => {
    const pay = (taxType: "vat" | "income_tax" | "trade_tax", amountCent: number, paidAt: number, kind: "tax_payment" | "tax_refund" = "tax_payment", periodYear = 2026) =>
      createTransaction(input({ kind, taxType, periodYear, amountCent, paidAt, vatRate: 0, categoryId: null }));
    await pay("vat", 30_000, at(2026, 4, 10));
    await pay("vat", 5_000, at(2026, 7, 10), "tax_refund");
    await pay("income_tax", 80_000, at(2026, 3, 10));
    await pay("vat", 9_999, at(2026, 1, 10), "tax_payment", 2025);
    await pay("trade_tax", 20_000, at(2026, 11, 15));

    expect(await sumTaxPaidForPeriodYear(2026, at(2026, 10, 1))).toEqual({ vat: 25_000, income_tax: 80_000, trade_tax: 0 });
  });
});

describe("migration 0035 takes the ESt prepayments over", () => {
  it("turns each quarter with an amount into a tax payment on its due day and drops the old table", () => {
    sqlite.current = migratedDatabase("0035");
    // Migration 0016 already created empty quarters of the year it ran in.
    db().exec(`INSERT OR REPLACE INTO tax_prepayments (year, quarter, amount_cent) VALUES (2026, 1, 120000), (2026, 2, 0), (2026, 4, 125000)`);

    applyMigration(db(), "0035");

    const rows = db().prepare("SELECT kind, tax_type, paid_at, amount_cent, period_year, period_quarter, description, notes FROM transactions ORDER BY paid_at").all();
    expect(rows).toEqual([
      expect.objectContaining({ kind: "tax_payment", tax_type: "income_tax", paid_at: Date.UTC(2026, 2, 10, 12) / 1000, amount_cent: 120_000, period_year: 2026, period_quarter: 1, description: "ESt-Vorauszahlung 1. Quartal 2026" }),
      expect.objectContaining({ paid_at: Date.UTC(2026, 11, 10, 12) / 1000, amount_cent: 125_000, period_quarter: 4 }),
    ]);
    expect((rows[0] as { notes: string }).notes).toMatch(/Fälligkeitstag/);
    expect(db().prepare("SELECT name FROM sqlite_master WHERE name = 'tax_prepayments'").all()).toEqual([]);
  });
});
