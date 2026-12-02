import { describe, expect, it } from "vitest";
import type { BankBookingRow } from "$lib/db/bank";
import type { ExpenseListRow } from "$lib/db/expenses";
import type { InvoiceListRow } from "$lib/db/invoices";
import type { TransactionListRow } from "$lib/db/transactions";
import { emptyExpenseForm } from "../expense/expense-form";
import { emptyTransactionForm } from "../transaction/transaction-form";
import {
  assignableTargets,
  bookingListSummary,
  expenseFormFromBooking,
  importMessage,
  linkHref,
  netForGross,
  prefillKind,
  targetLabel,
  templateParts,
  transactionFormFromBooking,
  vendorForBooking,
  vendorIbanMap,
} from "./bank-view";

const BOOKED_ON = Math.floor(new Date(2026, 2, 2).getTime() / 1000);

function booking(overrides: Partial<BankBookingRow> = {}): BankBookingRow {
  return {
    id: 1,
    bookingKey: "k",
    accountId: 1,
    bookedOn: BOOKED_ON,
    amountCent: -5_950,
    currency: "EUR",
    partyName: "Papierladen Schmidt",
    partyIban: "DE89370400440532013000",
    purpose: "Rechnung LR-55123",
    bankReference: "",
    source: "camt053",
    ignored: false,
    note: null,
    createdAt: 0,
    updatedAt: 0,
    accountName: "Konto …2051",
    assignedCent: 0,
    openCent: -5_950,
    state: "open",
    ...overrides,
  };
}

const vendors = [
  { id: 1, name: "Papierladen Schmidt", vatId: null, bankIban: null },
  { id: 2, name: "Druckerei", vatId: null, bankIban: "DE89 3704 0044 0532 0130 00" },
];

describe("netForGross", () => {
  it.each([
    [11_900, 19, 10_000],
    [5_950, 19, 5_000],
    [1_070, 7, 1_000],
    [999, 0, 999],
    [1, 19, 1],
  ])("%i gross at %i %% is %i net", (gross, rate, net) => {
    expect(netForGross(gross, rate)).toBe(net);
  });

  it("gives a net whose gross is the paid amount whenever one exists", () => {
    for (let gross = 1; gross <= 2_000; gross++) {
      const net = netForGross(gross, 19);
      const back = net + Math.round((net * 19) / 100);
      expect(Math.abs(back - gross)).toBeLessThanOrEqual(1);
    }
  });
});

describe("vendorForBooking", () => {
  it("prefers the vendor with the payee's IBAN over a name match", () => {
    expect(vendorForBooking(booking(), vendors)?.id).toBe(2);
  });

  it("falls back to the payee's name", () => {
    expect(vendorForBooking(booking({ partyIban: null }), vendors)?.id).toBe(1);
    expect(vendorForBooking(booking({ partyIban: null, partyName: "Unbekannt" }), vendors)).toBeNull();
  });

  it("maps vendors to their IBANs without spaces", () => {
    expect(vendorIbanMap(vendors)).toEqual(new Map([[2, "DE89370400440532013000"]]));
  });
});

describe("expenseFormFromBooking", () => {
  it("fills vendor, date and one item whose gross is the open amount", () => {
    const form = expenseFormFromBooking(booking({ openCent: -2_000, amountCent: -5_950 }), vendors, 19, emptyExpenseForm());

    expect(form.vendorId).toBe("2");
    expect(form.issueDateIso).toBe("2026-03-02");
    expect(form.items).toHaveLength(1);
    expect(form.items[0]).toMatchObject({ description: "Rechnung LR-55123", unitPrice: 1_681, vatRate: 19 });
  });
});

describe("transactionFormFromBooking", () => {
  it.each([
    [5_000, "Kunde", "Honorar", "income"],
    [-5_000, "Deutsche Post", "Porto", "expense"],
    [-5_000, "Finanzamt Berlin-Mitte", "USt 1/26", "tax_payment"],
    [5_000, "Bundeskasse", "Erstattung", "tax_refund"],
  ])("%i from %s starts as %s", (openCent, partyName, purpose, kind) => {
    expect(prefillKind({ openCent, partyName, purpose })).toBe(kind);
  });

  it("takes date, open amount, payee and purpose, paid by bank", () => {
    const form = transactionFormFromBooking(booking({ openCent: -1_250 }), emptyTransactionForm("2026-11-30"));

    expect(form).toMatchObject({
      kind: "expense",
      paidIso: "2026-03-02",
      periodYear: "2026",
      amountText: "12,50",
      paymentMethod: "bank",
      counterparty: "Papierladen Schmidt",
      description: "Rechnung LR-55123",
    });
  });
});

