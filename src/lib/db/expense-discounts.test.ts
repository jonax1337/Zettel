import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import {
  addExpenseDiscount,
  deleteExpenseDiscount,
  discountDateRejection,
  getExpenseDiscount,
  loadDiscountsBetween,
  previewExpenseDiscount,
} from "./expense-discounts";
import { addExpensePayment, deleteExpensePayment, DISCOUNT_BLOCKS_PAYMENTS, listExpensePayments } from "./expense-payments";
import { wipeTables } from "./danger";

const db = () => sqlite.current!;
const at = (month: number, day: number) => Math.floor(new Date(2026, month - 1, day).getTime() / 1000);

type SeedItem = { net: number; vatRate: number; category?: string };

/** An open expense of the given positions, dated 10 March 2026. */
function seedExpense(items: SeedItem[], overrides: { reverseChargeType?: string } = {}): number {
  const subtotal = items.reduce((sum, item) => sum + item.net, 0);
  const vat = items.reduce((sum, item) => sum + Math.round((item.net * item.vatRate) / 100), 0);
  const reverseCharge = overrides.reverseChargeType ?? "none";
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, vendor_snapshot, issue_date, status, subtotal, vat_amount, total,
                             is_reverse_charge, reverse_charge_type)
       VALUES (?, 1, '{"name":"Papierladen"}', ?, 'open', ?, ?, ?, ?, ?)`,
    )
    .run(`EX-${Math.random()}`, at(3, 10), subtotal, vat, subtotal + vat, reverseCharge === "none" ? 0 : 1, reverseCharge);
  const id = Number(lastInsertRowid);
  items.forEach((item, position) =>
    db()
      .prepare(
        `INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total, category_id)
         VALUES (?, ?, 'Papier', ?, ?, (SELECT id FROM expense_categories WHERE name = ?))`,
      )
      .run(id, position, item.vatRate, item.net, item.category ?? null),
  );
  return id;
}

/** 119,00 € at 19 %, paid 116,62 €: 2 % Skonto left open. */
async function partlyPaidExpense(): Promise<number> {
  const id = seedExpense([{ net: 10_000, vatRate: 19 }]);
  await addExpensePayment({ expenseId: id, paidAt: at(3, 20), amountCent: 11_662 });
  return id;
}

function expenseState(id: number) {
  return (db().prepare("SELECT status, paid_date FROM expenses WHERE id = ?").all(id) as { status: string; paid_date: number | null }[])[0];
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().prepare("INSERT INTO vendors (vendor_number, name) VALUES ('L-0001', 'Papierladen')").run();
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

describe("previewExpenseDiscount", () => {
  it("shows the open rest and the Vorsteuer it takes back", async () => {
    const id = await partlyPaidExpense();

    expect(await previewExpenseDiscount(id)).toEqual({ amountCent: 238, inputVatCent: 38, rejection: null, assetIds: [] });
  });

  it("names the assets bought with the expense, whose acquisition cost the user lowers", async () => {
    const id = await partlyPaidExpense();
    const insertAsset = db().prepare(
      `INSERT INTO assets (name, asset_group, method, acquired_on, cost_cent, useful_life_years, expense_id)
       VALUES ('Drucker', 'office', 'linear', ?, 10000, 3, ?)`,
    );
    const first = Number(insertAsset.run(at(3, 10), id).lastInsertRowid);
    const second = Number(insertAsset.run(at(3, 10), id).lastInsertRowid);

    expect((await previewExpenseDiscount(id)).assetIds).toEqual([first, second]);
  });

  it("takes back no Vorsteuer for a position whose category bars it", async () => {
    const id = seedExpense([
      { net: 10_000, vatRate: 19 },
      { net: 10_000, vatRate: 19, category: "Geschenke über 50 €" },
    ]);
    await addExpensePayment({ expenseId: id, paidAt: at(3, 20), amountCent: 23_324 });

    expect(await previewExpenseDiscount(id)).toMatchObject({ amountCent: 476, inputVatCent: 38 });
  });

  it("takes back no Vorsteuer for an expense from the time as Kleinunternehmer", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const id = await partlyPaidExpense();

    expect(await previewExpenseDiscount(id)).toMatchObject({ amountCent: 238, inputVatCent: 0, rejection: null });
  });
});

describe("addExpenseDiscount", () => {
  it("books the open rest as a discount and marks the expense paid on its day, payments untouched", async () => {
    const id = await partlyPaidExpense();
    expect(expenseState(id)).toEqual({ status: "partial", paid_date: null });

    await addExpenseDiscount(id, at(4, 2));

    expect(expenseState(id)).toEqual({ status: "paid", paid_date: at(4, 2) });
    expect(await getExpenseDiscount(id)).toMatchObject({ expenseId: id, discountedAt: at(4, 2), amountCent: 238 });
    expect((await listExpensePayments(id)).map((p) => p.amountCent)).toEqual([11_662]);
  });

  it("refuses an unpaid expense, which cannot be discounted in full", async () => {
    const id = seedExpense([{ net: 10_000, vatRate: 19 }]);

    await expect(addExpenseDiscount(id, at(4, 2))).rejects.toThrow("nur für eine teilbezahlte Ausgabe");
    expect(await getExpenseDiscount(id)).toBeNull();
  });

  it("refuses reverse charge, a paid expense and a second discount", async () => {
    const reverseCharge = seedExpense([{ net: 10_000, vatRate: 0 }], { reverseChargeType: "intra_eu" });
    await addExpensePayment({ expenseId: reverseCharge, paidAt: at(3, 20), amountCent: 9_800 });
    await expect(addExpenseDiscount(reverseCharge, at(4, 2))).rejects.toThrow("Reverse Charge (§ 13b UStG");

    const paid = seedExpense([{ net: 10_000, vatRate: 19 }]);
    await addExpensePayment({ expenseId: paid, paidAt: at(3, 20), amountCent: 11_900 });
    await expect(addExpenseDiscount(paid, at(4, 2))).rejects.toThrow("bereits vollständig bezahlt");

    const discounted = await partlyPaidExpense();
    await addExpenseDiscount(discounted, at(4, 2));
    await expect(addExpenseDiscount(discounted, at(4, 3))).rejects.toThrow("bereits einen Skonto");
  });

  it("refuses a day before the expense's date, but takes the expense's day itself", async () => {
    const id = await partlyPaidExpense();

    await expect(addExpenseDiscount(id, at(3, 9))).rejects.toThrow("vor dem Rechnungsdatum");
    expect(await getExpenseDiscount(id)).toBeNull();
    await addExpenseDiscount(id, at(3, 10));
    expect(expenseState(id).status).toBe("paid");
  });

  it("refuses a supplier's credit note", async () => {
    const credit = seedExpense([{ net: -10_000, vatRate: 19 }]);
    await addExpensePayment({ expenseId: credit, paidAt: at(3, 20), amountCent: 5_000 });

    await expect(addExpenseDiscount(credit, at(4, 2))).rejects.toThrow("nicht auf Gutschriften");
  });

  it("is logged in the audit log under the expense", async () => {
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, at(4, 2));
    await deleteExpenseDiscount(id);

    const actions = db()
      .prepare("SELECT action FROM audit_log WHERE table_name = 'expense_discounts' AND parent_id = ? ORDER BY id")
      .all(id) as { action: string }[];
    expect(actions.map((a) => a.action)).toEqual(["insert", "delete"]);
  });
});

describe("deleteExpenseDiscount", () => {
  it("makes the expense partly paid again", async () => {
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, at(4, 2));

    await deleteExpenseDiscount(id);

    expect(expenseState(id)).toEqual({ status: "partial", paid_date: null });
    expect(await getExpenseDiscount(id)).toBeNull();
  });
});

describe("payments of a discounted expense", () => {
  it("can neither be added nor removed until the discount is removed", async () => {
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, at(4, 2));
    const [payment] = await listExpensePayments(id);

    await expect(addExpensePayment({ expenseId: id, paidAt: at(4, 3), amountCent: 238 })).rejects.toThrow(
      DISCOUNT_BLOCKS_PAYMENTS,
    );
    await expect(deleteExpensePayment(payment.id)).rejects.toThrow(DISCOUNT_BLOCKS_PAYMENTS);
    expect(await listExpensePayments(id)).toHaveLength(1);
    expect(expenseState(id).status).toBe("paid");

    await deleteExpenseDiscount(id);
    await deleteExpensePayment(payment.id);
    expect(expenseState(id)).toEqual({ status: "open", paid_date: null });
  });
});

describe("loadDiscountsBetween", () => {
  it("takes the discounts dated in the span, split over the VAT rates, without reverse charge", async () => {
    const id = seedExpense([
      { net: 10_000, vatRate: 19 },
      { net: 10_000, vatRate: 7 },
    ]);
    await addExpensePayment({ expenseId: id, paidAt: at(3, 20), amountCent: 22_148 });
    await addExpenseDiscount(id, at(4, 2));

    expect(await loadDiscountsBetween(at(3, 1), at(3, 31))).toEqual([]);
    const [loaded] = await loadDiscountsBetween(at(4, 1), at(4, 30));
    expect(loaded).toMatchObject({ vendorName: "Papierladen", discount: { amountCent: 452 } });
    expect(loaded.shares).toEqual([
      { vatRate: 19, grossCent: 238, inputVatCent: 38 },
      { vatRate: 7, grossCent: 214, inputVatCent: 14 },
    ]);
  });
});

describe("wiping the expenses", () => {
  it("removes their discounts too", async () => {
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, at(4, 2));

    await wipeTables(["expenses"]);

    expect(db().prepare("SELECT COUNT(*) AS n FROM expense_discounts").all()).toEqual([{ n: 0 }]);
  });
});

describe("discountDateRejection", () => {
  it("takes the whole day of an expense dated at noon", () => {
    const noon = at(3, 10) + 12 * 3_600;

    expect(discountDateRejection(at(3, 10), noon)).toBeNull();
    expect(discountDateRejection(at(3, 9), noon)).toBe("Das Skontodatum liegt vor dem Rechnungsdatum der Ausgabe.");
  });
});
