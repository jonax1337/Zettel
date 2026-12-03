import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyMigration, migratedDatabase, type SqliteDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { createExpense, getExpense, updateExpense, type ExpenseFormInput, type ExpenseItemInput } from "./expenses";
import {
  createRecurringExpense,
  generateExpenseFromRecurring,
  getRecurringExpense,
  recurringExpenseInputFromExpense,
} from "./recurring-expenses";
import { toUnix } from "$lib/utils/date";

const database = (): SqliteDatabase => sqlite.current!;

function item(overrides: Partial<ExpenseItemInput> = {}): ExpenseItemInput {
  return {
    description: "Lizenz",
    category: null,
    datevAccount: null,
    quantity: 1,
    unit: "Stk",
    unitPrice: 10_000,
    vatRate: 0,
    reverseChargeRate: 19,
    ...overrides,
  };
}

function expenseInput(items: ExpenseItemInput[]): ExpenseFormInput {
  return {
    number: "R-1",
    vendorId: 1,
    issueDate: toUnix(new Date(2026, 2, 10)),
    dueDate: null,
    notes: null,
    reverseChargeType: "intra_eu",
    supplyKind: "services",
    pdfPath: null,
    items,
  };
}

function rateRows(table: string) {
  return database().prepare(`SELECT reverse_charge_rate AS rate FROM ${table} ORDER BY id`).all() as { rate: number }[];
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  database().exec(`
    INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant');
    UPDATE settings SET is_kleinunternehmer = 0 WHERE id = 1;
  `);
});

describe("migration 0050", () => {
  it("gives the positions that exist 19 %, the rate every figure assumed so far", () => {
    const before = migratedDatabase("0050");
    before.exec(`
      INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant');
      INSERT INTO expenses (id, internal_number, vendor_id, issue_date, is_reverse_charge, reverse_charge_type)
        VALUES (1, 'EX-1', 1, 1, 1, 'intra_eu');
      INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total) VALUES (1, 0, 'Posten', 0, 5000);
      INSERT INTO recurring_expenses (id, name, vendor_id, interval, start_date, next_due_date)
        VALUES (1, 'Abo', 1, 'monthly', 1, 1);
      INSERT INTO recurring_expense_items (recurring_id, position, description) VALUES (1, 1, 'Abo');
    `);

    applyMigration(before, "0050");

    expect(before.prepare("SELECT reverse_charge_rate AS rate FROM expense_items").all()).toEqual([{ rate: 19 }]);
    expect(before.prepare("SELECT reverse_charge_rate AS rate FROM recurring_expense_items").all()).toEqual([{ rate: 19 }]);
  });

  it("does not log the existing positions as changed", () => {
    const before = migratedDatabase("0050");
    before.exec(`
      INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant');
      INSERT INTO expenses (id, internal_number, vendor_id, issue_date) VALUES (1, 'EX-1', 1, 1);
      INSERT INTO expense_items (expense_id, position, description, line_total) VALUES (1, 0, 'Posten', 5000);
    `);
    const logged = () => (before.prepare("SELECT COUNT(*) AS n FROM audit_log").all() as { n: number }[])[0].n;
    const count = logged();

    applyMigration(before, "0050");

    expect(logged()).toBe(count);
  });

  it("accepts 7 and 19 only", () => {
    database().exec("INSERT INTO expenses (id, internal_number, vendor_id, issue_date) VALUES (1, 'EX-1', 1, 1)");
    const insert = (rate: number) =>
      database()
        .prepare("INSERT INTO expense_items (expense_id, position, description, reverse_charge_rate) VALUES (1, 0, 'Posten', ?)")
        .run(rate);

    expect(() => insert(7)).not.toThrow();
    expect(() => insert(19)).not.toThrow();
    expect(() => insert(0)).toThrow();
    expect(() => insert(10)).toThrow();
  });
});

describe("createExpense and updateExpense", () => {
  it("store the rate of each position and read it back", async () => {
    const id = await createExpense(
      expenseInput([item({ reverseChargeRate: 19 }), item({ reverseChargeRate: 7 }), item()]),
    );

    expect((await getExpense(id))!.items.map((it) => it.reverseChargeRate)).toEqual([19, 7, 19]);
  });

  it("change the rate when the expense is edited, and the audit log records the rate of every stored position", async () => {
    const id = await createExpense(expenseInput([item({ reverseChargeRate: 19 })]));

    await updateExpense(id, expenseInput([item({ reverseChargeRate: 7 })]));

    expect((await getExpense(id))!.items.map((it) => it.reverseChargeRate)).toEqual([7]);
    const inserts = database()
      .prepare("SELECT new_values FROM audit_log WHERE table_name = 'expense_items' AND action = 'insert' ORDER BY id")
      .all() as { new_values: string }[];
    expect(inserts.map((row) => JSON.parse(row.new_values).reverse_charge_rate)).toEqual([19, 7]);
  });
});

describe("recurring expenses", () => {
  const template = (items: ExpenseItemInput[]) => ({
    name: "Lizenz",
    vendorId: 1,
    interval: "monthly" as const,
    startDate: toUnix(new Date(2026, 0, 31)),
    paymentTermsDays: null,
    reverseChargeType: "intra_eu" as const,
    supplyKind: "services" as const,
    notes: null,
    pdfPath: null,
    active: true,
    items,
  });

  it("keep the rate of each position and hand it to the expenses they generate", async () => {
    const id = await createRecurringExpense(template([item({ reverseChargeRate: 7 }), item({ reverseChargeRate: 19 })]));

    expect((await getRecurringExpense(id))!.items.map((it) => it.reverseChargeRate)).toEqual([7, 19]);
    const expenseId = await generateExpenseFromRecurring(id);

    expect((await getExpense(expenseId))!.items.map((it) => it.reverseChargeRate)).toEqual([7, 19]);
    expect(rateRows("recurring_expense_items")).toEqual([{ rate: 7 }, { rate: 19 }]);
  });

  it("take the rate of the expense they are made from", async () => {
    const expenseId = await createExpense(expenseInput([item({ reverseChargeRate: 7 })]));

    const input = await recurringExpenseInputFromExpense(expenseId);

    expect(input!.items.map((it) => it.reverseChargeRate)).toEqual([7]);
  });
});
