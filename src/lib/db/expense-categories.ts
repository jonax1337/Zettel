import { execute, insert, select, toSqlBool } from "./client";
import type { ExpenseCategory } from "./schema";
import { EUER_CATEGORY_LINES, FIXED_ASSET_KZ } from "$lib/reports/euer-form";
import { DATEV_ACCOUNT_LENGTH } from "$lib/export/datev";

type CategoryRow = {
  id: number;
  name: string;
  datev_account_skr03: string | null;
  datev_account_skr04: string | null;
  euer_kz: string | null;
  builtin: number;
  archived: number;
  sort_order: number;
  created_at: number;
};

function mapCategory(r: CategoryRow): ExpenseCategory {
  return {
    id: r.id,
    name: r.name,
    datevAccountSkr03: r.datev_account_skr03,
    datevAccountSkr04: r.datev_account_skr04,
    euerKz: r.euer_kz,
    builtin: r.builtin === 1,
    archived: r.archived === 1,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
  };
}

export type ExpenseCategoryInput = Pick<ExpenseCategory, "name" | "datevAccountSkr03" | "datevAccountSkr04" | "euerKz">;

export type ExpenseCategoryErrors = Partial<Record<keyof ExpenseCategoryInput, string>>;

/** New categories go after the existing ones, which are numbered in steps of ten. */
const SORT_ORDER_STEP = 10;
const ACCOUNT_PATTERN = new RegExp(`^\\d{${DATEV_ACCOUNT_LENGTH}}$`);
const CATEGORY_KZ = new Set([...EUER_CATEGORY_LINES.map((line) => line.kz), FIXED_ASSET_KZ]);

export async function listCategories(opts: { includeArchived?: boolean } = {}): Promise<ExpenseCategory[]> {
  const where = opts.includeArchived ? "" : "WHERE archived = 0";
  const rows = await select<CategoryRow>(
    `SELECT * FROM expense_categories ${where} ORDER BY sort_order ASC, name COLLATE NOCASE ASC`,
  );
  return rows.map(mapCategory);
}

/** Resolve the DATEV account for a given category and SKR profile. Returns
 * `null` when no override is configured — caller falls back to its default. */
export function accountForSkr(
  cat: ExpenseCategory,
  skr: "SKR03" | "SKR04",
): string | null {
  return skr === "SKR03" ? cat.datevAccountSkr03 : cat.datevAccountSkr04;
}

/** Trims the input; an empty account means none, an empty Kennzahl means Kz 183. */
export function normalizeCategoryInput(input: ExpenseCategoryInput): ExpenseCategoryInput {
  return {
    name: input.name.trim(),
    datevAccountSkr03: input.datevAccountSkr03?.trim() || null,
    datevAccountSkr04: input.datevAccountSkr04?.trim() || null,
    euerKz: input.euerKz || null,
  };
}

/**
 * Names must be unique, archived categories included: the expense list and its filter
 * match categories by name, so two of the same name would merge there.
 */
export function categoryInputErrors(
  input: ExpenseCategoryInput,
  others: Pick<ExpenseCategory, "id" | "name">[],
  ownId: number | null = null,
): ExpenseCategoryErrors {
  const { name, datevAccountSkr03, datevAccountSkr04, euerKz } = normalizeCategoryInput(input);
  const errors: ExpenseCategoryErrors = {};
  const key = name.toLocaleLowerCase("de");
  if (name === "") errors.name = "Bitte einen Namen angeben.";
  else if (others.some((c) => c.id !== ownId && c.name.trim().toLocaleLowerCase("de") === key)) {
    errors.name = "Eine Kategorie mit diesem Namen gibt es schon, auch archivierte zählen.";
  }
  const accountError = `Ein DATEV-Konto hat genau ${DATEV_ACCOUNT_LENGTH} Ziffern.`;
  if (datevAccountSkr03 && !ACCOUNT_PATTERN.test(datevAccountSkr03)) errors.datevAccountSkr03 = accountError;
  if (datevAccountSkr04 && !ACCOUNT_PATTERN.test(datevAccountSkr04)) errors.datevAccountSkr04 = accountError;
  if (euerKz && !CATEGORY_KZ.has(euerKz)) errors.euerKz = "Diese Zeile der Anlage EÜR nimmt keine Kategorien auf.";
  return errors;
}

async function validated(input: ExpenseCategoryInput, ownId: number | null): Promise<ExpenseCategoryInput> {
  const others = await select<{ id: number; name: string }>("SELECT id, name FROM expense_categories");
  const [firstError] = Object.values(categoryInputErrors(input, others, ownId));
  if (firstError) throw new Error(firstError);
  return normalizeCategoryInput(input);
}

export async function createCategory(input: ExpenseCategoryInput): Promise<number> {
  const { name, datevAccountSkr03, datevAccountSkr04, euerKz } = await validated(input, null);
  return insert(
    `INSERT INTO expense_categories (name, datev_account_skr03, datev_account_skr04, euer_kz, sort_order)
     VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(sort_order), 0) + ? FROM expense_categories))`,
    [name, datevAccountSkr03, datevAccountSkr04, euerKz, SORT_ORDER_STEP],
  );
}

/** Name, accounts and Kennzahl are read at report and export time, so a change also applies to past expenses. */
export async function updateCategory(id: number, input: ExpenseCategoryInput): Promise<void> {
  const { name, datevAccountSkr03, datevAccountSkr04, euerKz } = await validated(input, id);
  const [current] = await select<{ datev_account_skr03: string | null }>(
    "SELECT datev_account_skr03 FROM expense_categories WHERE id = ?",
    [id],
  );
  if (!current) throw new Error("Die Kategorie wurde nicht gefunden.");
  if (current.datev_account_skr03 && current.datev_account_skr03 !== datevAccountSkr03) {
    await dropStaleSkr03Hints(id, current.datev_account_skr03);
  }
  await execute(
    "UPDATE expense_categories SET name = ?, datev_account_skr03 = ?, datev_account_skr04 = ?, euer_kz = ? WHERE id = ?",
    [name, datevAccountSkr03, datevAccountSkr04, euerKz, id],
  );
}

/**
 * Items saved with v0.22 carry their category's SKR03 account; the DATEV export treats it as a
 * leftover only while it equals the category's account. Once that account changes, the leftover
 * would count as typed in and win in both SKR, so it goes first. Clearing it changes no export:
 * the category's own account applies in its place.
 */
async function dropStaleSkr03Hints(categoryId: number, skr03Account: string): Promise<void> {
  // Templates copy items of old expenses, leftover included, into every expense they generate.
  for (const table of ["expense_items", "recurring_expense_items"]) {
    await execute(`UPDATE ${table} SET datev_account = NULL WHERE category_id = ? AND datev_account = ?`, [
      categoryId,
      skr03Account,
    ]);
  }
}

/** Archived categories leave the picker for new items; expenses that use one keep it. */
export async function setCategoryArchived(id: number, archived: boolean): Promise<void> {
  await execute("UPDATE expense_categories SET archived = ? WHERE id = ?", [toSqlBool(archived), id]);
}
