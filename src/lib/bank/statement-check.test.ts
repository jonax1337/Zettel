import { describe, expect, it } from "vitest";
import {
  checkStatements,
  checkStatementsByAccount,
  describeStatementIssue,
  statementCheckState,
  statementRange,
  type StatementBalances,
} from "./statement-check";

let nextId = 1;
const day = (month: number, d: number, year = 2026) => Math.floor(new Date(year, month - 1, d).getTime() / 1000);

/** Opening and closing dates as [month, day] (2026 unless a year is given); the bookings explain the balances unless told otherwise. */
function statement(
  opening: [number, number, number?],
  closing: [number, number, number?],
  openingCent: number,
  closingCent: number,
  overrides: Partial<StatementBalances> = {},
): StatementBalances {
  return {
    id: nextId++,
    accountId: 1,
    currency: "EUR",
    openingDate: day(opening[0], opening[1], opening[2]),
    openingCent,
    closingDate: day(closing[0], closing[1], closing[2]),
    closingCent,
    bookingsSumCent: closingCent - openingCent,
    ...overrides,
  };
}

const kinds = (statements: StatementBalances[]) => checkStatements(statements).map((issue) => issue.kind);

describe("checkStatements", () => {
  it("finds nothing wrong with a chain of statements whose balances follow on", () => {
    expect(
      checkStatements([
        statement([1, 1], [1, 31], 1_000, 2_000),
        statement([2, 1], [2, 28], 2_000, 1_500),
        statement([3, 1], [3, 31], 1_500, -300),
      ]),
    ).toEqual([]);
  });

  it("finds nothing wrong with a single statement or none", () => {
    expect(checkStatements([])).toEqual([]);
    expect(checkStatements([statement([1, 1], [1, 31], 0, 500)])).toEqual([]);
  });

  it("does not depend on the order the statements arrive in", () => {
    const march = statement([3, 1], [3, 31], 1_700, 1_800);
    const january = statement([1, 1], [1, 31], 1_000, 1_500);

    expect(checkStatements([march, january])).toEqual([{ kind: "gap", before: january, after: march, differenceCent: 200 }]);
  });

  it("reports a gap with both dates and the difference when a statement is missing", () => {
    const january = statement([1, 1], [1, 31], 1_000, 2_000);
    const march = statement([3, 1], [3, 31], 2_600, 2_700);

    expect(checkStatements([january, march])).toEqual([{ kind: "gap", before: january, after: march, differenceCent: 600 }]);
  });

  it("does not report a gap where balances fit although a month has no statement", () => {
    expect(kinds([statement([1, 1], [1, 31], 1_000, 2_000), statement([3, 1], [3, 31], 2_000, 2_100)])).toEqual([]);
  });

  it("compares amounts only: the opening balance may be dated the day before or the same day", () => {
    expect(
      kinds([
        statement([1, 1], [1, 31], 1_000, 2_000),
        statement([1, 31], [2, 28], 2_000, 2_500),
        statement([3, 1], [3, 31], 2_500, 2_600),
      ]),
    ).toEqual([]);
  });

  it("flags a statement whose balances do not add up with its own bookings", () => {
    const wrong = statement([1, 1], [1, 31], 1_000, 2_000, { bookingsSumCent: 900 });

    expect(checkStatements([wrong])).toEqual([{ kind: "unbalanced", statement: wrong, differenceCent: 100 }]);
  });

  it("reports an unbalanced statement and a gap next to it separately", () => {
    expect(
      kinds([statement([1, 1], [1, 31], 1_000, 2_000, { bookingsSumCent: 0 }), statement([2, 1], [2, 28], 2_500, 2_600)]),
    ).toEqual(["unbalanced", "gap"]);
  });

  it("treats negative balances like any other", () => {
    expect(
      checkStatements([statement([1, 1], [1, 31], -1_000, -2_500), statement([2, 1], [2, 28], -2_500, 400)]),
    ).toEqual([]);
    expect(kinds([statement([1, 1], [1, 31], -1_000, -2_500), statement([2, 1], [2, 28], 2_500, 400)])).toEqual(["gap"]);
  });

  describe("overlapping statements", () => {
    it("accepts a duplicate, also from another format with the opening dated a day earlier", () => {
      expect(
        kinds([
          statement([1, 1], [1, 31], 1_000, 2_000),
          statement([12, 31, 2025], [1, 31], 1_000, 2_000),
          statement([2, 1], [2, 28], 2_000, 2_300),
        ]),
      ).toEqual([]);
    });

    it("accepts a monthly statement next to the daily statements of the month", () => {
      const days = [
        statement([3, 1], [3, 1], 1_000, 1_100),
        statement([3, 2], [3, 2], 1_100, 1_050),
        statement([3, 3], [3, 3], 1_050, 1_400),
      ];
      const month = statement([3, 1], [3, 3], 1_000, 1_400);
      const april = statement([4, 1], [4, 30], 1_400, 1_500);

      expect(kinds([...days, month, april])).toEqual([]);
      expect(kinds([month, ...days.slice().reverse(), april])).toEqual([]);
    });

    it("accepts pages of one day in any order and the next day following on the last page", () => {
      // The second page was imported first: its id is the lower one.
      const second = statement([3, 2], [3, 2], 150, 200, { id: 1 });
      const first = statement([3, 2], [3, 2], 100, 150, { id: 2 });
      const next = statement([3, 3], [3, 3], 200, 260);

      expect(kinds([first, second, next])).toEqual([]);
      expect(kinds([second, first, next])).toEqual([]);
    });

    it("still finds a gap after the pages of a day", () => {
      const first = statement([3, 2], [3, 2], 100, 150);
      const second = statement([3, 2], [3, 2], 150, 200);

      expect(kinds([first, second, statement([3, 3], [3, 3], 999, 1_000)])).toEqual(["gap"]);
    });
  });
});

