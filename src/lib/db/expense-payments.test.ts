import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyMigration, migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import {
  addExpensePayment,
  deleteExpensePayment,
  expenseStatusForPaid,
  listExpensePayments,
  payExpenseInFull,
} from "./expense-payments";
import { cancelExpense, deleteExpense, markExpensePaid, updateExpense } from "./expenses";

const db = () => sqlite.current!;

function seedExpense(total: number, status = "open"): number {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total)
       VALUES (?, 1, 100, ?, ?, 0, ?)`,
    )
    .run(`EX-${Math.random()}`, status, total, total);
  return Number(lastInsertRowid);
}

function expenseState(id: number) {
  const [row] = db().prepare("SELECT status, paid_date FROM expenses WHERE id = ?").all(id) as {
    status: string;
    paid_date: number | null;
  }[];
  return row;
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().prepare("INSERT INTO vendors (vendor_number, name) VALUES ('L-0001', 'Papierladen')").run();
});

describe("expenseStatusForPaid", () => {
  it.each([
    [0, 11_900, 0, "open"],
    [5_000, 11_900, 1, "partial"],
    [11_899, 11_900, 1, "paid"],
    [11_900, 11_900, 2, "paid"],
    [-11_900, -11_900, 1, "paid"],
    [-5_000, -11_900, 1, "partial"],
    [0, 0, 0, "open"],
    [0, 0, 1, "paid"],
  ])("paid %i of %i in %i payments is %s", (paid, total, count, status) => {
    expect(expenseStatusForPaid(paid, total, count)).toBe(status);
  });
});

describe("addExpensePayment", () => {
  it("makes the expense partly paid, then paid on the day of the last payment", async () => {
    const id = seedExpense(11_900);

    await addExpensePayment({ expenseId: id, paidAt: 1_000, amountCent: 4_000 });
    expect(expenseState(id)).toEqual({ status: "partial", paid_date: null });

    await addExpensePayment({ expenseId: id, paidAt: 2_000, amountCent: 7_900, paymentMethod: "cash" });
    expect(expenseState(id)).toEqual({ status: "paid", paid_date: 2_000 });
    expect((await listExpensePayments(id)).map((p) => [p.amountCent, p.paymentMethod])).toEqual([
      [4_000, "bank"],
      [7_900, "cash"],
    ]);
  });

  it("refuses more than is open, and payments on paid or cancelled expenses", async () => {
    const open = seedExpense(11_900);
    await expect(addExpensePayment({ expenseId: open, paidAt: 1, amountCent: 12_000 })).rejects.toThrow(
      "übersteigt den offenen Betrag",
    );
    await expect(addExpensePayment({ expenseId: open, paidAt: 1, amountCent: 0 })).rejects.toThrow("größer als 0");

    await addExpensePayment({ expenseId: open, paidAt: 1, amountCent: 11_900 });
    await expect(addExpensePayment({ expenseId: open, paidAt: 1, amountCent: 1 })).rejects.toThrow("bereits vollständig");

    const cancelled = seedExpense(5_000, "cancelled");
    await expect(addExpensePayment({ expenseId: cancelled, paidAt: 1, amountCent: 5_000 })).rejects.toThrow("storniert");
  });

  it("stores the refund of a supplier credit note with its negative sign", async () => {
    const credit = seedExpense(-2_380);

    await addExpensePayment({ expenseId: credit, paidAt: 1_000, amountCent: 2_380 });

    expect((await listExpensePayments(credit))[0].amountCent).toBe(-2_380);
    expect(expenseState(credit).status).toBe("paid");
  });

  it("turns a paid draft into a paid expense, and an unpaid draft stays a draft", async () => {
    const draft = seedExpense(5_000, "draft");
    await addExpensePayment({ expenseId: draft, paidAt: 1_000, amountCent: 5_000 });
    expect(expenseState(draft).status).toBe("paid");

    const [payment] = await listExpensePayments(draft);
    await deleteExpensePayment(payment.id);
    expect(expenseState(draft)).toEqual({ status: "open", paid_date: null });
  });
});

describe("deleteExpensePayment", () => {
  it("reopens the expense by what the payment covered", async () => {
    const id = seedExpense(11_900);
    await addExpensePayment({ expenseId: id, paidAt: 1_000, amountCent: 4_000 });
    await addExpensePayment({ expenseId: id, paidAt: 2_000, amountCent: 7_900 });
    const [, last] = await listExpensePayments(id);

    await deleteExpensePayment(last.id);

    expect(expenseState(id)).toEqual({ status: "partial", paid_date: null });
  });

  it("is logged in the audit log under the expense", async () => {
    const id = seedExpense(11_900);
    await addExpensePayment({ expenseId: id, paidAt: 1_000, amountCent: 11_900 });
    const [payment] = await listExpensePayments(id);

    await deleteExpensePayment(payment.id);

    const actions = db()
      .prepare("SELECT action FROM audit_log WHERE table_name = 'expense_payments' AND parent_id = ? ORDER BY id")
      .all(id) as { action: string }[];
    expect(actions.map((a) => a.action)).toEqual(["insert", "delete"]);
  });
});

describe("payExpenseInFull and markExpensePaid", () => {
  it("pays what is still open in one payment", async () => {
    const id = seedExpense(11_900);
    await addExpensePayment({ expenseId: id, paidAt: 1_000, amountCent: 4_000 });

    await markExpensePaid(id, 3_000);

    expect((await listExpensePayments(id)).map((p) => [p.paidAt, p.amountCent])).toEqual([
      [1_000, 4_000],
      [3_000, 7_900],
    ]);
    expect(expenseState(id)).toEqual({ status: "paid", paid_date: 3_000 });
  });

  it("marks an expense of 0,00 € paid with one payment of 0, and removing it reopens the expense", async () => {
    const id = seedExpense(0);
    await expect(addExpensePayment({ expenseId: id, paidAt: 1, amountCent: 1 })).rejects.toThrow("Als bezahlt markieren");

    await markExpensePaid(id, 3_000);

    const [payment] = await listExpensePayments(id);
    expect(payment.amountCent).toBe(0);
    expect(expenseState(id)).toEqual({ status: "paid", paid_date: 3_000 });
    await deleteExpensePayment(payment.id);
    expect(expenseState(id)).toEqual({ status: "open", paid_date: null });
  });

  it("adds nothing to a paid expense", async () => {
    const id = seedExpense(11_900);
    await payExpenseInFull(id, 1_000);
    await payExpenseInFull(id, 2_000);

    expect(await listExpensePayments(id)).toHaveLength(1);
  });
});

describe("expenses with payments", () => {
  it("cannot be edited, cancelled or deleted until their payments are removed", async () => {
    const id = seedExpense(11_900);
    await addExpensePayment({ expenseId: id, paidAt: 1_000, amountCent: 4_000 });

    await expect(
      updateExpense(id, {
        number: null,
        vendorId: 1,
        issueDate: 100,
        dueDate: null,
        notes: null,
        reverseChargeType: "none",
        supplyKind: "services",
        pdfPath: null,
        items: [],
      }),
    ).rejects.toThrow("Entferne erst die Zahlungen");
    await expect(cancelExpense(id)).rejects.toThrow("Entferne erst die Zahlungen");
    await expect(deleteExpense(id)).rejects.toThrow("Entferne erst die Zahlungen");
  });
});

describe("migration 0039", () => {
  it("gives every paid expense one payment of its total on its paid date", () => {
    sqlite.current = migratedDatabase("0039");
    db().prepare("INSERT INTO vendors (vendor_number, name) VALUES ('L-0001', 'Papierladen')").run();
    const insert = db().prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, paid_date, status, subtotal, vat_amount, total)
       VALUES (?, 1, 100, ?, ?, ?, 0, ?)`,
    );
    insert.run("EX-1", 500, "paid", 11_900, 11_900);
    insert.run("EX-2", null, "paid", 2_000, 2_000);
    insert.run("EX-3", null, "open", 3_000, 3_000);
    insert.run("EX-4", 700, "paid", 0, 0);

    applyMigration(db(), "0039");

    expect(db().prepare("SELECT expense_id, paid_at, amount_cent FROM expense_payments ORDER BY expense_id").all()).toEqual([
      { expense_id: 1, paid_at: 500, amount_cent: 11_900 },
      { expense_id: 2, paid_at: 100, amount_cent: 2_000 },
      { expense_id: 4, paid_at: 700, amount_cent: 0 },
    ]);
    expect(db().prepare("SELECT paid_date FROM expenses WHERE id = 2").all()).toEqual([{ paid_date: 100 }]);
    expect(db().prepare("PRAGMA user_version").all()).toEqual([{ user_version: 40 }]);
  });

  it("lets one bank booking pay several invoices", () => {
    const add = db().prepare("INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent, bank_transaction_id) VALUES (?, 1, 100, 'k')");

    add.run(1);
    expect(() => add.run(2)).not.toThrow();
  });
});
