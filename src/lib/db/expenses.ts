import { execute, insert, select } from "./client";
import { buildDocumentFilter, listYears, MISSING_NAME, writeLineItems } from "./doc-queries";
import { payExpenseInFull } from "./expense-payments";
import { kleinunternehmerAtSql } from "./kleinunternehmer";
import { drawNextNumber } from "./numbering";
import type {
  Expense,
  ExpenseItem,
  ExpenseStatus,
  VendorSnapshot,
} from "./schema";
import { parseSnapshot } from "./snapshot-json";
import { buildVendorSnapshot } from "./snapshots";
import type { ReverseChargeRate } from "$lib/tax/reverse-charge";
import { nowUnix } from "$lib/utils/date";
import { assertQuantities, computeTotals as computeTotalsPure, type Totals } from "$lib/utils/totals";

type ExpenseRow = {
  id: number;
  number: string | null;
  internal_number: string;
  vendor_id: number;
  vendor_snapshot: string;
  issue_date: number;
  due_date: number | null;
  paid_date: number | null;
  status: ExpenseStatus;
  subtotal: number;
  vat_amount: number;
  total: number;
  currency: string;
  is_reverse_charge: number;
  reverse_charge_type: string;
  zugferd_extracted: number;
  pdf_path: string | null;
  notes: string | null;
  created_at: number;
  updated_at: number;
  last_validation_status: string | null;
  last_validated_at: number | null;
  last_validation_findings_count: number | null;
  supply_kind: string;
};

type ExpenseItemRow = {
  id: number;
  expense_id: number;
  position: number;
  description: string;
  category: string | null;
  category_id: number | null;
  datev_account: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  reverse_charge_rate: ReverseChargeRate;
};

function mapExpense(r: ExpenseRow): Expense {
  return {
    id: r.id,
    number: r.number,
    internalNumber: r.internal_number,
    vendorId: r.vendor_id,
    vendorSnapshot: r.vendor_snapshot,
    issueDate: r.issue_date,
    dueDate: r.due_date,
    paidDate: r.paid_date,
    status: r.status,
    subtotal: r.subtotal,
    vatAmount: r.vat_amount,
    total: r.total,
    currency: r.currency,
    isReverseCharge: r.is_reverse_charge === 1,
    reverseChargeType: r.reverse_charge_type as Expense["reverseChargeType"],
    zugferdExtracted: r.zugferd_extracted === 1,
    pdfPath: r.pdf_path,
    notes: r.notes,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastValidationStatus: r.last_validation_status as Expense["lastValidationStatus"],
    lastValidatedAt: r.last_validated_at,
    lastValidationFindingsCount: r.last_validation_findings_count,
    supplyKind: r.supply_kind as Expense["supplyKind"],
  };
}

function mapItem(r: ExpenseItemRow): ExpenseItem {
  return {
    id: r.id,
    expenseId: r.expense_id,
    position: r.position,
    description: r.description,
    category: r.category,
    categoryId: r.category_id,
    datevAccount: r.datev_account,
    quantity: r.quantity,
    unit: r.unit,
    unitPrice: r.unit_price,
    vatRate: r.vat_rate,
    lineTotal: r.line_total,
    reverseChargeRate: r.reverse_charge_rate,
  };
}

/** Partly or fully paid expenses carry payments and are no longer edited in place. */
export function hasPayments(status: ExpenseStatus): boolean {
  return status === "partial" || status === "paid";
}

export type ExpenseItemInput = {
  description: string;
  category: string | null;
  categoryId?: number | null;
  datevAccount: string | null;
  quantity: number;
  unit: string;
  unitPrice: number; // cents
  vatRate: number; // percent
  /** Rate the recipient owes on a reverse-charge position. Ignored without reverse charge. */
  reverseChargeRate: ReverseChargeRate;
};

export type ExpenseFormInput = {
  number: string | null; // vendor's invoice number
  vendorId: number;
  issueDate: number;
  dueDate: number | null;
  notes: string | null;
  reverseChargeType: Expense["reverseChargeType"];
  /** Only an expense with reverse charge from the EU tells goods (ig. Erwerb) from services. */
  supplyKind: Expense["supplyKind"];
  pdfPath: string | null;
  items: ExpenseItemInput[];
};

