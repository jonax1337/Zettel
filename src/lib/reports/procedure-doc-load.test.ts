import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";
import { version } from "../../../package.json";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
const sandbox = vi.hoisted(() => ({ active: false }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { loadProcedureDoc, loadProcedureDocFacts } from "./procedure-doc-load";

const GENERATED_AT = new Date(2026, 11, 3, 12);
const at = (year: number, month: number, day: number) => Math.floor(new Date(year, month - 1, day).getTime() / 1000);

function db(): SqliteDatabase {
  return sqlite.current!;
}

/** The migration seeded Kleinunternehmer from the beginning; this adds Regelbesteuerung from `regularFrom`. */
function switchToRegelbesteuerung(regularFrom: number): void {
  db().prepare("INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (?, 0)").run(regularFrom);
}

beforeEach(() => {
  sandbox.active = false;
  sqlite.current = migratedDatabase();
  invoke.mockReset();
  invoke.mockImplementation(async (command: string) => {
    if (command === "get_documents_root") return "C:/Users/erika/Documents/Zettel";
    throw new Error("unexpected command " + command);
  });
});

describe("loadProcedureDocFacts", () => {
  it("reads the settings, the root and the version of the app", async () => {
    db()
      .prepare("UPDATE settings SET company_name = 'Muster Webdesign', owner_name = 'Erika Muster', street = 'Hauptstr. 1', postal_code = '10115', city = 'Berlin', tax_number = '12/345/67890' WHERE id = 1")
      .run();
    const facts = await loadProcedureDocFacts(GENERATED_AT, sandbox.active);
    expect(facts.settings).toMatchObject({ companyName: "Muster Webdesign", ownerName: "Erika Muster", city: "Berlin", taxNumber: "12/345/67890" });
    expect(facts.documentsRoot).toBe("C:/Users/erika/Documents/Zettel");
    expect(facts.appVersion).toBe(version);
  });

  it("counts no feature in an empty database", async () => {
    const { usage } = await loadProcedureDocFacts(GENERATED_AT, sandbox.active);
    expect(Object.values(usage).every((count) => count === 0)).toBe(true);
  });

  it("detects the features that have data", async () => {
    db().prepare("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Kunde')").run();
    const invoice = db().prepare("INSERT INTO invoices (number, customer_id, issue_date, due_date, status, total, currency) VALUES (?, 1, 1, 1, 'sent', 100, ?)");
    invoice.run("RE-1", "EUR");
    invoice.run("RE-2", "USD");
    db().prepare("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')").run();
    db().prepare("INSERT INTO expenses (internal_number, vendor_id, issue_date, status, total, currency) VALUES ('EX-1', 1, 1, 'open', 100, 'USD')").run();
    db().prepare("INSERT INTO bank_transactions (booking_key, booked_on, amount_cent, source) VALUES ('a', 1, 100, 'camt053'), ('b', 2, -50, 'mt940')").run();
    db().prepare("INSERT INTO transactions (kind, paid_at, amount_cent, description) VALUES ('income', 1, 100, 'Vorgang')").run();
    db().prepare("INSERT INTO recurring_invoices (name, customer_id, interval, start_date, next_due_date) VALUES ('Retainer', 1, 'monthly', 1, 1)").run();

    const { usage } = await loadProcedureDocFacts(GENERATED_AT, sandbox.active);
    expect(usage).toMatchObject({ bankTransactions: 2, transactions: 1, recurringInvoices: 1, foreignCurrency: 1 });
    expect(usage).toMatchObject({ offers: 0, timeEntries: 0, assets: 0, flatRates: 0, filings: 0, bankStatements: 0 });
  });

  it("tells whether the Sandbox is active", async () => {
    sandbox.active = true;
    expect((await loadProcedureDocFacts(GENERATED_AT, sandbox.active)).sandbox).toBe(true);
  });

  it("reads the Kleinunternehmer periods oldest first", async () => {
    switchToRegelbesteuerung(at(2025, 7, 1));
    const { kleinunternehmerPeriods } = await loadProcedureDocFacts(GENERATED_AT, sandbox.active);
    expect(kleinunternehmerPeriods.map((p) => [p.validFrom, p.isKleinunternehmer])).toEqual([
      [0, true],
      [at(2025, 7, 1), false],
    ]);
  });
});

describe("loadProcedureDoc", () => {
  it("renders the prefilled document and keeps placeholders for what is unknown", async () => {
    db().prepare("UPDATE settings SET company_name = 'Muster Webdesign', auto_backup_interval_days = 7 WHERE id = 1").run();
    switchToRegelbesteuerung(at(2025, 7, 1));
    const doc = await loadProcedureDoc(GENERATED_AT, sandbox.active);
    expect(doc).toContain("| Unternehmen / Inhaber | Muster Webdesign |");
    expect(doc).toContain("von Beginn an: Kleinunternehmer (§ 19 UStG); ab 1.7.2025: Regelbesteuerung");
    expect(doc).toContain("Intervall des automatischen Backups: wöchentlich");
    expect(doc).toContain("| Anschrift | [Straße, PLZ Ort] |");
    expect(doc).toContain("| Zettel | Angebote, Rechnungen, Mahnungen, Ausgaben, Auswertungen | " + version + " |");
  });

  it("marks a document made in the Sandbox and escapes user values", async () => {
    sandbox.active = true;
    db().prepare("UPDATE settings SET company_name = 'Muster | Söhne' WHERE id = 1").run();
    const doc = await loadProcedureDoc(GENERATED_AT, sandbox.active);
    expect(doc.startsWith("> **Erzeugt in der Sandbox (Testdaten)")).toBe(true);
    expect(doc).toContain("| Unternehmen / Inhaber | Muster \\| Söhne |");
  });

  it("falls back to a placeholder when the documents root cannot be resolved", async () => {
    invoke.mockRejectedValue(new Error("no tauri"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const doc = await loadProcedureDoc(GENERATED_AT, sandbox.active);
    expect(doc).toContain("[Pfad des Dokumente-Roots auf dem eingesetzten Rechner]");
  });
});
