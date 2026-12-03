import { execute, insert, select } from "./client";
import { MISSING_NAME } from "./doc-queries";
import {
  computeTotals,
  createExpense,
  deleteExpense,
  getExpense,
  type ExpenseItemInput,
} from "./expenses";
import { addInterval, DUE_SOON_DAYS } from "./recurring";
import type { Expense, RecurringExpense, RecurringExpenseItem, RecurringInterval } from "./schema";
import type { ReverseChargeRate } from "$lib/tax/reverse-charge";
import { addDaysUnix, nowUnix, SECONDS_PER_DAY } from "$lib/utils/date";
import { assertQuantities, roundQuantity } from "$lib/utils/totals";

// ----- Row types -----

type RecurringExpenseRow = {
  id: number;
  name: string;
  vendor_id: number;
  interval: RecurringInterval;
  start_date: number;
  next_due_date: number;
  last_generated_at: number | null;
  payment_terms_days: number | null;
  reverse_charge_type: RecurringExpense["reverseChargeType"];
  supply_kind: RecurringExpense["supplyKind"];
  notes: string | null;
  pdf_path: string | null;
  active: number;
  created_at: number;
  updated_at: number;
};

type RecurringExpenseItemRow = {
  id: number;
  recurring_id: number;
  position: number;
  description: string;
  category: string | null;
  category_id: number | null;
  datev_account: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  vat_rate: number;
  reverse_charge_rate: ReverseChargeRate;
};

