import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyMigration, migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import {
  categoryInputErrors,
  createCategory,
  listCategories,
  setCategoryArchived,
  updateCategory,
  type ExpenseCategoryInput,
} from "./expense-categories";

const input = (overrides: Partial<ExpenseCategoryInput> = {}): ExpenseCategoryInput => ({
  name: "Hosting",
  datevAccountSkr03: "4806",
  datevAccountSkr04: "6815",
  euerKz: "228",
  ...overrides,
});

const byName = async (name: string, includeArchived = false) =>
  (await listCategories({ includeArchived })).find((c) => c.name === name);

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

describe("categoryInputErrors", () => {
  const others = [{ id: 1, name: "Reisekosten" }];

  it("accepts a complete category and one without accounts or Kennzahl", () => {
    expect(categoryInputErrors(input(), others)).toEqual({});
    expect(categoryInputErrors(input({ datevAccountSkr03: " ", datevAccountSkr04: null, euerKz: null }), others)).toEqual({});
  });

  it("requires a name", () => {
    expect(categoryInputErrors(input({ name: "  " }), others).name).toBe("Bitte einen Namen angeben.");
  });

  it("rejects a name another category has, regardless of case and spaces, but not the category's own", () => {
    expect(categoryInputErrors(input({ name: " reisekosten " }), others).name).toMatch(/gibt es schon/);
    expect(categoryInputErrors(input({ name: "Reisekosten" }), others, 1)).toEqual({});
  });

  it("accepts only accounts of exactly four digits", () => {
    for (const account of ["480", "48060", "48a6"]) {
      expect(categoryInputErrors(input({ datevAccountSkr03: account, datevAccountSkr04: account }), others)).toEqual({
        datevAccountSkr03: "Ein DATEV-Konto hat genau 4 Ziffern.",
        datevAccountSkr04: "Ein DATEV-Konto hat genau 4 Ziffern.",
      });
    }
    expect(categoryInputErrors(input({ datevAccountSkr03: " 0480 " }), others)).toEqual({});
  });

  it("accepts only Kennzahlen that take categories", () => {
    expect(categoryInputErrors(input({ euerKz: "183" }), others)).toEqual({});
    expect(categoryInputErrors(input({ euerKz: "112" }), others).euerKz).toMatch(/nimmt keine Kategorien auf/);
  });
});

describe("createCategory", () => {
  it("stores the trimmed category after the built-in ones", async () => {
    await createCategory(input({ name: "  Hosting ", datevAccountSkr03: " 4806 ", datevAccountSkr04: "" }));

    const categories = await listCategories();
    expect(categories.at(-1)).toMatchObject({
      name: "Hosting",
      datevAccountSkr03: "4806",
      datevAccountSkr04: null,
      euerKz: "228",
      builtin: false,
      archived: false,
    });
    expect(categories.at(-1)!.sortOrder).toBeGreaterThan(categories.at(-2)!.sortOrder);
  });

  it("refuses a category that fails the checks", async () => {
    await expect(createCategory(input({ name: "Reisekosten" }))).rejects.toThrow(/gibt es schon/);
    await expect(createCategory(input({ datevAccountSkr04: "68150" }))).rejects.toThrow(/genau 4 Ziffern/);
    expect(await byName("Hosting")).toBeUndefined();
  });
});

describe("updateCategory", () => {
  it("renames a built-in category and changes its accounts and Kennzahl", async () => {
    const travel = (await byName("Reisekosten"))!;

    await updateCategory(travel.id, input({ name: "Reisen", euerKz: null }));

    expect(await byName("Reisekosten")).toBeUndefined();
    expect(await byName("Reisen")).toMatchObject({ id: travel.id, builtin: true, datevAccountSkr03: "4806", euerKz: null });
  });

  it("keeps its own name but refuses the name of an archived category", async () => {
    const travel = (await byName("Reisekosten"))!;
    const archivedId = await createCategory(input({ name: "Altes Abo" }));
    await setCategoryArchived(archivedId, true);

    await expect(updateCategory(travel.id, input({ name: "Reisekosten" }))).resolves.toBeUndefined();
    await expect(updateCategory(travel.id, input({ name: "altes abo" }))).rejects.toThrow(/auch archivierte/);
  });
});

