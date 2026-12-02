import { describe, expect, it } from "vitest";
import type { ExpenseListRow } from "$lib/db/expenses";
import type { InvoiceListRow } from "$lib/db/invoices";
import type { RecurringExpenseListRow } from "$lib/db/recurring-expenses";
import type { TransactionListRow } from "$lib/db/transactions";
import {
  bankBookingKey,
  bookingKeys,
  suggestMatches,
  suggestTemplates,
  unambiguousMatch,
  type Booking,
  type MatchBooking,
  type MatchSources,
} from "./match";

const DAY = 86_400;
const BOOKED_ON = 1_779_000_000;

function invoice(overrides: Partial<InvoiceListRow> = {}): InvoiceListRow {
  return {
    id: 1,
    number: "RE-2026-0001",
    status: "sent",
    currency: "EUR",
    isCreditNote: false,
    correctsInvoiceId: null,
    total: 11_900,
    amountPaidCent: 0,
    creditedCent: 0,
    settledByCreditNote: false,
    customerName: "Muster GmbH",
    ...overrides,
  } as InvoiceListRow;
}

function expense(overrides: Partial<ExpenseListRow> = {}): ExpenseListRow {
  return {
    id: 1,
    number: "LR-55123",
    internalNumber: "EX-2026-0001",
    vendorId: 1,
    vendorName: "Papierladen Schmidt",
    status: "open",
    total: 5_950,
    paidCent: 0,
    ...overrides,
  } as ExpenseListRow;
}

function transaction(overrides: Partial<TransactionListRow> = {}): TransactionListRow {
  return {
    id: 1,
    kind: "expense",
    paidAt: BOOKED_ON,
    amountCent: 5_950,
    paymentMethod: "bank",
    bankTransactionId: null,
    description: "Porto",
    ...overrides,
  } as TransactionListRow;
}

function booking(overrides: Partial<MatchBooking> = {}): MatchBooking {
  return {
    bookedOn: BOOKED_ON,
    openCent: 11_900,
    currency: "EUR",
    partyName: "",
    partyIban: null,
    purpose: "",
    ...overrides,
  };
}

function sources(overrides: Partial<MatchSources> = {}): MatchSources {
  return { invoices: [], expenses: [], vendorIbans: new Map(), transactions: [], ...overrides };
}

const confidences = (b: MatchBooking, s: MatchSources) => suggestMatches(b, s).map((c) => c.confidence);

describe("bookingKeys", () => {
  const statementBooking: Booking = {
    valutaDate: "2026-05-17",
    amountCent: -450,
    currency: "EUR",
    partyName: "Bäckerei",
    partyIban: "",
    purpose: "Kartenzahlung",
    transactionId: "NONREF",
    accountIban: "",
  };

  it("keeps the plain key for the first of identical bookings and numbers the others", () => {
    const key = bankBookingKey(statementBooking);
    expect(bookingKeys([statementBooking, statementBooking, statementBooking])).toEqual([key, `${key}#2`, `${key}#3`]);
  });

  it("uses the bank reference when there is one, so a changed purpose keeps the key", () => {
    const withRef = { ...statementBooking, transactionId: "T-1" };
    expect(bankBookingKey({ ...withRef, purpose: "anders" })).toBe(bankBookingKey(withRef));
  });
});

describe("suggestMatches for money received", () => {
  it("matches by invoice number in the purpose with high confidence", () => {
    expect(confidences(booking({ purpose: "Zahlung zu re-2026-0001 danke", openCent: 1 }), sources({ invoices: [invoice()] }))).toEqual([
      "high",
    ]);
  });

  it("does not match a longer number that merely contains the invoice number", () => {
    expect(suggestMatches(booking({ purpose: "RE-2026-00012", openCent: 1 }), sources({ invoices: [invoice()] }))).toEqual([]);
    expect(suggestMatches(booking({ purpose: "XRE-2026-0001", openCent: 1 }), sources({ invoices: [invoice()] }))).toEqual([]);
  });

  it("finds the number again after an occurrence inside a longer one", () => {
    expect(
      confidences(booking({ purpose: "RE-2026-00012, RE-2026-0001", openCent: 1 }), sources({ invoices: [invoice()] })),
    ).toEqual(["high"]);
  });

  it("ignores draft placeholder numbers", () => {
    const draft = invoice({ number: "DRAFT-abcd" });
    expect(suggestMatches(booking({ purpose: "DRAFT-abcd", openCent: 1 }), sources({ invoices: [draft] }))).toEqual([]);
  });

  it("falls back to the open balance within one cent, then to the customer name", () => {
    const partlyPaid = invoice({ total: 10_000, amountPaidCent: 5_000, status: "partial" });
    expect(confidences(booking({ openCent: 5_001 }), sources({ invoices: [partlyPaid] }))).toEqual(["medium"]);
    expect(confidences(booking({ openCent: 1, partyName: "Muster Gmbh & Co KG" }), sources({ invoices: [invoice()] }))).toEqual([
      "low",
    ]);
  });

  it("only considers payable invoices in the booking's currency", () => {
    const invoices = [
      invoice({ status: "paid" }),
      invoice({ id: 2, isCreditNote: true }),
      invoice({ id: 3, settledByCreditNote: true }),
      invoice({ id: 4, currency: "USD" }),
    ];
    expect(suggestMatches(booking(), sources({ invoices }))).toEqual([]);
  });

  it("matches what is still open of a booking another invoice took part of", () => {
    const second = invoice({ id: 2, number: "RE-2026-0002", total: 4_900 });
    const [candidate] = suggestMatches(booking({ openCent: 4_900 }), sources({ invoices: [invoice(), second] }));
    expect(candidate.target).toMatchObject({ kind: "invoice", invoice: { number: "RE-2026-0002" } });
  });
});

