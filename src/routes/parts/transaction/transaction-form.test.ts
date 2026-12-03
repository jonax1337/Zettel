import { describe, expect, it } from "vitest";
import type { Transaction } from "$lib/db/schema";
import { fromIsoDate } from "$lib/utils/date";
import {
  emptyTransactionForm,
  formForPrepayment,
  formFromTransaction,
  inputFromForm,
  prepaymentPrefillFromQuery,
} from "./transaction-form";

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

describe("prepayment prefill", () => {
  const query = { tax: "income_tax", year: 2026, quarter: 1, amountCent: 123_400 };

  it("reads a Vorauszahlung from the query", () => {
    expect(prepaymentPrefillFromQuery(query)).toEqual({ tax: "income_tax", year: 2026, quarter: 1, amountCent: 123_400 });
    expect(prepaymentPrefillFromQuery({ ...query, tax: "trade_tax", quarter: 4 })).toMatchObject({ tax: "trade_tax", quarter: 4 });
  });

  it("ignores a query without a valid tax, year or quarter", () => {
    expect(prepaymentPrefillFromQuery({ ...query, tax: null })).toBeNull();
    expect(prepaymentPrefillFromQuery({ ...query, tax: "vat" })).toBeNull();
    expect(prepaymentPrefillFromQuery({ ...query, year: null })).toBeNull();
    expect(prepaymentPrefillFromQuery({ ...query, quarter: null })).toBeNull();
    expect(prepaymentPrefillFromQuery({ ...query, quarter: 0 })).toBeNull();
    expect(prepaymentPrefillFromQuery({ ...query, quarter: 5 })).toBeNull();
  });

  it("drops an amount that is missing or not positive and keeps the rest", () => {
    expect(prepaymentPrefillFromQuery({ ...query, amountCent: null })).toMatchObject({ amountCent: null });
    expect(prepaymentPrefillFromQuery({ ...query, amountCent: 0 })).toMatchObject({ amountCent: null });
    expect(prepaymentPrefillFromQuery({ ...query, amountCent: -5 })).toMatchObject({ amountCent: null });
  });

  it("fills a tax payment for the quarter, dated as the form was", () => {
    const form = formForPrepayment(emptyTransactionForm("2026-11-29"), { tax: "income_tax", year: 2026, quarter: 1, amountCent: 123_400 });
    expect(inputFromForm(form)).toMatchObject({
      kind: "tax_payment",
      taxType: "income_tax",
      periodYear: 2026,
      periodQuarter: 1,
      amountCent: 123_400,
      paidAt: fromIsoDate("2026-11-29"),
      description: "ESt-Vorauszahlung 1. Quartal 2026",
    });
  });

  it("leaves the amount empty without one", () => {
    const form = formForPrepayment(emptyTransactionForm("2026-11-29"), { tax: "trade_tax", year: 2026, quarter: 2, amountCent: null });
    expect(form.amountText).toBe("");
    expect(form.description).toBe("GewSt-Vorauszahlung 2. Quartal 2026");
  });
});