describe("checkStatementsByAccount", () => {
  const dec = statement([12, 1, 2025], [12, 31, 2025], 100, 200);
  const feb = statement([2, 1], [2, 28], 500, 600);
  const year2026 = { start: day(1, 1, 2026), end: day(1, 1, 2027) };
  const year2025 = { start: day(1, 1, 2025), end: day(1, 1, 2026) };

  it("checks the chain over the years and reports a gap in both years it touches", () => {
    const [for2026] = checkStatementsByAccount([dec, feb], year2026);
    const [for2025] = checkStatementsByAccount([dec, feb], year2025);

    expect(for2026.issues).toHaveLength(1);
    expect(for2026.statements).toEqual([feb]);
    expect(for2025.issues).toHaveLength(1);
    expect(for2025.statements).toEqual([dec]);
  });

  it("leaves out what lies outside the year", () => {
    const [check] = checkStatementsByAccount([dec, feb], { start: day(1, 1, 2024), end: day(1, 1, 2025) });

    expect(check.issues).toEqual([]);
    expect(check.statements).toEqual([]);
  });

  it("includes a statement that starts in the previous year, and reports an unbalanced one of the year", () => {
    const straddling = statement([12, 15, 2025], [1, 14], 0, 100);
    const wrong = statement([3, 1], [3, 31], 100, 300, { bookingsSumCent: 0 });
    const [check] = checkStatementsByAccount([straddling, wrong], year2026);

    expect(check.statements).toEqual([straddling, wrong]);
    expect(check.issues).toEqual([{ kind: "unbalanced", statement: wrong, differenceCent: 200 }]);
  });

  it("reports everything without a period", () => {
    const [check] = checkStatementsByAccount([dec, feb], null);

    expect(check.statements).toEqual([dec, feb]);
    expect(check.issues).toHaveLength(1);
  });

  it("keeps accounts and currencies apart", () => {
    const other = statement([2, 1], [2, 28], 5, 6, { accountId: 2 });
    const dollars = statement([2, 1], [2, 28], 5, 6, { currency: "USD" });
    const checks = checkStatementsByAccount([dec, other, dollars], null);

    expect(checks.map((c) => [c.accountId, c.currency, c.issues.length])).toEqual([
      [1, "EUR", 0],
      [2, "EUR", 0],
      [1, "USD", 0],
    ]);
  });
});

describe("texts", () => {
  const nbsp = (text: string) => text.replace(/\u00a0/g, " ");

  it("names the state of an account, a gap first", () => {
    const january = statement([1, 1], [1, 31], 1_000, 2_000);
    const gap = { kind: "gap", before: january, after: january, differenceCent: 1 } as const;
    const unbalanced = { kind: "unbalanced", statement: january, differenceCent: 1 } as const;
    expect(statementCheckState([])).toBe("ok");
    expect(statementCheckState([unbalanced])).toBe("unbalanced");
    expect(statementCheckState([unbalanced, gap])).toBe("gap");
  });

  it("shows the range of a statement, one day only once", () => {
    expect(statementRange({ openingDate: day(3, 1), closingDate: day(3, 31) })).toBe("1.3.2026 bis 31.3.2026");
    expect(statementRange({ openingDate: day(3, 2), closingDate: day(3, 2) })).toBe("2.3.2026");
  });

  it("describes a gap with its dates and amounts", () => {
    const january = statement([1, 1], [1, 31], 1_000, 2_000);
    const march = statement([3, 1], [3, 31], 2_600, 2_700);

    expect(nbsp(describeStatementIssue({ kind: "gap", before: january, after: march, differenceCent: 600 }))).toBe(
      "Lücke zwischen den Auszügen: Der eine endet am 31.1.2026 mit 20,00 €, der nächste beginnt am 1.3.2026 mit 26,00 €. Es fehlt vermutlich ein Auszug (Differenz 6,00 €).",
    );
  });

  it("describes an unbalanced statement with its balances and bookings", () => {
    const wrong = statement([1, 1], [1, 31], 1_000, 2_000, { bookingsSumCent: 900 });

    expect(nbsp(describeStatementIssue({ kind: "unbalanced", statement: wrong, differenceCent: 100 }))).toBe(
      "Auszug 1.1.2026 bis 31.1.2026 ist in sich unstimmig: Die Salden (10,00 € auf 20,00 €) weichen um 1,00 € von den Umsätzen (9,00 €) ab.",
    );
  });
});
