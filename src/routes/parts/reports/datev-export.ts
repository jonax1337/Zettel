import type { ExpenseCategory } from "$lib/db/schema";
import { accountForSkr } from "$lib/db/expense-categories";
import type { Skr } from "$lib/export/datev";
import { addDaysUnix } from "$lib/utils/date";
import { pluralize } from "../entity/format";

type CategorizedItem = { categoryId?: number | null; datevAccount: string | null };

/** Last second of the calendar day that starts at `dayStartUnix` (DST days are not 24 h long). */
export function endOfDayUnix(dayStartUnix: number): number {
  return addDaysUnix(dayStartUnix, 1) - 1;
}

/** January 1st of the year the export range starts in. */
export function fiscalYearStart(rangeStartUnix: number): Date {
  return new Date(new Date(rangeStartUnix * 1000).getFullYear(), 0, 1);
}

/**
 * Items with a curated category get that category's account for the chosen SKR and its
 * Kennzahl of the Anlage EÜR. An account typed in explicitly always wins.
 */
export function resolveItemAccounts<I extends CategorizedItem>(
  items: I[],
  categoriesById: Map<number, ExpenseCategory>,
  skr: Skr,
): (I & { euerKz: string | null })[] {
  return items.map((item) => {
    const category = item.categoryId ? categoriesById.get(item.categoryId) : undefined;
    if (!category) return { ...item, euerKz: null };
    const datevAccount = isExplicitAccount(item.datevAccount, category, skr)
      ? item.datevAccount
      : accountForSkr(category, skr);
    return { ...item, datevAccount, euerKz: category.euerKz };
  });
}

/**
 * Since v0.22.0 the expense form wrote the category's SKR03 account into every categorized item,
 * so a stored SKR03 account of the category is a leftover hint, not an entry. With SKR04 it must
 * not override the category's SKR04 account.
 */
function isExplicitAccount(account: string | null, category: ExpenseCategory, skr: Skr): boolean {
  if (!account) return false;
  const isStaleSkr03Hint = skr === "SKR04" && account === accountForSkr(category, "SKR03");
  return !isStaleSkr03Hint;
}

export function describeExportCounts(
  invoiceCount: number,
  expenseCount: number,
  transactionCount = 0,
  flatRateCount = 0,
): string {
  const parts: string[] = [];
  if (invoiceCount) parts.push(`${invoiceCount} ${pluralize(invoiceCount, "Rechnung", "Rechnungen")}`);
  if (expenseCount) {
    parts.push(`${expenseCount} ${pluralize(expenseCount, "Ausgabe", "Ausgaben")}`);
  }
  if (transactionCount) parts.push(`${transactionCount} ${pluralize(transactionCount, "Vorgang", "Vorgänge")}`);
  if (flatRateCount) parts.push(`${flatRateCount} ${pluralize(flatRateCount, "Pauschale", "Pauschalen")}`);
  return parts.join(" + ");
}

/** The account of a Vorgang's category for the chosen SKR; null without a category or account. */
export function transactionCategoryAccount(
  categoryId: number | null,
  categoriesById: Map<number, ExpenseCategory>,
  skr: Skr,
): string | null {
  const category = categoryId === null ? undefined : categoriesById.get(categoryId);
  return category ? accountForSkr(category, skr) : null;
}