/** Goods only count as an innergemeinschaftlicher Erwerb; every other expense stores services. */
function storedSupplyKind(input: Pick<ExpenseFormInput, "reverseChargeType" | "supplyKind">): Expense["supplyKind"] {
  return input.reverseChargeType === "intra_eu" ? input.supplyKind : "services";
}

export function computeTotals(
  items: ExpenseItemInput[],
  opts: { isReverseCharge: boolean },
): Totals {
  return computeTotalsPure(items, {
    isKleinunternehmer: false,
    isReverseCharge: opts.isReverseCharge,
  });
}

export type ExpenseFilter = {
  status?: ExpenseStatus | "all";
  year?: number | "all";
  vendorId?: number | "all";
  /** Category as the list shows it; an expense matches when any of its items carries it. */
  category?: string | "all";
  search?: string;
};

export type ExpenseListRow = Expense & {
  vendorName: string;
  /** Sum of the payments, signed like `total`. */
  paidCent: number;
  /** Category of the largest line item (by amount); null while no item has one. */
  mainCategory: string | null;
  /** How many further distinct categories the other line items carry. */
  extraCategoryCount: number;
};

// An item's category is the curated one when linked, otherwise its free text.
const ITEM_CATEGORY_SQL = `COALESCE(c.name, NULLIF(i.category, ''))`;
const ITEM_CATEGORY_FROM = `expense_items i LEFT JOIN expense_categories c ON c.id = i.category_id
       WHERE i.expense_id = e.id AND ${ITEM_CATEGORY_SQL} IS NOT NULL`;

const CATEGORY_COLUMNS_SQL = `(SELECT ${ITEM_CATEGORY_SQL} FROM ${ITEM_CATEGORY_FROM}
             ORDER BY ABS(i.line_total) DESC, i.position ASC LIMIT 1) AS main_category,
            (SELECT COUNT(DISTINCT ${ITEM_CATEGORY_SQL}) FROM ${ITEM_CATEGORY_FROM}) AS category_count`;

function buildExpenseFilter(filter: ExpenseFilter) {
  const { vendorId, category, ...rest } = filter;
  const base = buildDocumentFilter("e", "vendor_id", ["e.internal_number", "e.number", "v.name"], {
    ...rest,
    partyId: vendorId,
  });
  if (!category || category === "all") return base;
  const hasCategory = `EXISTS (SELECT 1 FROM ${ITEM_CATEGORY_FROM} AND ${ITEM_CATEGORY_SQL} = ?)`;
  return {
    where: base.where ? `${base.where} AND ${hasCategory}` : `WHERE ${hasCategory}`,
    binds: [...base.binds, category],
  };
}

/** `categories: false` skips the category subselects for callers that only need the expenses themselves. */
export async function listExpenses(
  filter: ExpenseFilter = {},
  { categories = true }: { categories?: boolean } = {},
): Promise<ExpenseListRow[]> {
  const { where, binds } = buildExpenseFilter(filter);
  const rows = await select<
    ExpenseRow & { vendor_name: string | null; main_category: string | null; category_count: number; paid_cent: number }
  >(
    `SELECT e.*, v.name AS vendor_name,
            (SELECT COALESCE(SUM(p.amount_cent), 0) FROM expense_payments p WHERE p.expense_id = e.id) AS paid_cent,
            ${categories ? CATEGORY_COLUMNS_SQL : "NULL AS main_category, 0 AS category_count"}
     FROM expenses e
     LEFT JOIN vendors v ON v.id = e.vendor_id
     ${where}
     ORDER BY e.issue_date DESC, e.id DESC`,
    binds,
  );
  return rows.map((r) => ({
    ...mapExpense(r),
    vendorName: r.vendor_name ?? MISSING_NAME,
    paidCent: r.paid_cent,
    mainCategory: r.main_category,
    extraCategoryCount: Math.max(r.category_count - 1, 0),
  }));
}

export async function getExpense(
  id: number,
): Promise<{ expense: Expense; items: ExpenseItem[] } | null> {
  const rows = await select<ExpenseRow>("SELECT * FROM expenses WHERE id = ?", [id]);
  if (!rows.length) return null;
  const itemRows = await select<ExpenseItemRow>(
    "SELECT * FROM expense_items WHERE expense_id = ? ORDER BY position ASC",
    [id],
  );
  return { expense: mapExpense(rows[0]), items: itemRows.map(mapItem) };
}

