import { describe, expect, it } from "vitest";
import {
  euerYearOf,
  normalizeTransactionInput,
  qualifiesForPriorYear,
  transactionErrors,
  transactionReference,
  vatContainedCent,
  type TransactionInput,
} from "./rules";

const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

const input = (overrides: Partial<TransactionInput> = {}): TransactionInput => ({
  kind: "expense",
  paidAt: at(2026, 3, 4),
  amountCent: 1_190,
  vatRate: 19,
  categoryId: 3,
  taxType: null,
  periodYear: null,
  periodQuarter: null,
  booksInPriorYear: false,
  paymentMethod: "cash",
  counterparty: " Parkhaus ",
  description: " Parken Kundentermin ",
  notes: " ",
  pdfPath: null,
  ...overrides,
});

const vatPayment = (overrides: Partial<TransactionInput> = {}) =>
  input({ kind: "tax_payment", vatRate: 0, categoryId: null, taxType: "vat", periodYear: 2025, periodQuarter: 4, ...overrides });

describe("vatContainedCent", () => {
  it("takes the VAT out of a gross amount, rounded to the cent", () => {
    expect(vatContainedCent(1_190, 19)).toBe(190);
    expect(vatContainedCent(1_070, 7)).toBe(70);
    expect(vatContainedCent(1_000, 19)).toBe(160);
    expect(vatContainedCent(1_000, 0)).toBe(0);
  });
});

describe("normalizeTransactionInput", () => {
  it("trims text and keeps VAT and category of an expense", () => {
    expect(normalizeTransactionInput(input())).toMatchObject({
      counterparty: "Parkhaus",
      description: "Parken Kundentermin",
      notes: null,
      vatRate: 19,
      categoryId: 3,
    });
  });

  it("drops VAT, category and tax period that the kind does not use", () => {
    expect(normalizeTransactionInput(input({ kind: "private_withdrawal", taxType: "vat", periodYear: 2026 }))).toMatchObject({
      vatRate: 0,
      categoryId: null,
      taxType: null,
      periodYear: null,
    });
    expect(normalizeTransactionInput(vatPayment())).toMatchObject({ vatRate: 0, categoryId: null, taxType: "vat", periodYear: 2025 });
  });
});

describe("the ten-day rule (§ 11 EStG)", () => {
  it("applies to VAT for the previous year paid from 1 to 10 January", () => {
    expect(qualifiesForPriorYear(vatPayment({ paidAt: at(2026, 1, 1) }))).toBe(true);
    expect(qualifiesForPriorYear(vatPayment({ paidAt: at(2026, 1, 10) }))).toBe(true);
    expect(qualifiesForPriorYear(vatPayment({ kind: "tax_refund", paidAt: at(2026, 1, 8) }))).toBe(true);
  });

  it("does not apply after the 10th, to the current year's period or to other taxes", () => {
    expect(qualifiesForPriorYear(vatPayment({ paidAt: at(2026, 1, 11) }))).toBe(false);
    expect(qualifiesForPriorYear(vatPayment({ paidAt: at(2026, 1, 5), periodYear: 2026 }))).toBe(false);
    expect(qualifiesForPriorYear(vatPayment({ paidAt: at(2026, 1, 5), taxType: "income_tax" }))).toBe(false);
  });

  it("books the Vorgang in the previous year only when chosen and allowed", () => {
    const chosen = normalizeTransactionInput(vatPayment({ paidAt: at(2026, 1, 8), booksInPriorYear: true }));
    const late = normalizeTransactionInput(vatPayment({ paidAt: at(2026, 1, 12), booksInPriorYear: true }));
    expect(euerYearOf(chosen)).toBe(2025);
    expect(late.booksInPriorYear).toBe(false);
    expect(euerYearOf(late)).toBe(2026);
  });
});

describe("transactionErrors", () => {
  it("accepts a complete expense and a complete tax payment", () => {
    expect(transactionErrors(input(), false)).toEqual({});
    expect(transactionErrors(vatPayment(), false)).toEqual({});
    expect(transactionErrors(vatPayment({ taxType: "income_tax", periodQuarter: null }), false)).toEqual({});
  });

  it("requires a positive amount, a date and a description", () => {
    expect(transactionErrors(input({ amountCent: 0, paidAt: 0, description: "  " }), false)).toEqual({
      amountCent: "Bitte einen Betrag über 0 angeben.",
      paidAt: "Bitte ein Datum wählen.",
      description: "Bitte beschreiben, wofür das Geld floss.",
    });
  });

  it("refuses VAT on income in the time as Kleinunternehmer, but not on an expense", () => {
    expect(transactionErrors(input({ kind: "income", categoryId: null }), true).vatRate).toMatch(/Kleinunternehmer/);
    expect(transactionErrors(input({ kind: "income", categoryId: null, vatRate: 0 }), true)).toEqual({});
    expect(transactionErrors(input(), true)).toEqual({});
  });

  it("refuses unknown VAT rates", () => {
    expect(transactionErrors(input({ vatRate: 16 }), false).vatRate).toBe("Diesen USt-Satz gibt es nicht.");
  });

  it("requires tax type and period year on tax payments and refunds", () => {
    expect(transactionErrors(vatPayment({ kind: "tax_refund", taxType: null, periodYear: null }), false)).toEqual({
      taxType: "Bitte die Steuerart wählen.",
      periodYear: "Bitte das Jahr angeben, für das gezahlt wurde.",
    });
    expect(transactionErrors(vatPayment({ periodQuarter: 5 }), false).periodQuarter).toBeDefined();
  });
});

describe("transactionReference", () => {
  it("numbers Vorgänge by id with four digits", () => {
    expect(transactionReference(7)).toBe("VG-0007");
    expect(transactionReference(12_345)).toBe("VG-12345");
  });
});
