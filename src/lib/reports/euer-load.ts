import { periodForYear } from "$lib/dashboard/period";
import { select } from "$lib/db/client";
import { kleinunternehmerAtSql } from "$lib/db/kleinunternehmer";
import { loadReportAssets } from "$lib/db/assets";
import { loadFlatRatesBetween } from "$lib/db/flat-rates";
import { loadSettings } from "$lib/db/queries";
import { loadTransactionsPaidBetween } from "$lib/db/transactions";
import { euerYearOf } from "$lib/transactions/rules";
import {
  composeEuerReport,
  type EuerExpense,
  type EuerInvoice,
  type EuerPayment,
  type EuerReport,
  type EuerTransaction,
} from "./euer";

type InvoiceRow = {
  id: number;
  number: string;
  is_credit_note: number;
  is_kleinunternehmer: number;
  reverse_charge_type: EuerInvoice["reverseChargeType"];
  total: number;
  currency: string | null;
  eur_total_cent: number | null;
};

type GroupRow = { invoice_id: number; vat_rate: number; net: number };

type PaymentRow = { invoice_id: number; paid_at: number; amount_cent: number; eur_amount_cent: number | null };

type ExpenseRow = {
  id: number;
  internal_number: string;
  currency: string;
  is_reverse_charge: number;
  is_kleinunternehmer: number;
  total: number;
  vat_amount: number;
  line_total: number;
  vat_rate: number;
  euer_kz: string | null;
  has_asset: number;
};

const PAID_IN_YEAR_SQL = `SELECT invoice_id FROM invoice_payments WHERE paid_at >= ? AND paid_at <= ?`;

