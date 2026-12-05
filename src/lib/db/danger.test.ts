import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { wipeAllBusinessData, wipeTables } from "./danger";

const database = (): SqliteDatabase => sqlite.current!;

const count = (table: string) =>
  (database().prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0] as { n: number }).n;

beforeEach(() => {
  sqlite.current = migratedDatabase();
  sqlite.beforeExecute = null;
  database().exec(`
    PRAGMA foreign_keys = ON;
    INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH');
    INSERT INTO invoices (id, number, customer_id, issue_date, due_date, status) VALUES (1, 'DRAFT-1', 1, 1, 2, 'draft');
    INSERT INTO projects (id, customer_id, name) VALUES (1, 1, 'Website');
    INSERT INTO time_entries (project_id, entry_date, duration_minutes, invoice_id) VALUES (1, 1, 60, 1), (1, 2, 30, NULL);
  `);
});

describe("wiping time tracking data with its owners", () => {
  it("wiping the invoices leaves the time entries open, also without the foreign key action", async () => {
    database().exec("PRAGMA foreign_keys = OFF");

    await wipeTables(["invoices"]);

    expect(count("invoices")).toBe(0);
    expect(database().prepare("SELECT invoice_id FROM time_entries ORDER BY id").all()).toEqual([
      { invoice_id: null },
      { invoice_id: null },
    ]);
  });

  it("wiping the customers removes their projects and entries first", async () => {
    await wipeTables(["customers"]);

    expect([count("customers"), count("projects"), count("time_entries"), count("invoices")]).toEqual([0, 0, 0, 0]);
  });

  it("wiping everything removes projects and entries", async () => {
    await wipeAllBusinessData();

    expect([count("customers"), count("projects"), count("time_entries"), count("invoices")]).toEqual([0, 0, 0, 0]);
  });

  it("does not touch the time entries when only offers are wiped", async () => {
    await wipeTables(["offers"]);

    expect([count("projects"), count("time_entries")]).toEqual([1, 2]);
  });
});

describe("wiping the bank data", () => {
  it("removes statement balances, bookings and accounts, also with the foreign keys on", async () => {
    database().exec(`
      INSERT INTO bank_accounts (id, iban, name) VALUES (1, 'DE02120300000000202051', 'Giro');
      INSERT INTO bank_transactions (booking_key, account_id, booked_on, amount_cent, source) VALUES ('k', 1, 100, 500, 'camt053');
      INSERT INTO bank_statements (account_id, source, opening_date, opening_cent, closing_date, closing_cent, bookings_sum_cent)
        VALUES (1, 'camt053', 100, 1000, 200, 1500, 500);
    `);

    await wipeTables(["bank"]);

    expect([count("bank_statements"), count("bank_transactions"), count("bank_accounts")]).toEqual([0, 0, 0]);
  });

  it("is part of wiping all business data", async () => {
    database().exec(`
      INSERT INTO bank_accounts (id, iban, name) VALUES (1, 'DE02120300000000202051', 'Giro');
      INSERT INTO bank_statements (account_id, source, opening_date, opening_cent, closing_date, closing_cent, bookings_sum_cent)
        VALUES (1, 'mt940', 100, 1000, 200, 1500, 500);
    `);

    await wipeAllBusinessData();

    expect([count("bank_statements"), count("bank_accounts")]).toEqual([0, 0]);
  });
});

describe("wiping recurring expenses with the expenses and vendors that own them", () => {
  beforeEach(() => {
    database().exec(`
      INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Vermieter');
      INSERT INTO expenses (id, internal_number, vendor_id, issue_date) VALUES (1, 'EX-1', 1, 1);
      INSERT INTO recurring_expenses (id, name, vendor_id, interval, start_date, next_due_date) VALUES (1, 'Miete', 1, 'monthly', 1, 1);
      INSERT INTO recurring_expense_items (recurring_id, position, description) VALUES (1, 1, 'Miete');
    `);
  });

  const counts = () => [count("expenses"), count("recurring_expenses"), count("recurring_expense_items")];

  it("wiping the expenses removes the templates and their items", async () => {
    await wipeTables(["expenses"]);

    expect(counts()).toEqual([0, 0, 0]);
    expect(count("vendors")).toBe(1);
  });

  it("wiping the vendors removes their templates first, also with the foreign keys on", async () => {
    await wipeTables(["vendors"]);

    expect([...counts(), count("vendors")]).toEqual([0, 0, 0, 0]);
  });

  it("wiping everything removes them", async () => {
    await wipeAllBusinessData();

    expect(counts()).toEqual([0, 0, 0]);
  });

  it("does not touch them when only invoices are wiped", async () => {
    await wipeTables(["invoices"]);

    expect(counts()).toEqual([1, 1, 1]);
  });
});

describe("wiping the assets", () => {
  beforeEach(() => {
    database().exec(`
      INSERT INTO assets (id, name, asset_group, method, acquired_on, cost_cent, useful_life_years)
        VALUES (1, 'Notebook', 'office', 'linear', 1741993200, 200000, 3);
      INSERT INTO flat_rates (type, entry_date, quantity, amount_cent, asset_id, vat_base_cent, vat_on_use)
        VALUES ('asset_private_use', 1767135600, 20, 11111, 1, 6667, 1);
      INSERT INTO flat_rates (type, entry_date, quantity, amount_cent) VALUES ('home_office_day', 1767135600, 10, 6000);
    `);
  });

  it("removes the private use of the assets with them and keeps the other Pauschalen", async () => {
    await wipeTables(["assets"]);

    expect([count("assets"), count("flat_rates")]).toEqual([0, 1]);
  });

  it("cannot leave an entry pointing at a deleted asset", () => {
    expect(() => database().exec("DELETE FROM assets")).toThrow(/FOREIGN KEY/);
  });

  it("is part of wiping all business data", async () => {
    await wipeAllBusinessData();

    expect([count("assets"), count("flat_rates")]).toEqual([0, 0]);
  });
});

describe("the server's record of phone operations", () => {
  beforeEach(() => {
    database().exec(
      "INSERT INTO client_ops (op_id, device_id, kind, result, applied_at) VALUES ('0b6e4c6e-5c1a-4d8e-9d1f-2f1e0c7a9b10', 'device-1', 'time.create', '{\"id\":3}', 1)",
    );
  });

  it("is emptied with all business data", async () => {
    await wipeAllBusinessData();

    expect(count("client_ops")).toBe(0);
  });

  it("stays when only part of the data is wiped", async () => {
    await wipeTables(["invoices", "customers"]);

    expect(count("client_ops")).toBe(1);
  });
});
