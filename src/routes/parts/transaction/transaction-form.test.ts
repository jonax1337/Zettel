import { describe, expect, it } from "vitest";
import type { Transaction } from "$lib/db/schema";
import { fromIsoDate } from "$lib/utils/date";
import { emptyTransactionForm, formFromTransaction, inputFromForm } from "./transaction-form";

describe("transaction form", () => {
  it("starts as a bank expense without VAT, dated today, for the current year", () => {
    const form = emptyTransactionForm("2026-11-29");
    expect(inputFromForm(form)).toMatchObject({
      kind: "expense",
      paidAt: fromIsoDate("2026-11-29"),
      amountCent: 0,
      vatRate: 0,
      categoryId: null,
      periodYear: 2026,
      periodQuarter: null,
      paymentMethod: "bank",
    });
  });

  it("parses German amounts and the tax period", () => {
    const form = { ...emptyTransactionForm("2026-01-08"), kind: "tax_payment" as const, amountText: "1.234,50", periodYear: "2025", periodQuarter: "4" };
    expect(inputFromForm(form)).toMatchObject({ amountCent: 123_450, taxType: "vat", periodYear: 2025, periodQuarter: 4, booksInPriorYear: true });
  });

  it("reads a stored Vorgang back into the same input", () => {
    const stored = {
      id: 3,
      kind: "expense",
      paidAt: fromIsoDate("2026-03-04"),
      amountCent: 1_190,
      vatRate: 19,
      vatCent: 190,
      categoryId: 6,
      taxType: null,
      periodYear: null,
      periodQuarter: null,
      booksInPriorYear: false,
      paymentMethod: "cash",
      counterparty: null,
      description: "Parken",
      notes: null,
      pdfPath: "/docs/Vorgaenge/2026/bon.jpg",
    } as Transaction;

    expect(inputFromForm(formFromTransaction(stored))).toMatchObject({
      kind: "expense",
      paidAt: stored.paidAt,
      amountCent: 1_190,
      vatRate: 19,
      categoryId: 6,
      paymentMethod: "cash",
      counterparty: "",
      description: "Parken",
      notes: "",
      pdfPath: "/docs/Vorgaenge/2026/bon.jpg",
    });
  });
});
