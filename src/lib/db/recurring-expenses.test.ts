import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { createExpense, getExpense, type ExpenseFormInput } from "./expenses";
import {
  createRecurringExpense,
  deleteRecurringExpense,
  dueRecurringExpenses,
  generateExpenseDatedAt,
  generateExpenseFromRecurring,
  getRecurringExpense,
  listRecurringExpenses,
  recurringExpenseInputFromExpense,
  setRecurringExpenseActive,
  updateRecurringExpense,
  type RecurringExpenseFormInput,
} from "./recurring-expenses";
import { addDaysUnix, nowUnix, toUnix } from "$lib/utils/date";

const database = (): SqliteDatabase => sqlite.current!;

const day = (year: number, month: number, date: number) => toUnix(new Date(year, month - 1, date));

function rows<T>(query: string, ...bindings: (string | number)[]): T[] {
  return database().prepare(query).all(...bindings) as T[];
}

const expenseRows = () =>
  rows<{ id: number; issue_date: number; due_date: number | null }>("SELECT * FROM expenses ORDER BY id");

const RENT_ITEM = {
  description: "Büromiete",
  category: "Miete",
  categoryId: null,
  datevAccount: "4210",
  quantity: 1,
  unit: "Monat",
  unitPrice: 85_000,
  vatRate: 19,
  reverseChargeRate: 19 as const,
};

const template = (overrides: Partial<RecurringExpenseFormInput> = {}): RecurringExpenseFormInput => ({
  name: "Büromiete",
  vendorId: 1,
  interval: "monthly",
  startDate: day(2026, 1, 31),
  paymentTermsDays: 14,
  reverseChargeType: "none",
  supplyKind: "services",
  notes: "Vertrag 4711",
  pdfPath: "/docs/Eingangsrechnungen/l-0001-vermieter/mietvertrag.pdf",
  active: true,
  items: [RENT_ITEM],
  ...overrides,
});

const schedule = (id: number) =>
  rows<{ next_due_date: number; last_generated_at: number | null }>(
    "SELECT next_due_date, last_generated_at FROM recurring_expenses WHERE id = ?",
    id,
  )[0];

beforeEach(() => {
  sqlite.current = migratedDatabase();
  sqlite.beforeExecute = null;
  database().exec(`
    INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Vermieter GmbH');
    UPDATE settings SET is_kleinunternehmer = 0 WHERE id = 1;
  `);
});

describe("createRecurringExpense and updateRecurringExpense", () => {
  it("stores the template with its items and starts the schedule at the start date", async () => {
    const id = await createRecurringExpense(template());

    const stored = (await getRecurringExpense(id))!;
    expect(stored.recurring).toMatchObject({
      name: "Büromiete",
      vendorId: 1,
      interval: "monthly",
      startDate: day(2026, 1, 31),
      nextDueDate: day(2026, 1, 31),
      lastGeneratedAt: null,
      paymentTermsDays: 14,
      notes: "Vertrag 4711",
      pdfPath: "/docs/Eingangsrechnungen/l-0001-vermieter/mietvertrag.pdf",
      active: true,
    });
    expect(stored.items).toMatchObject([{ position: 1, ...RENT_ITEM }]);
  });

  it("refuses a missing quantity and leaves no template behind", async () => {
    await expect(createRecurringExpense(template({ items: [{ ...RENT_ITEM, quantity: Number.NaN }] }))).rejects.toThrow();

    expect(rows("SELECT * FROM recurring_expenses")).toEqual([]);
  });

  it("replaces the items on update and reschedules a template that never generated", async () => {
    const id = await createRecurringExpense(template());

    await updateRecurringExpense(
      id,
      template({
        name: "Neue Miete",
        startDate: day(2026, 3, 1),
        paymentTermsDays: null,
        items: [{ ...RENT_ITEM, unitPrice: 90_000 }, { ...RENT_ITEM, description: "Nebenkosten", unitPrice: 20_000 }],
      }),
    );

    const stored = (await getRecurringExpense(id))!;
    expect(stored.recurring).toMatchObject({ name: "Neue Miete", nextDueDate: day(2026, 3, 1), paymentTermsDays: null });
    expect(stored.items.map((i) => [i.position, i.description, i.unitPrice])).toEqual([
      [1, "Büromiete", 90_000],
      [2, "Nebenkosten", 20_000],
    ]);
  });

  it("keeps the schedule of a template that already generated, even when the start date changes", async () => {
    const id = await createRecurringExpense(template());
    await generateExpenseFromRecurring(id);
    const afterGeneration = schedule(id);

    await updateRecurringExpense(id, template({ startDate: day(2026, 6, 1) }));

    expect(schedule(id)).toEqual(afterGeneration);
  });

  it("pauses and deletes with its items", async () => {
    const id = await createRecurringExpense(template());

    await setRecurringExpenseActive(id, false);
    expect((await getRecurringExpense(id))!.recurring.active).toBe(false);

    await deleteRecurringExpense(id);
    expect(rows("SELECT * FROM recurring_expenses")).toEqual([]);
    expect(rows("SELECT * FROM recurring_expense_items")).toEqual([]);
  });
});

