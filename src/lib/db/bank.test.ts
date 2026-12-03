import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "./sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("./client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./client")>()),
  ...(await import("./sqlite-test-db")).sqliteClient(sqlite),
}));

import {
  assignBookingToExpense,
  assignBookingToInvoice,
  bookingState,
  countOpenBankBookings,
  createExpenseFromTemplate,
  getBankBooking,
  importBankBookings,
  linkBookingToTransaction,
  listBankAccounts,
  listBankBookings,
  listBookingLinks,
  loadAllBookingLinks,
  setBankBookingIgnored,
  unlinkBankBooking,
} from "./bank";
import { addExpenseDiscount } from "./expense-discounts";
import { DISCOUNT_BLOCKS_PAYMENTS } from "./expense-payments";
import { createRecurringExpense, listRecurringExpenses, type RecurringExpenseFormInput } from "./recurring-expenses";
import { bankBookingKey, suggestTemplates, type Booking } from "$lib/bank/match";
import type { ParsedStatement } from "$lib/bank/statement-check";
import { toUnix } from "$lib/utils/date";

const db = () => sqlite.current!;
const IBAN = "DE02120300000000202051";

function booking(overrides: Partial<Booking> = {}): Booking {
  return {
    valutaDate: "2026-03-02",
    amountCent: 11_900,
    currency: "EUR",
    partyName: "Kunde GmbH",
    partyIban: "DE89370400440532013000",
    purpose: "RE-2026-0001",
    transactionId: "ref-1",
    accountIban: IBAN,
    ...overrides,
  };
}

function seedInvoice(number: string, total: number, currency = "EUR"): number {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total, currency)
       VALUES (?, 1, '{"name":"Kunde GmbH"}', 100, 100, 'sent', ?, 0, ?, ?)`,
    )
    .run(number, total, total, currency);
  return Number(lastInsertRowid);
}

function seedExpense(total: number): number {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total)
       VALUES (?, 1, 100, 'open', ?, 0, ?)`,
    )
    .run(`EX-2026-${total}`, total, total);
  return Number(lastInsertRowid);
}

function seedTransaction(kind: string, amountCent: number, paymentMethod = "bank"): number {
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO transactions (kind, paid_at, amount_cent, payment_method, description) VALUES (?, 100, ?, ?, 'Porto')")
    .run(kind, amountCent, paymentMethod);
  return Number(lastInsertRowid);
}

function statement(overrides: Partial<ParsedStatement> = {}): ParsedStatement {
  return {
    accountIban: IBAN,
    currency: "EUR",
    statementRef: "STARTUMSE",
    sequenceNumber: "0/1",
    openingDate: "2026-03-01",
    openingCent: 100_000,
    closingDate: "2026-03-31",
    closingCent: 111_900,
    bookingsSumCent: 11_900,
    ...overrides,
  };
}

const storedStatements = () => db().prepare("SELECT * FROM bank_statements ORDER BY id").all() as Record<string, unknown>[];

async function onlyBooking() {
  const [row] = await listBankBookings();
  return row;
}

const status = (table: string, id: number) =>
  (db().prepare(`SELECT status FROM ${table} WHERE id = ?`).all(id) as { status: string }[])[0].status;

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().prepare("INSERT INTO vendors (vendor_number, name) VALUES ('L-0001', 'Papierladen')").run();
  db().prepare("INSERT INTO customers (customer_number, name) VALUES ('K-0001', 'Kunde GmbH')").run();
});

describe("bookingState", () => {
  it.each([
    [11_900, 0, false, "open"],
    [11_900, 5_000, false, "partial"],
    [11_900, 11_900, false, "assigned"],
    [-5_000, -5_000, false, "assigned"],
    [11_900, 0, true, "ignored"],
  ])("amount %i with %i assigned (ignored: %s) is %s", (amount, assigned, ignored, state) => {
    expect(bookingState(amount, assigned, ignored)).toBe(state);
  });
});

