import { select } from "./client";
import { listBankAccounts } from "./bank";
import type { BankAccount, BankStatement } from "./schema";
import { checkStatementsByAccount, type CheckPeriod, type StatementIssue } from "$lib/bank/statement-check";
import { periodForYear } from "$lib/dashboard/period";

type StatementRow = {
  id: number;
  account_id: number;
  source: BankStatement["source"];
  currency: string;
  statement_ref: string;
  opening_date: number;
  opening_cent: number;
  closing_date: number;
  closing_cent: number;
  bookings_sum_cent: number;
  imported_at: number;
};

function mapStatement(r: StatementRow): BankStatement {
  return {
    id: r.id,
    accountId: r.account_id,
    source: r.source,
    currency: r.currency,
    statementRef: r.statement_ref,
    openingDate: r.opening_date,
    openingCent: r.opening_cent,
    closingDate: r.closing_date,
    closingCent: r.closing_cent,
    bookingsSumCent: r.bookings_sum_cent,
    importedAt: r.imported_at,
  };
}

/** What the Saldenprüfung says about one account in a period. */
export type AccountStatements = {
  account: BankAccount;
  /** Bank bookings of the account in the period. */
  bookingCount: number;
  /** The statements that touch the period, in the order of their dates. */
  statements: BankStatement[];
  issues: StatementIssue[];
};

async function countBookingsByAccount(period: CheckPeriod | null): Promise<Map<number, number>> {
  const rows = await select<{ account_id: number; n: number }>(
    `SELECT account_id, COUNT(*) AS n FROM bank_transactions
     WHERE account_id IS NOT NULL${period ? " AND booked_on >= ? AND booked_on < ?" : ""} GROUP BY account_id`,
    period ? [period.start, period.end] : [],
  );
  return new Map(rows.map((r) => [r.account_id, r.n]));
}

/**
 * The Saldenprüfung per account for a year, or for everything. The chain of an account is checked
 * over all its statements, so a gap that spans the turn of the year shows in both years. An account
 * is listed when it has bookings or statements in the period.
 */
export async function loadAccountStatements(year: number | "all"): Promise<AccountStatements[]> {
  const period = year === "all" ? null : periodForYear(year);
  const [accounts, rows, bookingCounts] = await Promise.all([
    listBankAccounts(),
    select<StatementRow>("SELECT * FROM bank_statements ORDER BY closing_date, opening_date, id"),
    countBookingsByAccount(period),
  ]);
  const checks = checkStatementsByAccount(rows.map(mapStatement), period);
  return accounts.flatMap((account) => {
    const own = checks.filter((check) => check.accountId === account.id);
    const statements = own.flatMap((check) => check.statements);
    const bookingCount = bookingCounts.get(account.id) ?? 0;
    return statements.length + bookingCount === 0
      ? []
      : [{ account, bookingCount, statements, issues: own.flatMap((check) => check.issues) }];
  });
}
