import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => "/docs"),
}));

const procedureDoc = vi.hoisted(() => ({ failure: null as Error | null }));
vi.mock("./procedure-doc-load", async (importOriginal) => {
  const original = await importOriginal<typeof import("./procedure-doc-load")>();
  return {
    ...original,
    loadProcedureDoc: async (generatedAt: Date, sandbox: boolean) => {
      if (procedureDoc.failure) throw procedureDoc.failure;
      return original.loadProcedureDoc(generatedAt, sandbox);
    },
  };
});

import { PROCEDURE_DOC_ARCHIVE_NOTE } from "./procedure-doc";
import { loadYearArchive } from "./year-archive";
import { loadYearEndFacts } from "./year-end";

const YEAR = 2025;
const NOW = Math.floor(new Date(2026, 10, 30, 12).getTime() / 1000);
const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000);

function db(): SqliteDatabase {
  return sqlite.current!;
}

let seq = 0;

function invoice(status: string, issuedAt: number, pdfPath: string | null = null, paidAt?: number): void {
  seq += 1;
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO invoices (number, customer_id, issue_date, due_date, status, total, pdf_path) VALUES (?, 1, ?, ?, ?, 100, ?)")
    // A draft has not been issued a number yet; one that has a number is a reopened invoice.
    .run(status === "draft" ? `DRAFT-${seq}` : `RE-${seq}`, issuedAt, issuedAt, status, pdfPath);
  if (paidAt !== undefined) {
    db().prepare("INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent) VALUES (?, ?, 100)").run(Number(lastInsertRowid), paidAt);
  }
}

function expense(status: string, issuedAt: number, pdfPath: string | null = null, paidAt?: number): void {
  seq += 1;
  const { lastInsertRowid } = db()
    .prepare("INSERT INTO expenses (internal_number, vendor_id, issue_date, status, total, pdf_path) VALUES (?, 1, ?, ?, 100, ?)")
    .run(`EX-${seq}`, issuedAt, status, pdfPath);
  if (paidAt !== undefined) {
    db().prepare("INSERT INTO expense_payments (expense_id, paid_at, amount_cent) VALUES (?, ?, 100)").run(Number(lastInsertRowid), paidAt);
  }
}

function transaction(kind: string, paidAt: number, pdfPath: string | null = null): void {
  const isTax = kind === "tax_payment" || kind === "tax_refund";
  db()
    .prepare(
      "INSERT INTO transactions (kind, paid_at, amount_cent, description, tax_type, period_year, pdf_path) VALUES (?, ?, 100, 'Vorgang', ?, ?, ?)",
    )
    .run(kind, paidAt, isTax ? "vat" : null, isTax ? YEAR : null, pdfPath);
}

beforeEach(() => {
  procedureDoc.failure = null;
  sqlite.current = migratedDatabase();
  db().prepare("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Kunde')").run();
  db().prepare("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')").run();
});

describe("loadYearEndFacts", () => {
  it("carries the Saldenprüfung of the bank statements of the year", async () => {
    const account = Number(db().prepare("INSERT INTO bank_accounts (iban, name) VALUES ('DE02120300000000202051', 'Giro')").run().lastInsertRowid);
    const statement = db().prepare(
      `INSERT INTO bank_statements (account_id, source, opening_date, opening_cent, closing_date, closing_cent, bookings_sum_cent)
       VALUES (?, 'camt053', ?, ?, ?, ?, ?)`,
    );
    statement.run(account, at(YEAR, 1, 1), 100, at(YEAR, 1, 31), 200, 100);
    statement.run(account, at(YEAR, 3, 1), 500, at(YEAR, 3, 31), 600, 100);

    const facts = await loadYearEndFacts(YEAR, NOW);

    expect(facts.bankStatements).toHaveLength(1);
    expect(facts.bankStatements[0].statements).toHaveLength(2);
    expect(facts.bankStatements[0].issues).toMatchObject([{ kind: "gap", differenceCent: 300 }]);
  });

  it("counts drafts, Belege without a document and unpaid ones of the year only", async () => {
    invoice("draft", at(YEAR, 3, 1));
    invoice("draft", at(YEAR + 1, 1, 2));
    invoice("sent", at(YEAR, 12, 30));
    invoice("paid", at(YEAR, 5, 1), "/x/RE.pdf", at(YEAR, 5, 20));
    expense("draft", at(YEAR, 4, 1));
    expense("open", at(YEAR, 6, 1));
    expense("paid", at(YEAR, 7, 1), null, at(YEAR, 7, 2));
    expense("paid", at(YEAR, 8, 1), "/x/EX.pdf", at(YEAR, 8, 2));
    expense("cancelled", at(YEAR, 9, 1));
    expense("open", at(YEAR - 1, 12, 1));

    const facts = await loadYearEndFacts(YEAR, NOW);

    expect(facts).toMatchObject({
      year: YEAR,
      bank: { total: 0, open: 0 },
      invoiceDrafts: 1,
      expenseDrafts: 1,
      expensesWithoutDocument: 2,
      unpaidInvoices: 1,
      unpaidExpenses: 1,
      vatAnnualReturn: { kind: "none", year: YEAR },
      vatAnnualFilings: [],
      vatAnnualChangedSinceFiling: false,
      filings: [],
      changedSinceFiling: false,
    });
  });
});

