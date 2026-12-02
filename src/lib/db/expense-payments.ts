import { execute, insert, select } from "./client";
import { PAYMENT_ROUNDING_TOLERANCE_CENT } from "./invoice-lifecycle";
import type { ExpensePayment, ExpenseStatus, PaymentMethod } from "./schema";

type ExpensePaymentRow = {
  id: number;
  expense_id: number;
  paid_at: number;
  amount_cent: number;
  payment_method: PaymentMethod;
  notes: string | null;
  bank_transaction_id: string | null;
  created_at: number;
};

function mapPayment(r: ExpensePaymentRow): ExpensePayment {
  return {
    id: r.id,
    expenseId: r.expense_id,
    paidAt: r.paid_at,
    amountCent: r.amount_cent,
    paymentMethod: r.payment_method,
    notes: r.notes,
    bankTransactionId: r.bank_transaction_id,
    createdAt: r.created_at,
  };
}

export async function listExpensePayments(expenseId: number): Promise<ExpensePayment[]> {
  const rows = await select<ExpensePaymentRow>(
    "SELECT * FROM expense_payments WHERE expense_id = ? ORDER BY paid_at ASC, id ASC",
    [expenseId],
  );
  return rows.map(mapPayment);
}

type SettledStatus = Extract<ExpenseStatus, "open" | "partial" | "paid">;

/**
 * Payments carry the sign of the total (a supplier's credit note is refunded), so both compare by
 * amount. An expense of 0,00 € is paid by its one payment of 0.
 */
export function expenseStatusForPaid(paidCent: number, totalCent: number, paymentCount: number): SettledStatus {
  if (paymentCount === 0) return "open";
  return Math.abs(paidCent) + PAYMENT_ROUNDING_TOLERANCE_CENT < Math.abs(totalCent) ? "partial" : "paid";
}

/** What is still to pay, as a positive amount; 0 once paid or overpaid. */
export function expenseOpenCent(totalCent: number, paidCent: number): number {
  return Math.max(0, Math.abs(totalCent) - Math.abs(paidCent));
}

/** Statuses whose expense takes payments: a draft may be paid before it is complete, as before. */
const PAYABLE_STATUSES: ExpenseStatus[] = ["draft", "open", "partial"];

type PaymentFacts = {
  status: ExpenseStatus;
  total: number;
  paid_cent: number;
  payment_count: number;
  has_discount: number;
};

async function loadPaymentFacts(expenseId: number): Promise<PaymentFacts | null> {
  const [row] = await select<PaymentFacts>(
    `SELECT e.status, e.total,
            (SELECT COALESCE(SUM(p.amount_cent), 0) FROM expense_payments p WHERE p.expense_id = e.id) AS paid_cent,
            (SELECT COUNT(*) FROM expense_payments p WHERE p.expense_id = e.id) AS payment_count,
            EXISTS (SELECT 1 FROM expense_discounts d WHERE d.expense_id = e.id) AS has_discount
     FROM expenses e WHERE e.id = ?`,
    [expenseId],
  );
  return row ?? null;
}

export const DISCOUNT_BLOCKS_PAYMENTS =
  "Die Ausgabe ist mit Skonto abgeschlossen. Entferne erst den Skonto, dann lassen sich die Zahlungen ändern.";

/** Payments of a discounted expense stay as they are: the discount is the rest they left open. */
export async function assertNoExpenseDiscount(expenseIds: number[]): Promise<void> {
  if (expenseIds.length === 0) return;
  const [row] = await select<{ discounted: number }>(
    `SELECT COUNT(*) AS discounted FROM expense_discounts WHERE expense_id IN (${expenseIds.map(() => "?").join(", ")})`,
    expenseIds,
  );
  if (row.discounted > 0) throw new Error(DISCOUNT_BLOCKS_PAYMENTS);
}

/**
 * Re-derives status and paid_date from the payments and a discount: paid_date is the day of the
 * last payment once the expense is paid, or the day of the discount that closed it. Cancelled
 * expenses are left alone.
 */