describe("generateExpenseFromRecurring", () => {
  it("creates an open expense of the due date with the template's items, vendor, Beleg and due date", async () => {
    const id = await createRecurringExpense(template({ reverseChargeType: "none" }));

    const expenseId = await generateExpenseFromRecurring(id);

    const { expense, items } = (await getExpense(expenseId))!;
    expect(expense).toMatchObject({
      vendorId: 1,
      status: "open",
      issueDate: day(2026, 1, 31),
      dueDate: addDaysUnix(day(2026, 1, 31), 14),
      pdfPath: "/docs/Eingangsrechnungen/l-0001-vermieter/mietvertrag.pdf",
      notes: "Vertrag 4711",
      subtotal: 85_000,
      vatAmount: 16_150,
      total: 101_150,
      reverseChargeType: "none",
    });
    expect(items).toMatchObject([{ description: "Büromiete", category: "Miete", datevAccount: "4210", unitPrice: 85_000, lineTotal: 85_000 }]);
    expect(JSON.parse(expense.vendorSnapshot)).toMatchObject({ name: "Vermieter GmbH" });
  });

  it("leaves the expense without a due date when the template has no payment term", async () => {
    const id = await createRecurringExpense(template({ paymentTermsDays: null }));

    await generateExpenseFromRecurring(id);

    expect(expenseRows()[0].due_date).toBeNull();
  });

  it("copies reverse charge and supply kind", async () => {
    const id = await createRecurringExpense(
      template({ reverseChargeType: "intra_eu", supplyKind: "goods", items: [{ ...RENT_ITEM, vatRate: 0 }] }),
    );

    const { expense } = (await getExpense(await generateExpenseFromRecurring(id)))!;

    expect(expense).toMatchObject({ reverseChargeType: "intra_eu", supplyKind: "goods", isReverseCharge: true });
  });

  it("advances the due date by the interval from the start day and records the generation", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 1, 31) }));
    const before = nowUnix();

    await generateExpenseFromRecurring(id);

    const { next_due_date, last_generated_at } = schedule(id);
    expect(next_due_date).toBe(day(2026, 2, 28));
    expect(last_generated_at).toBeGreaterThanOrEqual(before);
  });

  it("anchors at the end of the month: 31 Jan, 28 Feb, 31 Mar, 30 Apr", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 1, 31) }));

    const dueDates: number[] = [];
    for (let i = 0; i < 4; i++) {
      await generateExpenseFromRecurring(id);
      dueDates.push(schedule(id).next_due_date);
    }

    expect(dueDates).toEqual([day(2026, 2, 28), day(2026, 3, 31), day(2026, 4, 30), day(2026, 5, 31)]);
    expect(expenseRows().map((e) => e.issue_date)).toEqual([
      day(2026, 1, 31),
      day(2026, 2, 28),
      day(2026, 3, 31),
      day(2026, 4, 30),
    ]);
  });

  it("steps quarterly and yearly, and returns to 29 February in the next leap year", async () => {
    const quarterly = await createRecurringExpense(template({ interval: "quarterly", startDate: day(2026, 11, 30) }));
    await generateExpenseFromRecurring(quarterly);
    expect(schedule(quarterly).next_due_date).toBe(day(2027, 2, 28));

    const yearly = await createRecurringExpense(template({ interval: "yearly", startDate: day(2028, 2, 29) }));
    const dueDates: number[] = [];
    for (let i = 0; i < 4; i++) {
      await generateExpenseFromRecurring(yearly);
      dueDates.push(schedule(yearly).next_due_date);
    }
    expect(dueDates).toEqual([day(2029, 2, 28), day(2030, 2, 28), day(2031, 2, 28), day(2032, 2, 29)]);
  });

  it("creates one expense when generated twice at once", async () => {
    const id = await createRecurringExpense(template());

    const results = await Promise.allSettled([generateExpenseFromRecurring(id), generateExpenseFromRecurring(id)]);

    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message).toContain(
      "bereits eine Ausgabe erzeugt",
    );
    expect(expenseRows()).toHaveLength(1);
    expect(schedule(id).next_due_date).toBe(day(2026, 2, 28));
  });

  it("releases the due date again when the expense cannot be created", async () => {
    const id = await createRecurringExpense(template());
    const before = schedule(id);
    sqlite.beforeExecute = (query) => {
      if (query.includes("INSERT INTO expenses")) throw new Error("kaputt");
    };

    await expect(generateExpenseFromRecurring(id)).rejects.toThrow("kaputt");

    expect(schedule(id)).toEqual(before);
    expect(expenseRows()).toEqual([]);
  });

  it("refuses an unknown template", async () => {
    await expect(generateExpenseFromRecurring(99)).rejects.toThrow("nicht gefunden");
  });
});

