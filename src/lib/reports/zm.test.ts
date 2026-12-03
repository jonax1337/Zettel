import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { loadInvoicesForExport } from "$lib/db/invoices";
import { listZmFilings, recordZmFiling } from "$lib/db/zm-filings";
import { toUnix } from "$lib/utils/date";
import { loadUstvaPeriod } from "./ustva";
import {
  buildZmReport,
  goodsByMonthOf,
  loadIntraEuInvoices,
  loadZmReport,
  parseEuVatId,
  sameZmLines,
  zmCorrectionLines,
  zmLinesOf,
  zmPeriodLabel,
  zmPeriodsOfYear,
  zmToCsv,
  type IntraEuInvoice,
  type ZmLine,
  type ZmPeriod,
} from "./zm";
import { loadZmStatusOfYears } from "./zm-status";

const at = (year: number, month: number, day: number) => toUnix(new Date(year, month - 1, day, 12));
const quarter = (year: number, q: number): ZmPeriod => ({ year, firstMonth: q * 3 - 2, lastMonth: q * 3 });
const month = (year: number, m: number): ZmPeriod => ({ year, firstMonth: m, lastMonth: m });

let nextId = 1;
function invoice(overrides: Partial<IntraEuInvoice>): IntraEuInvoice {
  const id = nextId++;
  return {
    id,
    number: `RE-${id}`,
    issueDate: at(2026, 2, 10),
    performedAt: null,
    isCreditNote: false,
    kind: "S",
    customerVatId: "ATU12345678",
    netCent: 100_000,
    ...overrides,
  };
}

const line = (countryCode: string, vatNumber: string, kind: ZmLine["kind"], amountCent: number): ZmLine => ({
  countryCode,
  vatNumber,
  kind,
  amountCent,
});

describe("parseEuVatId", () => {
  it("splits off the country code and ignores spaces, dots and dashes", () => {
    expect(parseEuVatId("atu 123.456-78")).toEqual({ countryCode: "AT", vatNumber: "U12345678" });
    expect(parseEuVatId("FR12345678901")).toEqual({ countryCode: "FR", vatNumber: "12345678901" });
  });

  it("takes GR as Greece's EL and knows Northern Ireland", () => {
    expect(parseEuVatId("GR123456789")).toEqual({ countryCode: "EL", vatNumber: "123456789" });
    expect(parseEuVatId("XI123456789")?.countryCode).toBe("XI");
  });

  it("refuses German, British and malformed numbers", () => {
    expect(parseEuVatId("DE123456789")).toBeNull();
    expect(parseEuVatId("GB123456789")).toBeNull();
    expect(parseEuVatId("AT12")).toBeNull();
    expect(parseEuVatId("Österreich")).toBeNull();
  });
});

describe("zmPeriodsOfYear", () => {
  const goods = (entries: [number, number, number][]) =>
    new Map(entries.map(([year, m, cents]) => [year * 100 + m, cents]));

  it("reports by quarter while goods stay at or below 50.000 € a quarter", () => {
    const periods = zmPeriodsOfYear(2026, goods([[2026, 2, 5_000_000]]));
    expect(periods).toEqual([1, 2, 3, 4].map((q) => quarter(2026, q)));
  });

  it("reports the months up to the one passing the limit together, then each month, then monthly for four quarters", () => {
    const periods = zmPeriodsOfYear(2026, goods([[2026, 4, 3_000_000], [2026, 5, 2_000_001]]));
    expect(periods.map(zmPeriodLabel)).toEqual([
      "Q1 2026",
      "April bis Mai 2026",
      "Juni 2026",
      "Juli 2026",
      "August 2026",
      "September 2026",
      "Oktober 2026",
      "November 2026",
      "Dezember 2026",
    ]);
  });

  it("looks back into the previous year", () => {
    const periods = zmPeriodsOfYear(2026, goods([[2025, 3, 6_000_000]]));
    // Q1 2025 passed the limit: Q2 2025 to Q1 2026 are monthly, Q2 2026 is a quarter again.
    expect(periods.slice(0, 4)).toEqual([month(2026, 1), month(2026, 2), month(2026, 3), quarter(2026, 2)]);
  });
});