export const getExpenseYears = () => listYears("expenses");

/** The categories the expense list can show, for its filter: curated names and the free text of unlinked items. */
export async function listExpenseListCategories(): Promise<string[]> {
  const rows = await select<{ category: string }>(
    `SELECT DISTINCT ${ITEM_CATEGORY_SQL} AS category
     FROM expense_items i LEFT JOIN expense_categories c ON c.id = i.category_id
     WHERE ${ITEM_CATEGORY_SQL} IS NOT NULL
     ORDER BY category COLLATE NOCASE ASC`,
  );
  return rows.map((r) => r.category);
}

/** Free-text categories typed in so far; a curated category's name is offered by its own picker, under its current name. */
export async function listCategories(): Promise<string[]> {
  const rows = await select<{ category: string }>(
    "SELECT DISTINCT category FROM expense_items WHERE category_id IS NULL AND category IS NOT NULL AND category != '' ORDER BY category COLLATE NOCASE ASC",
  );
  return rows.map((r) => r.category);
}

function writeItems(expenseId: number, items: ExpenseItemInput[]): Promise<void> {
  return writeLineItems("expense_items", "expense_id", expenseId, items, (item) => ({
    category: item.category,
    category_id: item.categoryId ?? null,
    datev_account: item.datevAccount,
    reverse_charge_rate: item.reverseChargeRate,
  }));
}

export type CreateExpenseOptions = {
  zugferdExtracted?: boolean;
};

export async function createExpense(
  input: ExpenseFormInput,
  opts: CreateExpenseOptions = {},
): Promise<number> {
  assertQuantities(input.items);
  const snapshot = await buildVendorSnapshot(input.vendorId);
  const isReverseCharge = input.reverseChargeType !== "none";
  const totals = computeTotals(input.items, { isReverseCharge });
  const internalNumber = await drawNextNumber("expense", input.issueDate);

  const id = await insert(
    `INSERT INTO expenses
      (number, internal_number, vendor_id, vendor_snapshot, issue_date, due_date,
       status, subtotal, vat_amount, total, currency,
       is_reverse_charge, reverse_charge_type, supply_kind, zugferd_extracted, pdf_path, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EUR', ?, ?, ?, ?, ?, ?)`,
    [
      input.number,
      internalNumber,
      input.vendorId,
      JSON.stringify(snapshot),
      input.issueDate,
      input.dueDate,
      "open",
      totals.subtotal,
      totals.vatAmount,
      totals.total,
      isReverseCharge ? 1 : 0,
      input.reverseChargeType,
      storedSupplyKind(input),
      opts.zugferdExtracted ? 1 : 0,
      input.pdfPath,
      input.notes,
    ],
  );
  await writeItems(id, input.items);
  return id;
}

export async function updateExpense(id: number, input: ExpenseFormInput): Promise<void> {
  assertQuantities(input.items);
  const existing = await getExpense(id);
  if (!existing) throw new Error(`Ausgabe ${id} nicht gefunden.`);
  if (hasPayments(existing.expense.status) || existing.expense.status === "cancelled") {
    throw new Error("Bezahlte oder stornierte Ausgaben sind unveränderlich. Entferne erst die Zahlungen.");
  }
  const isReverseCharge = input.reverseChargeType !== "none";
  const totals = computeTotals(input.items, { isReverseCharge });

  let snapshotJson = existing.expense.vendorSnapshot;
  if (input.vendorId !== existing.expense.vendorId) {
    snapshotJson = JSON.stringify(await buildVendorSnapshot(input.vendorId));
  }

  await execute(
    `UPDATE expenses SET
      number = ?, vendor_id = ?, vendor_snapshot = ?,
      issue_date = ?, due_date = ?,
      subtotal = ?, vat_amount = ?, total = ?,
      is_reverse_charge = ?, reverse_charge_type = ?, supply_kind = ?,
      pdf_path = ?, notes = ?, updated_at = unixepoch()
     WHERE id = ?`,
    [
      input.number,
      input.vendorId,
      snapshotJson,
      input.issueDate,
      input.dueDate,
      totals.subtotal,
      totals.vatAmount,
      totals.total,
      isReverseCharge ? 1 : 0,
      input.reverseChargeType,
      storedSupplyKind(input),
      input.pdfPath,
      input.notes,
      id,
    ],
  );
  await writeItems(id, input.items);
}