describe("generateExpenseDatedAt", () => {
  it("dates the expense on the booking and advances a template that was due by then", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 3, 1) }));

    const { expenseId } = await generateExpenseDatedAt(id, day(2026, 3, 4));

    expect((await getExpense(expenseId))!.expense).toMatchObject({
      issueDate: day(2026, 3, 4),
      dueDate: addDaysUnix(day(2026, 3, 4), 14),
    });
    expect(schedule(id).next_due_date).toBe(day(2026, 4, 1));
    expect(schedule(id).last_generated_at).not.toBeNull();
  });

  it("advances when the booking falls on the due date", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 3, 1) }));

    await generateExpenseDatedAt(id, day(2026, 3, 1));

    expect(schedule(id).next_due_date).toBe(day(2026, 4, 1));
  });

  it("claims the period of a booking paid a few days early", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 3, 1) }));

    await generateExpenseDatedAt(id, day(2026, 2, 27));

    expect(schedule(id).next_due_date).toBe(day(2026, 4, 1));
  });

  it("leaves the schedule alone for a booking before a template that never generated", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 3, 1) }));

    await generateExpenseDatedAt(id, day(2026, 2, 2));

    expect(schedule(id)).toEqual({ next_due_date: day(2026, 3, 1), last_generated_at: null });
    expect(expenseRows()).toHaveLength(1);
  });

  it("refuses a booking in a period the template has generated already", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 3, 1) }));
    await generateExpenseFromRecurring(id);

    await expect(generateExpenseDatedAt(id, day(2026, 3, 3))).rejects.toThrow("schon eine Ausgabe");

    expect(expenseRows()).toHaveLength(1);
    expect(schedule(id).next_due_date).toBe(day(2026, 4, 1));
  });

  it("takes the expense and the claimed period back on revert", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 3, 1) }));

    const generated = await generateExpenseDatedAt(id, day(2026, 3, 4));
    await generated.revert();

    expect(expenseRows()).toEqual([]);
    expect(schedule(id)).toEqual({ next_due_date: day(2026, 3, 1), last_generated_at: null });
  });

  it("generates nothing from a paused template", async () => {
    const id = await createRecurringExpense(template({ startDate: day(2026, 3, 1) }));
    await setRecurringExpenseActive(id, false);

    await expect(generateExpenseDatedAt(id, day(2026, 3, 4))).rejects.toThrow("pausiert");
    await expect(generateExpenseFromRecurring(id)).rejects.toThrow("pausiert");
    expect(expenseRows()).toEqual([]);
  });
});

