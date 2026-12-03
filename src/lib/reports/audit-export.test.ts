import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import type { Booking } from "$lib/bank/match";
import { createAsset } from "$lib/db/assets";
import { importBankBookings, setBankBookingIgnored } from "$lib/db/bank";
import { addExpenseDiscount } from "$lib/db/expense-discounts";
import { addExpensePayment, payExpenseInFull } from "$lib/db/expense-payments";
import { createExpense, deleteExpense } from "$lib/db/expenses";
import { addPayment } from "$lib/db/invoice-payments";
import { cancelInvoice, createCreditNoteFromInvoice, createInvoice, deleteInvoice, issueInvoice, reopenDraft, updateInvoice } from "$lib/db/invoices";
import { wipeTables } from "$lib/db/danger";
import { createCustomer, createVendor, deleteCustomer } from "$lib/db/queries";
import { createTransaction, deleteTransaction } from "$lib/db/transactions";
import { loadAuditData } from "$lib/export/gdpdu/load";
import { MAX_DESCRIPTION_LENGTH, type ColumnDescription, type TableDescription } from "$lib/export/gdpdu/standard";
import { auditTables, invoiceRates, type AuditData } from "$lib/export/gdpdu/tables";
import { buildAuditExport, loadAuditExport } from "./audit-export";

const YEAR = 2025;
const db = () => sqlite.current!;
const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);
/**
 * Noon of a local day. SQLite's localtime, which selects the Vorgänge of a year, ignores the IANA name in the
 * TZ=Europe/Berlin the test config sets when it runs on Windows, so a local midnight would fall on the day before.
 */
const noon = (year: number, month: number, day: number) => at(year, month, day) + 12 * 3600;
const rows = <T>(query: string, ...bindings: (string | number)[]) => db().prepare(query).all(...bindings) as T[];

const TABLE_FILES = [
  "Kunden.csv",
  "Lieferanten.csv",
  "Rechnungen.csv",
  "Rechnungssteuersaetze.csv",
  "Rechnungspositionen.csv",
  "Zahlungseingaenge.csv",
  "Ausgaben.csv",
  "Ausgabenpositionen.csv",
  "Ausgabenzahlungen.csv",
  "Skonti.csv",
  "Vorgaenge.csv",
  "Anlagen.csv",
  "Bankumsaetze.csv",
  "Aenderungsprotokoll.csv",
];

// --- reading the delivery back ---

type CsvRecord = Record<string, string>;

/** The fields of one CSV record as written: text still in its quotes, a semicolon inside quotes kept. */
function splitFields(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;
  for (const character of line) {
    if (character === '"') quoted = !quoted;
    if (character === ";" && !quoted) {
      fields.push(current);
      current = "";
    } else {
      current += character;
    }
  }
  fields.push(current);
  return fields;
}

const csvLines = (csv: string): string[][] => {
  const lines = csv.split("\r\n");
  expect(lines.pop()).toBe("");
  return lines.map(splitFields);
};

function parse(csv: string): CsvRecord[] {
  const [header, ...records] = csvLines(csv);
  return records.map((fields) => Object.fromEntries(header.map((name, i) => [name, fields[i]])));
}

/** A text field without its quotes. */
const text = (field: string) => field.slice(1, -1);

const DATE_FIELD = /^\d{2}\.\d{2}\.\d{4}$/;
const numberField = (places: number) => new RegExp(places === 0 ? /^-?\d+$/ : `^-?\\d+,\\d{${places}}$`);

function conforms(column: ColumnDescription, field: string): boolean {
  switch (column.type.kind) {
    case "text":
      return field.length >= 2 && field.startsWith('"') && field.endsWith('"') && !text(field).includes('"');
    case "date":
      return field === "" || DATE_FIELD.test(field);
    case "number":
      return field === "" || numberField(column.type.places).test(field);
  }
}

// --- a year of data, written through the db layer ---

const CUSTOMER_NAME = 'Müller "Bau"; GmbH';
const ASSET_CATEGORY = "Anlagegut (wird abgeschrieben)";
const INVOICE_LINE = 'Beratung; "Teil 1"\nZeile 2';

type Ymd = [number, number, number];
type Line = [quantity: number, unitPrice: number, vatRate: number];

