import { execute, insert, select } from "./client";
import { recomputeExpenseStatus, expenseOpenCent } from "./expense-payments";
import { kleinunternehmerAtSql } from "./kleinunternehmer";
import { MISSING_NAME } from "./doc-queries";
import type { ExpenseDiscount, ExpenseStatus, VendorSnapshot } from "./schema";
import { parseSnapshot } from "./snapshot-json";
import { discountInputVatCent, splitDiscount, type DiscountedItem, type DiscountShare } from "$lib/tax/expense-discount";
import { startOfDayUnix } from "$lib/utils/date";

type DiscountRow = {
  id: number;
  expense_id: number;
  discounted_at: number;
  amount_cent: number;
  created_at: number;
};

function mapDiscount(r: DiscountRow): ExpenseDiscount {
  return {
    id: r.id,
    expenseId: r.expense_id,
    discountedAt: r.discounted_at,
    amountCent: r.amount_cent,
    createdAt: r.created_at,
  };
}

export async function getExpenseDiscount(expenseId: number): Promise<ExpenseDiscount | null> {
  const [row] = await select<DiscountRow>("SELECT * FROM expense_discounts WHERE expense_id = ?", [expenseId]);
  return row ? mapDiscount(row) : null;
}

type DiscountFacts = {
  status: ExpenseStatus;
  total: number;
  reverse_charge_type: string;
  paid_cent: number;
  has_discount: number;
  is_kleinunternehmer: number | null;
};

/** Why the rest of an expense cannot be booked as a discount, or null when it can. */
export function expenseDiscountRejection(facts: DiscountFacts): string | null {
  if (facts.has_discount === 1) return "Die Ausgabe hat bereits einen Skonto.";
  if (facts.reverse_charge_type !== "none") {
    return "Skonto auf Ausgaben mit Reverse Charge (§ 13b UStG, innergemeinschaftlicher Erwerb) bucht Zettel nicht aus.";
  }
  if (facts.total <= 0) return "Skonto gibt es nur auf Ausgaben mit positivem Betrag, nicht auf Gutschriften.";
  if (facts.status === "paid") return "Die Ausgabe ist bereits vollständig bezahlt.";
  if (facts.status !== "partial") {
    return "Skonto lässt sich nur für eine teilbezahlte Ausgabe ausbuchen. Erfasse zuerst die Zahlung.";
  }
  return null;
}

async function loadDiscountFacts(expenseId: number): Promise<DiscountFacts | null> {
  const [row] = await select<DiscountFacts>(
    `SELECT e.status, e.total, e.reverse_charge_type,
            (SELECT COALESCE(SUM(p.amount_cent), 0) FROM expense_payments p WHERE p.expense_id = e.id) AS paid_cent,
            EXISTS (SELECT 1 FROM expense_discounts d WHERE d.expense_id = e.id) AS has_discount,
            ${kleinunternehmerAtSql("e.issue_date")} AS is_kleinunternehmer
     FROM expenses e WHERE e.id = ?`,
    [expenseId],
  );
  return row ?? null;
}

type DiscountItemRow = { expense_id: number; line_total: number; vat_rate: number; euer_kz: string | null };

/** The positions of the expenses with the Kennzahl of their category, by expense. */
async function loadDiscountedItems(expenseIds: number[]): Promise<Map<number, DiscountedItem[]>> {
  const byExpense = new Map<number, DiscountedItem[]>();
  if (expenseIds.length === 0) return byExpense;
  const rows = await select<DiscountItemRow>(
    `SELECT ii.expense_id, ii.line_total, ii.vat_rate, c.euer_kz
     FROM expense_items ii LEFT JOIN expense_categories c ON c.id = ii.category_id
     WHERE ii.expense_id IN (${expenseIds.map(() => "?").join(", ")})
     ORDER BY ii.expense_id, ii.position`,
    expenseIds,
  );
  for (const r of rows) {
    const item = { lineTotal: r.line_total, vatRate: r.vat_rate, euerKz: r.euer_kz };
    byExpense.set(r.expense_id, [...(byExpense.get(r.expense_id) ?? []), item]);
  }
  return byExpense;
}

export type DiscountPreview = {
  /** The open amount the discount would close. */
  amountCent: number;
  /** The Vorsteuer it takes back. */
  inputVatCent: number;
  /** Why it cannot be booked; null when it can. */
  rejection: string | null;
  /** Assets bought with the expense keep their acquisition cost; the user lowers it by hand. */
  assetIds: number[];
};