function mapRecurringExpense(r: RecurringExpenseRow): RecurringExpense {
  return {
    id: r.id,
    name: r.name,
    vendorId: r.vendor_id,
    interval: r.interval,
    startDate: r.start_date,
    nextDueDate: r.next_due_date,
    lastGeneratedAt: r.last_generated_at,
    paymentTermsDays: r.payment_terms_days,
    reverseChargeType: r.reverse_charge_type,
    supplyKind: r.supply_kind,
    notes: r.notes,
    pdfPath: r.pdf_path,
    active: r.active === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapItem(r: RecurringExpenseItemRow): RecurringExpenseItem {
  return {
    id: r.id,
    recurringId: r.recurring_id,
    position: r.position,
    description: r.description,
    category: r.category,
    categoryId: r.category_id,
    datevAccount: r.datev_account,
    quantity: r.quantity,
    unit: r.unit,
    unitPrice: r.unit_price,
    vatRate: r.vat_rate,
    reverseChargeRate: r.reverse_charge_rate,
  };
}

type StoredItem = Omit<RecurringExpenseItem, "id" | "recurringId" | "position">;

function toItemInput(it: StoredItem): ExpenseItemInput {
  return {
    description: it.description,
    category: it.category,
    categoryId: it.categoryId,
    datevAccount: it.datevAccount,
    quantity: it.quantity,
    unit: it.unit,
    unitPrice: it.unitPrice,
    vatRate: it.vatRate,
    reverseChargeRate: it.reverseChargeRate,
  };
}

// ----- Input shape -----

export type RecurringExpenseFormInput = {
  name: string;
  vendorId: number;
  interval: RecurringInterval;
  startDate: number;
  /** Days from the issue date to the due date of a generated expense; null leaves it without one. */
  paymentTermsDays: number | null;
  reverseChargeType: RecurringExpense["reverseChargeType"];
  supplyKind: RecurringExpense["supplyKind"];
  notes: string | null;
  /** The Dauerrechnung or contract that serves as the Beleg of every generated expense. */
  pdfPath: string | null;
  active: boolean;
  items: ExpenseItemInput[];
};

// ----- List / get -----

/** `totalCent` is the gross amount of one generated expense. */
export type RecurringExpenseListRow = RecurringExpense & { vendorName: string; totalCent: number };

async function selectRecurringExpenseRows(
  whereClause: string,
  ordering: string,
  binds: unknown[] = [],
): Promise<RecurringExpenseListRow[]> {
  const [rows, itemRows] = await Promise.all([
    select<RecurringExpenseRow & { vendor_name: string | null }>(
      `SELECT r.*, v.name AS vendor_name
       FROM recurring_expenses r
       LEFT JOIN vendors v ON v.id = r.vendor_id
       ${whereClause}
       ORDER BY ${ordering}`,
      binds,
    ),
    select<RecurringExpenseItemRow>(
      `SELECT * FROM recurring_expense_items
       WHERE recurring_id IN (SELECT r.id FROM recurring_expenses r ${whereClause})`,
      binds,
    ),
  ]);
  const items = itemRows.map(mapItem);
  return rows.map((r) => {
    const recurring = mapRecurringExpense(r);
    const ownItems = items.filter((item) => item.recurringId === r.id);
    return {
      ...recurring,
      vendorName: r.vendor_name ?? MISSING_NAME,
      totalCent: computeTotals(ownItems, { isReverseCharge: recurring.reverseChargeType !== "none" }).total,
    };
  });
}

export function listRecurringExpenses(): Promise<RecurringExpenseListRow[]> {
  return selectRecurringExpenseRows("", "r.active DESC, r.next_due_date ASC, r.id ASC");
}

/** Active templates due within the next days, for the todo list. */
export function dueRecurringExpenses(): Promise<RecurringExpenseListRow[]> {
  const threshold = addDaysUnix(nowUnix(), DUE_SOON_DAYS);
  return selectRecurringExpenseRows(
    "WHERE r.active = 1 AND r.next_due_date <= ?",
    "r.next_due_date ASC, r.id ASC",
    [threshold],
  );
}

export async function getRecurringExpense(
  id: number,
): Promise<{ recurring: RecurringExpense; items: RecurringExpenseItem[] } | null> {
  const rows = await select<RecurringExpenseRow>("SELECT * FROM recurring_expenses WHERE id = ?", [id]);
  if (!rows.length) return null;
  const itemRows = await select<RecurringExpenseItemRow>(
    "SELECT * FROM recurring_expense_items WHERE recurring_id = ? ORDER BY position ASC",
    [id],
  );
  return { recurring: mapRecurringExpense(rows[0]), items: itemRows.map(mapItem) };
}

// ----- Mutations -----

async function writeItems(recurringId: number, items: ExpenseItemInput[]): Promise<void> {
  // Before the DELETE: a missing quantity must not leave the template without its old items.
  const quantities = items.map((it) => roundQuantity(it.quantity));
  await execute("DELETE FROM recurring_expense_items WHERE recurring_id = ?", [recurringId]);
  for (const [index, it] of items.entries()) {
    await execute(
      `INSERT INTO recurring_expense_items
        (recurring_id, position, description, category, category_id, datev_account,
         quantity, unit, unit_price, vat_rate, reverse_charge_rate)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        recurringId,
        index + 1,
        it.description,
        it.category,
        it.categoryId ?? null,
        it.datevAccount,
        quantities[index],
        it.unit,
        it.unitPrice,
        it.vatRate,
        it.reverseChargeRate,
      ],
    );
  }
}

export async function createRecurringExpense(input: RecurringExpenseFormInput): Promise<number> {
  assertQuantities(input.items);
  const id = await insert(
    `INSERT INTO recurring_expenses
      (name, vendor_id, interval, start_date, next_due_date, payment_terms_days,
       reverse_charge_type, supply_kind, notes, pdf_path, active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      input.name,
      input.vendorId,
      input.interval,
      input.startDate,
      input.startDate,
      input.paymentTermsDays,
      input.reverseChargeType,
      input.supplyKind,
      input.notes,
      input.pdfPath,
      input.active ? 1 : 0,
    ],
  );
  await writeItems(id, input.items);
  return id;
}

/**
 * The start date is the first due date until an expense was generated; afterwards it only
 * anchors the day of the month, and the next due date stays where the generations left it.
 */
export async function updateRecurringExpense(id: number, input: RecurringExpenseFormInput): Promise<void> {
  assertQuantities(input.items);
  await execute(
    `UPDATE recurring_expenses SET
      name = ?, vendor_id = ?, interval = ?, start_date = ?,
      next_due_date = CASE WHEN last_generated_at IS NULL THEN ? ELSE next_due_date END,
      payment_terms_days = ?, reverse_charge_type = ?, supply_kind = ?,
      notes = ?, pdf_path = ?, active = ?, updated_at = unixepoch()
     WHERE id = ?`,
    [
      input.name,
      input.vendorId,
      input.interval,
      input.startDate,
      input.startDate,
      input.paymentTermsDays,
      input.reverseChargeType,
      input.supplyKind,
      input.notes,
      input.pdfPath,
      input.active ? 1 : 0,
      id,
    ],
  );
  await writeItems(id, input.items);
}

export async function deleteRecurringExpense(id: number): Promise<void> {
  await execute("DELETE FROM recurring_expense_items WHERE recurring_id = ?", [id]);
  await execute("DELETE FROM recurring_expenses WHERE id = ?", [id]);
}

export async function setRecurringExpenseActive(id: number, active: boolean): Promise<void> {
  await execute("UPDATE recurring_expenses SET active = ?, updated_at = unixepoch() WHERE id = ?", [
    active ? 1 : 0,
    id,
  ]);
}

// ----- Generation -----

/**
 * What a payment booked on `bookedOn` means for a template's schedule:
 * - `due`: it pays the open period (booked on or after the due date, or at most DUE_SOON_DAYS
 *   before it), so the generation claims that period and advances the schedule;
 * - `generated`: it lies before that and the template has generated already, so its period has an
 *   expense, which the booking belongs to;
 * - `before-schedule`: it predates a template that never generated (catching up on past months),
 *   so the expense is made without touching the schedule.
 */
export type BookingCoverage = "due" | "generated" | "before-schedule";

export function bookingCoverage(
  template: Pick<RecurringExpense, "nextDueDate" | "lastGeneratedAt">,
  bookedOn: number,
): BookingCoverage {
  if (bookedOn >= addDaysUnix(template.nextDueDate, -DUE_SOON_DAYS)) return "due";
  return template.lastGeneratedAt === null ? "before-schedule" : "generated";
}

/** A generated expense and how to take it back while nothing else refers to it. */
export type GeneratedExpense = { expenseId: number; revert: () => Promise<void> };

/**
 * Creates the expense of the template's current due date and advances the due date by one interval.
 *
 * The due period is claimed first by a conditional UPDATE that only succeeds while the template
 * still holds the values read here, so a double click creates one expense, not two. If the expense
 * cannot be created, the claim is released again.
 */
export async function generateExpenseFromRecurring(id: number): Promise<number> {
  return (await generateExpense(id, null)).expenseId;
}

/**
 * Creates the expense of a payment already made, dated on the day it was booked (the bank
 * reconciliation); `bookingCoverage` decides whether it claims the open period. A booking in a
 * period that has its expense already is refused, so the same period is never booked twice.
 */
export function generateExpenseDatedAt(id: number, issueDate: number): Promise<GeneratedExpense> {
  return generateExpense(id, issueDate);
}

async function generateExpense(id: number, issueDateOverride: number | null): Promise<GeneratedExpense> {
  const tmpl = await getRecurringExpense(id);
  if (!tmpl) throw new Error(`Wiederkehrende Ausgabe ${id} nicht gefunden.`);
  const { recurring, items } = tmpl;
  if (!recurring.active) throw new Error("Die Vorlage ist pausiert. Setze sie erst wieder fort.");

  const issueDate = issueDateOverride ?? recurring.nextDueDate;
  const coverage = issueDateOverride === null ? "due" : bookingCoverage(recurring, issueDateOverride);
  if (coverage === "generated") {
    throw new Error("Für diesen Zeitraum gibt es schon eine Ausgabe aus der Vorlage. Ordne die Buchung ihr zu.");
  }
  const advances = coverage === "due";
  const startDay = new Date(recurring.startDate * 1000).getDate();
  const nextDue = advances ? addInterval(recurring.nextDueDate, recurring.interval, startDay) : recurring.nextDueDate;
  const now = nowUnix();
  const claimed = { lastGeneratedAt: now, nextDueDate: nextDue };
  if (advances && !(await moveSchedule(id, recurring, claimed))) {
    throw new Error("Für diesen Zeitraum wurde bereits eine Ausgabe erzeugt.");
  }

  let expenseId: number;
  try {
    expenseId = await createExpense({
      number: null,
      vendorId: recurring.vendorId,
      issueDate,
      dueDate: recurring.paymentTermsDays === null ? null : addDaysUnix(issueDate, recurring.paymentTermsDays),
      notes: recurring.notes,
      reverseChargeType: recurring.reverseChargeType,
      supplyKind: recurring.supplyKind,
      pdfPath: recurring.pdfPath,
      items: items.map(toItemInput),
    });
  } catch (error) {
    if (advances) await moveSchedule(id, claimed, recurring);
    throw error;
  }
  return {
    expenseId,
    revert: async () => {
      await deleteExpense(expenseId);
      if (advances) await moveSchedule(id, claimed, recurring);
    },
  };
}

type Schedule = { nextDueDate: number; lastGeneratedAt: number | null };

/** Moves the schedule from `from` to `to`, only while the template still holds `from`. */
async function moveSchedule(id: number, from: Schedule, to: Schedule): Promise<boolean> {
  const { rowsAffected } = await execute(
    `UPDATE recurring_expenses SET
      last_generated_at = ?, next_due_date = ?, updated_at = unixepoch()
     WHERE id = ? AND next_due_date = ? AND last_generated_at IS ?`,
    [to.lastGeneratedAt, to.nextDueDate, id, from.nextDueDate, from.lastGeneratedAt],
  );
  return rowsAffected === 1;
}

// ----- Prefill from an expense -----

/** Days between issue and due date, or null for an expense without a due date. */
function paymentTermDays(expense: Pick<Expense, "issueDate" | "dueDate">): number | null {
  if (expense.dueDate === null) return null;
  return Math.max(0, Math.round((expense.dueDate - expense.issueDate) / SECONDS_PER_DAY));
}

/**
 * A monthly template that starts one interval after the expense, since the expense itself
 * covers its period. Name, interval and start date are only suggestions for the editor.
 */
export async function recurringExpenseInputFromExpense(expenseId: number): Promise<RecurringExpenseFormInput | null> {
  const stored = await getExpense(expenseId);
  if (!stored) return null;
  const { expense, items } = stored;
  const [vendor] = await select<{ name: string }>("SELECT name FROM vendors WHERE id = ?", [expense.vendorId]);
  return {
    name: vendor?.name ?? "",
    vendorId: expense.vendorId,
    interval: "monthly",
    startDate: addInterval(expense.issueDate, "monthly"),
    paymentTermsDays: paymentTermDays(expense),
    reverseChargeType: expense.reverseChargeType,
    supplyKind: expense.supplyKind,
    notes: expense.notes,
    pdfPath: expense.pdfPath,
    active: true,
    items: items.map(toItemInput),
  };
}