describe("zmLinesOf", () => {
  it("sums per USt-IdNr. and kind, nets credit notes, cuts to whole euros and drops lines of 0 €", () => {
    const lines = zmLinesOf([
      invoice({ customerVatId: "ATU12345678", netCent: 100_050 }),
      invoice({ customerVatId: "ATU 12345678", netCent: 20_070 }),
      invoice({ customerVatId: "ATU12345678", kind: "L", netCent: 50_000 }),
      invoice({ customerVatId: "FR12345678901", netCent: 30_000 }),
      invoice({ customerVatId: "FR12345678901", isCreditNote: true, netCent: -30_000 }),
      invoice({ customerVatId: "NL123456789B01", isCreditNote: true, netCent: -12_345 }),
    ]);
    expect(lines).toEqual([
      line("AT", "U12345678", "L", 50_000),
      line("AT", "U12345678", "S", 120_100),
      line("NL", "123456789B01", "S", -12_300),
    ]);
  });
});

describe("buildZmReport", () => {
  it("puts services into the report holding the quarter's last month", () => {
    const invoices = [
      invoice({ issueDate: at(2026, 4, 10), kind: "S" }),
      invoice({ issueDate: at(2026, 4, 20), kind: "L", customerVatId: "FR12345678901" }),
    ];
    expect(buildZmReport({ year: 2026, firstMonth: 4, lastMonth: 5 }, invoices).lines).toEqual([
      line("FR", "12345678901", "L", 100_000),
    ]);
    expect(buildZmReport(month(2026, 6), invoices).lines).toEqual([line("AT", "U12345678", "S", 100_000)]);
    expect(buildZmReport(quarter(2026, 2), invoices).lines).toHaveLength(2);
  });

  it("leaves out invoices without a usable USt-IdNr. and says why", () => {
    const report = buildZmReport(quarter(2026, 1), [
      invoice({ number: "RE-A", customerVatId: null }),
      invoice({ number: "RE-B", customerVatId: "DE123456789" }),
      invoice({ number: "RE-C", customerVatId: "XI123456789", kind: "S" }),
      invoice({ number: "RE-D", customerVatId: "XI123456789", kind: "L" }),
    ]);
    expect(report.lines).toEqual([line("XI", "123456789", "L", 100_000)]);
    expect(report.problems.map((p) => [p.invoiceNumber, p.message])).toEqual([
      ["RE-A", "Die Rechnung nennt keine USt-IdNr. des Kunden."],
      ["RE-B", "„DE123456789“ ist keine USt-IdNr. eines anderen EU-Staats."],
      ["RE-C", expect.stringContaining("nur für Warenlieferungen")],
    ]);
  });

  it("points out invoices whose service or delivery belongs to another period, in both periods", () => {
    const invoices = [
      invoice({ number: "RE-S", issueDate: at(2026, 4, 2), performedAt: at(2026, 3, 31), kind: "S" }),
      invoice({ number: "RE-OK", issueDate: at(2026, 4, 2), performedAt: at(2026, 4, 1), kind: "S" }),
      // Delivered in May, so June is the latest month; invoiced in July.
      invoice({ number: "RE-L", issueDate: at(2026, 7, 3), performedAt: at(2026, 5, 15), kind: "L" }),
      // Delivered in March, invoiced in April: still within the month after the delivery.
      invoice({ number: "RE-L-OK", issueDate: at(2026, 4, 28), performedAt: at(2026, 3, 30), kind: "L" }),
    ];
    const q2 = buildZmReport(quarter(2026, 2), invoices);
    expect(q2.periodHints.map((h) => h.invoiceNumber)).toEqual(["RE-S", "RE-L"]);
    expect(q2.periodHints[0].message).toContain("Die Leistung war in Q1 2026");
    expect(q2.lines.map((l) => l.kind)).toEqual(["L", "S"]);

    expect(q2.periodHints[1].message).toBe(
      "gehört nach § 18a Abs. 8 UStG spätestens in diesen Meldezeitraum (Lieferung am 15.5.2026), zählt aber wie in der UStVA nach dem Rechnungsdatum vom 3.7.2026.",
    );
    expect(buildZmReport(quarter(2026, 3), invoices).periodHints.map((h) => h.invoiceNumber)).toEqual(["RE-L"]);

    const q1 = buildZmReport(quarter(2026, 1), invoices);
    expect(q1.periodHints.map((h) => h.invoiceNumber)).toEqual(["RE-S"]);
    expect(q1.periodHints[0].message).toBe(
      "gehört nach § 18a Abs. 8 UStG in diesen Meldezeitraum (Leistung am 31.3.2026), zählt aber wie in der UStVA nach dem Rechnungsdatum vom 2.4.2026.",
    );
    expect(q1.lines).toEqual([]);
  });
});

