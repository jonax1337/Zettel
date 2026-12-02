/**
 * Saldenprüfung (roadmap 2.1): do the balances of the imported bank statements fit together?
 *
 * Two things are checked per account and currency:
 *   - a statement is "in sich unstimmig" when closing balance minus opening balance is not the sum
 *     of its own bookings;
 *   - between two statements in a row the closing balance has to be the next opening balance,
 *     otherwise there is a Lücke: a statement is missing or was changed.
 * Overlapping statements (a duplicate, a month next to its days, pages of one day) are fine: a
 * statement that starts before the latest closing date seen, or ends on it, has nothing to follow
 * and is not compared. Only amounts are compared. Banks date the opening balance differently
 * (the day itself or the day before), so dates only name a gap and decide what overlaps.
 */
import { formatMoney } from "$lib/utils/currency";
import { formatDate } from "$lib/utils/date";

/** One statement as the sidecar parsers return it: balances in signed cents, dates as YYYY-MM-DD. */
export type ParsedStatement = {
  /** IBAN (or account number) of the statement's own account; empty when the file has none. */
  accountIban: string;
  currency: string;
  /** The bank's statement id (CAMT Stmt/Id, MT940 :20:), empty when absent. */
  statementRef: string;
  /** CAMT electronic sequence number or MT940 :28C:, empty when absent. */
  sequenceNumber: string;
  openingDate: string;
  openingCent: number;
  closingDate: string;
  closingCent: number;
  /** Sum of the statement's own bookings as parsed from the file, signed. */
  bookingsSumCent: number;
};

/** What the check needs of a stored statement; dates are Unix seconds (local midnight). */
export type StatementBalances = {
  id: number;
  accountId: number;
  currency: string;
  openingDate: number;
  openingCent: number;
  closingDate: number;
  closingCent: number;
  bookingsSumCent: number;
};

export type StatementIssue =
  | {
      kind: "unbalanced";
      statement: StatementBalances;
      /** Closing minus opening minus bookings: what the bookings do not explain. */
      differenceCent: number;
    }
  | {
      kind: "gap";
      before: StatementBalances;
      after: StatementBalances;
      /** Opening balance of the later statement minus closing balance of the earlier one. */
      differenceCent: number;
    };

export type AccountStatementCheck<S extends StatementBalances = StatementBalances> = {
  accountId: number;
  currency: string;
  statements: S[];
  issues: StatementIssue[];
};

/** The statements of a period: [start, end) in Unix seconds, like `Period`. */
export type CheckPeriod = { start: number; end: number };

const byTime = (a: StatementBalances, b: StatementBalances) =>
  a.closingDate - b.closingDate || a.openingDate - b.openingDate || a.id - b.id;

/** Issues of the statements of one account and currency, in the order of their dates. */
export function checkStatements(statements: StatementBalances[]): StatementIssue[] {
  const issues: StatementIssue[] = [];
  /** The statements that end on the latest closing date so far, in order of arrival. */
  let latest: StatementBalances[] = [];
  for (const statement of [...statements].sort(byTime)) {
    const unexplained = statement.closingCent - statement.openingCent - statement.bookingsSumCent;
    if (unexplained !== 0) issues.push({ kind: "unbalanced", statement, differenceCent: unexplained });
    const before = latest.at(-1);
    if (before === undefined || statement.closingDate > before.closingDate) {
      // Only a statement that starts after the latest closing date follows on; the others overlap.
      if (
        before &&
        statement.openingDate >= before.closingDate &&
        !latest.some((candidate) => candidate.closingCent === statement.openingCent)
      ) {
        issues.push({ kind: "gap", before, after: statement, differenceCent: statement.openingCent - before.closingCent });
      }
      latest = [statement];
    } else {
      latest.push(statement);
    }
  }
  return issues;
}

function statementTouches(statement: StatementBalances, period: CheckPeriod): boolean {
  return statement.closingDate >= period.start && statement.openingDate < period.end;
}

function issueTouches(issue: StatementIssue, period: CheckPeriod): boolean {
  if (issue.kind === "unbalanced") return statementTouches(issue.statement, period);
  return issue.before.closingDate < period.end && issue.after.openingDate >= period.start;
}

/**
 * Checks every account and currency over all of its statements, then keeps what touches the
 * period: filtering first would hide a gap between December and February. Without a period
 * everything is reported. Accounts come in the order of their first statement.
 */
export function checkStatementsByAccount<S extends StatementBalances>(
  statements: S[],
  period: CheckPeriod | null,
): AccountStatementCheck<S>[] {
  const groups = new Map<string, S[]>();
  for (const statement of statements) {
    const key = `${statement.accountId}|${statement.currency}`;
    groups.set(key, [...(groups.get(key) ?? []), statement]);
  }
  return [...groups.values()].map((group) => ({
    accountId: group[0].accountId,
    currency: group[0].currency,
    statements: (period ? group.filter((s) => statementTouches(s, period)) : group).sort(byTime),
    issues: checkStatements(group).filter((issue) => !period || issueTouches(issue, period)),
  }));
}

export type StatementCheckState = "ok" | "gap" | "unbalanced";

/** The state an account shows: a gap outranks an inconsistent statement, since it says a statement is missing. */
export function statementCheckState(issues: StatementIssue[]): StatementCheckState {
  if (issues.some((issue) => issue.kind === "gap")) return "gap";
  return issues.length > 0 ? "unbalanced" : "ok";
}

/** "1.3.2026 bis 31.3.2026", or the one day. */
export function statementRange(statement: Pick<StatementBalances, "openingDate" | "closingDate">): string {
  const from = formatDate(statement.openingDate);
  const to = formatDate(statement.closingDate);
  return from === to ? from : `${from} bis ${to}`;
}

/** The issue in words, for the Bank-Abgleich and the Jahresabschluss. */
export function describeStatementIssue(issue: StatementIssue): string {
  const currency = issue.kind === "unbalanced" ? issue.statement.currency : issue.before.currency;
  const money = (cent: number) => formatMoney(cent, currency);
  if (issue.kind === "unbalanced") {
    const { statement } = issue;
    return `Auszug ${statementRange(statement)} ist in sich unstimmig: Die Salden (${money(statement.openingCent)} auf ${money(statement.closingCent)}) ` +
      `weichen um ${money(Math.abs(issue.differenceCent))} von den Umsätzen (${money(statement.bookingsSumCent)}) ab.`;
  }
  const { before, after } = issue;
  return `Lücke zwischen den Auszügen: Der eine endet am ${formatDate(before.closingDate)} mit ${money(before.closingCent)}, ` +
    `der nächste beginnt am ${formatDate(after.openingDate)} mit ${money(after.openingCent)}. ` +
    `Es fehlt vermutlich ein Auszug (Differenz ${money(Math.abs(issue.differenceCent))}).`;
}
