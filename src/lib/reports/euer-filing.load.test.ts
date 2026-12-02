import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { recordAnnualFiling } from "$lib/db/annual-filings";
import { createTransaction } from "$lib/db/transactions";
import type { TransactionInput } from "$lib/transactions/rules";
import { euerFiledValues, loadChangedEuerYears } from "./euer-filing";
import { buildEuerReport } from "./euer-load";

const income = (year: number, amountCent: number): TransactionInput => ({
  kind: "income",
  paidAt: Math.floor(new Date(year, 4, 4, 12).getTime() / 1000),
  amountCent,
  // The migrated database starts as a Kleinunternehmer, who charges no VAT.
  vatRate: 0,
  categoryId: null,
  taxType: null,
  periodYear: null,
  periodQuarter: null,
  booksInPriorYear: false,
  paymentMethod: "bank",
  counterparty: null,
  description: "Vorgang",
  notes: null,
  pdfPath: null,
});

async function fileEuer(year: number): Promise<void> {
  await recordAnnualFiling({
    ...euerFiledValues(await buildEuerReport(year)),
    kind: "euer",
    year,
    filedAt: Math.floor(new Date(year + 1, 5, 1).getTime() / 1000),
    channel: "elster_form",
    transferTicket: null,
    protocolPath: null,
    note: null,
  });
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

describe("loadChangedEuerYears", () => {
  it("is empty without filings, even with figures", async () => {
    await createTransaction(income(2025, 11_900));

    expect(await loadChangedEuerYears()).toEqual([]);
  });

  it("names a filed year only once a Beleg of that year changes its figures", async () => {
    await createTransaction(income(2024, 11_900));
    await createTransaction(income(2025, 11_900));
    await fileEuer(2024);
    await fileEuer(2025);
    expect(await loadChangedEuerYears()).toEqual([]);

    await createTransaction(income(2025, 5_950));

    expect(await loadChangedEuerYears()).toEqual([2025]);
  });

  it("is satisfied again by a corrected filing", async () => {
    await createTransaction(income(2025, 11_900));
    await fileEuer(2025);
    await createTransaction(income(2025, 5_950));

    await fileEuer(2025);

    expect(await loadChangedEuerYears()).toEqual([]);
  });
});