describe("corrections", () => {
  const filed = [line("AT", "U12345678", "S", 100_000), line("FR", "12345678901", "L", 50_000)];

  it("compares line sets regardless of order", () => {
    expect(sameZmLines(filed, [...filed].reverse())).toBe(true);
    expect(sameZmLines(filed, [filed[0]])).toBe(false);
    expect(sameZmLines(filed, [filed[0], { ...filed[1], amountCent: 60_000 }])).toBe(false);
  });

  it("repeats only changed and new lines with their full sum and withdraws vanished ones with 0", () => {
    const current = [line("AT", "U12345678", "S", 100_000), line("FR", "12345678901", "L", 80_000), line("IT", "12345678901", "S", 5_000)];
    expect(zmCorrectionLines(filed, current)).toEqual([line("FR", "12345678901", "L", 80_000), line("IT", "12345678901", "S", 5_000)]);
    expect(zmCorrectionLines(filed, [filed[1]])).toEqual([line("AT", "U12345678", "S", 0)]);
  });
});

describe("zmToCsv", () => {
  it("writes the columns of the form, sums in whole euros", () => {
    const csv = zmToCsv({ period: quarter(2026, 1), lines: [line("AT", "U12345678", "S", -12_300)], problems: [], periodHints: [] });
    expect(csv.split("\r\n")).toEqual([
      "\uFEFFLänderkennzeichen;USt-IdNr.;Summe (Euro);Art der Leistung",
      "AT;U12345678;-123;Sonstige Leistung",
      "",
    ]);
  });
});