describe("suggestMatches for money paid out", () => {
  const paidOut = (overrides: Partial<MatchBooking> = {}) => booking({ openCent: -5_950, ...overrides });

  it("matches the supplier's invoice number or the expense number with high confidence", () => {
    expect(confidences(paidOut({ purpose: "Rechnung LR-55123" }), sources({ expenses: [expense()] }))).toEqual(["high"]);
    expect(confidences(paidOut({ purpose: "EX-2026-0001", openCent: -1 }), sources({ expenses: [expense()] }))).toEqual(["high"]);
  });

  it("matches the vendor's IBAN with the open amount with high confidence", () => {
    const s = sources({ expenses: [expense()], vendorIbans: new Map([[1, "DE89370400440532013000"]]) });
    expect(confidences(paidOut({ partyIban: "DE89370400440532013000" }), s)).toEqual(["high"]);
  });

  it("falls back to the open amount, then to the vendor name", () => {
    expect(confidences(paidOut(), sources({ expenses: [expense()] }))).toEqual(["medium"]);
    expect(confidences(paidOut({ openCent: -1, partyName: "SCHMIDT Papierladen" }), sources({ expenses: [expense()] }))).toEqual([
      "low",
    ]);
  });

  it("matches the rest of a partly paid expense", () => {
    expect(confidences(paidOut({ openCent: -3_950 }), sources({ expenses: [expense({ status: "partial", paidCent: 2_000 })] }))).toEqual([
      "medium",
    ]);
  });

  it("skips paid, cancelled and draft expenses and incoming money", () => {
    const expenses = [expense({ status: "paid" }), expense({ status: "cancelled" }), expense({ status: "draft" })];
    expect(suggestMatches(paidOut(), sources({ expenses }))).toEqual([]);
    expect(suggestMatches(booking({ openCent: 5_950 }), sources({ expenses: [expense()] }))).toEqual([]);
  });
});

describe("suggestMatches for refunds", () => {
  it("suggests a supplier's credit note for money received", () => {
    const credit = expense({ total: -2_380, number: "GS-77" });
    const [candidate] = suggestMatches(booking({ openCent: 2_380, purpose: "Gutschrift GS-77" }), sources({ expenses: [credit] }));
    expect(candidate).toMatchObject({ confidence: "high", target: { kind: "expense" } });
  });

  it("suggests the Stornorechnung for a refund paid out, and no ordinary invoice", () => {
    const creditNote = invoice({ id: 2, number: "RE-2026-0009", isCreditNote: true, total: -11_900 });
    const candidates = suggestMatches(booking({ openCent: -11_900 }), sources({ invoices: [invoice(), creditNote] }));
    expect(candidates.map((c) => (c.target.kind === "invoice" ? c.target.invoice.number : null))).toEqual(["RE-2026-0009"]);
  });
});

describe("suggestMatches with Vorgänge", () => {
  it("suggests a Vorgang over the same amount in the same direction within a week", () => {
    const candidates = suggestMatches(booking({ openCent: -5_950 }), sources({ transactions: [transaction({ paidAt: BOOKED_ON - 6 * DAY })] }));
    expect(candidates.map((c) => [c.target.kind, c.confidence])).toEqual([["transaction", "high"]]);
  });

  it("skips Vorgänge that are linked, paid in cash, in the other direction or too far off", () => {
    const transactions = [
      transaction({ bankTransactionId: "key" }),
      transaction({ id: 2, paymentMethod: "cash" }),
      transaction({ id: 3, kind: "income" }),
      transaction({ id: 4, paidAt: BOOKED_ON + 8 * DAY }),
      transaction({ id: 5, amountCent: 5_951 }),
    ];
    expect(suggestMatches(booking({ openCent: -5_950 }), sources({ transactions }))).toEqual([]);
  });

  it("puts the Vorgang before a merely probable expense", () => {
    const candidates = suggestMatches(booking({ openCent: -5_950 }), sources({ expenses: [expense()], transactions: [transaction()] }));
    expect(candidates.map((c) => c.target.kind)).toEqual(["transaction", "expense"]);
  });
});

