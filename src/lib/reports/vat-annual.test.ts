import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { recordAnnualFiling } from "$lib/db/annual-filings";
import { toUnix } from "$lib/utils/date";
import {
  loadChangedVatReturnYears,
  loadVatAnnualReturn,
  vatAnnualFiledValues,
  vatAnnualToCsv,
  type VatAnnualReturn,
  type VatReturnLine,
} from "./vat-annual";

const YEAR = 2025;
const at = (month: number, day: number, year = YEAR) => toUnix(new Date(year, month - 1, day, 12));

function db(): SqliteDatabase {
  return sqlite.current!;
}

function seedInvoice(issuedAt: number, rate: number, net: number): void {
  const vat = Math.round((net * rate) / 100);
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total)
       VALUES ('RE-' || (SELECT COUNT(*) + 1 FROM invoices), 1, '{"name":"Acme GmbH"}', ?, ?, 'sent', ?, ?, ?)`,
    )
    .run(issuedAt, issuedAt, net, vat, net + vat);
  db()
    .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Leistung', ?, ?)")
    .run(Number(lastInsertRowid), rate, net);
}

/** An invoice issued as Kleinunternehmer, without VAT; `creditNote` stores it as a Stornorechnung. */
function seedSmallBusinessInvoice(issuedAt: number, net: number, creditNote = false): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total,
                             is_kleinunternehmer, is_credit_note)
       VALUES ('RE-' || (SELECT COUNT(*) + 1 FROM invoices), 1, '{"name":"Acme GmbH"}', ?, ?, 'sent', ?, 0, ?, 1, ?)`,
    )
    .run(issuedAt, issuedAt, net, creditNote ? -net : net, creditNote ? 1 : 0);
  db()
    .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Leistung', 0, ?)")
    .run(Number(lastInsertRowid), net);
}