export async function recomputeExpenseStatus(expenseId: number): Promise<void> {
  const [row] = await select<{
    status: ExpenseStatus;
    total: number;
    paid_cent: number;
    payment_count: number;
    last_paid_at: number | null;
    discount_cent: number | null;
    discounted_at: number | null;
  }>(
    `SELECT e.status, e.total, COALESCE(SUM(p.amount_cent), 0) AS paid_cent, COUNT(p.id) AS payment_count,
            MAX(p.paid_at) AS last_paid_at, d.amount_cent AS discount_cent, d.discounted_at
     FROM expenses e
     LEFT JOIN expense_payments p ON p.expense_id = e.id
     LEFT JOIN expense_discounts d ON d.expense_id = e.id
     WHERE e.id = ? GROUP BY e.id`,
    [expenseId],
  );
  if (!row || row.status === "cancelled") return;
  const settled = expenseStatusForPaid(row.paid_cent + (row.discount_cent ?? 0), row.total, row.payment_count);
  // An unpaid draft stays a draft; any payment makes it a real, open or paid expense.
  const status = settled === "open" && row.status === "draft" ? "draft" : settled;
  await execute("UPDATE expenses SET status = ?, paid_date = ?, updated_at = unixepoch() WHERE id = ?", [
    status,
    status === "paid" ? (row.discounted_at ?? row.last_paid_at) : null,
    expenseId,
  ]);
}

export type AddExpensePaymentInput = {
  expenseId: number;
  paidAt: number;
  /** The amount paid, positive (0 only for an expense of 0,00 €); it is stored with the sign of the expense total. */
  amountCent: number;
  paymentMethod?: PaymentMethod;
  notes?: string | null;
  /** `booking_key` of the bank booking this payment comes from; null for manual payments. */
  bankTransactionId?: string | null;
};

/** Why a payment of `amountCent` cannot be recorded, or null when it can. */
export function expensePaymentRejection(facts: PaymentFacts, amountCent: number): string | null {
  if (facts.has_discount === 1) return DISCOUNT_BLOCKS_PAYMENTS;
  if (!PAYABLE_STATUSES.includes(facts.status)) {
    return facts.status === "paid"
      ? "Die Ausgabe ist bereits vollständig bezahlt."
      : "Für stornierte Ausgaben lassen sich keine Zahlungen erfassen.";
  }
  if (facts.total === 0) {
    return amountCent === 0 && facts.payment_count === 0
      ? null
      : "Eine Ausgabe über 0,00 € wird mit „Als bezahlt markieren“ abgeschlossen.";
  }
  if (!Number.isInteger(amountCent) || amountCent <= 0) return "Zahlbetrag muss größer als 0 sein.";
  if (amountCent > expenseOpenCent(facts.total, facts.paid_cent) + PAYMENT_ROUNDING_TOLERANCE_CENT) {
    return "Der Zahlbetrag übersteigt den offenen Betrag der Ausgabe.";
  }
  return null;
}

/** Records a payment and re-derives the status; the payment goes again if that fails. */
export async function addExpensePayment(input: AddExpensePaymentInput): Promise<number> {
  const facts = await loadPaymentFacts(input.expenseId);
  if (!facts) throw new Error(`Ausgabe ${input.expenseId} nicht gefunden.`);
  const rejection = expensePaymentRejection(facts, input.amountCent);
  if (rejection) throw new Error(rejection);
  const signed = facts.total < 0 ? -input.amountCent : input.amountCent;
  const id = await insert(
    `INSERT INTO expense_payments (expense_id, paid_at, amount_cent, payment_method, notes, bank_transaction_id)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      input.expenseId,
      input.paidAt,
      signed,
      input.paymentMethod ?? "bank",
      input.notes ?? null,
      input.bankTransactionId ?? null,
    ],
  );
  try {
    await recomputeExpenseStatus(input.expenseId);
  } catch (error) {
    await execute("DELETE FROM expense_payments WHERE id = ?", [id]);
    throw error;
  }
  return id;
}

/** Pays what is still open in one payment, 0 for an expense of 0,00 €; a paid expense is left as it is. */
export async function payExpenseInFull(expenseId: number, paidAt: number): Promise<void> {
  const facts = await loadPaymentFacts(expenseId);
  if (!facts) throw new Error(`Ausgabe ${expenseId} nicht gefunden.`);
  if (facts.status === "paid") return;
  await addExpensePayment({ expenseId, paidAt, amountCent: expenseOpenCent(facts.total, facts.paid_cent) });
}

export async function deleteExpensePayment(id: number): Promise<void> {
  const [payment] = await select<{ expense_id: number }>("SELECT expense_id FROM expense_payments WHERE id = ?", [id]);
  if (!payment) return;
  await assertNoExpenseDiscount([payment.expense_id]);
  await execute("DELETE FROM expense_payments WHERE id = ?", [id]);
  await recomputeExpenseStatus(payment.expense_id);
}