describe("unambiguousMatch", () => {
  it("is the one sure candidate, and none when two are sure", () => {
    const one = suggestMatches(booking({ purpose: "RE-2026-0001" }), sources({ invoices: [invoice()] }));
    expect(unambiguousMatch(one)?.confidence).toBe("high");

    const two = suggestMatches(
      booking({ purpose: "RE-2026-0001 RE-2026-0002" }),
      sources({ invoices: [invoice(), invoice({ id: 2, number: "RE-2026-0002" })] }),
    );
    expect(unambiguousMatch(two)).toBeNull();
  });

  it("is none with only probable candidates", () => {
    expect(unambiguousMatch(suggestMatches(booking(), sources({ invoices: [invoice()] })))).toBeNull();
  });
});

function recurringExpense(overrides: Partial<RecurringExpenseListRow> = {}): RecurringExpenseListRow {
  return {
    id: 1,
    name: "Büromiete",
    vendorId: 1,
    vendorName: "Vermieter GmbH",
    totalCent: 5_950,
    active: true,
    nextDueDate: BOOKED_ON,
    lastGeneratedAt: null,
    ...overrides,
  } as RecurringExpenseListRow;
}

describe("suggestTemplates", () => {
  const paidOut = (overrides: Partial<MatchBooking> = {}) => booking({ openCent: -5_950, ...overrides });
  const confidencesOf = (b: MatchBooking, templates: RecurringExpenseListRow[], ibans = new Map<number, string>()) =>
    suggestTemplates(b, templates, sources({ vendorIbans: ibans })).map((c) => c.confidence);

  it("suggests a template of the same gross amount for money paid out", () => {
    const found = suggestTemplates(paidOut(), [recurringExpense()], sources());

    expect(found).toEqual([
      { template: recurringExpense(), confidence: "low", reason: "Betrag entspricht der Vorlage" },
    ]);
  });

  it("ranks the IBAN of the vendor above its name above the amount alone", () => {
    const templates = [
      recurringExpense({ id: 1, vendorId: 1, vendorName: "Andere AG" }),
      recurringExpense({ id: 2, vendorId: 2, vendorName: "Vermieter GmbH" }),
      recurringExpense({ id: 3, vendorId: 3, vendorName: "Dritte KG" }),
    ];
    const ibans = new Map([[3, "DE89370400440532013000"]]);

    const found = suggestTemplates(
      paidOut({ partyName: "Vermieter GmbH Berlin", partyIban: "DE89370400440532013000" }),
      templates,
      sources({ vendorIbans: ibans }),
    );

    expect(found.map((c) => [c.template.id, c.confidence])).toEqual([
      [3, "high"],
      [2, "medium"],
      [1, "low"],
    ]);
  });

  it("tolerates a cent of rounding and nothing more", () => {
    expect(confidencesOf(paidOut({ openCent: -5_951 }), [recurringExpense()])).toEqual(["low"]);
    expect(confidencesOf(paidOut({ openCent: -5_952 }), [recurringExpense()])).toEqual([]);
  });

  it("skips paused templates, credit notes and templates of another amount", () => {
    expect(
      confidencesOf(paidOut(), [
        recurringExpense({ active: false }),
        recurringExpense({ totalCent: -5_950 }),
        recurringExpense({ totalCent: 5_000 }),
      ]),
    ).toEqual([]);
  });

  it("suggests nothing for money received or a booking in another currency", () => {
    expect(confidencesOf(booking({ openCent: 5_950 }), [recurringExpense()])).toEqual([]);
    expect(confidencesOf(paidOut({ currency: "USD" }), [recurringExpense()])).toEqual([]);
  });

  it("uses what is still open of a partly assigned booking", () => {
    expect(confidencesOf(paidOut({ openCent: -2_000 }), [recurringExpense()])).toEqual([]);
  });

  it("leaves a template out while an open expense of its vendor fits the amount", () => {
    const open = sources({ expenses: [expense({ vendorId: 1, total: 5_950 })] });
    const otherVendor = sources({ expenses: [expense({ vendorId: 2, total: 5_950 })] });

    expect(suggestTemplates(paidOut(), [recurringExpense()], open)).toEqual([]);
    expect(suggestTemplates(paidOut(), [recurringExpense()], otherVendor)).toHaveLength(1);
  });

  it("leaves a template out for a booking in a period it has generated", () => {
    const generated = recurringExpense({ nextDueDate: BOOKED_ON + 30 * DAY, lastGeneratedAt: BOOKED_ON - DAY });

    expect(confidencesOf(paidOut(), [generated])).toEqual([]);
    expect(confidencesOf(paidOut(), [{ ...generated, lastGeneratedAt: null }])).toEqual(["low"]);
  });
});