describe("loadYearEndFacts for Vorgänge", () => {
  it("counts the year's other income and expenses without a Beleg, not private movements or tax payments", async () => {
    transaction("expense", at(YEAR, 3, 1));
    transaction("income", at(YEAR, 4, 1));
    transaction("expense", at(YEAR, 5, 1), "/docs/Vorgaenge/2025/bon.jpg");
    transaction("private_withdrawal", at(YEAR, 6, 1));
    transaction("tax_payment", at(YEAR, 7, 1));
    transaction("expense", at(YEAR - 1, 12, 31));
    transaction("expense", at(YEAR + 1, 1, 1));

    expect((await loadYearEndFacts(YEAR, NOW)).transactionsWithoutDocument).toBe(2);
  });
});

describe("loadYearEndFacts under Regelbesteuerung", () => {
  it("brings the Umsatzsteuererklärung once the year is not wholly under the Kleinunternehmer rule", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");

    expect((await loadYearEndFacts(YEAR, NOW)).vatAnnualReturn).toMatchObject({ kind: "return", year: YEAR });
  });
});

describe("loadYearArchive", () => {
  it("takes the Belege issued or paid in the year and the year's protocols", async () => {
    invoice("sent", at(YEAR, 2, 1), "/docs/Rechnungen/issued.pdf");
    invoice("paid", at(YEAR - 1, 12, 20), "/docs/Rechnungen/paid-in-january.pdf", at(YEAR, 1, 5));
    invoice("paid", at(YEAR - 1, 6, 1), "/docs/Rechnungen/last-year.pdf", at(YEAR - 1, 6, 2));
    invoice("draft", at(YEAR, 3, 1), "/docs/Rechnungen/draft.pdf");
    invoice("cancelled", at(YEAR, 4, 1), "/docs/Rechnungen/cancelled.pdf");
    expense("paid", at(YEAR, 12, 30), "/docs/Eingangsrechnungen/paid-next-year.pdf", at(YEAR + 1, 1, 3));
    expense("open", at(YEAR, 5, 1));
    transaction("expense", at(YEAR, 6, 1), "/docs/Vorgaenge/2025/kassenbon.jpg");
    transaction("expense", at(YEAR, 6, 2));
    transaction("tax_payment", at(YEAR - 1, 12, 31), "/docs/Vorgaenge/2024/bescheid.pdf");
    transaction("tax_payment", at(YEAR + 1, 1, 1), "/docs/Vorgaenge/2026/bescheid.pdf");
    transaction("tax_payment", at(YEAR + 1, 1, 5), "/docs/Vorgaenge/2026/zehn-tage.pdf");
    db().prepare("UPDATE transactions SET books_in_prior_year = 1 WHERE pdf_path LIKE '%zehn-tage.pdf'").run();
    db()
      .prepare("INSERT INTO vat_filings (year, period, filed_at, channel, payable_cent, kennzahlen, protocol_path) VALUES (?, '41', 1, 'other', 0, '{}', ?)")
      .run(YEAR, "Steuer/UStVA/2025/q1.pdf");
    db()
      .prepare("INSERT INTO vat_filings (year, period, filed_at, channel, payable_cent, kennzahlen, protocol_path) VALUES (?, '41', 1, 'other', 0, '{}', ?)")
      .run(YEAR - 1, "Steuer/UStVA/2024/q1.pdf");

    const archive = await loadYearArchive(YEAR, new Date(2026, 10, 30), false);

    expect(archive.files).toEqual([
      "/docs/Eingangsrechnungen/paid-next-year.pdf",
      "/docs/Rechnungen/cancelled.pdf",
      "/docs/Rechnungen/issued.pdf",
      "/docs/Rechnungen/paid-in-january.pdf",
      "/docs/Vorgaenge/2025/kassenbon.jpg",
      "/docs/Vorgaenge/2026/zehn-tage.pdf",
      "Steuer/UStVA/2025/q1.pdf",
    ]);
    expect(archive.texts.map((t) => t.name)).toEqual([
      "Inhalt.txt",
      "Anlage-EUER_2025.csv",
      "UStVA/UStVA_2025-Q1.csv",
      "UStVA/UStVA_2025-Q2.csv",
      "UStVA/UStVA_2025-Q3.csv",
      "UStVA/UStVA_2025-Q4.csv",
      "Verfahrensdokumentation.md",
    ]);
    expect(archive.texts.at(-1)?.content).toContain("# Verfahrensdokumentation nach GoBD");
    expect(archive.texts[0].content).toContain(PROCEDURE_DOC_ARCHIVE_NOTE);
    expect(archive.texts[0].content).toContain("Jahresarchiv 2025 aus Zettel, erstellt am 30.11.2026.");
    expect(archive.texts[0].content).toContain("Die Belege der Vorgänge, die in der Anlage EÜR 2025 zählen");
  });

  it("leaves out the Verfahrensdokumentation and says so when it cannot be generated", async () => {
    procedureDoc.failure = new Error("generator broke");
    vi.spyOn(console, "error").mockImplementation(() => {});
    invoice("sent", at(YEAR, 2, 1), "/docs/Rechnungen/issued.pdf");

    const archive = await loadYearArchive(YEAR, new Date(2026, 10, 30), false);

    expect(archive.texts.map((t) => t.name)).not.toContain("Verfahrensdokumentation.md");
    expect(archive.texts.map((t) => t.name)).toContain("Anlage-EUER_2025.csv");
    expect(archive.files).toEqual(["/docs/Rechnungen/issued.pdf"]);
    expect(archive.texts[0].content).toContain("Verfahrensdokumentation.md fehlt");
    expect(archive.texts[0].content).not.toContain(PROCEDURE_DOC_ARCHIVE_NOTE);
  });

  it("takes the Beleg of an expense from the year before whose Skonto falls in the year", async () => {
    expense("paid", at(YEAR - 1, 12, 1), "/docs/Eingangsrechnungen/discounted.pdf", at(YEAR - 1, 12, 20));
    expense("paid", at(YEAR - 1, 11, 1), "/docs/Eingangsrechnungen/discounted-last-year.pdf", at(YEAR - 1, 11, 20));
    const discount = db().prepare(
      "INSERT INTO expense_discounts (expense_id, discounted_at, amount_cent) SELECT id, ?, 2 FROM expenses WHERE internal_number = ?",
    );
    discount.run(at(YEAR, 1, 4), `EX-${seq - 1}`);
    discount.run(at(YEAR - 1, 11, 25), `EX-${seq}`);

    const archive = await loadYearArchive(YEAR, new Date(2026, 10, 30), false);

    expect(archive.files).toEqual(["/docs/Eingangsrechnungen/discounted.pdf"]);
  });

  it("adds each Zusammenfassende Meldung with lines and the ZM protocols", async () => {
    const { lastInsertRowid } = db()
      .prepare(
        `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, total,
           is_reverse_charge, reverse_charge_type) VALUES ('RE-EU', 1, '{"vatId":"ATU12345678"}', ?, ?, 'sent', 50000, 50000, 1, 'intra_eu')`,
      )
      .run(at(YEAR, 8, 3), at(YEAR, 8, 3));
    db()
      .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Beratung', 0, 50000)")
      .run(Number(lastInsertRowid));
    db()
      .prepare("INSERT INTO zm_filings (year, first_month, last_month, filed_at, channel, lines, protocol_path) VALUES (?, 7, 9, 1, 'other', '[]', ?)")
      .run(YEAR, "Steuer/ZM/2025/q3.pdf");

    const archive = await loadYearArchive(YEAR, new Date(2026, 10, 30), false);

    expect(archive.files).toContain("Steuer/ZM/2025/q3.pdf");
    const zm = archive.texts.filter((t) => t.name.startsWith("ZM/"));
    expect(zm.map((t) => t.name)).toEqual(["ZM/ZM_2025_07-09.csv"]);
    expect(zm[0].content).toContain("AT;U12345678;500;Sonstige Leistung");
  });
});