describe("assignableTargets", () => {
  const invoice = { id: 1, number: "RE-1", status: "sent", currency: "EUR", isCreditNote: false, settledByCreditNote: false, total: 100, amountPaidCent: 0, creditedCent: 0 } as InvoiceListRow;
  const expense = { id: 1, status: "open", total: 100, paidCent: 0 } as ExpenseListRow;
  const linked = { id: 1, kind: "expense", amountCent: 100, paymentMethod: "bank", bankTransactionId: "x" } as TransactionListRow;
  const free = { id: 2, kind: "expense", amountCent: 100, paymentMethod: "bank", bankTransactionId: null } as TransactionListRow;
  const sources = { invoices: [invoice], expenses: [expense], transactions: [linked, free] };

  it("offers expenses and free Vorgänge for money paid out", () => {
    expect(assignableTargets(booking({ openCent: -100 }), sources).map((t) => t.kind)).toEqual(["expense", "transaction"]);
  });

  it("offers invoices in the booking's currency for money received", () => {
    expect(assignableTargets(booking({ openCent: 100 }), sources).map((t) => t.kind)).toEqual(["invoice"]);
    expect(assignableTargets(booking({ openCent: 100, currency: "USD" }), sources)).toEqual([]);
  });

  it("leaves out Vorgänge above what is open", () => {
    expect(assignableTargets(booking({ openCent: -99 }), sources).map((t) => t.kind)).toEqual(["expense"]);
  });
});

describe("texts", () => {
  it("summarise an import", () => {
    expect(importMessage({ added: 3, known: 0, skipped: 0, statementsAdded: 0 })).toBe("3 Umsätze neu");
    expect(importMessage({ added: 1, known: 2, skipped: 1, statementsAdded: 0 })).toBe(
      "1 Umsatz neu, 2 schon vorhanden, 1 ohne Datum übersprungen",
    );
    expect(importMessage({ added: 3, known: 0, skipped: 0, statementsAdded: 1 })).toBe("3 Umsätze neu, 1 Auszugssaldo gespeichert");
    expect(importMessage({ added: 0, known: 3, skipped: 0, statementsAdded: 2 })).toBe("0 Umsätze neu, 3 schon vorhanden, 2 Auszugssalden gespeichert");
  });

  it("name a candidate and what is open on it", () => {
    const invoice = { number: "RE-1", customerName: "Muster GmbH", currency: "EUR", total: 11_900, amountPaidCent: 1_900, creditedCent: 0 } as InvoiceListRow;
    expect(targetLabel({ kind: "invoice", invoice }).replace(/\u00a0/g, " ")).toBe("RE-1 · Muster GmbH · 100,00 € offen");
  });

  it("lead a link to its document", () => {
    expect(linkHref({ kind: "expense", targetId: 7 })).toBe("/expenses/7");
    expect(linkHref({ kind: "transaction", targetId: 3 })).toBe("/transactions/3");
  });

  it("sum money in and out and count what is open", () => {
    const segments = bookingListSummary([
      { amountCent: 11_900, state: "assigned" },
      { amountCent: -5_000, state: "open" },
      { amountCent: -1_000, state: "partial" },
    ]);
    expect(segments.map((s) => s.value?.replace(/\u00a0/g, " "))).toEqual([undefined, "119,00 €", "60,00 €", "2"]);
  });
});

describe("templateParts", () => {
  it("names the template with its vendor, its gross amount and its next due date", () => {
    const parts = templateParts({ name: "Büromiete", vendorName: "Vermieter GmbH", totalCent: 85_000, nextDueDate: BOOKED_ON });

    expect(parts.title).toBe("Büromiete · Vermieter GmbH");
    expect(parts.amount.replace(/\u00a0/g, " ")).toBe("850,00 €, fällig 2.3.2026");
  });
});