describe("importBankBookings", () => {
  it("stores the bookings with their account and recognises them on the next import", async () => {
    expect(await importBankBookings([booking(), booking({ transactionId: "ref-2", amountCent: -5_000 })], "camt053")).toEqual({
      added: 2,
      known: 0,
      skipped: 0,
      statementsAdded: 0,
    });
    expect(await importBankBookings([booking()], "camt053")).toEqual({ added: 0, known: 1, skipped: 0, statementsAdded: 0 });

    expect(await listBankAccounts()).toMatchObject([{ iban: IBAN, name: "Konto …2051" }]);
    const rows = await listBankBookings();
    // Newest first: on the same day the later booking of the statement leads.
    expect(rows.map((r) => [r.amountCent, r.accountName, r.state])).toEqual([
      [-5_000, "Konto …2051", "open"],
      [11_900, "Konto …2051", "open"],
    ]);
  });

  it("keeps two identical bookings of one statement apart", async () => {
    const card = booking({ transactionId: "NONREF", amountCent: -450, purpose: "Kartenzahlung" });

    expect((await importBankBookings([card, card], "camt053")).added).toBe(2);
    expect((await importBankBookings([card, card], "camt053")).known).toBe(2);
  });

  it("stores a statement longer than one batch completely", async () => {
    const many = Array.from({ length: 120 }, (_, i) => booking({ transactionId: `ref-${i}`, amountCent: 100 + i }));

    expect(await importBankBookings(many, "camt053")).toEqual({ added: 120, known: 0, skipped: 0, statementsAdded: 0 });
    expect(await importBankBookings(many.slice(100), "camt053")).toEqual({ added: 0, known: 20, skipped: 0, statementsAdded: 0 });
    expect(await listBankBookings()).toHaveLength(120);
  });

  it("stores the balances of the statements with the account of their IBAN and keeps a re-import to one row", async () => {
    const result = await importBankBookings([booking()], "camt053", [statement()]);

    expect(result.statementsAdded).toBe(1);
    expect(storedStatements()).toMatchObject([
      {
        account_id: (await listBankAccounts())[0].id,
        source: "camt053",
        currency: "EUR",
        statement_ref: "STARTUMSE 0/1",
        opening_date: toUnix(new Date(2026, 2, 1)),
        opening_cent: 100_000,
        closing_date: toUnix(new Date(2026, 2, 31)),
        closing_cent: 111_900,
        bookings_sum_cent: 11_900,
      },
    ]);

    expect((await importBankBookings([booking()], "camt053", [statement()])).statementsAdded).toBe(0);
    expect(storedStatements()).toHaveLength(1);
  });

  it("stores several statements of one file, each on its own account, with a negative balance as it is", async () => {
    const other = "DE89370400440532013000";
    const result = await importBankBookings([], "mt940", [
      statement({ statementRef: "A" }),
      statement({ accountIban: other, openingCent: -2_050, closingCent: -2_475, bookingsSumCent: -425 }),
    ]);

    expect(result.statementsAdded).toBe(2);
    expect(await listBankAccounts()).toHaveLength(2);
    expect(storedStatements().map((r) => [r.opening_cent, r.closing_cent])).toEqual([
      [100_000, 111_900],
      [-2_050, -2_475],
    ]);
  });

  it("stores a statement of another period although the bank reuses the statement id", async () => {
    await importBankBookings([], "mt940", [statement()]);

    const april = statement({ openingDate: "2026-03-31", openingCent: 111_900, closingDate: "2026-04-30", closingCent: 120_000, bookingsSumCent: 8_100 });
    expect((await importBankBookings([], "mt940", [april])).statementsAdded).toBe(1);
    expect(storedStatements()).toHaveLength(2);
  });

  it("does not store a statement without an account or without dates", async () => {
    const result = await importBankBookings([], "camt053", [statement({ accountIban: "" }), statement({ closingDate: "" })]);

    expect(result.statementsAdded).toBe(0);
    expect(storedStatements()).toEqual([]);
  });

  it("skips bookings without a date", async () => {
    expect(await importBankBookings([booking({ valutaDate: "" })], "mt940")).toEqual({ added: 0, known: 0, skipped: 1, statementsAdded: 0 });
  });

  it("shows a booking a former import already paid an invoice with as assigned", async () => {
    const invoiceId = seedInvoice("RE-2026-0001", 11_900);
    db()
      .prepare("INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent, bank_transaction_id) VALUES (?, 1, 11900, ?)")
      .run(invoiceId, bankBookingKey(booking()));

    await importBankBookings([booking()], "camt053");

    expect((await onlyBooking()).state).toBe("assigned");
  });
});