export async function deleteExpense(id: number): Promise<void> {
  const existing = await getExpense(id);
  if (!existing) return;
  if (hasPayments(existing.expense.status)) {
    throw new Error("Bezahlte Ausgaben können nicht gelöscht werden. Entferne erst die Zahlungen.");
  }
  // expense_items has no FK cascade to expenses.
  await execute("DELETE FROM expense_items WHERE expense_id = ?", [id]);
  await execute("DELETE FROM expenses WHERE id = ?", [id]);
}

/** Records one payment of what is still open, on `paidDate` (today by default). */
export async function markExpensePaid(id: number, paidDate?: number): Promise<void> {
  await payExpenseInFull(id, paidDate ?? nowUnix());
}

export async function recordExpenseValidation(
  id: number,
  status: NonNullable<Expense["lastValidationStatus"]>,
  findingsCount: number | null,
): Promise<void> {
  await execute(
    "UPDATE expenses SET last_validation_status = ?, last_validated_at = unixepoch(), last_validation_findings_count = ? WHERE id = ?",
    [status, findingsCount, id],
  );
}

/** Only an expense without payments can be cancelled; a paid one keeps its payments in the EÜR. */
export async function cancelExpense(id: number): Promise<void> {
  const existing = await getExpense(id);
  if (!existing) throw new Error(`Ausgabe ${id} nicht gefunden.`);
  if (hasPayments(existing.expense.status)) {
    throw new Error("Bezahlte Ausgaben lassen sich nicht stornieren. Entferne erst die Zahlungen.");
  }
  await execute("UPDATE expenses SET status = 'cancelled', updated_at = unixepoch() WHERE id = ?", [id]);
}

// --- Export helpers ---

export type ExpenseForExport = {
  expense: Expense;
  items: ExpenseItem[];
  vendorName: string;
  vendorVatId: string | null;
  /** Status at the expense's date; a Kleinunternehmer could not deduct its input VAT. */
  isKleinunternehmer: boolean;
};

async function loadItemsByExpense(expenseIds: number[]): Promise<Map<number, ExpenseItem[]>> {
  const placeholders = expenseIds.map(() => "?").join(",");
  const itemRows = await select<ExpenseItemRow>(
    `SELECT * FROM expense_items WHERE expense_id IN (${placeholders}) ORDER BY expense_id, position`,
    expenseIds,
  );
  const itemsByExpense = new Map<number, ExpenseItem[]>();
  for (const row of itemRows) {
    const items = itemsByExpense.get(row.expense_id) ?? [];
    items.push(mapItem(row));
    itemsByExpense.set(row.expense_id, items);
  }
  return itemsByExpense;
}

export async function loadExpensesForExport(
  dateFromUnix: number,
  dateToUnix: number,
  opts: { includeCancelled?: boolean } = {},
): Promise<ExpenseForExport[]> {
  const statusFilter = opts.includeCancelled
    ? "status IN ('open','partial','paid','cancelled')"
    : "status IN ('open','partial','paid')";
  const rows = await select<ExpenseRow & { kleinunternehmer_at_issue: number }>(
    `SELECT *, ${kleinunternehmerAtSql("expenses.issue_date")} AS kleinunternehmer_at_issue FROM expenses
     WHERE ${statusFilter}
       AND issue_date >= ? AND issue_date <= ?
     ORDER BY issue_date ASC, id ASC`,
    [dateFromUnix, dateToUnix],
  );
  if (!rows.length) return [];

  const itemsByExpense = await loadItemsByExpense(rows.map((r) => r.id));
  return rows.map((r) => {
    const vendor = parseSnapshot<VendorSnapshot>(r.vendor_snapshot, `Lieferantensnapshot ${r.internal_number}`);
    return {
      expense: mapExpense(r),
      items: itemsByExpense.get(r.id) ?? [],
      vendorName: vendor.name ?? MISSING_NAME,
      vendorVatId: vendor.vatId ?? null,
      isKleinunternehmer: r.kleinunternehmer_at_issue === 1,
    };
  });
}