function seedExpense(
  issuedAt: number,
  net: number,
  vat: number,
  reverseCharge: "none" | "intra_eu" | "third_country" = "none",
  goods = false,
  reverseChargeRate = 19,
): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total, currency,
                             is_reverse_charge, reverse_charge_type, supply_kind)
       VALUES ('EX-' || (SELECT COUNT(*) + 1 FROM expenses), 1, ?, 'open', ?, ?, ?, 'EUR', ?, ?, ?)`,
    )
    .run(issuedAt, net, vat, net + vat, reverseCharge === "none" ? 0 : 1, reverseCharge, goods ? "goods" : "services");
  db()
    .prepare(
      "INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total, reverse_charge_rate) VALUES (?, 0, 'Posten', 19, ?, ?)",
    )
    .run(Number(lastInsertRowid), net, reverseChargeRate);
}

function lineOf(ret: VatAnnualReturn, kz: string): VatReturnLine {
  if (ret.kind !== "return") throw new Error("no return");
  const line = ret.sections.flatMap((s) => s.lines).find((l) => l.kz === kz);
  if (!line) throw new Error(`Kennzahl ${kz} missing`);
  return line;
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'quarter' WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

describe("loadVatAnnualReturn under Regelbesteuerung", () => {
  it("truncates the bases once for the year and puts every Kennzahl on its line of the 2025 form", async () => {
    // 10.000,60 EUR in Q1 and 0,60 EUR in Q3: each quarter truncates, the year keeps 10.001 EUR.
    seedInvoice(at(2, 1), 19, 1_000_060);
    seedInvoice(at(8, 1), 19, 60);
    seedInvoice(at(5, 1), 7, 200_000);
    seedExpense(at(3, 1), 100_000, 19_000);
    seedExpense(at(4, 1), 50_000, 0, "intra_eu");
    seedExpense(at(6, 1), 20_000, 0, "intra_eu", true);

    const ret = await loadVatAnnualReturn(YEAR);
    if (ret.kind !== "return") throw new Error("expected a return");

    expect(lineOf(ret, "177")).toMatchObject({ line: 22, baseCent: 1_000_100, amountCent: 190_019 });
    expect(lineOf(ret, "275")).toMatchObject({ line: 25, baseCent: 200_000, amountCent: 14_000 });
    expect(lineOf(ret, "781")).toMatchObject({ line: 51, baseCent: 20_000, amountCent: 3_800 });
    expect(lineOf(ret, "846")).toMatchObject({ line: 65, baseCent: 50_000, amountCent: 9_500, taxKz: "847" });
    expect(lineOf(ret, "320")).toMatchObject({ line: 79, amountCent: 19_000 });
    expect(lineOf(ret, "761")).toMatchObject({ line: 80, amountCent: 3_800 });
    expect(lineOf(ret, "467")).toMatchObject({ line: 83, amountCent: 9_500 });
    expect(lineOf(ret, "133").text).toBe("vereinbarten Entgelten");
    // Umsatzsteuer 190.019 + 14.000 + 3.800 + 9.500 = 217.319, Vorsteuer 19.000 + 3.800 + 9.500 = 32.300.
    expect(ret.remainingCent).toBe(185_019);
    // The quarters truncate separately: 10.000 EUR in Q1 and nothing of the 0,60 EUR in Q3.
    expect(ret.prepaymentsCent).toBe(185_000);
    expect(ret.balanceCent).toBe(19);
    expect(lineOf(ret, "820")).toMatchObject({ line: 120, amountCent: 19, label: "Noch an die Finanzkasse zu entrichten (Abschlusszahlung)" });
  });

  it("puts an Erwerb at 7 % in 793 on line 52 of the 2025 form and taxes § 13b purchases at their own rate", async () => {
    seedExpense(at(6, 1), 20_000, 0, "intra_eu", true);
    seedExpense(at(6, 2), 30_050, 0, "intra_eu", true, 7);
    seedExpense(at(4, 1), 50_000, 0, "intra_eu", false, 7);
    seedExpense(at(4, 2), 10_000, 0, "third_country");

    const ret = await loadVatAnnualReturn(YEAR);
    if (ret.kind !== "return") throw new Error("expected a return");

    expect(lineOf(ret, "781")).toMatchObject({ line: 51, baseCent: 20_000, amountCent: 3_800 });
    // 300,50 EUR truncate to 300 EUR; 7 % of that is 21 EUR.
    expect(lineOf(ret, "793")).toMatchObject({ line: 52, baseCent: 30_000, amountCent: 2_100 });
    expect(lineOf(ret, "846")).toMatchObject({ baseCent: 50_000, amountCent: 3_500, taxKz: "847" });
    expect(lineOf(ret, "877")).toMatchObject({ baseCent: 10_000, amountCent: 1_900, taxKz: "878" });
    expect(lineOf(ret, "761").amountCent).toBe(3_800 + 2_100);
    expect(lineOf(ret, "467").amountCent).toBe(3_500 + 1_900);
    // Umsatzsteuer 3.800 + 2.100 + 3.500 + 1.900, all of it deducted again as Vorsteuer.
    expect(ret.remainingCent).toBe(0);
  });

  it("puts an Erwerb at 7 % on line 58 of the 2026 form", async () => {
    seedExpense(at(6, 1, 2026), 30_000, 0, "intra_eu", true, 7);

    const ret = await loadVatAnnualReturn(2026);

    expect(lineOf(ret, "793")).toMatchObject({ line: 58, baseCent: 30_000, amountCent: 2_100 });
    expect(lineOf(ret, "781")).toMatchObject({ line: 57, baseCent: 0 });
  });

  it("puts withdrawals of fixed assets in 178 and the private use of the company car in 179, apart from 177", async () => {
    seedInvoice(at(2, 1), 19, 100_000);
    db()
      .prepare(
        `INSERT INTO assets (name, asset_group, method, acquired_on, cost_cent, useful_life_years,
           disposed_on, disposal_kind, disposal_proceeds_cent, disposal_vat_rate)
         VALUES (?, 'other', 'linear', ?, 120000, 3, ?, ?, ?, 19)`,
      )
      .run("Laptop", at(1, 10, YEAR - 1), at(3, 1), "withdrawal", 30_000);
    db()
      .prepare(
        `INSERT INTO assets (name, asset_group, method, acquired_on, cost_cent, useful_life_years,
           disposed_on, disposal_kind, disposal_proceeds_cent, disposal_vat_rate)
         VALUES (?, 'other', 'linear', ?, 120000, 3, ?, ?, ?, 19)`,
      )
      .run("Drucker", at(1, 10, YEAR - 1), at(4, 1), "sale", 20_000);
    db()
      .prepare("INSERT INTO flat_rates (type, entry_date, quantity, list_price_cent, list_price_percent, amount_cent) VALUES (?, ?, 1, 4000000, 100, 40000)")
      .run("company_car_private_use", at(5, 31));

    const ret = await loadVatAnnualReturn(YEAR);

    expect(lineOf(ret, "177")).toMatchObject({ baseCent: 120_000, amountCent: 22_800 });
    expect(lineOf(ret, "178")).toMatchObject({ line: 23, baseCent: 30_000, amountCent: 5_700 });
    expect(lineOf(ret, "179")).toMatchObject({ line: 24, baseCent: 32_000, amountCent: 6_080 });
    // Together what the Voranmeldung puts into Kz 81.
    expect(ret.kind === "return" && ret.prepaymentsCent).toBe(22_800 + 5_700 + 6_080);
  });

  it("uses the lines of the 2026 form", async () => {
    seedInvoice(at(2, 1, 2026), 19, 100_000);
    const ret = await loadVatAnnualReturn(2026);
    expect(lineOf(ret, "177").line).toBe(24);
    expect(lineOf(ret, "816").line).toBe(124);
    expect(lineOf(ret, "820").line).toBe(126);
  });

  it("has no Vorauszahlungssoll without Voranmeldungen", async () => {
    db().exec("UPDATE settings SET vat_filing_period = 'none' WHERE id = 1");
    seedInvoice(at(2, 1), 19, 100_000);
    const ret = await loadVatAnnualReturn(YEAR);
    expect(ret).toMatchObject({ kind: "return", remainingCent: 19_000, prepaymentsCent: 0, balanceCent: 19_000 });
  });
});

describe("loadVatAnnualReturn for Kleinunternehmer", () => {
  it("is none for a whole year under § 19 without tax on purchases", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedInvoice(at(2, 1), 0, 100_000);
    expect(await loadVatAnnualReturn(YEAR)).toEqual({ kind: "none", year: YEAR });
  });

  it("declares only the tax on § 13b purchases, without deducting it (§ 18 Abs. 4a UStG)", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedExpense(at(4, 1), 50_000, 0, "intra_eu");
    // An invoice wrongly carrying 19 % stays out, as in the Voranmeldung of a Kleinunternehmer.
    seedInvoice(at(5, 1), 19, 100_000);
    const ret = await loadVatAnnualReturn(YEAR);
    expect(ret).toMatchObject({ kind: "return", kleinunternehmerOnly: true, remainingCent: 9_500, prepaymentsCent: 9_500, balanceCent: 0 });
    expect(lineOf(ret, "177").baseCent).toBe(0);
    expect(lineOf(ret, "467").amountCent).toBe(0);
  });

  it("declares the tax on an Erwerb at 7 % without deducting it", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedExpense(at(4, 1), 50_000, 0, "intra_eu", true, 7);
    const ret = await loadVatAnnualReturn(YEAR);

    expect(ret).toMatchObject({ kind: "return", kleinunternehmerOnly: true, remainingCent: 3_500 });
    expect(lineOf(ret, "793")).toMatchObject({ baseCent: 50_000, amountCent: 3_500 });
    expect(lineOf(ret, "761").amountCent).toBe(0);
  });

  it("leaves the Besteuerungsart (Kz 133) empty for a year wholly under § 19", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedExpense(at(4, 1), 50_000, 0, "intra_eu");
    const ret = await loadVatAnnualReturn(YEAR);
    if (ret.kind !== "return") throw new Error("expected a return");
    expect(ret.sections.flatMap((s) => s.lines).map((line) => line.kz)).not.toContain("133");
  });

  it.each([
    [2025, 48],
    [2026, 53],
  ])("declares the § 19 Umsätze of a Kleinunternehmer filing for %i in Kennzahl 236 on Zeile %i", async (year, line) => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedExpense(at(4, 1, year), 50_000, 0, "intra_eu");
    seedSmallBusinessInvoice(at(5, 1, year), 123_456);
    seedSmallBusinessInvoice(at(6, 1, year), 3_000, true);
    const ret = await loadVatAnnualReturn(year);
    if (ret.kind !== "return") throw new Error("expected a return");

    expect(lineOf(ret, "236")).toMatchObject({ line, baseCent: 120_400, amountCent: null });
    expect(ret.hints).toEqual([]);
  });

  it("names no Kennzahl 236 for a year whose form Zettel does not know", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedExpense(at(4, 1, 2024), 50_000, 0, "intra_eu");
    const ret = await loadVatAnnualReturn(2024);
    if (ret.kind !== "return") throw new Error("expected a return");

    expect(ret.hints.join(" ")).not.toContain("Kennzahl 236 (Zeile");
    expect(ret.hints.join(" ")).toContain("Deine Umsätze als Kleinunternehmer:in trägt Zettel nicht ein; in den Vordrucken 2025 und 2026 gehören sie in Kennzahl 236, für 2024 sagt es die Anleitung.");
  });

  it("names no line for the Wechseljahr of a year whose form Zettel does not know", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${toUnix(new Date(2027, 6, 1))}, 0)`);
    seedInvoice(at(8, 1, 2027), 19, 100_000);
    const ret = await loadVatAnnualReturn(2027);

    expect(ret.kind === "return" && ret.hints.join(" ")).toContain("Die Umsätze aus der Zeit als Kleinunternehmer:in trägt Zettel nicht ein; in den Vordrucken 2025 und 2026 gehören sie in Kennzahl 236, für 2027 sagt es die Anleitung.");
  });

  it("says nothing about § 19 Umsätze under Regelbesteuerung", async () => {
    seedInvoice(at(2, 1), 19, 100_000);
    const ret = await loadVatAnnualReturn(YEAR);
    if (ret.kind !== "return") throw new Error("expected a return");

    expect(ret.hints.filter((hint) => hint.includes("§ 19") || hint.includes("Kleinunternehmer"))).toEqual([]);
  });

  it("keeps the Besteuerungsart (Kz 133) in a year partly under § 19", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${toUnix(new Date(YEAR, 6, 1))}, 0)`);
    seedInvoice(at(8, 1), 19, 100_000);
    expect(lineOf(await loadVatAnnualReturn(YEAR), "133").text).toBe("vereinbarten Entgelten");
  });

  it("names the day of the switch to Regelbesteuerung and the missing Kennzahl 236", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${toUnix(new Date(YEAR, 6, 1))}, 0)`);
    seedInvoice(at(8, 1), 19, 100_000);
    const ret = await loadVatAnnualReturn(YEAR);
    expect(lineOf(ret, "136")).toMatchObject({ line: 16, text: "1.7.2025" });
  });

  it.each([
    [2025, 48],
    [2026, 53],
  ])("declares the Umsätze from the time as Kleinunternehmer in the Wechseljahr %i on Zeile %i", async (year, line) => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${toUnix(new Date(year, 6, 1))}, 0)`);
    seedSmallBusinessInvoice(at(3, 1, year), 50_050);
    seedInvoice(at(8, 1, year), 19, 100_000);
    const ret = await loadVatAnnualReturn(year);

    expect(lineOf(ret, "236")).toMatchObject({ line, baseCent: 50_000 });
    expect(lineOf(ret, "177").baseCent).toBe(100_000);
    expect(ret.kind === "return" && ret.hints).toEqual([]);
  });

  it("leaves Kennzahl 236 empty under Regelbesteuerung", async () => {
    seedInvoice(at(2, 1), 19, 100_000);
    expect(lineOf(await loadVatAnnualReturn(YEAR), "236").baseCent).toBe(0);
  });
});

describe("filing the Umsatzsteuererklärung", () => {
  it("records the filled Kennzahlen with 816 as the result and notices later changes", async () => {
    seedInvoice(at(2, 1), 19, 100_000);
    seedExpense(at(4, 1), 50_000, 0, "intra_eu");
    const ret = await loadVatAnnualReturn(YEAR);
    if (ret.kind !== "return") throw new Error("expected a return");
    const values = vatAnnualFiledValues(ret);

    expect(values.resultCent).toBe(19_000);
    expect(values.kennzahlen).toEqual({ "177": 100_000, "846": 50_000, "847": 9_500, "467": 9_500, "816": 19_000 });
    expect(values.kennzahlen).not.toHaveProperty("133");

    await recordAnnualFiling({
      ...values,
      kind: "vat_return",
      year: YEAR,
      filedAt: at(7, 20, YEAR + 1),
      channel: "elster_form",
      transferTicket: null,
      protocolPath: null,
      note: null,
    });
    expect(await loadChangedVatReturnYears()).toEqual([]);

    seedInvoice(at(11, 1), 19, 10_000);
    expect(await loadChangedVatReturnYears()).toEqual([YEAR]);
  });

  it("writes the lines as CSV in the order of the form", async () => {
    seedInvoice(at(2, 1), 19, 100_000);
    const ret = await loadVatAnnualReturn(YEAR);
    if (ret.kind !== "return") throw new Error("expected a return");
    const rows = vatAnnualToCsv(ret).replace("\uFEFF", "").split("\r\n");
    expect(rows[0]).toBe("Zeile;Kennzahl;Bezeichnung;Bemessungsgrundlage (EUR);Steuer oder Betrag (EUR)");
    expect(rows).toContain("22;177;Lieferungen und sonstige Leistungen zu 19 %;1000,00;190,00");
  });
});