async function seed() {
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");

  const base = { contactPerson: null, street: "Hauptstr. 1", postalCode: "10115", city: "Berlin", country: "DE", email: null, phone: null, vatId: null, notes: null };
  const customerId = await createCustomer({ ...base, name: CUSTOMER_NAME, vatId: "DE123456789", leitwegId: null, receivesXrechnung: false, followUpDate: null });
  const otherCustomerId = await createCustomer({ ...base, name: "Ohne Rechnung", leitwegId: null, receivesXrechnung: false, followUpDate: null });
  const vendorId = await createVendor({ ...base, name: "Papierladen", bankName: null, bankIban: "DE02120300000000202051", bankBic: null, defaultCategory: null });
  await createVendor({ ...base, name: "Ohne Ausgabe", bankName: null, bankIban: null, bankBic: null, defaultCategory: null });

  const invoice = async (issue: Ymd, lines: Line[], issued = true, extra: Partial<Parameters<typeof createInvoice>[0]> = {}) => {
    const id = await createInvoice({
      customerId,
      issueDate: at(...issue),
      deliveryDate: null,
      dueDate: at(...issue),
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none",
      supplyKind: "services",
      items: lines.map(([quantity, unitPrice, vatRate]) => ({ description: "Beratung", quantity, unit: "h", unitPrice, vatRate })),
      ...extra,
    });
    if (issued) await issueInvoice(id, at(...issue));
    return id;
  };
  const creditNoteOn = async (originalId: number, issue: Ymd) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(issue[0], issue[1] - 1, issue[2], 12));
    const id = await createCreditNoteFromInvoice(originalId);
    vi.useRealTimers();
    await issueInvoice(id, at(...issue));
    return id;
  };
  const pay = (invoiceId: number, paidAt: Ymd, amountCent: number, eurAmountCent?: number) =>
    addPayment({ invoiceId, paidAt: at(...paidAt), amountCent, eurAmountCent });

  // Issued the year before, paid in three parts around the turn of the year: only the middle one is in the year.
  const priorYear = await invoice([YEAR - 1, 12, 20], [[1, 10_000, 19]]);
  await pay(priorYear, [YEAR - 1, 12, 31], 2_000);
  await pay(priorYear, [YEAR, 1, 1], 4_000);
  await pay(priorYear, [YEAR + 1, 1, 1], 5_900);

  // First and last day of the year; the first has a text that has to be cleaned for the CSV.
  await invoice([YEAR, 1, 1], [], true, {
    items: [{ description: INVOICE_LINE, longDescription: "Lang; text", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
  });
  const lastDay = await invoice([YEAR, 12, 31], [[1, 10_000, 19]]);
  await pay(lastDay, [YEAR, 12, 31], 1_000);
  await pay(lastDay, [YEAR + 1, 1, 1], 10_900);
  await invoice([YEAR - 1, 12, 31], [[1, 10_000, 19]]); // the day before, unpaid
  await invoice([YEAR + 1, 1, 1], [[1, 10_000, 19]]); // the day after

  // 100,00 at 19 % and 2 x 50,00 at 7 %: 226,00 gross, one payment in the year, then a credit note.
  const mixed = await invoice([YEAR, 3, 10], [[1, 10_000, 19], [2, 5_000, 7]]);
  await pay(mixed, [YEAR, 4, 1], 5_000);
  const creditNote = await creditNoteOn(mixed, [YEAR, 6, 15]);

  // A credit note of the year whose original was issued the year before and is not in the delivery.
  const foreignOriginal = await invoice([YEAR - 1, 11, 10], [[1, 10_000, 19]]);
  const creditNoteOfOtherYear = await creditNoteOn(foreignOriginal, [YEAR, 2, 1]);

  // 119,00 USD at 1,0850: 60,00 USD paid, worth 55,30 EUR.
  const foreign = await invoice([YEAR, 7, 1], [[1, 10_000, 19]], true, { currency: "USD", exchangeRate: "1.0850", eurTotalCent: 10_968 });
  await pay(foreign, [YEAR, 7, 20], 6_000, 5_530);

  // Reopened for editing: a draft again, but it keeps its number.
  const reopened = await invoice([YEAR, 8, 1], [[1, 10_000, 19]]);
  await reopenDraft(reopened);

  const draft = await invoice([YEAR, 5, 2], [[1, 10_000, 19]], false);
  await cancelInvoice(await invoice([YEAR, 5, 3], [[1, 10_000, 19]], false)); // discarded draft: cancelled, still without a number

  const expense = (issue: Ymd, categoryId = 1, description = "Papier", reverseChargeType: "none" | "intra_eu" = "none") =>
    createExpense({
      number: "R-1",
      vendorId,
      issueDate: at(...issue),
      dueDate: null,
      notes: null,
      reverseChargeType,
      supplyKind: "services",
      pdfPath: null,
      items: [{ description, category: null, categoryId, datevAccount: null, quantity: 1, unit: "Stk", unitPrice: 10_000, vatRate: 19, reverseChargeRate: 7 }],
    });

  const paidInYear = await expense([YEAR, 2, 3]);
  await payExpenseInFull(paidInYear, at(YEAR, 3, 1));
  // Issued the year before, 116,62 paid and 2,38 Skonto in the year.
  const withDiscount = await expense([YEAR - 1, 11, 5]);
  await addExpensePayment({ expenseId: withDiscount, paidAt: at(YEAR, 2, 10), amountCent: 11_662 });
  await addExpenseDiscount(withDiscount, at(YEAR, 2, 12));
  const paidNextYear = await expense([YEAR, 12, 30]);
  await payExpenseInFull(paidNextYear, at(YEAR + 1, 1, 4));
  const earlier = await expense([YEAR - 1, 6, 1]);
  await payExpenseInFull(earlier, at(YEAR - 1, 7, 1));
  const [assetCategory] = rows<{ id: number }>("SELECT id FROM expense_categories WHERE name = ?", ASSET_CATEGORY);
  await expense([YEAR, 4, 4], assetCategory.id, "Notebook");
  // The item rows default to 19 % (here set to 7 %); only the reverse-charge expense owes it.
  await expense([YEAR, 9, 9], 1, "Lizenz", "intra_eu");

  const asset = (name: string, acquiredOn: number) =>
    createAsset({
      name,
      group: "other",
      method: "linear",
      acquiredOn,
      contributed: false,
      costCent: 150_000,
      includedVatCent: 0,
      usefulLifeYears: 3,
      buildingRateBp: null,
      drive: null,
      specialDepreciation: [],
      expenseId: null,
      disposedOn: null,
      disposalKind: null,
      disposalProceedsCent: null,
      disposalVatRate: null,
      notes: null,
    });
  await asset("Notebook", at(YEAR, 2, 3));
  await asset("Zu spät", at(YEAR + 1, 3, 1));

  const transaction = (paidAt: number, description: string, extra: Partial<Parameters<typeof createTransaction>[0]> = {}) =>
    createTransaction({
      kind: "expense",
      paidAt,
      amountCent: 1_190,
      vatRate: 19,
      categoryId: 1,
      taxType: null,
      periodYear: null,
      periodQuarter: null,
      booksInPriorYear: false,
      paymentMethod: "cash",
      counterparty: 'Park"haus',
      description,
      notes: null,
      pdfPath: null,
      ...extra,
    });
  const priorYearVat = (periodYear: number) => ({
    kind: "tax_payment" as const,
    taxType: "vat" as const,
    periodYear,
    periodQuarter: 4,
    booksInPriorYear: true,
    categoryId: null,
    vatRate: 0,
  });
  await transaction(noon(YEAR, 1, 1), "Neujahr");
  await transaction(noon(YEAR, 3, 4), "Parken; Tag 1");
  await transaction(noon(YEAR, 12, 31), "Silvester");
  await transaction(noon(YEAR + 1, 1, 1), "Nächstes Jahr");
  // Paid in the first ten days of January and counted for the year before.
  await transaction(noon(YEAR + 1, 1, 8), "USt Q4", priorYearVat(YEAR));
  await transaction(noon(YEAR, 1, 5), "USt Q4 Vorjahr", priorYearVat(YEAR - 1));

  const booking = (valutaDate: string, transactionId: string, amountCent: number): Booking => ({
    valutaDate,
    amountCent,
    currency: "EUR",
    partyName: "Kunde",
    partyIban: "DE89370400440532013000",
    purpose: "RE",
    transactionId,
    accountIban: "DE02120300000000202051",
  });
  await importBankBookings(
    [booking("2025-03-02", "a", 5_000), booking("2025-12-31", "b", -1_190), booking("2026-01-01", "c", 100), booking("2025-06-01", "private", -999)],
    "camt053",
  );
  const [privateBooking] = rows<{ id: number }>("SELECT id FROM bank_transactions WHERE amount_cent = -999");
  await setBankBookingIgnored(privateBooking.id, true, "privat");

  return { customerId, otherCustomerId, mixed, creditNote, creditNoteOfOtherYear, priorYear, draft, paidInYear, reopened };
}

/**
 * The log is append-only, and its triggers stamp the real clock, so entries of the test year are written
 * directly (a plain INSERT is allowed) in the shape the triggers write.
 */
function logEntry(changedAt: number, table: string, rowId: number, values: object, options: { parentId?: number; action?: string; old?: object } = {}) {
  db()
    .prepare("INSERT INTO audit_log (changed_at, table_name, row_id, parent_id, action, old_values, new_values) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(changedAt, table, rowId, options.parentId ?? null, options.action ?? "insert", options.old ? JSON.stringify(options.old) : null, JSON.stringify(values));
}

const values = (records: CsvRecord[], column: string) => records.map((record) => record[column]);

const customerNumberOf = (customerId: number) =>
  rows<{ customer_number: string }>("SELECT customer_number FROM customers WHERE id = ?", customerId)[0].customer_number;

async function delivery(year = YEAR) {
  const data = await loadAuditData(year);
  const tables = auditTables(data);
  const byFile = new Map(tables.map((table) => [table.description.file, table]));
  const records = (file: string) => parse(byFile.get(file)!.csv);
  return { data, tables, records };
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
});

afterEach(() => {
  vi.useRealTimers();
});

const byDate = (records: CsvRecord[], date: string) => records.find((record) => record["Rechnungsdatum"] === date)!;
const belegColumns = (names: string[], record: CsvRecord) => names.map((name) => text(record[`${name} (Beleg)`]));

describe("what a year of the Datenüberlassung holds", () => {
  it("takes the invoices with a number issued or paid in the year, from the first to the last day, and no draft", async () => {
    await seed();
    const { records } = await delivery();

    const invoices = records("Rechnungen.csv");

    expect(invoices.map((i) => [text(i["Art"]), i["Rechnungsdatum"], text(i["Status"])])).toEqual([
      ["Rechnung", "20.12.2024", "Bezahlt"],
      ["Rechnung", "01.01.2025", "Versendet"],
      ["Stornorechnung", "01.02.2025", "Versendet"],
      ["Rechnung", "10.03.2025", "Bezahlt"],
      ["Stornorechnung", "15.06.2025", "Versendet"],
      ["Rechnung", "01.07.2025", "Teilbezahlt"],
      ["Rechnung", "01.08.2025", "Entwurf"],
      ["Rechnung", "31.12.2025", "Bezahlt"],
    ]);
  });

  it("takes an invoice that was reopened and keeps its real number, with its positions", async () => {
    const { reopened } = await seed();
    const { records } = await delivery();

    const row = byDate(records("Rechnungen.csv"), "01.08.2025");

    expect(row["Rechnungs-ID"]).toBe(String(reopened));
    expect(text(row["Rechnungsnummer"])).toMatch(/^RE-/);
    expect(records("Rechnungspositionen.csv").some((p) => p["Rechnungs-ID"] === String(reopened))).toBe(true);
  });

  it("writes the amounts of an invoice exactly and the customer as it was on the document", async () => {
    await seed();
    const { records } = await delivery();

    const mixed = byDate(records("Rechnungen.csv"), "10.03.2025");

    expect(mixed).toMatchObject({ Netto: "200,00", Umsatzsteuer: "26,00", Brutto: "226,00" });
    expect(belegColumns(["Kundennummer", "Kunde", "Straße", "PLZ", "Ort", "Land", "USt-IdNr."], mixed)).toEqual([
      "K-0001",
      "Müller 'Bau', GmbH",
      "Hauptstr. 1",
      "10115",
      "Berlin",
      "DE",
      "DE123456789",
    ]);
  });

  it("links a credit note to the invoice it corrects and writes it with negative amounts", async () => {
    await seed();
    const { records } = await delivery();
    const invoices = records("Rechnungen.csv");

    const creditNote = byDate(invoices, "15.06.2025");
    const original = byDate(invoices, "10.03.2025");

    expect(creditNote["Korrigierte Rechnungs-ID"]).toBe(original["Rechnungs-ID"]);
    expect(creditNote["Korrigierte Rechnungsnummer"]).toBe(original["Rechnungsnummer"]);
    expect(creditNote["Brutto"]).toBe("-226,00");
  });

  it("names the original of a credit note, though the original is of the year before and not in the delivery", async () => {
    const { creditNoteOfOtherYear } = await seed();
    const { records } = await delivery();
    const invoices = records("Rechnungen.csv");

    const creditNote = byDate(invoices, "01.02.2025");

    expect(creditNote["Rechnungs-ID"]).toBe(String(creditNoteOfOtherYear));
    expect(text(creditNote["Korrigierte Rechnungsnummer"])).toMatch(/^RE-/);
    expect(values(invoices, "Rechnungs-ID")).not.toContain(creditNote["Korrigierte Rechnungs-ID"]);
    expect(creditNote["Brutto"]).toBe("-119,00");
  });

  it("splits net and tax per rate from the positions, in the currency of the invoice", async () => {
    await seed();
    const { records } = await delivery();
    const invoices = records("Rechnungen.csv");
    const rates = (date: string) => records("Rechnungssteuersaetze.csv").filter((r) => r["Rechnungs-ID"] === byDate(invoices, date)["Rechnungs-ID"]);

    expect(rates("10.03.2025").map((r) => [r["Steuersatz"], text(r["Währung"]), r["Netto"], r["Umsatzsteuer"], r["Brutto"]])).toEqual([
      ["7", "EUR", "100,00", "7,00", "107,00"],
      ["19", "EUR", "100,00", "19,00", "119,00"],
    ]);
    expect(rates("01.07.2025").map((r) => [text(r["Währung"]), r["Netto"], r["Brutto"]])).toEqual([["USD", "100,00", "119,00"]]);
  });

  it("writes the rates of a credit note negative, like its totals, and its positions as on the document", async () => {
    await seed();
    const { records } = await delivery();
    const creditNote = byDate(records("Rechnungen.csv"), "15.06.2025");

    const rates = records("Rechnungssteuersaetze.csv").filter((r) => r["Rechnungs-ID"] === creditNote["Rechnungs-ID"]);
    const positions = records("Rechnungspositionen.csv").filter((r) => r["Rechnungs-ID"] === creditNote["Rechnungs-ID"]);

    expect(rates.map((r) => [r["Steuersatz"], r["Netto"], r["Umsatzsteuer"]])).toEqual([
      ["7", "-100,00", "-7,00"],
      ["19", "-100,00", "-19,00"],
    ]);
    expect(positions.map((p) => p["Nettobetrag"])).toEqual(["100,00", "100,00"]);
  });

  it("writes an invoice in a foreign currency with its rate and EUR amount, and its payment in both currencies", async () => {
    await seed();
    const { records } = await delivery();
    const invoices = records("Rechnungen.csv");

    const foreign = byDate(invoices, "01.07.2025");
    const payment = records("Zahlungseingaenge.csv").find((p) => p["Rechnungs-ID"] === foreign["Rechnungs-ID"])!;

    expect(foreign).toMatchObject({ Brutto: "119,00", Wechselkurs: "1,08500000", "Brutto in EUR": "109,68" });
    expect(text(foreign["Währung"])).toBe("USD");
    expect(payment).toMatchObject({ Betrag: "60,00", "Betrag in EUR": "55,30" });
    expect(text(payment["Währung"])).toBe("USD");
    expect(byDate(invoices, "10.03.2025")["Wechselkurs"]).toBe("");
  });

  it("fills the gross amount in EUR of an EUR invoice and of its credit note, also where none was frozen", async () => {
    await seed();
    db().prepare("UPDATE invoices SET eur_total_cent = NULL WHERE currency = 'EUR'").run(); // an invoice from before the amount was frozen
    const { records } = await delivery();
    const invoices = records("Rechnungen.csv");

    expect([byDate(invoices, "10.03.2025")["Brutto in EUR"], byDate(invoices, "15.06.2025")["Brutto in EUR"]]).toEqual(["226,00", "-226,00"]);
    expect(byDate(invoices, "01.07.2025")["Brutto in EUR"]).toBe("109,68");
  });

  it("takes only the payments of the year, from its first to its last day, and fills the EUR amount of EUR payments", async () => {
    await seed();
    const { records } = await delivery();

    const payments = records("Zahlungseingaenge.csv");

    expect(payments.map((p) => [p["Zahlungsdatum"], p["Betrag"], p["Betrag in EUR"]])).toEqual([
      ["01.01.2025", "40,00", "40,00"],
      ["01.04.2025", "50,00", "50,00"],
      ["20.07.2025", "60,00", "55,30"],
      ["31.12.2025", "10,00", "10,00"],
    ]);
  });

  it("takes expenses dated or paid in the year, a Skonto counting as a touch, and their payments and Skonti", async () => {
    await seed();
    const { records } = await delivery();

    expect(records("Ausgaben.csv").map((e) => e["Belegdatum"])).toEqual(["05.11.2024", "03.02.2025", "04.04.2025", "09.09.2025", "30.12.2025"]);
    expect(records("Ausgabenzahlungen.csv").map((p) => [p["Zahlungsdatum"], p["Betrag"]])).toEqual([
      ["10.02.2025", "116,62"],
      ["01.03.2025", "119,00"],
    ]);
    expect(records("Skonti.csv").map((d) => [d["Skontodatum"], d["Betrag"]])).toEqual([["12.02.2025", "2,38"]]);
  });

  it("names the category of an expense position and its EÜR-Zuordnung, AV for an asset", async () => {
    await seed();
    const { records } = await delivery();
    const positions = records("Ausgabenpositionen.csv");

    const notebook = positions.find((p) => text(p["Beschreibung"]) === "Notebook")!;
    const paper = positions.find((p) => text(p["Beschreibung"]) === "Papier")!;

    expect([text(notebook["Kategorie"]), text(notebook["EÜR-Zuordnung"])]).toEqual([ASSET_CATEGORY, "AV"]);
    expect(text(paper["EÜR-Zuordnung"])).toMatch(/^\d{3}$/);
  });

  it("writes the reverse-charge rate of a position only for an expense that owes the tax", async () => {
    await seed();
    const { records } = await delivery();

    const positions = records("Ausgabenpositionen.csv");
    const rateOf = (description: string) => positions.find((p) => text(p["Beschreibung"]) === description)!["Steuersatz Reverse Charge"];

    expect([rateOf("Lizenz"), rateOf("Papier"), rateOf("Notebook")]).toEqual(["7", "", ""]);
  });

  it("writes the vendor as it was on the expense", async () => {
    await seed();
    const { records } = await delivery();

    const [expense] = records("Ausgaben.csv");

    expect(belegColumns(["Lieferantennummer", "Lieferant", "Straße", "PLZ", "Ort", "Land", "USt-IdNr."], expense)).toEqual([
      "L-0001",
      "Papierladen",
      "Hauptstr. 1",
      "10115",
      "Berlin",
      "DE",
      "",
    ]);
  });

  it("takes the customers and vendors the documents use and no others", async () => {
    await seed();
    const { records } = await delivery();

    expect(records("Kunden.csv").map((c) => text(c["Name"]))).toEqual(["Müller 'Bau', GmbH"]);
    expect(records("Lieferanten.csv").map((v) => text(v["Name"]))).toEqual(["Papierladen"]);
  });

  it("takes the assets of the year with their depreciation", async () => {
    await seed();
    const { records } = await delivery();

    const assets = records("Anlagen.csv");

    expect(assets.map((a) => text(a["Bezeichnung"]))).toEqual(["Notebook"]);
    expect(assets[0]).toMatchObject({ Anschaffungskosten: "1500,00", Zugang: "1500,00" });
    expect(assets[0]["AfA"]).toMatch(/^\d+,\d{2}$/);
  });

  it("takes the Vorgänge that count in the EÜR of the year, from its first to its last day", async () => {
    await seed();
    const { records } = await delivery();

    const transactions = records("Vorgaenge.csv");

    expect(transactions.map((t) => [t["Zahlungsdatum"], text(t["Zählt im Vorjahr"])])).toEqual([
      ["01.01.2025", "nein"],
      ["04.03.2025", "nein"],
      ["31.12.2025", "nein"],
      ["08.01.2026", "ja"],
    ]);
    expect(text(transactions[1]["Gegenpartei"])).toBe("Park'haus");
    expect(text(transactions[1]["Beschreibung"])).toBe("Parken, Tag 1");
  });

  it("leaves a payment of the first ten days that counts for the year before out, and delivers it with that year", async () => {
    await seed();

    const thisYear = (await delivery()).records("Vorgaenge.csv").map((t) => text(t["Beschreibung"]));
    const yearBefore = (await delivery(YEAR - 1)).records("Vorgaenge.csv");

    expect(thisYear).not.toContain("USt Q4 Vorjahr");
    expect(yearBefore.map((t) => [text(t["Beschreibung"]), t["Zahlungsdatum"], text(t["Zählt im Vorjahr"])])).toEqual([
      ["USt Q4 Vorjahr", "05.01.2025", "ja"],
    ]);
  });

  it("takes the bank bookings dated in the year, the last day included, and not those marked as no business transaction", async () => {
    await seed();
    const { records } = await delivery();

    const bookings = records("Bankumsaetze.csv");

    expect(bookings.map((b) => [b["Buchungsdatum"], b["Betrag"]])).toEqual([
      ["02.03.2025", "50,00"],
      ["31.12.2025", "-11,90"],
    ]);
  });

  it("writes a semicolon, quotes and a line break in a text without breaking the record, and the long description", async () => {
    await seed();
    const { records } = await delivery();
    const firstDay = byDate(records("Rechnungen.csv"), "01.01.2025");

    const [position] = records("Rechnungspositionen.csv").filter((p) => p["Rechnungs-ID"] === firstDay["Rechnungs-ID"]);

    expect(text(position["Beschreibung"])).toBe("Beratung, 'Teil 1' Zeile 2");
    expect(text(position["Langbeschreibung"])).toBe("Lang, text");
  });
});

describe("the change log of the delivery", () => {
  /** The seed's own entries carry the real clock, which lies after the test year; each test reads the entries it writes. */
  let lastSeedEntry = 0;
  async function seedYear() {
    const seeded = await seed();
    lastSeedEntry = rows<{ id: number }>("SELECT MAX(id) AS id FROM audit_log")[0].id;
    return seeded;
  }
  const writtenEntries = (records: (file: string) => CsvRecord[]) =>
    records("Aenderungsprotokoll.csv").filter((entry) => Number(entry["Protokoll-ID"]) > lastSeedEntry);

  /** The first value of an entry: tests mark an entry by the shown column they write into. */
  const marksOf = (records: CsvRecord[]) => records.flatMap((entry) => /:'([\w ]+)'/.exec(entry["Neue Werte"])?.[1] ?? []);

  it("holds the entries from the first second of the year up to the export, so a later change to a delivered row too", async () => {
    const { mixed } = await seedYear();
    logEntry(at(YEAR, 1, 1) - 1, "invoices", mixed, { number: "before" });
    logEntry(at(YEAR, 1, 1), "invoices", mixed, { number: "first" });
    logEntry(at(YEAR + 1, 1, 1) - 1, "invoices", mixed, { number: "last" });
    logEntry(at(YEAR + 1, 1, 1), "invoices", mixed, { number: "after" });
    const { records } = await delivery();

    expect(marksOf(writtenEntries(records))).toEqual(["first", "last", "after"]);
  });

  it("keeps entries about a deleted row only from the year, later changes to delivered rows and restores up to the export", async () => {
    const { mixed } = await seedYear();
    const deletedLater = 9_999;
    logEntry(at(YEAR, 6, 1), "invoices", deletedLater, { number: "deleted row in the year" }, { action: "update", old: { number: "RE-ALT" } });
    logEntry(at(YEAR + 1, 2, 1), "invoices", deletedLater, { number: "deleted row later" }, { action: "update", old: { number: "RE-ALT" } });
    logEntry(at(YEAR + 1, 2, 2), "invoices", deletedLater, {}, { action: "delete", old: { number: "RE-ALT" } });
    logEntry(at(YEAR + 1, 3, 1), "invoices", mixed, { number: "delivered row later" });
    logEntry(at(YEAR, 7, 1), "backup", 0, { sections: ["customers"] }, { action: "restore" });
    logEntry(at(YEAR + 1, 7, 1), "backup", 1, { sections: ["customers"] }, { action: "restore" });
    const { records } = await delivery();
    const log = writtenEntries(records);

    expect(marksOf(log)).toEqual(["deleted row in the year", "delivered row later"]);
    expect(log.filter((entry) => text(entry["Tabelle"]) === "backup").map((entry) => entry["Datensatz-ID"])).toEqual(["0", "1"]);
  });

  it("holds only entries about delivered rows of delivered tables", async () => {
    const { mixed, draft, customerId, otherCustomerId, paidInYear } = await seedYear();
    const day = at(YEAR, 6, 1);
    logEntry(day, "invoices", mixed, { number: "invoice" });
    logEntry(day, "invoices", draft, { number: "draft" });
    logEntry(day, "invoice_items", 1, { description: "item of invoice" }, { parentId: mixed });
    logEntry(day, "invoice_items", 2, { description: "item of draft" }, { parentId: draft });
    logEntry(day, "customers", customerId, { name: "customer" });
    logEntry(day, "customers", otherCustomerId, { name: "other customer" });
    logEntry(day, "expenses", paidInYear, { number: "expense" });
    logEntry(day, "settings", 1, { name: "settings" });
    logEntry(day, "offers", 1, { number: "offer" });
    logEntry(day, "flat_rates", 1, { name: "flat rate" });
    logEntry(day, "vat_filings", 1, { name: "filing" });
    const { records } = await delivery();
    const log = writtenEntries(records);

    expect(marksOf(log)).toEqual(["invoice", "item of invoice", "customer", "expense"]);
    expect(new Set(log.map((entry) => text(entry["Tabelle"])))).toEqual(new Set(["invoices", "invoice_items", "customers", "expenses"]));
  });

  it("keeps the entries of a payment of another year when its document is delivered", async () => {
    const { priorYear } = await seedYear();
    logEntry(at(YEAR, 1, 1), "invoice_payments", 99, { id: 99, paid_at: at(YEAR - 1, 12, 31), amount_cent: 2_000 }, { parentId: priorYear });
    const { records } = await delivery();

    const [entry] = writtenEntries(records).filter((e) => text(e["Tabelle"]) === "invoice_payments");

    expect(entry["Beleg-ID"]).toBe(String(priorYear));
    expect(entry["Neue Werte"]).toContain("2000");
  });

  it("shows only the allowed columns of a table, not a contact, note, path or unknown column", async () => {
    const { mixed, customerId } = await seedYear();
    logEntry(at(YEAR, 6, 1), "invoices", mixed, {
      number: "RE-X",
      payment_terms: "14 Tage netto",
      notes: "geheime Notiz",
      notes_internal: "intern",
      pdf_path: "C:/Users/jonas/Rechnung.pdf",
      follow_up_date: 1_900_000_000,
      added_by_a_later_migration: "unbekannt",
    });
    logEntry(at(YEAR, 6, 1), "customers", customerId, {
      name: "Acme",
      contact_person: "Anna Kunde",
      email: "kunde@example.de",
      phone: "030 1",
      notes: "n",
      follow_up_date: 1_900_000_000,
    });
    const { records } = await delivery();

    const [invoice, customer] = writtenEntries(records);

    expect(text(invoice["Neue Werte"])).toBe("{'number':'RE-X','payment_terms':'14 Tage netto'}");
    expect(text(customer["Neue Werte"])).toBe("{'name':'Acme','contact_person':'Anna Kunde'}");
  });

  it("shows of a document snapshot only the number, the name and the address", async () => {
    const { mixed, customerId } = await seedYear();
    const snapshot = {
      customerNumber: customerNumberOf(customerId),
      name: "Acme",
      contactPerson: "Anna Kunde",
      street: "Weg 1",
      postalCode: "10115",
      city: "Berlin",
      country: "DE",
      email: "kunde@example.de",
      vatId: "DE1",
      phone: "030 1",
    };
    logEntry(at(YEAR, 6, 1), "invoices", mixed, { customer_snapshot: JSON.stringify(snapshot) });
    const { records } = await delivery();

    const [entry] = writtenEntries(records);

    expect(text(entry["Neue Werte"])).toBe(
      `{'customer_snapshot':{'customerNumber':'${customerNumberOf(customerId)}','name':'Acme','street':'Weg 1','postalCode':'10115','city':'Berlin','country':'DE','vatId':'DE1'}}`,
    );
  });

  it("leaves out the snapshot of a customer the delivery does not hold, such as the one a draft had before", async () => {
    const { mixed, customerId, otherCustomerId } = await seedYear();
    const snapshotOf = (id: number) => JSON.stringify({ customerNumber: customerNumberOf(id), name: `Kunde ${id}`, city: "Berlin" });
    const day = at(YEAR, 6, 1);
    logEntry(day, "invoices", mixed, { customer_id: otherCustomerId, customer_snapshot: snapshotOf(otherCustomerId) });
    logEntry(
      day,
      "invoices",
      mixed,
      { customer_id: customerId, customer_snapshot: snapshotOf(customerId) },
      { action: "update", old: { customer_id: otherCustomerId, customer_snapshot: snapshotOf(otherCustomerId) } },
    );
    const { records } = await delivery();

    const [insert, update] = writtenEntries(records).map((entry) => [text(entry["Alte Werte"]), text(entry["Neue Werte"])]);

    expect(insert).toEqual(["", `{'customer_id':${otherCustomerId}}`]);
    expect(update).toEqual([
      `{'customer_id':${otherCustomerId}}`,
      `{'customer_id':${customerId},'customer_snapshot':{'customerNumber':'${customerNumberOf(customerId)}','name':'Kunde ${customerId}','city':'Berlin'}}`,
    ]);
  });

  it("tells whose snapshot it is by the customer's id, not by the number, which a deleted customer can pass on", async () => {
    const { mixed, customerId, otherCustomerId } = await seedYear();
    const formerHolder = JSON.stringify({ customerNumber: customerNumberOf(customerId), name: "Alte Person", city: "Altstadt" });
    logEntry(at(YEAR, 6, 1), "invoices", mixed, { customer_id: otherCustomerId, customer_snapshot: formerHolder });
    const { records } = await delivery();

    const [entry] = writtenEntries(records);

    expect(text(entry["Neue Werte"])).toBe(`{'customer_id':${otherCustomerId}}`);
  });

  it("follows the customer back through updates that change only the snapshot", async () => {
    const { mixed, customerId, otherCustomerId } = await seedYear();
    const snapshotOf = (name: string) => JSON.stringify({ name });
    const day = at(YEAR, 6, 1);
    const update = (after: object, before: object) => logEntry(day, "invoices", mixed, after, { action: "update", old: before });
    logEntry(day, "invoices", mixed, { customer_id: otherCustomerId, customer_snapshot: snapshotOf("früher 1") });
    update({ customer_snapshot: snapshotOf("früher 2") }, { customer_snapshot: snapshotOf("früher 1") });
    update({ customer_id: customerId, customer_snapshot: snapshotOf("heute 1") }, { customer_id: otherCustomerId, customer_snapshot: snapshotOf("früher 2") });
    update({ customer_snapshot: snapshotOf("heute 2") }, { customer_snapshot: snapshotOf("heute 1") });
    const { records } = await delivery();

    const shown = writtenEntries(records).map((entry) => [text(entry["Alte Werte"]), text(entry["Neue Werte"])]);

    expect(shown).toEqual([
      ["", `{'customer_id':${otherCustomerId}}`],
      [`{'customer_id':${otherCustomerId}}`, `{'customer_id':${customerId},'customer_snapshot':{'name':'heute 1'}}`],
      ["{'customer_snapshot':{'name':'heute 1'}}", "{'customer_snapshot':{'name':'heute 2'}}"],
    ]);
  });

  it("shows the vendor snapshot of an expense only for a delivered vendor", async () => {
    const { paidInYear } = await seedYear();
    const [vendor] = rows<{ id: number }>("SELECT vendor_id AS id FROM expenses WHERE id = ?", paidInYear);
    const [otherVendor] = rows<{ id: number }>("SELECT id FROM vendors WHERE name = 'Ohne Ausgabe'");
    const snapshotOf = (name: string) => JSON.stringify({ vendorNumber: "L-9", name, phone: "030 1" });
    logEntry(
      at(YEAR, 6, 1),
      "expenses",
      paidInYear,
      { vendor_id: vendor.id, vendor_snapshot: snapshotOf("Papierladen") },
      { action: "update", old: { vendor_id: otherVendor.id, vendor_snapshot: snapshotOf("Alter Lieferant") } },
    );
    const { records } = await delivery();

    const [entry] = writtenEntries(records);

    expect([text(entry["Alte Werte"]), text(entry["Neue Werte"])]).toEqual([
      `{'vendor_id':${otherVendor.id}}`,
      `{'vendor_id':${vendor.id},'vendor_snapshot':{'vendorNumber':'L-9','name':'Papierladen'}}`,
    ]);
  });

  it("names none of the rows the seed wrote that the delivery does not hold, though their entries fall after the year", async () => {
    const { draft, otherCustomerId } = await seedYear();
    const [privateBooking] = rows<{ id: number }>("SELECT id FROM bank_transactions WHERE amount_cent = -999");
    const [dayAfter] = rows<{ id: number }>("SELECT id FROM invoices WHERE issue_date = ?", at(YEAR + 1, 1, 1));
    const { records } = await delivery();

    const named = new Set(records("Aenderungsprotokoll.csv").map((entry) => `${text(entry["Tabelle"])}:${entry["Datensatz-ID"]}`));

    for (const row of [`invoices:${draft}`, `invoices:${dayAfter.id}`, `customers:${otherCustomerId}`, `bank_transactions:${privateBooking.id}`]) {
      expect(named).not.toContain(row);
    }
    expect(named.size).toBeGreaterThan(0);
  });

  it("follows the customer back through an entry dated before the year, as after a clock set back", async () => {
    const { mixed, customerId } = await seedYear();
    const snapshotOf = (name: string) => JSON.stringify({ name });
    logEntry(at(YEAR, 6, 1), "invoices", mixed, { customer_snapshot: snapshotOf("Geheim 2") }, { action: "update", old: { customer_snapshot: snapshotOf("Geheim 1") } });
    logEntry(at(YEAR - 1, 12, 1), "invoices", mixed, { customer_id: customerId }, { action: "update", old: { customer_id: 9_999 } });
    const { records } = await delivery();

    expect(writtenEntries(records)).toEqual([]);
  });

  it("reads past unreadable values of an entry the delivery does not hold", async () => {
    const { draft } = await seedYear();
    db()
      .prepare("INSERT INTO audit_log (changed_at, table_name, row_id, action, old_values, new_values) VALUES (?, 'invoices', ?, 'update', '{kaputt', '[]')")
      .run(at(YEAR, 6, 1), draft);
    const { records } = await delivery();

    expect(writtenEntries(records)).toEqual([]);
  });

  it("leaves out a deleted account whose deleted bookings the log of the year does not deliver", async () => {
    await seedYear();
    const [account, booking] = [9_001, 9_002];
    const bookingValues = { account_id: account, booked_on: at(YEAR - 1, 6, 1), amount_cent: -1_000, ignored: 0 };
    logEntry(at(YEAR - 1, 6, 1), "bank_accounts", account, { name: "Konto" });
    logEntry(at(YEAR - 1, 6, 1), "bank_transactions", booking, bookingValues);
    logEntry(at(YEAR, 5, 1), "bank_accounts", account, { name: "Konto neu" }, { action: "update", old: { name: "Konto" } });
    // Marked as no business transaction and back: only a hidden column changed, so the delivery shows nothing of it.
    logEntry(at(YEAR, 5, 2), "bank_transactions", booking, { ignored: 1 }, { action: "update", old: { ignored: 0 } });
    logEntry(at(YEAR, 5, 3), "bank_transactions", booking, { ignored: 0 }, { action: "update", old: { ignored: 1 } });
    logEntry(at(YEAR + 1, 1, 5), "bank_transactions", booking, {}, { action: "delete", old: bookingValues });
    logEntry(at(YEAR + 1, 1, 5), "bank_accounts", account, {}, { action: "delete", old: { name: "Konto neu" } });
    const { records } = await delivery();

    expect(writtenEntries(records)).toEqual([]);
  });

  it("leaves out a snapshot it cannot read instead of failing the export", async () => {
    const { mixed } = await seedYear();
    logEntry(at(YEAR, 6, 1), "invoices", mixed, { number: "RE-X", customer_snapshot: "{kaputt" });
    const { records } = await delivery();

    const [entry] = writtenEntries(records);

    expect(text(entry["Neue Werte"])).toBe("{'number':'RE-X'}");
  });

  it("leaves out an update whose shown values did not change, such as a snapshot that only changed its e-mail", async () => {
    const { mixed, customerId } = await seedYear();
    const snapshot = (email: string) => JSON.stringify({ customerNumber: customerNumberOf(customerId), name: "Acme", city: "Berlin", email });
    const day = at(YEAR, 6, 1);
    logEntry(day, "invoices", mixed, { customer_snapshot: snapshot("neu@example.de") }, { action: "update", old: { customer_snapshot: snapshot("alt@example.de") } });
    logEntry(day, "customers", customerId, { notes: "neu" }, { action: "update", old: { notes: "alt" } });
    logEntry(day, "customers", customerId, { name: "Neu" }, { action: "update", old: { name: "Alt" } });
    const { records } = await delivery();

    const updates = writtenEntries(records).map((entry) => [text(entry["Alte Werte"]), text(entry["Neue Werte"])]);

    expect(updates).toEqual([["{'name':'Alt'}", "{'name':'Neu'}"]]);
  });

  it("shows of an update only the columns that changed in a shown way", async () => {
    const { mixed, customerId } = await seedYear();
    const snapshot = (email: string) => JSON.stringify({ customerNumber: customerNumberOf(customerId), name: "Acme", email });
    logEntry(
      at(YEAR, 6, 1),
      "invoices",
      mixed,
      { status: "paid", customer_snapshot: snapshot("neu@example.de") },
      { action: "update", old: { status: "sent", customer_snapshot: snapshot("alt@example.de") } },
    );
    const { records } = await delivery();

    const [entry] = writtenEntries(records);

    expect([text(entry["Alte Werte"]), text(entry["Neue Werte"])]).toEqual(["{'status':'sent'}", "{'status':'paid'}"]);
  });
});

/**
 * The deletions below run through the real db layer and the real triggers. The triggers stamp the real clock,
 * so these tests deliver the current year.
 */
describe("the change log of rows that were deleted", () => {
  const THIS_YEAR = new Date().getFullYear();
  const base = { contactPerson: null, street: "Hauptstr. 1", postalCode: "10115", city: "Berlin", country: "DE", email: null, phone: null, vatId: null, notes: null };

  async function parties() {
    const customerId = await createCustomer({ ...base, name: "Kunde", leitwegId: null, receivesXrechnung: false, followUpDate: null });
    const vendorId = await createVendor({ ...base, name: "Lieferant", bankName: null, bankIban: null, bankBic: null, defaultCategory: null });
    return { customerId, vendorId };
  }

  const expenseItem = (description: string, unitPrice: number) => ({
    description,
    category: null,
    categoryId: 1,
    datevAccount: null,
    quantity: 1,
    unit: "Stk",
    unitPrice,
    vatRate: 19,
    reverseChargeRate: 19 as const,
  });

  const openExpense = (vendorId: number) =>
    createExpense({
      number: "R-9",
      vendorId,
      issueDate: at(THIS_YEAR, 3, 1),
      dueDate: null,
      notes: null,
      reverseChargeType: "none",
      supplyKind: "services",
      pdfPath: null,
      items: [expenseItem("Papier", 1_000), expenseItem("Toner", 2_000)],
    });

  const logOf = async (table: string) => {
    const { records } = await delivery(THIS_YEAR);
    return records("Aenderungsprotokoll.csv").filter((entry) => text(entry["Tabelle"]) === table);
  };
  const actions = (entries: CsvRecord[]) => entries.map((entry) => text(entry["Aktion"]));

  it("delivers the entries of a Vorgang that was deleted", async () => {
    await parties();
    const id = await createTransaction({
      kind: "expense",
      paidAt: noon(THIS_YEAR, 2, 2),
      amountCent: 1_190,
      vatRate: 19,
      categoryId: 1,
      taxType: null,
      periodYear: null,
      periodQuarter: null,
      booksInPriorYear: false,
      paymentMethod: "cash",
      counterparty: "Parkhaus",
      description: "Parken",
      notes: null,
      pdfPath: null,
    });
    await deleteTransaction(id);

    const entries = await logOf("transactions");

    expect(actions(entries)).toEqual(["angelegt", "gelöscht"]);
    expect(entries.map((entry) => entry["Datensatz-ID"])).toEqual([String(id), String(id)]);
    expect(entries[1]["Alte Werte"]).toContain("Parkhaus");
  });

  it("delivers the entries of an open expense that was deleted, with those of its positions", async () => {
    const { vendorId } = await parties();
    const id = await openExpense(vendorId);
    await deleteExpense(id);

    const expense = await logOf("expenses");
    const items = await logOf("expense_items");

    expect(actions(expense)).toEqual(["angelegt", "gelöscht"]);
    expect(actions(items)).toEqual(["angelegt", "angelegt", "gelöscht", "gelöscht"]);
    expect(new Set(items.map((entry) => entry["Beleg-ID"]))).toEqual(new Set([String(id)]));
  });

  it("leaves out the entries of a deleted draft invoice and of a deleted customer", async () => {
    const { customerId } = await parties();
    const draft = await createInvoice({
      customerId,
      issueDate: at(THIS_YEAR, 3, 1),
      deliveryDate: null,
      dueDate: at(THIS_YEAR, 3, 1),
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none",
      supplyKind: "services",
      items: [{ description: "Beratung", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
    });
    await deleteInvoice(draft);
    const goneCustomer = await createCustomer({ ...base, name: "Gelöscht", leitwegId: null, receivesXrechnung: false, followUpDate: null });
    await deleteCustomer(goneCustomer);

    expect(await logOf("invoices")).toEqual([]);
    expect(await logOf("invoice_items")).toEqual([]);
    expect((await logOf("customers")).map((entry) => entry["Datensatz-ID"])).not.toContain(String(goneCustomer));
  });

  it("hides the address of a deleted customer whose number a new customer got, though a draft named it", async () => {
    const kept = await createCustomer({ ...base, name: "Bleibt", leitwegId: null, receivesXrechnung: false, followUpDate: null });
    const gone = await createCustomer({ ...base, name: "Alte Person", leitwegId: null, receivesXrechnung: false, followUpDate: null });
    const input = (customerId: number) => ({
      customerId,
      issueDate: at(THIS_YEAR, 3, 1),
      deliveryDate: null,
      dueDate: at(THIS_YEAR, 3, 1),
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none" as const,
      supplyKind: "services" as const,
      items: [{ description: "Beratung", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
    });
    const switched = await createInvoice(input(gone));
    await updateInvoice(switched, input(kept));
    await issueInvoice(switched, at(THIS_YEAR, 3, 1));
    const goneNumber = customerNumberOf(gone);
    await deleteCustomer(gone);
    const fresh = await createCustomer({ ...base, name: "Neue Firma", leitwegId: null, receivesXrechnung: false, followUpDate: null });
    expect(customerNumberOf(fresh)).toBe(goneNumber);
    await issueInvoice(await createInvoice(input(fresh)), at(THIS_YEAR, 4, 1));

    const values = (await logOf("invoices")).flatMap((entry) => [text(entry["Alte Werte"]), text(entry["Neue Werte"])]);

    expect(values.some((value) => value.includes("Neue Firma"))).toBe(true);
    expect(values.filter((value) => value.includes("Alte Person"))).toEqual([]);
  });

  it("delivers the entries of an invoice with a number that Daten löschen removed, with those of its positions", async () => {
    const { customerId } = await parties();
    const id = await createInvoice({
      customerId,
      issueDate: at(THIS_YEAR, 3, 1),
      deliveryDate: null,
      dueDate: at(THIS_YEAR, 3, 1),
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none",
      supplyKind: "services",
      items: [{ description: "Beratung", quantity: 1, unit: "h", unitPrice: 10_000, vatRate: 19 }],
    });
    await issueInvoice(id, at(THIS_YEAR, 3, 1));
    await wipeTables(["invoices"]);

    const invoice = await logOf("invoices");

    expect(actions(invoice).at(-1)).toBe("gelöscht");
    expect(new Set(invoice.map((entry) => entry["Datensatz-ID"]))).toEqual(new Set([String(id)]));
    expect(actions(await logOf("invoice_items"))).toEqual(["angelegt", "gelöscht"]);
  });

  it("delivers a deleted bank booking with its account, but neither a deleted private booking nor its account", async () => {
    const booking = (transactionId: string, accountIban: string): Booking => ({
      valutaDate: `${THIS_YEAR}-03-02`,
      amountCent: -1_000,
      currency: "EUR",
      partyName: "Laden",
      partyIban: "DE89370400440532013000",
      purpose: "Kauf",
      transactionId,
      accountIban,
    });
    await importBankBookings(
      [
        booking("business", "DE02120300000000202051"),
        booking("private", "DE02500105170137075030"),
        { ...booking("next-year", "DE12500105170648489890"), valutaDate: `${THIS_YEAR + 1}-01-02` },
      ],
      "camt053",
    );
    const idOf = (transactionId: string) =>
      rows<{ id: number; account_id: number }>("SELECT id, account_id FROM bank_transactions WHERE bank_reference = ? OR booking_key LIKE ?", transactionId, `%${transactionId}%`)[0];
    const business = idOf("business");
    const personal = idOf("private");
    // Booked next year, but imported now: its entries are of this year, and so are those of its account.
    const nextYear = idOf("next-year");
    await setBankBookingIgnored(personal.id, true, "privat");
    await wipeTables(["bank"]);

    const ids = (entries: CsvRecord[]) => new Set(entries.map((entry) => entry["Datensatz-ID"]));

    expect(ids(await logOf("bank_transactions"))).toEqual(new Set([String(business.id), String(nextYear.id)]));
    expect(ids(await logOf("bank_accounts"))).toEqual(new Set([String(business.account_id), String(nextYear.account_id)]));
  });

  it("delivers the entry a partial restore leaves, with the sections it replaced", async () => {
    db()
      .prepare("INSERT INTO audit_log (table_name, row_id, action, new_values) VALUES ('backup', 0, 'restore', ?)")
      .run(JSON.stringify({ sections: ["customers"] }));

    const [entry] = await logOf("backup");

    expect([text(entry["Aktion"]), text(entry["Neue Werte"])]).toEqual(["wiederhergestellt", "{'sections':['customers']}"]);
  });
});

describe("the integrity of the tables", () => {
  it("writes every field the way its column is declared", async () => {
    await seed();
    const { tables } = await delivery();

    for (const { description, csv } of tables) {
      const [header, ...records] = csvLines(csv);
      expect(header, description.file).toEqual(description.columns.map((c) => c.name));
      for (const fields of records) {
        expect(fields.length, description.file).toBe(description.columns.length);
        description.columns.forEach((column, i) => {
          expect(conforms(column, fields[i]), `${description.file} ${column.name}: ${fields[i]}`).toBe(true);
        });
      }
    }
  });

  it("has a unique primary key in every table", async () => {
    await seed();
    const { tables } = await delivery();

    for (const { description, csv } of tables) {
      const keyColumns = description.columns.filter((c) => c.key).map((c) => c.name);
      const keys = parse(csv).map((record) => keyColumns.map((name) => record[name]).join("/"));
      expect(new Set(keys).size, description.file).toBe(keys.length);
    }
  });

  it("lets every foreign key point at a row of the table it references", async () => {
    await seed();
    const { tables } = await delivery();
    const rowsOf = new Map(tables.map((table) => [table.description.name, parse(table.csv)]));

    let checked = 0;
    for (const { description, csv } of tables) {
      for (const foreignKey of description.foreignKeys) {
        const target = rowsOf.get(foreignKey.references);
        expect(target, `${description.name} -> ${foreignKey.references}`).toBeDefined();
        const known = new Set(target!.map((record) => foreignKey.columns.map((name) => record[name]).join("/")));
        for (const record of parse(csv)) {
          const referenced = foreignKey.columns.map((name) => record[name]).join("/");
          expect(known.has(referenced), `${description.name} ${foreignKey.columns} ${referenced}`).toBe(true);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it("sums the per-rate net and tax to the stored amounts of every invoice", async () => {
    await seed();
    const { data } = await delivery();

    for (const invoice of data.invoices) {
      const rates = invoiceRates([invoice], data.invoiceItems.filter((item) => item.invoice_id === invoice.id));
      expect(rates.reduce((sum, r) => sum + r.net, 0), invoice.number).toBe(invoice.subtotal);
      expect(rates.reduce((sum, r) => sum + r.tax, 0), invoice.number).toBe(invoice.vat_amount);
    }
  });

  it("names the key columns of a foreign key as columns of the table", async () => {
    await seed();
    const { tables } = await delivery();
    const descriptions = new Map(tables.map((t) => [t.description.name, t.description]));

    for (const { description } of tables) {
      for (const foreignKey of description.foreignKeys) {
        const own = description.columns.map((c) => c.name);
        const referenced = descriptions.get(foreignKey.references)!.columns.filter((c) => c.key).map((c) => c.name);
        for (const column of foreignKey.columns) {
          expect(own, `${description.name}.${column}`).toContain(column);
          expect(referenced, `${description.name}.${column}`).toContain(column);
        }
      }
    }
  });
});

describe("the descriptions", () => {
  const descriptionsOf = async (): Promise<TableDescription[]> => (await delivery()).tables.map((t) => t.description);

  it("are 255 characters or fewer and free of characters the standard keeps out of names", async () => {
    await seed();

    for (const table of await descriptionsOf()) {
      expect(table.description.length, table.name).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
      for (const column of table.columns) {
        expect(column.description?.length ?? 0, `${table.name}.${column.name}`).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
        expect(column.name, table.name).not.toMatch(/[&<>"]/);
      }
    }
  });

  it("give every table and file one unique name", async () => {
    const tables = await descriptionsOf();

    expect(tables.map((t) => t.file)).toEqual(TABLE_FILES);
    expect(new Set(tables.map((t) => t.name)).size).toBe(tables.length);
  });

  it("state the year in the tables selected by it", async () => {
    for (const table of (await descriptionsOf()).filter((t) => ["Rechnungen", "Ausgaben", "Vorgänge", "Bankumsätze"].includes(t.name))) {
      expect(table.description, table.name).toContain(String(YEAR));
    }
  });
});

describe("buildAuditExport", () => {
  it("delivers index.xml, a note and every table, also for a year without data", async () => {
    const data = await loadAuditData(2019);

    const texts = buildAuditExport(data, { name: "Muster", location: "Berlin" }, new Date(2026, 0, 2));

    expect(texts.map((t) => t.name)).toEqual(["index.xml", "LIESMICH.txt", ...TABLE_FILES]);
    for (const file of texts.slice(2)) expect(file.content.split("\r\n")).toHaveLength(2);
    for (const file of TABLE_FILES) expect(texts[0].content).toContain(`<URL>${file}</URL>`);
  });

  it("names the supplier and the period of the year in index.xml", async () => {
    await seed();

    const [{ content }] = buildAuditExport(await loadAuditData(YEAR), { name: "Muster", location: "Berlin" }, new Date(2026, 0, 2));

    expect(content).toContain("<Name>Muster</Name>");
    expect(content).toContain("<Location>Berlin</Location>");
    expect(content).toContain("<From>01.01.2025</From>");
    expect(content).toContain("<To>31.12.2025</To>");
  });

  it("loads the supplier from the settings and attaches no files", async () => {
    await seed();
    db().exec("UPDATE settings SET company_name = 'Laux Digital', city = 'Berlin'");

    const archive = await loadAuditExport(YEAR, new Date(2026, 0, 2));

    expect(archive.files).toEqual([]);
    expect(archive.texts[0].content).toContain("<Name>Laux Digital</Name>");
    expect(values(parse(archive.texts.find((t) => t.name === "Kunden.csv")!.content), "Kundennummer")).toHaveLength(1);
  });
});

describe("the index.xml fixture shared with the pytest", () => {
  const EMPTY: AuditData = {
    year: YEAR,
    customers: [],
    vendors: [],
    invoices: [],
    invoiceItems: [],
    invoicePayments: [],
    expenses: [],
    expenseItems: [],
    expensePayments: [],
    expenseDiscounts: [],
    transactions: [],
    assets: [],
    bankBookings: [],
    auditLog: [],
  };

  // Regenerate with `pnpm test -- -u audit-export` after changing a table; the pytest reads the same file.
  it("is the index.xml written for a year without data", async () => {
    const [index] = buildAuditExport(EMPTY, { name: "Muster GmbH", location: "Berlin" }, new Date(2026, 0, 2));

    await expect(index.content).toMatchFileSnapshot("../../../sidecar/tests/fixtures/audit-export-index.xml");
  });
});