describe("with the database", () => {
  function db(): SqliteDatabase {
    return sqlite.current!;
  }

  type Seed = {
    issuedAt: number;
    net: number;
    kind?: "goods" | "services";
    vatId?: string | null;
    creditNote?: boolean;
    currency?: string;
    eurTotal?: number | null;
    deliveredAt?: number | null;
  };

  function seedInvoice(seed: Seed): number {
    const sign = seed.creditNote ? -1 : 1;
    const snapshot = JSON.stringify({ name: "EU Kunde", vatId: seed.vatId === undefined ? "ATU12345678" : seed.vatId });
    const { lastInsertRowid } = db()
      .prepare(
        `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, delivery_date, due_date, status, subtotal,
           vat_amount, total, is_reverse_charge, reverse_charge_type, supply_kind, is_credit_note, currency, eur_total_cent)
         VALUES ('RE-' || (SELECT COUNT(*) + 1 FROM invoices), 1, ?, ?, ?, ?, 'sent', ?, 0, ?, 1, 'intra_eu', ?, ?, ?, ?)`,
      )
      .run(
        snapshot,
        seed.issuedAt,
        seed.deliveredAt ?? null,
        seed.issuedAt,
        sign * seed.net,
        sign * seed.net,
        seed.kind ?? "services",
        seed.creditNote ? 1 : 0,
        seed.currency ?? "EUR",
        seed.eurTotal ?? null,
      );
    db()
      .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Leistung', 0, ?)")
      .run(Number(lastInsertRowid), seed.net);
    return Number(lastInsertRowid);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(at(2026, 11, 27) * 1000);
    sqlite.current = migratedDatabase();
    db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'EU Kunde')");
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // A partial restore may replace the customer rows (backup.rs, restore_customers); issued invoices must not follow.
  it("takes the customer of an issued invoice from its snapshot, for the ZM and the DATEV export", async () => {
    seedInvoice({ issuedAt: at(2026, 1, 15), net: 100_000 });
    const load = () =>
      Promise.all([loadZmReport(quarter(2026, 1)), loadInvoicesForExport(at(2026, 1, 1), at(2026, 3, 31))]);
    const before = await load();

    db().exec("UPDATE customers SET name = 'Anderer Kunde', vat_id = 'FR12345678901' WHERE id = 1");

    expect(await load()).toEqual(before);
    expect(before[1][0]).toMatchObject({ customerName: "EU Kunde", customerVatId: "ATU12345678" });
  });

  it("converts foreign currency with the frozen EUR total and counts a Storno negative", async () => {
    seedInvoice({ issuedAt: at(2026, 1, 15), net: 100_000, currency: "CHF", eurTotal: 105_000 });
    seedInvoice({ issuedAt: at(2026, 2, 1), net: 20_000, creditNote: true });
    const invoices = await loadIntraEuInvoices(at(2026, 1, 1), at(2026, 3, 31));
    expect(invoices.map((i) => i.netCent)).toEqual([105_000, -20_000]);
  });

  it("matches the UStVA's Kennzahl 21 and 41 for the same quarter", async () => {
    seedInvoice({ issuedAt: at(2026, 1, 15), net: 123_456 });
    seedInvoice({ issuedAt: at(2026, 2, 15), net: 78_999, kind: "goods", vatId: "FR12345678901" });
    const [zm, ustva] = await Promise.all([
      loadZmReport(quarter(2026, 1)),
      loadUstvaPeriod({ year: 2026, kind: "quarter", index: 1 }),
    ]);
    const kz = (code: string) => ustva.report.rows.find((r) => r.kz === code)?.amount;
    expect(zm.lines).toEqual([line("AT", "U12345678", "S", 123_400), line("FR", "12345678901", "L", 78_900)]);
    expect(kz("21")).toBe(123_400);
    expect(kz("41")).toBe(78_900);
  });

  it("cuts each line to whole euros, so Kennzahl 21 can be up to a euro per line higher", async () => {
    seedInvoice({ issuedAt: at(2026, 1, 15), net: 10_050 });
    seedInvoice({ issuedAt: at(2026, 1, 16), net: 10_050, vatId: "FR12345678901" });
    const [zm, ustva] = await Promise.all([
      loadZmReport(quarter(2026, 1)),
      loadUstvaPeriod({ year: 2026, kind: "quarter", index: 1 }),
    ]);
    expect(zm.lines.map((l) => l.amountCent)).toEqual([10_000, 10_000]);
    expect(ustva.report.rows.find((r) => r.kz === "21")?.amount).toBe(20_100);
  });

  it("counts goods per month for the period rule", async () => {
    seedInvoice({ issuedAt: at(2025, 11, 3), net: 6_000_000, kind: "goods" });
    const goods = goodsByMonthOf(await loadIntraEuInvoices(at(2025, 1, 1), at(2026, 12, 31)));
    expect(zmPeriodsOfYear(2026, goods).slice(0, 3)).toEqual([month(2026, 1), month(2026, 2), month(2026, 3)]);
  });

  it("lists ended periods with lines as unfiled, then as filed, then as changed after a Storno", async () => {
    seedInvoice({ issuedAt: at(2026, 2, 10), net: 100_000 });
    const now = at(2026, 11, 27);
    expect(await loadZmStatusOfYears([2026], now)).toMatchObject({
      unfiled: [{ period: quarter(2026, 1), dueDate: toUnix(new Date(2026, 3, 27)) }],
      changed: [],
      filed: [],
    });

    const { lines } = await loadZmReport(quarter(2026, 1));
    const filing = { period: quarter(2026, 1), filedAt: at(2026, 4, 20), channel: "elster_form" as const, lines };
    await recordZmFiling({ ...filing, transferTicket: " T-1 ", protocolPath: null, note: "" });
    expect(await loadZmStatusOfYears([2026], now)).toMatchObject({ unfiled: [], changed: [], filed: [quarter(2026, 1)] });

    seedInvoice({ issuedAt: at(2026, 3, 5), net: 40_000, creditNote: true });
    expect((await loadZmStatusOfYears([2026], now)).changed).toEqual([quarter(2026, 1)]);

    const corrected = await loadZmReport(quarter(2026, 1));
    await recordZmFiling({ ...filing, lines: corrected.lines, transferTicket: null, protocolPath: null, note: null });
    const filings = await listZmFilings(quarter(2026, 1));
    expect(filings.map((f) => [f.isCorrection, f.transferTicket, f.lines])).toEqual([
      [false, "T-1", [line("AT", "U12345678", "S", 100_000)]],
      [true, null, [line("AT", "U12345678", "S", 60_000)]],
    ]);
    expect((await loadZmStatusOfYears([2026], now)).filed).toEqual([quarter(2026, 1)]);
  });

  it("keeps filings unchangeable", async () => {
    await recordZmFiling({
      period: quarter(2026, 1),
      filedAt: at(2026, 4, 20),
      channel: "bzst_portal",
      lines: [],
      transferTicket: null,
      protocolPath: null,
      note: null,
    });
    expect(() => db().exec("UPDATE zm_filings SET note = 'x'")).toThrow("Abgabevermerke sind unveränderlich.");
    expect(() => db().exec("DELETE FROM zm_filings")).toThrow("Abgabevermerke sind unveränderlich.");
  });
});