describe("assigning a booking", () => {
  it("pays several invoices from one collective transfer", async () => {
    const first = seedInvoice("RE-2026-0001", 7_000);
    const second = seedInvoice("RE-2026-0002", 4_900);
    await importBankBookings([booking()], "camt053");
    const { id } = await onlyBooking();

    await assignBookingToInvoice(id, first);
    expect(await getBankBooking(id)).toMatchObject({ state: "partial", openCent: 4_900 });
    await assignBookingToInvoice(id, second);

    expect(await getBankBooking(id)).toMatchObject({ state: "assigned", openCent: 0 });
    expect([status("invoices", first), status("invoices", second)]).toEqual(["paid", "paid"]);
    const { bookingKey } = await onlyBooking();
    expect((await listBookingLinks(bookingKey)).map((l) => [l.label, l.amountCent])).toEqual([
      ["RE-2026-0001", 7_000],
      ["RE-2026-0002", 4_900],
    ]);
    expect((await loadAllBookingLinks()).get(bookingKey)?.map((l) => l.targetId)).toEqual([first, second]);
  });

  it("records a partial payment when the booking is less than the invoice", async () => {
    const invoiceId = seedInvoice("RE-2026-0001", 20_000);
    await importBankBookings([booking()], "camt053");

    await assignBookingToInvoice((await onlyBooking()).id, invoiceId);

    expect(status("invoices", invoiceId)).toBe("partial");
    expect((await onlyBooking()).state).toBe("assigned");
  });

  it("refuses an invoice in another currency, and money paid out for an invoice", async () => {
    const usd = seedInvoice("RE-2026-0003", 11_900, "USD");
    await importBankBookings([booking(), booking({ transactionId: "ref-2", amountCent: -100 })], "camt053");
    const [incoming, outgoing] = (await listBankBookings()).sort((a, b) => b.amountCent - a.amountCent);

    await expect(assignBookingToInvoice(incoming.id, usd)).rejects.toThrow("lautet auf USD");
    await expect(assignBookingToInvoice(outgoing.id, usd)).rejects.toThrow("Geldausgang");
  });

  it("pays an expense from money paid out", async () => {
    const expenseId = seedExpense(5_000);
    await importBankBookings([booking({ amountCent: -5_000 })], "camt053");

    await assignBookingToExpense((await onlyBooking()).id, expenseId);

    expect(status("expenses", expenseId)).toBe("paid");
    expect((await onlyBooking()).state).toBe("assigned");
  });

  it("links a Vorgang in the booking's direction and up to its open amount", async () => {
    await importBankBookings([booking({ amountCent: -5_000 })], "camt053");
    const { id } = await onlyBooking();

    await expect(linkBookingToTransaction(id, seedTransaction("income", 5_000))).rejects.toThrow("Geldausgang");
    await expect(linkBookingToTransaction(id, seedTransaction("expense", 6_000))).rejects.toThrow("höher als");
    await expect(linkBookingToTransaction(id, seedTransaction("expense", 5_000, "cash"))).rejects.toThrow("bar");
    await linkBookingToTransaction(id, seedTransaction("private_withdrawal", 5_000));

    expect((await onlyBooking()).state).toBe("assigned");
  });

  it("refuses a fully assigned or ignored booking", async () => {
    const expenseId = seedExpense(5_000);
    await importBankBookings([booking({ amountCent: -5_000 })], "camt053");
    const { id } = await onlyBooking();
    await setBankBookingIgnored(id, true, "Umbuchung aufs Tagesgeld");

    await expect(assignBookingToExpense(id, expenseId)).rejects.toThrow("kein Betriebsvorgang");
    expect(await onlyBooking()).toMatchObject({ state: "ignored", note: "Umbuchung aufs Tagesgeld" });
  });
});

describe("assigning a refund", () => {
  it("books money received from a supplier on its credit note", async () => {
    const creditId = seedExpense(-2_380);
    await importBankBookings([booking({ amountCent: 2_380, purpose: "Gutschrift" })], "camt053");

    await assignBookingToExpense((await onlyBooking()).id, creditId);

    expect(status("expenses", creditId)).toBe("paid");
    expect((await onlyBooking()).state).toBe("assigned");
  });

  it("books a refund paid out on the Stornorechnung", async () => {
    const { lastInsertRowid } = db()
      .prepare(
        `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total, is_credit_note)
         VALUES ('RE-2026-0009', 1, '{"name":"Kunde GmbH"}', 100, 100, 'sent', -11900, 0, -11900, 1)`,
      )
      .run();
    const creditNoteId = Number(lastInsertRowid);
    await importBankBookings([booking({ amountCent: -11_900, purpose: "Erstattung" })], "camt053");
    const { id, bookingKey } = await onlyBooking();

    await assignBookingToInvoice(id, creditNoteId);

    expect(status("invoices", creditNoteId)).toBe("paid");
    expect((await onlyBooking()).state).toBe("assigned");
    expect((await listBookingLinks(bookingKey)).map((l) => l.amountCent)).toEqual([-11_900]);
  });

  it("refuses an expense in the wrong direction", async () => {
    const expenseId = seedExpense(5_000);
    await importBankBookings([booking({ amountCent: 5_000 })], "camt053");

    await expect(assignBookingToExpense((await onlyBooking()).id, expenseId)).rejects.toThrow("Geldeingang bezahlt keine Ausgabe");
  });
});