describe("updateCategory and the SKR03 accounts v0.22 stored at the items", () => {
  let expenseCount = 0;
  function seedItem(categoryId: number, datevAccount: string | null): number {
    const db = sqlite.current!;
    expenseCount += 1;
    db.exec("INSERT OR IGNORE INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Cloud AG')");
    const expenseId = Number(
      db.prepare("INSERT INTO expenses (internal_number, vendor_id, issue_date, status) VALUES (?, 1, 1000, 'open')")
        .run(`EX-${expenseCount}`).lastInsertRowid,
    );
    return Number(
      db.prepare("INSERT INTO expense_items (expense_id, position, category_id, datev_account, line_total) VALUES (?, 0, ?, ?, 100)")
        .run(expenseId, categoryId, datevAccount).lastInsertRowid,
    );
  }
  const accountOf = (itemId: number) =>
    (sqlite.current!.prepare("SELECT datev_account FROM expense_items WHERE id = ?").all(itemId)[0] as { datev_account: string | null })
      .datev_account;

  it("drops the stored copy of the old SKR03 account when it changes, but keeps an account typed in", async () => {
    const software = (await byName("Software / SaaS"))!;
    const leftover = seedItem(software.id, software.datevAccountSkr03);
    const typed = seedItem(software.id, "4999");

    await updateCategory(software.id, { ...software, datevAccountSkr03: "4964" });

    expect([accountOf(leftover), accountOf(typed)]).toEqual([null, "4999"]);
  });

  it("drops the copy a recurring expense took over from an old expense", async () => {
    const software = (await byName("Software / SaaS"))!;
    const db = sqlite.current!;
    db.exec("INSERT OR IGNORE INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Cloud AG')");
    const recurringId = Number(
      db.prepare(
        "INSERT INTO recurring_expenses (name, vendor_id, interval, start_date, next_due_date) VALUES ('Abo', 1, 'monthly', 1000, 1000)",
      ).run().lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO recurring_expense_items (recurring_id, position, description, category_id, datev_account) VALUES (?, 1, 'Abo', ?, ?)",
    ).run(recurringId, software.id, software.datevAccountSkr03);

    await updateCategory(software.id, { ...software, datevAccountSkr03: "4964" });

    expect(db.prepare("SELECT datev_account FROM recurring_expense_items").all()).toEqual([{ datev_account: null }]);
  });

  it("leaves the items alone while the SKR03 account stays", async () => {
    const software = (await byName("Software / SaaS"))!;
    const leftover = seedItem(software.id, software.datevAccountSkr03);

    await updateCategory(software.id, { ...software, name: "Software", datevAccountSkr04: "6810" });

    expect(accountOf(leftover)).toBe(software.datevAccountSkr03);
  });
});

describe("setCategoryArchived", () => {
  it("hides an archived category from the picker list and brings it back on restore", async () => {
    const id = await createCategory(input());

    await setCategoryArchived(id, true);
    expect(await byName("Hosting")).toBeUndefined();
    expect(await byName("Hosting", true)).toMatchObject({ id, archived: true });

    await setCategoryArchived(id, false);
    expect(await byName("Hosting")).toMatchObject({ id, archived: false });
  });
});

describe("migration 0037", () => {
  const accounts = (name: string) =>
    sqlite.current!.prepare("SELECT datev_account_skr03 AS skr03, datev_account_skr04 AS skr04 FROM expense_categories WHERE name = ?").all(name)[0];

  it("gives the built-in categories the accounts of the DATEV charts 2026", () => {
    expect([
      accounts("Software / SaaS"),
      accounts("Reisekosten"),
      accounts("Fortbildung"),
      accounts("Honorare / Subunternehmer"),
      accounts("Werbung / Marketing"),
      accounts("Bürobedarf"),
    ]).toEqual([
      { skr03: "4806", skr04: "6495" },
      { skr03: "4676", skr04: "6680" },
      { skr03: "4945", skr04: "6821" },
      { skr03: "3100", skr04: "5900" },
      { skr03: "4600", skr04: "6600" },
      { skr03: "4930", skr04: "6815" },
    ]);
  });

  it("keeps an account the user entered and removes v0.22 copies of an old default from positions", () => {
    const db = migratedDatabase("0037");
    db.exec(`UPDATE expense_categories SET datev_account_skr03 = '4677' WHERE name = 'Fortbildung';
      INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Bahn');
      INSERT INTO expenses (id, internal_number, vendor_id, issue_date) VALUES (1, 'EX-1', 1, 1);
      INSERT INTO expense_items (expense_id, position, description, category_id, datev_account)
        SELECT 1, 1, 'Ticket', id, '4660' FROM expense_categories WHERE name = 'Reisekosten';
      INSERT INTO expense_items (expense_id, position, description, category_id, datev_account)
        SELECT 1, 2, 'Hotel', id, '4999' FROM expense_categories WHERE name = 'Reisekosten';`);
    sqlite.current = db;

    applyMigration(db, "0037");

    expect(accounts("Fortbildung")).toEqual({ skr03: "4677", skr04: "6821" });
    expect(db.prepare("SELECT datev_account FROM expense_items ORDER BY position").all()).toEqual([
      { datev_account: null },
      { datev_account: "4999" },
    ]);
  });
});
