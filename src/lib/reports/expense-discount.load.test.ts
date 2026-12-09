import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { addExpenseDiscount } from "$lib/db/expense-discounts";
import { addExpensePayment } from "$lib/db/expense-payments";
import { recordVatFiling } from "$lib/db/vat-filings";
import { ustvaFiledValues } from "$lib/elster/ustva-xml";
import { toUnix } from "$lib/utils/date";
import { buildEuerReport } from "./euer-load";
import { EUER_KZ } from "./euer-form";
import { loadUstvaPeriod } from "./ustva";
import { loadVatAnnualReturn } from "./vat-annual";
import { loadVatReturnStatusOfYears } from "./vat-return-status";
import type { VatPeriod } from "./vat-period";

const YEAR = 2026;
const NOW = toUnix(new Date(YEAR, 10, 27, 12));
/** Local midnight, as the date picker stores a day. */
const day = (month: number, date: number) => toUnix(new Date(YEAR, month - 1, date));
const month = (index: number): VatPeriod => ({ year: YEAR, kind: "month", index });

function db(): SqliteDatabase {
  return sqlite.current!;
}

/** 119,00 € at 19 %, by default dated 10 March and paid 116,62 € on 20 March: 2 % Skonto left open. */
async function partlyPaidExpense(issuedAt = day(3, 10), paidAt = day(3, 20)): Promise<number> {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, vendor_snapshot, issue_date, status, subtotal, vat_amount, total)
       VALUES ('EX-2026-0001', 1, '{"name":"Papierladen"}', ?, 'open', 10000, 1900, 11900)`,
    )
    .run(issuedAt);
  const id = Number(lastInsertRowid);
  db()
    .prepare("INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Papier', 19, 10000)")
    .run(id);
  await addExpensePayment({ expenseId: id, paidAt, amountCent: 11_662 });
  return id;
}

/** Regelbesteuerung until 2025, Kleinunternehmer from 1 January 2026; the expense dates from December 2025. */
async function discountAfterSwitchToKleinunternehmer(): Promise<void> {
  db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${day(1, 1)}, 1)`);
  const id = await partlyPaidExpense(toUnix(new Date(YEAR - 1, 11, 10)), toUnix(new Date(YEAR - 1, 11, 20)));
  await addExpenseDiscount(id, day(1, 15));
  db().exec(`INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')`);
  db().exec(
    `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total, is_kleinunternehmer)
     VALUES ('RE-2026-0001', 1, '{"name":"Acme GmbH"}', ${day(1, 20)}, ${day(1, 20)}, 'sent', 50000, 0, 50000, 1)`,
  );
  db().exec("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (1, 0, 'Leistung', 0, 50000)");
}

async function kz66(period: VatPeriod): Promise<number> {
  const { report } = await loadUstvaPeriod(period);
  return report.rows.find((row) => row.kz === "66")!.amount;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW * 1000);
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Papierladen')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'month' WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a Skonto in the UStVA", () => {
  it("lowers Kennzahl 66 in the month of the discount, not in the month of the expense", async () => {
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, day(4, 2));

    expect(await kz66(month(3))).toBe(1_900);
    expect(await kz66(month(4))).toBe(-38);
  });

  it("declares the negative Kennzahl 66 and makes a filed month due for correction", async () => {
    const id = await partlyPaidExpense();
    const april = await loadUstvaPeriod(month(4));
    await recordVatFiling({
      ...ustvaFiledValues(april.report, april.summary)!,
      period: month(4),
      filedAt: day(5, 10),
      channel: "elster_upload",
      transferTicket: null,
      protocolPath: null,
      note: null,
    });
    expect((await loadVatReturnStatusOfYears([YEAR], NOW)).changed).toEqual([]);

    await addExpenseDiscount(id, day(4, 2));

    const corrected = await loadUstvaPeriod(month(4));
    expect(ustvaFiledValues(corrected.report, corrected.summary)).toEqual({ kennzahlen: { "66": -38 }, payableCent: 38 });
    expect((await loadVatReturnStatusOfYears([YEAR], NOW)).changed).toEqual([month(4)]);
  });

  it("changes nothing for an expense from the time as Kleinunternehmer", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, day(4, 2));

    expect(await kz66(month(4))).toBe(0);
  });
});

describe("a Skonto after the switch to the Kleinunternehmer rule", () => {
  it("still takes the Vorsteuer back in the Voranmeldung, as a Zahllast", async () => {
    await discountAfterSwitchToKleinunternehmer();

    const january = await loadUstvaPeriod(month(1));
    expect(january.summary).toEqual({ kind: "kleinunternehmerOwing", payableCent: 38 });
    expect(ustvaFiledValues(january.report, january.summary)).toEqual({ kennzahlen: { "66": -38 }, payableCent: 38 });
    expect((await loadUstvaPeriod(month(2))).summary).toEqual({ kind: "kleinunternehmer" });
  });

  it("makes a Voranmeldung due for the month of the discount only", async () => {
    await discountAfterSwitchToKleinunternehmer();

    const { unfiled } = await loadVatReturnStatusOfYears([YEAR], NOW);
    expect(unfiled.map((u) => u.period)).toEqual([month(1)]);
  });

  it("brings an Umsatzsteuererklärung for the year with the negative Kennzahl 320", async () => {
    await discountAfterSwitchToKleinunternehmer();

    const annual = await loadVatAnnualReturn(YEAR);
    if (annual.kind !== "return") throw new Error("expected a return");
    expect(annual).toMatchObject({ kleinunternehmerOnly: true, remainingCent: 38, prepaymentsCent: 38, balanceCent: 0 });
    expect(annual.sections.flatMap((s) => s.lines).find((line) => line.kz === "320")!.amountCent).toBe(-38);
    // § 18 Abs. 4a UStG asks for the § 19 Umsätze only in a return for tax on purchases.
    expect(annual.sections.flatMap((s) => s.lines).find((line) => line.kz === "236")!.baseCent).toBe(0);
    expect((await loadUstvaPeriod(month(1))).report.rows.find((row) => row.kz === "48")!.amount).toBe(0);
  });

  it("files nothing for the year without the discount", async () => {
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${day(1, 1)}, 1)`);
    await partlyPaidExpense(toUnix(new Date(YEAR - 1, 11, 10)), toUnix(new Date(YEAR - 1, 11, 20)));

    expect(await loadVatAnnualReturn(YEAR)).toEqual({ kind: "none", year: YEAR });
    expect((await loadVatReturnStatusOfYears([YEAR], NOW)).unfiled).toEqual([]);
  });
});

describe("a Skonto in the Umsatzsteuererklärung", () => {
  it("leaves the year's Vorsteuer at what was paid", async () => {
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, day(4, 2));

    const annual = await loadVatAnnualReturn(YEAR);
    if (annual.kind !== "return") throw new Error("expected a return");
    const inputVat = annual.sections.flatMap((s) => s.lines).find((line) => line.kz === "320")!;
    expect(inputVat.amountCent).toBe(1_862);
  });
});

describe("a Skonto in the Anlage EÜR", () => {
  it("counts only the payment: 98,00 € expense and 18,62 € Vorsteuer, nothing for the discount", async () => {
    const id = await partlyPaidExpense();
    await addExpenseDiscount(id, day(4, 2));

    const report = await buildEuerReport(YEAR);
    const amountOf = (kz: string) => report.lines.find((line) => line.kz === kz)!.amountCent;
    expect(amountOf(EUER_KZ.expenseOther)).toBe(9_800);
    expect(amountOf(EUER_KZ.expenseInputVat)).toBe(1_862);
  });
});