/** What booking the rest of the expense as a discount would do, without booking it. */
export async function previewExpenseDiscount(expenseId: number): Promise<DiscountPreview> {
  const facts = await loadDiscountFacts(expenseId);
  if (!facts) throw new Error(`Ausgabe ${expenseId} nicht gefunden.`);
  const amountCent = expenseOpenCent(facts.total, facts.paid_cent);
  const [items, assets] = await Promise.all([
    loadDiscountedItems([expenseId]),
    select<{ id: number }>("SELECT id FROM assets WHERE expense_id = ? ORDER BY id", [expenseId]),
  ]);
  return {
    amountCent,
    inputVatCent: discountInputVatCent(splitDiscount(items.get(expenseId) ?? [], amountCent, facts.is_kleinunternehmer === 1)),
    rejection: expenseDiscountRejection(facts),
    assetIds: assets.map((a) => a.id),
  };
}

/** Why the discount cannot fall on `discountedAt` for an expense dated `issueDate`, or null when it can. */
export function discountDateRejection(discountedAt: number, issueDate: number): string | null {
  return discountedAt < startOfDayUnix(new Date(issueDate * 1000))
    ? "Das Skontodatum liegt vor dem Rechnungsdatum der Ausgabe."
    : null;
}

/**
 * Books what is still open on a partly paid expense as a discount on `discountedAt` (local midnight),
 * which settles the expense; the discount goes again if that fails.
 */
export async function addExpenseDiscount(expenseId: number, discountedAt: number): Promise<number> {
  if (!Number.isInteger(discountedAt)) throw new Error("Bitte ein gültiges Datum für den Skonto wählen.");
  const preview = await previewExpenseDiscount(expenseId);
  if (preview.rejection) throw new Error(preview.rejection);
  const [{ issue_date }] = await select<{ issue_date: number }>("SELECT issue_date FROM expenses WHERE id = ?", [expenseId]);
  const dateRejection = discountDateRejection(discountedAt, issue_date);
  if (dateRejection) throw new Error(dateRejection);
  const id = await insert("INSERT INTO expense_discounts (expense_id, discounted_at, amount_cent) VALUES (?, ?, ?)", [
    expenseId,
    discountedAt,
    preview.amountCent,
  ]);
  try {
    await recomputeExpenseStatus(expenseId);
  } catch (error) {
    await execute("DELETE FROM expense_discounts WHERE id = ?", [id]);
    throw error;
  }
  return id;
}

/** Removes the discount; the expense is partly paid again. */
export async function deleteExpenseDiscount(expenseId: number): Promise<void> {
  await execute("DELETE FROM expense_discounts WHERE expense_id = ?", [expenseId]);
  await recomputeExpenseStatus(expenseId);
}

/** A discount booked in a span, split over the VAT rates of its expense. */
export type ReportDiscount = {
  discount: ExpenseDiscount;
  expenseInternalNumber: string;
  vendorName: string;
  shares: DiscountShare[];
};

/**
 * Discounts with `discounted_at` in [from, to] (inclusive) on expenses the reports count, without
 * reverse charge, whose discounts are refused. The split follows the Kleinunternehmer status at the
 * expense's date, as the deduction it corrects.
 */
export async function loadDiscountsBetween(from: number, to: number): Promise<ReportDiscount[]> {
  const rows = await select<
    DiscountRow & { internal_number: string; vendor_snapshot: string; is_kleinunternehmer: number | null }
  >(
    `SELECT d.*, e.internal_number, e.vendor_snapshot, ${kleinunternehmerAtSql("e.issue_date")} AS is_kleinunternehmer
     FROM expense_discounts d JOIN expenses e ON e.id = d.expense_id
     WHERE e.status IN ('open','partial','paid')
       AND e.is_reverse_charge = 0
       AND d.discounted_at >= ? AND d.discounted_at <= ?
     ORDER BY d.discounted_at, d.id`,
    [from, to],
  );
  const items = await loadDiscountedItems(rows.map((r) => r.expense_id));
  return rows.map((r) => ({
    discount: mapDiscount(r),
    expenseInternalNumber: r.internal_number,
    vendorName:
      parseSnapshot<VendorSnapshot>(r.vendor_snapshot, `Lieferantensnapshot ${r.internal_number}`).name ?? MISSING_NAME,
    shares: splitDiscount(items.get(r.expense_id) ?? [], r.amount_cent, r.is_kleinunternehmer === 1),
  }));
}

/** The Vorsteuer the discounts in [from, to] take back from Kennzahl 66. */
export async function loadDiscountInputVatBetween(from: number, to: number): Promise<number> {
  const discounts = await loadDiscountsBetween(from, to);
  return discounts.reduce((total, d) => total + discountInputVatCent(d.shares), 0);
}