describe("unlinkBankBooking", () => {
  it("removes nothing while one of the paid expenses carries a discount", async () => {
    const paidInFull = seedExpense(5_000);
    const discounted = seedExpense(1_100);
    await importBankBookings([booking({ amountCent: -6_000 })], "camt053");
    const { id } = await onlyBooking();
    await assignBookingToExpense(id, paidInFull);
    await assignBookingToExpense(id, discounted);
    await addExpenseDiscount(discounted, 200);

    await expect(unlinkBankBooking(id)).rejects.toThrow(DISCOUNT_BLOCKS_PAYMENTS);

    expect((await onlyBooking()).state).toBe("assigned");
    expect([status("expenses", paidInFull), status("expenses", discounted)]).toEqual(["paid", "paid"]);
  });

  it("removes the payments, keeps the Vorgang and reopens everything", async () => {
    const invoiceId = seedInvoice("RE-2026-0001", 10_000);
    const transactionId = seedTransaction("income", 1_900);
    await importBankBookings([booking()], "camt053");
    const { id } = await onlyBooking();
    await assignBookingToInvoice(id, invoiceId);
    await linkBookingToTransaction(id, transactionId);
    expect((await onlyBooking()).state).toBe("assigned");

    await unlinkBankBooking(id);

    expect((await onlyBooking()).state).toBe("open");
    expect(status("invoices", invoiceId)).toBe("sent");
    expect(db().prepare("SELECT bank_transaction_id FROM transactions WHERE id = ?").all(transactionId)).toEqual([
      { bank_transaction_id: null },
    ]);
  });
});

describe("listBankBookings and countOpenBankBookings", () => {
  it("filter by what still needs a decision", async () => {
    const expenseId = seedExpense(5_000);
    await importBankBookings(
      [
        booking(),
        booking({ transactionId: "ref-2", amountCent: -5_000, purpose: "Toner" }),
        booking({ transactionId: "ref-3", amountCent: -200, purpose: "Umbuchung" }),
      ],
      "camt053",
    );
    const rows = await listBankBookings();
    await assignBookingToExpense(rows.find((r) => r.amountCent === -5_000)!.id, expenseId);
    await setBankBookingIgnored(rows.find((r) => r.amountCent === -200)!.id, true);

    expect(await countOpenBankBookings()).toBe(1);
    expect((await listBankBookings({ state: "todo" })).map((r) => r.amountCent)).toEqual([11_900]);
    expect((await listBankBookings({ state: "assigned" })).map((r) => r.amountCent)).toEqual([-5_000]);
    expect((await listBankBookings({ state: "ignored" })).map((r) => r.amountCent)).toEqual([-200]);
    expect((await listBankBookings({ search: "toner" })).map((r) => r.amountCent)).toEqual([-5_000]);
    expect(await listBankBookings({ year: 2025 })).toEqual([]);
  });
});

