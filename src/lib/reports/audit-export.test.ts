import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import type { Booking } from "$lib/bank/match";
import { createAsset } from "$lib/db/assets";
import { importBankBookings } from "$lib/db/bank";
import { addExpenseDiscount } from "$lib/db/expense-discounts";
import { addExpensePayment, payExpenseInFull } from "$lib/db/expense-payments";
import { createExpense } from "$lib/db/expenses";
import { addPayment } from "$lib/db/invoice-payments";
import { cancelInvoice, createCreditNoteFromInvoice, createInvoice, issueInvoice } from "$lib/db/invoices";
import { createCustomer, createVendor } from "$lib/db/queries";
import { createTransaction } from "$lib/db/transactions";
import { loadAuditData } from "$lib/export/gdpdu/load";
import { MAX_DESCRIPTION_LENGTH, type ColumnDescription, type TableDescription } from "$lib/export/gdpdu/standard";
import { auditTables, invoiceRates, type AuditData } from "$lib/export/gdpdu/tables";
import { buildAuditExport, loadAuditExport } from "./audit-export";

const YEAR = 2025;
const db = () => sqlite.current!;
const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);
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

async function seed() {
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");

  const base = { contactPerson: null, street: "Hauptstr. 1", postalCode: "10115", city: "Berlin", country: "DE", email: null, phone: null, vatId: null, notes: null };
  const customerId = await createCustomer({ ...base, name: CUSTOMER_NAME, vatId: "DE123456789", leitwegId: null, receivesXrechnung: false, followUpDate: null });
  await createCustomer({ ...base, name: "Ohne Rechnung", leitwegId: null, receivesXrechnung: false, followUpDate: null });
  const vendorId = await createVendor({ ...base, name: "Papierladen", bankName: null, bankIban: "DE02120300000000202051", bankBic: null, defaultCategory: null });
  await createVendor({ ...base, name: "Ohne Ausgabe", bankName: null, bankIban: null, bankBic: null, defaultCategory: null });

  const invoice = async (issue: [number, number, number], items: [number, number, number][], issued = true) => {
    const id = await createInvoice({
      customerId,
      issueDate: at(...issue),
      deliveryDate: null,
      dueDate: at(...issue),
      notes: null,
      paymentTerms: null,
      reverseChargeType: "none",
      supplyKind: "services",
      items: items.map(([quantity, unitPrice, vatRate]) => ({ description: "Beratung", quantity, unit: "h", unitPrice, vatRate })),
    });
    if (issued) await issueInvoice(id, at(...issue));
    return id;
  };

  // 100,00 at 19 % and 2 x 50,00 at 7 %: 226,00 gross, one payment in the year, then a credit note.
  const mixed = await invoice([YEAR, 3, 10], [[1, 10_000, 19], [2, 5_000, 7]]);
  await addPayment({ invoiceId: mixed, paidAt: at(YEAR, 4, 1), amountCent: 5_000 });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(YEAR, 5, 15, 12));
  const creditNote = await createCreditNoteFromInvoice(mixed);
  vi.useRealTimers();
  await issueInvoice(creditNote, at(YEAR, 6, 15));

  // Issued the year before, paid in two parts: only the first payment is in the year.
  const priorYear = await invoice([YEAR - 1, 12, 20], [[1, 10_000, 19]]);
  await addPayment({ invoiceId: priorYear, paidAt: at(YEAR, 1, 10), amountCent: 6_000 });
  await addPayment({ invoiceId: priorYear, paidAt: at(YEAR + 1, 2, 1), amountCent: 5_900 });

  await invoice([YEAR + 1, 1, 5], [[1, 10_000, 19]]); // next year
  await invoice([YEAR, 5, 2], [[1, 10_000, 19]], false); // draft
  await cancelInvoice(await invoice([YEAR, 5, 3], [[1, 10_000, 19]], false)); // discarded draft: cancelled, still without a number

  const expense = (issue: [number, number, number], unitPrice = 10_000) =>
    createExpense({
      number: "R-1",
      vendorId,
      issueDate: at(...issue),
      dueDate: null,
      notes: null,
      reverseChargeType: "none",
      supplyKind: "services",
      pdfPath: null,
      items: [{ description: "Papier", category: null, categoryId: 1, datevAccount: null, quantity: 1, unit: "Stk", unitPrice, vatRate: 19 }],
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
  await transaction(at(YEAR, 3, 4), "Parken; Tag 1");
  await transaction(at(YEAR + 1, 3, 4), "Nächstes Jahr");
  await transaction(at(YEAR + 1, 1, 8), "USt Q4", {
    kind: "tax_payment",
    taxType: "vat",
    periodYear: YEAR,
    periodQuarter: 4,
    booksInPriorYear: true,
    categoryId: null,
    vatRate: 0,
  });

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
  await importBankBookings([booking("2025-03-02", "a", 5_000), booking("2025-12-31", "b", -1_190), booking("2026-01-01", "c", 100)], "camt053");

  // The log is append-only, so a row of the year is written directly; the triggers stamp the real clock.
  for (const [changedAt, id] of [[at(YEAR - 1, 12, 31), 1], [at(YEAR, 1, 1), 2], [at(YEAR, 12, 31), 3], [at(YEAR + 1, 1, 1), 4]]) {
    db().prepare("INSERT INTO audit_log (changed_at, table_name, row_id, action, new_values) VALUES (?, 'invoices', ?, 'insert', '{\"a\":1}')").run(changedAt, id);
  }
  return { mixed, creditNote, priorYear };
}

const values = (records: CsvRecord[], column: string) => records.map((record) => record[column]);

async function delivery() {
  const data = await loadAuditData(YEAR);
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

describe("what a year of the Datenüberlassung holds", () => {
  it("takes the invoices issued or paid in the year, with credit notes, and no draft or other year", async () => {
    await seed();
    const { records } = await delivery();

    const invoices = records("Rechnungen.csv");

    expect(invoices.map((i) => [text(i["Art"]), i["Rechnungsdatum"], text(i["Status"])])).toEqual([
      ["Rechnung", "20.12.2024", "Bezahlt"],
      ["Rechnung", "10.03.2025", "Bezahlt"],
      ["Stornorechnung", "15.06.2025", "Versendet"],
    ]);
  });

  it("writes the amounts of an invoice exactly and the customer as it was on the document", async () => {
    await seed();
    const { records } = await delivery();

    const mixed = records("Rechnungen.csv").find((i) => i["Rechnungsdatum"] === "10.03.2025")!;

    expect(mixed).toMatchObject({ Netto: "200,00", Umsatzsteuer: "26,00", Brutto: "226,00" });
    expect(["Kundennummer", "Kunde", "Straße", "PLZ", "Ort", "Land", "USt-IdNr."].map((name) => text(mixed[`${name} (Beleg)`]))).toEqual([
      "K-0001",
      "Müller 'Bau'; GmbH",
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

    const creditNote = invoices.find((i) => i["Art"] === '"Stornorechnung"')!;
    const original = invoices.find((i) => i["Rechnungsdatum"] === "10.03.2025")!;

    expect(creditNote["Korrigierte Rechnungs-ID"]).toBe(original["Rechnungs-ID"]);
    expect(creditNote["Korrigierte Rechnungsnummer"]).toBe(original["Rechnungsnummer"]);
    expect(creditNote["Brutto"]).toBe("-226,00");
  });

  it("splits net and tax per rate from the positions", async () => {
    await seed();
    const { records } = await delivery();
    const original = records("Rechnungen.csv").find((i) => i["Rechnungsdatum"] === "10.03.2025")!;

    const rates = records("Rechnungssteuersaetze.csv").filter((r) => r["Rechnungs-ID"] === original["Rechnungs-ID"]);

    expect(rates.map((r) => [r["Steuersatz"], r["Netto"], r["Umsatzsteuer"], r["Brutto"]])).toEqual([
      ["7", "100,00", "7,00", "107,00"],
      ["19", "100,00", "19,00", "119,00"],
    ]);
  });

  it("writes the rates of a credit note negative, like its totals, and its positions as on the document", async () => {
    await seed();
    const { records } = await delivery();
    const creditNote = records("Rechnungen.csv").find((i) => text(i["Art"]) === "Stornorechnung")!;

    const rates = records("Rechnungssteuersaetze.csv").filter((r) => r["Rechnungs-ID"] === creditNote["Rechnungs-ID"]);
    const positions = records("Rechnungspositionen.csv").filter((r) => r["Rechnungs-ID"] === creditNote["Rechnungs-ID"]);

    expect(rates.map((r) => [r["Steuersatz"], r["Netto"], r["Umsatzsteuer"]])).toEqual([
      ["7", "-100,00", "-7,00"],
      ["19", "-100,00", "-19,00"],
    ]);
    expect(positions.map((p) => p["Nettobetrag"])).toEqual(["100,00", "100,00"]);
  });

  it("takes only the payments of the year, also on an invoice of the year before", async () => {
    await seed();
    const { records } = await delivery();

    const payments = records("Zahlungseingaenge.csv");

    expect(payments.map((p) => [p["Zahlungsdatum"], p["Betrag"]])).toEqual([
      ["10.01.2025", "60,00"],
      ["01.04.2025", "50,00"],
    ]);
  });

  it("takes expenses dated or paid in the year, a Skonto counting as a touch, and their payments and Skonti", async () => {
    await seed();
    const { records } = await delivery();

    expect(records("Ausgaben.csv").map((e) => e["Belegdatum"])).toEqual(["05.11.2024", "03.02.2025", "30.12.2025"]);
    expect(records("Ausgabenzahlungen.csv").map((p) => [p["Zahlungsdatum"], p["Betrag"]])).toEqual([
      ["10.02.2025", "116,62"],
      ["01.03.2025", "119,00"],
    ]);
    expect(records("Skonti.csv").map((d) => [d["Skontodatum"], d["Betrag"]])).toEqual([["12.02.2025", "2,38"]]);
  });

  it("names the category and the Kennzahl of an expense position", async () => {
    await seed();
    const { records } = await delivery();

    const [position] = records("Ausgabenpositionen.csv");

    expect(position["Kategorie"]).not.toBe('""');
    expect(position["Kz EÜR"]).toMatch(/^"\d{3}"$/);
  });

  it("writes the vendor as it was on the expense", async () => {
    await seed();
    const { records } = await delivery();

    const [expense] = records("Ausgaben.csv");

    expect(["Lieferantennummer", "Lieferant", "Straße", "PLZ", "Ort", "Land", "USt-IdNr."].map((name) => text(expense[`${name} (Beleg)`]))).toEqual([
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

    expect(records("Kunden.csv").map((c) => text(c["Name"]))).toEqual(["Müller 'Bau'; GmbH"]);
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

  it("takes the Vorgänge that count in the EÜR of the year, a payment of the first ten days of the next year included", async () => {
    await seed();
    const { records } = await delivery();

    const transactions = records("Vorgaenge.csv");

    expect(transactions.map((t) => [t["Zahlungsdatum"], text(t["Zählt im Vorjahr"])])).toEqual([
      ["04.03.2025", "nein"],
      ["08.01.2026", "ja"],
    ]);
    expect(text(transactions[0]["Gegenpartei"])).toBe("Park'haus");
  });

  it("takes the bank bookings dated in the year, the last day included", async () => {
    await seed();
    const { records } = await delivery();

    const bookings = records("Bankumsaetze.csv");

    expect(bookings.map((b) => [b["Buchungsdatum"], b["Betrag"]])).toEqual([
      ["02.03.2025", "50,00"],
      ["31.12.2025", "-11,90"],
    ]);
  });

  it("takes the log of the year from its first to its last second", async () => {
    await seed();
    const { records } = await delivery();

    const log = records("Aenderungsprotokoll.csv").filter((entry) => ["2", "3"].includes(entry["Datensatz-ID"]));

    expect(log.map((entry) => [entry["Datensatz-ID"], entry["Datum"]])).toEqual([
      ["2", "01.01.2025"],
      ["3", "31.12.2025"],
    ]);
    expect(records("Aenderungsprotokoll.csv").some((entry) => entry["Datensatz-ID"] === "1" && entry["Datum"] === "31.12.2024")).toBe(false);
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
