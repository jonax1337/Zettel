import { select } from "./client";
import { listBankAccounts } from "./bank";
import type { BankAccount, BankStatement } from "./schema";
import { checkStatementsByAccount, type CheckPeriod, type StatementIssue } from "$lib/bank/statement-check";
import { periodForYear } from "$lib/dashboard/period";
import { SECONDS_PER_DAY } from "$lib/utils/date";

/**
 * A booking's value date can lie a few days after the date of the statement it is on (booked on
 * the last day, valued on the next), so a booking this close to a statement still counts as on it.
 */
const VALUTA_TOLERANCE_SECONDS = 3 * SECONDS_PER_DAY;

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
  /** Of those, the bookings dated outside every imported statement of the account: no balance covers them. */
  uncoveredBookingCount: number;
  /** The statements that touch the period, in the order of their dates. */
  statements: BankStatement[];
  issues: StatementIssue[];
};

type BookingCounts = { bookings: number; uncovered: number };

async function countBookingsByAccount(period: CheckPeriod | null): Promise<Map<number, BookingCounts>> {
  const rows = await select<{ account_id: number; bookings: number; uncovered: number }>(
    `SELECT b.account_id, COUNT(*) AS bookings,
            SUM(NOT EXISTS (SELECT 1 FROM bank_statements s
                            WHERE s.account_id = b.account_id AND s.currency = b.currency
                              AND b.booked_on >= s.opening_date - ? AND b.booked_on <= s.closing_date + ?)) AS uncovered
     FROM bank_transactions b
     WHERE b.account_id IS NOT NULL${period ? " AND b.booked_on >= ? AND b.booked_on < ?" : ""}
     GROUP BY b.account_id`,
    [VALUTA_TOLERANCE_SECONDS, VALUTA_TOLERANCE_SECONDS, ...(period ? [period.start, period.end] : [])],
  );
  return new Map(rows.map((r) => [r.account_id, { bookings: r.bookings, uncovered: r.uncovered }]));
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
    const { bookings: bookingCount, uncovered } = bookingCounts.get(account.id) ?? { bookings: 0, uncovered: 0 };
    return statements.length + bookingCount === 0
      ? []
      : [{ account, bookingCount, uncoveredBookingCount: uncovered, statements, issues: own.flatMap((check) => check.issues) }];
  });
}