describe("listing templates", () => {
  it("shows vendor and the gross amount of one generated expense", async () => {
    const id = await createRecurringExpense(template());
    const [row] = await listRecurringExpenses();

    expect(row).toMatchObject({ id, vendorName: "Vermieter GmbH", totalCent: 101_150 });
    expect((await getExpense(await generateExpenseFromRecurring(id)))!.expense.total).toBe(row.totalCent);
  });

  it("counts a reverse charge template without VAT", async () => {
    await createRecurringExpense(template({ reverseChargeType: "third_country", items: [{ ...RENT_ITEM, vatRate: 0 }] }));

    expect((await listRecurringExpenses())[0].totalCent).toBe(85_000);
  });

  it("lists only active templates due within the week, earliest first", async () => {
    const soon = addDaysUnix(nowUnix(), 3);
    const later = addDaysUnix(nowUnix(), 30);
    await createRecurringExpense(template({ name: "Später", startDate: later }));
    const dueId = await createRecurringExpense(template({ name: "Bald", startDate: soon }));
    const pausedId = await createRecurringExpense(template({ name: "Pausiert", startDate: soon }));
    await setRecurringExpenseActive(pausedId, false);

    expect((await dueRecurringExpenses()).map((r) => r.id)).toEqual([dueId]);
  });
});

describe("recurringExpenseInputFromExpense", () => {
  const expenseInput = (overrides: Partial<ExpenseFormInput> = {}): ExpenseFormInput => ({
    number: "M-2026-01",
    vendorId: 1,
    issueDate: day(2026, 1, 31),
    dueDate: addDaysUnix(day(2026, 1, 31), 10),
    notes: "Januar",
    reverseChargeType: "intra_eu",
    supplyKind: "goods",
    pdfPath: "/docs/Eingangsrechnungen/l-0001-vermieter/januar.pdf",
    items: [{ ...RENT_ITEM, vatRate: 0 }],
    ...overrides,
  });

  it("takes vendor, items, reverse charge, Beleg and payment term and starts one month later", async () => {
    const expenseId = await createExpense(expenseInput());

    const input = (await recurringExpenseInputFromExpense(expenseId))!;

    expect(input).toMatchObject({
      name: "Vermieter GmbH",
      vendorId: 1,
      interval: "monthly",
      startDate: day(2026, 2, 28),
      paymentTermsDays: 10,
      reverseChargeType: "intra_eu",
      supplyKind: "goods",
      notes: "Januar",
      pdfPath: "/docs/Eingangsrechnungen/l-0001-vermieter/januar.pdf",
      active: true,
    });
    expect(input.items).toEqual([{ ...RENT_ITEM, vatRate: 0 }]);
  });

  it("leaves the payment term empty for an expense without a due date and can be saved as a template", async () => {
    const expenseId = await createExpense(expenseInput({ dueDate: null, reverseChargeType: "none", supplyKind: "services" }));

    const input = (await recurringExpenseInputFromExpense(expenseId))!;
    const templateId = await createRecurringExpense(input);

    expect(input.paymentTermsDays).toBeNull();
    expect((await getRecurringExpense(templateId))!.recurring.nextDueDate).toBe(day(2026, 2, 28));
  });

  it("finds no template input for an unknown expense", async () => {
    expect(await recurringExpenseInputFromExpense(99)).toBeNull();
  });
});
