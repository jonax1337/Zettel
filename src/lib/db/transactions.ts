import { containsPattern, execute, insert, select, toSqlBool } from "./client";
import { isKleinunternehmerAt, kleinunternehmerAtSql, listKleinunternehmerPeriods } from "./kleinunternehmer";
import type { Transaction, TransactionKind } from "./schema";
import type { PrepaymentTax, RecordedPrepayment } from "$lib/tax/prepayments";
import {
  normalizeTransactionInput,
  transactionErrors,
  vatContainedCent,
  type TransactionInput,
} from "$lib/transactions/rules";

type TransactionRow = {
  id: number;
  kind: TransactionKind;
  paid_at: number;
  amount_cent: number;
  vat_rate: number;
  vat_cent: number;
  category_id: number | null;
  tax_type: Transaction["taxType"];
  period_year: number | null;
  period_quarter: number | null;
  books_in_prior_year: number;
  payment_method: Transaction["paymentMethod"];
  counterparty: string | null;
  description: string;
  notes: string | null;
  bank_transaction_id: string | null;
  pdf_path: string | null;
  created_at: number;
  updated_at: number;
};

function mapTransaction(r: TransactionRow): Transaction {
  return {
    id: r.id,
    kind: r.kind,
    paidAt: r.paid_at,
    amountCent: r.amount_cent,
    vatRate: r.vat_rate,
    vatCent: r.vat_cent,
    categoryId: r.category_id,
    taxType: r.tax_type,
    periodYear: r.period_year,
    periodQuarter: r.period_quarter,
    booksInPriorYear: r.books_in_prior_year === 1,
    paymentMethod: r.payment_method,
    counterparty: r.counterparty,
    description: r.description,
    notes: r.notes,
    bankTransactionId: r.bank_transaction_id,
    pdfPath: r.pdf_path,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** The kinds the list filter groups together. */
export const TRANSACTION_KIND_GROUPS = {
  income: ["income"],
  expense: ["expense"],
  private: ["private_withdrawal", "private_deposit"],
  tax: ["tax_payment", "tax_refund"],
} as const satisfies Record<string, readonly TransactionKind[]>;

export type TransactionKindGroup = keyof typeof TRANSACTION_KIND_GROUPS;

export type TransactionFilter = {
  group?: TransactionKindGroup | "all";
  year?: number | "all";
  search?: string;
};

export type TransactionListRow = Transaction & { categoryName: string | null };

export async function listTransactions(filter: TransactionFilter = {}): Promise<TransactionListRow[]> {
  const conditions: string[] = [];
  const binds: unknown[] = [];
  if (filter.group && filter.group !== "all") {
    const kinds = TRANSACTION_KIND_GROUPS[filter.group];
    conditions.push(`t.kind IN (${kinds.map(() => "?").join(", ")})`);
    binds.push(...kinds);
  }
  if (filter.year && filter.year !== "all") {
    conditions.push("CAST(strftime('%Y', t.paid_at, 'unixepoch', 'localtime') AS INTEGER) = ?");
    binds.push(filter.year);
  }
  const pattern = containsPattern(filter.search ?? "");
  if (pattern) {
    conditions.push("(t.description LIKE ? OR t.counterparty LIKE ?)");
    binds.push(pattern, pattern);
  }
  const rows = await select<TransactionRow & { category_name: string | null }>(
    `SELECT t.*, c.name AS category_name
     FROM transactions t
     LEFT JOIN expense_categories c ON c.id = t.category_id
     ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
     ORDER BY t.paid_at DESC, t.id DESC`,
    binds,
  );
  return rows.map((r) => ({ ...mapTransaction(r), categoryName: r.category_name }));
}

export async function getTransaction(id: number): Promise<Transaction | null> {
  const [row] = await select<TransactionRow>("SELECT * FROM transactions WHERE id = ?", [id]);
  return row ? mapTransaction(row) : null;
}

/** Years in local time that have a Vorgang, newest first. */
export async function getTransactionYears(): Promise<number[]> {
  const rows = await select<{ y: number }>(
    "SELECT DISTINCT CAST(strftime('%Y', paid_at, 'unixepoch', 'localtime') AS INTEGER) AS y FROM transactions ORDER BY y DESC",
  );
  return rows.map((r) => r.y).filter((y) => Number.isFinite(y));
}

async function validated(input: TransactionInput): Promise<TransactionInput> {
  const periods = await listKleinunternehmerPeriods();
  const [firstError] = Object.values(transactionErrors(input, isKleinunternehmerAt(periods, input.paidAt)));
  if (firstError) throw new Error(firstError);
  return normalizeTransactionInput(input);
}

function columnValues(t: TransactionInput): unknown[] {
  return [
    t.kind,
    t.paidAt,
    t.amountCent,
    t.vatRate,
    vatContainedCent(t.amountCent, t.vatRate),
    t.categoryId,
    t.taxType,
    t.periodYear,
    t.periodQuarter,
    toSqlBool(t.booksInPriorYear),
    t.paymentMethod,
    t.counterparty,
    t.description,
    t.notes,
    t.pdfPath,
  ];
}

export async function createTransaction(input: TransactionInput): Promise<number> {
  return insert(
    `INSERT INTO transactions (kind, paid_at, amount_cent, vat_rate, vat_cent, category_id, tax_type, period_year,
       period_quarter, books_in_prior_year, payment_method, counterparty, description, notes, pdf_path)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    columnValues(await validated(input)),
  );
}

export async function updateTransaction(id: number, input: TransactionInput): Promise<void> {
  await execute(
    `UPDATE transactions SET kind = ?, paid_at = ?, amount_cent = ?, vat_rate = ?, vat_cent = ?, category_id = ?,
       tax_type = ?, period_year = ?, period_quarter = ?, books_in_prior_year = ?, payment_method = ?,
       counterparty = ?, description = ?, notes = ?, pdf_path = ?, updated_at = unixepoch()
     WHERE id = ?`,
    [...columnValues(await validated(input)), id],
  );
}

/** Deleting is logged like every change; there is no document whose number would leave a gap. */
export async function deleteTransaction(id: number): Promise<void> {
  await execute("DELETE FROM transactions WHERE id = ?", [id]);
}

/** A Vorgang as the reports need it: with the Kleinunternehmer status on its day and its category's EÜR line. */
export type ReportTransaction = Transaction & {
  isKleinunternehmer: boolean;
  /** Kennzahl of the category's EÜR line; null means Kz 183 (and for kinds without category). */
  euerKz: string | null;
};

/** Vorgänge paid in [from, toExclusive). */
export async function loadTransactionsPaidBetween(from: number, toExclusive: number): Promise<ReportTransaction[]> {
  const rows = await select<TransactionRow & { is_kleinunternehmer: number; euer_kz: string | null }>(
    `SELECT t.*, ${kleinunternehmerAtSql("t.paid_at")} AS is_kleinunternehmer, c.euer_kz AS euer_kz
     FROM transactions t
     LEFT JOIN expense_categories c ON c.id = t.category_id
     WHERE t.paid_at >= ? AND t.paid_at < ?
     ORDER BY t.paid_at, t.id`,
    [from, toExclusive],
  );
  return rows.map((r) => ({ ...mapTransaction(r), isKleinunternehmer: r.is_kleinunternehmer === 1, euerKz: r.euer_kz }));
}

/** Tax payments minus refunds for a period year, per tax type; paid up to `cutoff` inclusive. */
export async function sumTaxPaidForPeriodYear(year: number, cutoff: number): Promise<Record<NonNullable<Transaction["taxType"]>, number>> {
  const rows = await select<{ tax_type: NonNullable<Transaction["taxType"]>; paid: number }>(
    `SELECT tax_type, SUM(CASE WHEN kind = 'tax_payment' THEN amount_cent ELSE -amount_cent END) AS paid
     FROM transactions
     WHERE kind IN ('tax_payment', 'tax_refund') AND period_year = ? AND paid_at <= ?
     GROUP BY tax_type`,
    [year, cutoff],
  );
  const paid = { vat: 0, income_tax: 0, trade_tax: 0 };
  for (const r of rows) paid[r.tax_type] = r.paid;
  return paid;
}

/** The Vorauszahlungen of income and trade tax recorded for the years from `fromYear` on: tax payments that name a quarter. */
export async function listRecordedPrepayments(fromYear: number): Promise<RecordedPrepayment[]> {
  const rows = await select<{
    tax_type: PrepaymentTax;
    period_year: number;
    period_quarter: number;
    paid_at: number;
    amount_cent: number;
  }>(
    `SELECT tax_type, period_year, period_quarter, paid_at, amount_cent
     FROM transactions
     WHERE kind = 'tax_payment' AND tax_type IN ('income_tax', 'trade_tax')
       AND period_quarter IS NOT NULL AND period_year >= ?`,
    [fromYear],
  );
  return rows.map((r) => ({
    tax: r.tax_type,
    year: r.period_year,
    quarter: r.period_quarter,
    paidAt: r.paid_at,
    amountCent: r.amount_cent,
  }));
}
