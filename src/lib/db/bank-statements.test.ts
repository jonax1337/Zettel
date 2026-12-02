import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import { importBankBookings } from "./bank";
import { loadAccountStatements } from "./bank-statements";
import type { Booking } from "$lib/bank/match";
import type { ParsedStatement } from "$lib/bank/statement-check";

const IBAN = "DE02120300000000202051";

function booking(valutaDate: string, amountCent: number, accountIban = IBAN): Booking {
  return { valutaDate, amountCent, currency: "EUR", partyName: "Kunde", partyIban: "", purpose: "", transactionId: valutaDate, accountIban };
}

/** A statement whose bookings explain its balances. */
function statement(openingDate: string, closingDate: string, openingCent: number, closingCent: number, accountIban = IBAN): ParsedStatement {
  return {
    accountIban,
    currency: "EUR",
    statementRef: "STARTUMSE",
    sequenceNumber: "0/1",
    openingDate,
    openingCent,
    closingDate,
    closingCent,
    bookingsSumCent: closingCent - openingCent,
  };
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

describe("loadAccountStatements", () => {
  it("is empty without bookings and statements", async () => {
    expect(await loadAccountStatements(2026)).toEqual([]);
  });

  it("reports an account with bookings but no statements in the year, with the bookings counted", async () => {
    await importBankBookings([booking("2026-03-02", 500), booking("2026-04-02", 700), booking("2025-12-30", 100)], "camt053");

    const [entry] = await loadAccountStatements(2026);

    expect(entry).toMatchObject({ account: { iban: IBAN }, bookingCount: 2, statements: [], issues: [] });
  });

  it("counts the bookings of the year that lie outside every statement of the account", async () => {
    await importBankBookings(
      [booking("2026-02-10", 100), booking("2026-03-31", 200), booking("2026-04-02", 300), booking("2026-06-15", 400), booking("2026-09-01", 500)],
      "camt053",
      [statement("2026-02-01", "2026-03-31", 1_000, 1_300)],
    );

    const [entry] = await loadAccountStatements(2026);

    // 2.4. is within the tolerance after the closing date, 15.6. and 1.9. are not covered.
    expect(entry).toMatchObject({ bookingCount: 5, uncoveredBookingCount: 2 });
  });

  it("does not count a booking that a statement of another account or currency covers", async () => {
    const other = "DE89370400440532013000";
    await importBankBookings([booking("2026-02-10", 100)], "camt053", [
      statement("2026-02-01", "2026-02-28", 0, 100, other),
      { ...statement("2026-02-01", "2026-02-28", 0, 100), currency: "USD" },
    ]);

    const entries = await loadAccountStatements(2026);

    expect(entries.find((e) => e.account.iban === IBAN)).toMatchObject({ bookingCount: 1, uncoveredBookingCount: 1 });
  });

  it("finds a gap between two statements of the year, which names both dates", async () => {
    await importBankBookings([], "mt940", [
      statement("2026-01-01", "2026-01-31", 1_000, 2_000),
      statement("2026-03-01", "2026-03-31", 2_600, 2_700),
    ]);

    const [entry] = await loadAccountStatements(2026);

    expect(entry.statements).toHaveLength(2);
    expect(entry.issues).toMatchObject([{ kind: "gap", differenceCent: 600 }]);
  });

  it("shows a gap across the turn of the year in both years and keeps the statements to the year", async () => {
    await importBankBookings([], "camt053", [
      statement("2025-12-01", "2025-12-31", 100, 200),
      statement("2026-02-01", "2026-02-28", 500, 600),
    ]);

    const [for2025] = await loadAccountStatements(2025);
    const [for2026] = await loadAccountStatements(2026);
    const [everything] = await loadAccountStatements("all");

    expect([for2025.statements.length, for2025.issues.length]).toEqual([1, 1]);
    expect([for2026.statements.length, for2026.issues.length]).toEqual([1, 1]);
    expect([everything.statements.length, everything.issues.length]).toEqual([2, 1]);
  });

  it("finds a statement that does not add up with its own bookings", async () => {
    await importBankBookings([], "camt053", [{ ...statement("2026-01-01", "2026-01-31", 1_000, 2_000), bookingsSumCent: 900 }]);

    const [entry] = await loadAccountStatements(2026);

    expect(entry.issues).toMatchObject([{ kind: "unbalanced", differenceCent: 100 }]);
  });

  it("checks each account on its own chain", async () => {
    const other = "DE89370400440532013000";
    await importBankBookings([], "camt053", [
      statement("2026-01-01", "2026-01-31", 1_000, 2_000),
      statement("2026-02-01", "2026-02-28", 2_000, 2_500),
      statement("2026-02-01", "2026-02-28", 9_999, 9_999, other),
    ]);

    const entries = await loadAccountStatements(2026);

    expect(entries.map((e) => [e.account.iban, e.statements.length, e.issues.length])).toEqual([
      [IBAN, 2, 0],
      [other, 1, 0],
    ]);
  });
});
