import type { ExpenseCategory } from "$lib/db/schema";
import { accountForSkr } from "$lib/db/expense-categories";
import type { ReportAsset } from "$lib/assets/aveur";
import { DATEV_ACCOUNT_LENGTH, type DatevAccountMap, type Skr } from "$lib/export/datev";
import { assetAccountOf, bookingsForAsset } from "$lib/export/datev-assets";
import { FIXED_ASSET_KZ } from "$lib/reports/euer-form";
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
 * The items of a reverse-charge expense or Erwerb: their category gives the Kennzahl of the Anlage EÜR but no
 * account, since the Aufwandskonto of the category books without the tax postings; the DATEV export takes the
 * reverse-charge account instead. An account typed in on the item still wins. One that equals the category's
 * account (also the copy v0.22.0 wrote, see below) cannot be told from the category and does not count.
 */
export function resolveReverseChargeItemAccounts<I extends CategorizedItem>(
  items: I[],
  categoriesById: Map<number, ExpenseCategory>,
  skr: Skr,
): (I & { euerKz: string | null })[] {
  return items.map((item) => {
    const category = item.categoryId ? categoriesById.get(item.categoryId) : undefined;
    if (!category) return { ...item, euerKz: null };
    const isCategoryAccount = [accountForSkr(category, "SKR03"), accountForSkr(category, skr)].includes(item.datevAccount);
    return { ...item, datevAccount: isCategoryAccount ? null : item.datevAccount, euerKz: category.euerKz };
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

/**
 * Positions in the asset category of an expense that bought exactly one asset book on that
 * asset's Bestandskonto, which its AfA later credits. With several assets the category's
 * account stays: Zettel cannot tell which position is which.
 */
export function withAssetAccount<I extends { datevAccount: string | null; euerKz: string | null }>(
  items: I[],
  assetsOfExpense: Pick<ReportAsset, "group" | "method">[],
  accounts: DatevAccountMap,
): I[] {
  if (assetsOfExpense.length !== 1) return items;
  const account = String(assetAccountOf(assetsOfExpense[0], accounts.assets)).padStart(DATEV_ACCOUNT_LENGTH, "0");
  return items.map((item) => (item.euerKz === FIXED_ASSET_KZ ? { ...item, datevAccount: account } : item));
}

/** The assets with a contribution, AfA or disposal to book in [from, to]. */
export function assetsBookedBetween(assets: ReportAsset[], from: number, to: number, accounts: DatevAccountMap): ReportAsset[] {
  const bookingAccounts = {
    assets: accounts.assets,
    bank: accounts.bank,
    privateWithdrawal: accounts.privateWithdrawal,
    privateDeposit: accounts.privateDeposit,
  };
  return assets.filter((asset) => bookingsForAsset(asset, from, to, bookingAccounts).length > 0);
}

export function describeExportCounts(
  invoiceCount: number,
  expenseCount: number,
  transactionCount = 0,
  flatRateCount = 0,
  assetCount = 0,
  discountCount = 0,
): string {
  const parts: string[] = [];
  if (invoiceCount) parts.push(`${invoiceCount} ${pluralize(invoiceCount, "Rechnung", "Rechnungen")}`);
  if (expenseCount) {
    parts.push(`${expenseCount} ${pluralize(expenseCount, "Ausgabe", "Ausgaben")}`);
  }
  if (discountCount) parts.push(`${discountCount} ${pluralize(discountCount, "Skonto", "Skonti")}`);
  if (transactionCount) parts.push(`${transactionCount} ${pluralize(transactionCount, "Vorgang", "Vorgänge")}`);
  if (flatRateCount) parts.push(`${flatRateCount} ${pluralize(flatRateCount, "Pauschale", "Pauschalen")}`);
  if (assetCount) parts.push(`${assetCount} ${pluralize(assetCount, "Anlagegut", "Anlagegüter")}`);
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