function groupBy<T>(rows: T[], keyOf: (row: T) => number): Map<number, T[]> {
  const groups = new Map<number, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

/** Invoices with a payment in [from, to], carrying all their payments up to `to`. */
async function loadInvoices(from: number, to: number): Promise<EuerInvoice[]> {
  const range = [from, to];
  const [invoices, groups, payments] = await Promise.all([
    select<InvoiceRow>(
      `SELECT id, number, is_credit_note, is_kleinunternehmer, reverse_charge_type, total, currency, eur_total_cent
       FROM invoices
       WHERE status IN ('sent','partial','paid') AND id IN (${PAID_IN_YEAR_SQL})`,
      range,
    ),
    select<GroupRow>(
      `SELECT invoice_id, vat_rate, SUM(line_total) AS net
       FROM invoice_items
       WHERE invoice_id IN (${PAID_IN_YEAR_SQL})
       GROUP BY invoice_id, vat_rate`,
      range,
    ),
    select<PaymentRow>(
      `SELECT invoice_id, paid_at, amount_cent, eur_amount_cent
       FROM invoice_payments
       WHERE paid_at <= ? AND invoice_id IN (${PAID_IN_YEAR_SQL})`,
      [to, from, to],
    ),
  ]);
  const groupsByInvoice = groupBy(groups, (g) => g.invoice_id);
  const paymentsByInvoice = groupBy(payments, (p) => p.invoice_id);

  return invoices.map((r) => ({
    number: r.number,
    isCreditNote: r.is_credit_note === 1,
    isKleinunternehmer: r.is_kleinunternehmer === 1,
    reverseChargeType: r.reverse_charge_type,
    total: r.total,
    currency: r.currency,
    eurTotalCent: r.eur_total_cent,
    groups: (groupsByInvoice.get(r.id) ?? []).map((g) => ({ rate: g.vat_rate, net: g.net })),
    payments: (paymentsByInvoice.get(r.id) ?? []).map(
      (p): EuerPayment => ({ paidAt: p.paid_at, amountCent: p.amount_cent, eurAmountCent: p.eur_amount_cent }),
    ),
  }));
}

const EXPENSE_PAID_IN_YEAR_SQL = `SELECT expense_id FROM expense_payments WHERE paid_at >= ? AND paid_at <= ?`;

/** Expenses with a payment in [from, to], with their payments up to `to` and the Kleinunternehmer status at their date. */
async function loadExpenses(from: number, to: number): Promise<EuerExpense[]> {
  const [rows, payments] = await Promise.all([loadExpenseItemRows(from, to), loadExpensePayments(from, to)]);
  const paymentsByExpense = groupBy(payments, (p) => p.expense_id);
  return [...groupBy(rows, (r) => r.id).values()].map((itemRows) => ({
    number: itemRows[0].internal_number,
    currency: itemRows[0].currency,
    isReverseCharge: itemRows[0].is_reverse_charge === 1,
    isKleinunternehmer: itemRows[0].is_kleinunternehmer === 1,
    total: itemRows[0].total,
    vatAmount: itemRows[0].vat_amount,
    items: itemRows.map((r) => ({ lineTotal: r.line_total, vatRate: r.vat_rate, euerKz: r.euer_kz })),
    hasAsset: itemRows[0].has_asset === 1,
    payments: (paymentsByExpense.get(itemRows[0].id) ?? []).map((p) => ({ paidAt: p.paid_at, amountCent: p.amount_cent })),
  }));
}

function loadExpensePayments(from: number, to: number) {
  return select<{ expense_id: number; paid_at: number; amount_cent: number }>(
    `SELECT expense_id, paid_at, amount_cent FROM expense_payments
     WHERE paid_at <= ? AND expense_id IN (${EXPENSE_PAID_IN_YEAR_SQL})`,
    [to, from, to],
  );
}

function loadExpenseItemRows(from: number, to: number) {
  return select<ExpenseRow>(
    `SELECT e.id, e.internal_number, e.currency, e.is_reverse_charge, e.total, e.vat_amount,
            ${kleinunternehmerAtSql("e.issue_date")} AS is_kleinunternehmer, ii.line_total, ii.vat_rate, c.euer_kz,
            EXISTS (SELECT 1 FROM assets a WHERE a.expense_id = e.id) AS has_asset
     FROM expenses e
     JOIN expense_items ii ON ii.expense_id = e.id
     LEFT JOIN expense_categories c ON c.id = ii.category_id
     WHERE e.status IN ('partial','paid') AND e.id IN (${EXPENSE_PAID_IN_YEAR_SQL})
     ORDER BY e.id, ii.position`,
    [from, to],
  );
}

/** The first days of January in which a VAT payment for the previous year may still belong to it (§ 11 EStG). */
const TEN_DAY_WINDOW_DAYS = 10;

/**
 * Vorgänge of the year's EÜR: paid in the year, or in the next January's first ten days for this
 * year. A report up to a day inside the year takes only what was paid by then.
 */
async function loadTransactions(year: number, to: number, isWholeYear: boolean): Promise<EuerTransaction[]> {
  const { start } = periodForYear(year);
  const windowEnd = isWholeYear ? Math.floor(new Date(year + 1, 0, TEN_DAY_WINDOW_DAYS + 1).getTime() / 1000) : to + 1;
  const rows = await loadTransactionsPaidBetween(start, windowEnd);
  return rows.filter((t) => euerYearOf(t) === year);
}

/**
 * The Anlage EÜR of `year`. With `until` (Unix seconds, inclusive) inside the year it covers only
 * what happened up to then, the way the tax reserve needs it for the running year.
 */
export async function buildEuerReport(year: number, until?: number): Promise<EuerReport> {
  const { start, end } = periodForYear(year);
  const from = start;
  const to = Math.min(end - 1, until ?? end - 1);
  const [invoices, expenses, transactions, flatRates, assets, settings] = await Promise.all([
    loadInvoices(from, to),
    loadExpenses(from, to),
    loadTransactions(year, to, to === end - 1),
    loadFlatRatesBetween(start, to + 1),
    loadReportAssets(),
    loadSettings(),
  ]);
  return composeEuerReport({
    year,
    invoices,
    expenses,
    transactions,
    flatRates,
    assets,
    from,
    to,
    legalForm: settings.legalForm,
  });
}