describe("createExpenseFromTemplate", () => {
  const day = (month: number, date: number) => toUnix(new Date(2026, month - 1, date));
  const rentTemplate = (overrides: Partial<RecurringExpenseFormInput> = {}) =>
    createRecurringExpense({
      name: "Büromiete",
      vendorId: 1,
      interval: "monthly",
      startDate: day(3, 1),
      paymentTermsDays: 14,
      reverseChargeType: "none",
      supplyKind: "services",
      notes: null,
      pdfPath: null,
      active: true,
      items: [{ description: "Miete", category: null, datevAccount: null, quantity: 1, unit: "Monat", unitPrice: 10_000, vatRate: 19, reverseChargeRate: 19 }],
      ...overrides,
    });
  const rentBooking = (overrides: Partial<Booking> = {}) =>
    importBankBookings([booking({ amountCent: -11_900, partyName: "Vermieter", purpose: "Miete März", valutaDate: "2026-03-03", ...overrides })], "camt053");
  const expenses = () =>
    db().prepare("SELECT id, issue_date, status, total FROM expenses ORDER BY id").all() as { id: number; issue_date: number; status: string; total: number }[];
  const templateSchedule = (id: number) =>
    db().prepare("SELECT next_due_date FROM recurring_expenses WHERE id = ?").all(id)[0] as { next_due_date: number };

  it("creates the expense on the booking date, pays it with the booking and advances the template", async () => {
    const templateId = await rentTemplate();
    await rentBooking();
    const { id: bookingId } = await onlyBooking();

    const expenseId = await createExpenseFromTemplate(bookingId, templateId);

    expect(expenses()).toEqual([{ id: expenseId, issue_date: day(3, 3), status: "paid", total: 11_900 }]);
    expect((await onlyBooking()).state).toBe("assigned");
    expect((await listBookingLinks((await onlyBooking()).bookingKey)).map((l) => [l.kind, l.targetId])).toEqual([["expense", expenseId]]);
    expect(templateSchedule(templateId).next_due_date).toBe(day(4, 1));
  });

  it("is suggested for the stored booking of the same amount, and only for that one", async () => {
    const templateId = await rentTemplate();
    await rentBooking();
    await importBankBookings([booking({ amountCent: -4_200, transactionId: "ref-5", valutaDate: "2026-03-05" })], "camt053");
    const templates = await listRecurringExpenses();
    const bookings = await listBankBookings();

    const suggestedFor = (cent: number) =>
      suggestTemplates(bookings.find((b) => b.amountCent === cent)!, templates, { expenses: [], vendorIbans: new Map() }).map(
        (c) => c.template.id,
      );

    expect(suggestedFor(-11_900)).toEqual([templateId]);
    expect(suggestedFor(-4_200)).toEqual([]);
  });

  it("takes the expense back when paying it with the booking fails", async () => {
    const templateId = await rentTemplate();
    await rentBooking();
    const { id: bookingId } = await onlyBooking();
    sqlite.beforeExecute = (query) => {
      if (query.includes("INSERT INTO expense_payments")) throw new Error("disk full");
    };

    try {
      await expect(createExpenseFromTemplate(bookingId, templateId)).rejects.toThrow("disk full");
    } finally {
      sqlite.beforeExecute = null;
    }

    expect(expenses()).toEqual([]);
    expect(templateSchedule(templateId).next_due_date).toBe(day(3, 1));
    expect((await onlyBooking()).state).toBe("open");
  });

  it("does not move the schedule of a template that is not due yet", async () => {
    const templateId = await rentTemplate({ startDate: day(4, 1) });
    await rentBooking();

    await createExpenseFromTemplate((await onlyBooking()).id, templateId);

    expect(templateSchedule(templateId).next_due_date).toBe(day(4, 1));
    expect(expenses()).toHaveLength(1);
  });

  it("creates nothing the second time, because the booking is assigned by then", async () => {
    const templateId = await rentTemplate();
    await rentBooking();
    const { id: bookingId } = await onlyBooking();

    const results = await Promise.allSettled([
      createExpenseFromTemplate(bookingId, templateId),
      createExpenseFromTemplate(bookingId, templateId),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    await expect(createExpenseFromTemplate(bookingId, templateId)).rejects.toThrow("bereits vollständig zugeordnet");

    expect(expenses()).toHaveLength(1);
  });

  it("only pays with money paid out, and not with an ignored booking", async () => {
    const templateId = await rentTemplate();
    await rentBooking({ amountCent: 11_900 });
    const { id: incomingId } = await onlyBooking();
    await expect(createExpenseFromTemplate(incomingId, templateId)).rejects.toThrow("Geldausgang");

    await importBankBookings([booking({ amountCent: -11_900, transactionId: "ref-9", valutaDate: "2026-03-04" })], "camt053");
    const outgoing = (await listBankBookings()).find((b) => b.amountCent < 0)!;
    await setBankBookingIgnored(outgoing.id, true);
    await expect(createExpenseFromTemplate(outgoing.id, templateId)).rejects.toThrow("kein Betriebsvorgang");

    expect(expenses()).toEqual([]);
  });
});
