import { beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { buildUstvaReport, loadUstvaPeriod, summarizeUstva, type UstvaReport, type UstvaRow } from "./ustva";

const YEAR = 2026;
const QUARTER = 4;

function db(): SqliteDatabase {
  return sqlite.current!;
}

function inQuarter(day: number): number {
  return Math.floor(new Date(YEAR, 10, day, 12).getTime() / 1000);
}

type SeedInvoice = {
  number: string;
  day: number;
  items: { rate: number; net: number }[];
  vat: number;
  creditNote?: boolean;
  kleinunternehmer?: boolean;
  currency?: string;
  eurTotalCent?: number;
};

function seedInvoice(invoice: SeedInvoice): void {
  const sign = invoice.creditNote ? -1 : 1;
  const subtotal = invoice.items.reduce((sum, item) => sum + item.net, 0) * sign;
  const vat = invoice.vat * sign;
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal,
                             vat_amount, total, reverse_charge_type, is_reverse_charge, is_credit_note,
                             is_kleinunternehmer, currency, eur_total_cent)
       VALUES (?, 1, '{"name":"Acme GmbH"}', ?, ?, 'sent', ?, ?, ?, 'none', 0, ?, ?, ?, ?)`,
    )
    .run(
      invoice.number,
      inQuarter(invoice.day),
      inQuarter(invoice.day),
      subtotal,
      vat,
      subtotal + vat,
      invoice.creditNote ? 1 : 0,
      invoice.kleinunternehmer ? 1 : 0,
      invoice.currency ?? "EUR",
      invoice.eurTotalCent ?? null,
    );
  invoice.items.forEach((item, position) => {
    db()
      .prepare(
        "INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, ?, 'Leistung', ?, ?)",
      )
      .run(Number(lastInsertRowid), position, item.rate, item.net);
  });
}

function seedExpense(number: string, net: number, vat: number, reverseCharge = false, day = 10): void {
  const reverseChargeType = reverseCharge ? "intra_eu" : "none";
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, status, subtotal, vat_amount, total, currency,
                             is_reverse_charge, reverse_charge_type)
       VALUES (?, 1, ?, 'open', ?, ?, ?, 'EUR', ?, ?)`,
    )
    .run(number, inQuarter(day), net, vat, net + vat, reverseCharge ? 1 : 0, reverseChargeType);
  db()
    .prepare(
      "INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Posten', 19, ?)",
    )
    .run(Number(lastInsertRowid), net);
}

/** A reverse-charge expense whose positions owe the given rates, in one expense. */
function seedReverseChargeExpense(
  number: string,
  items: { net: number; rate: number }[],
  options: { goods?: boolean; type?: "intra_eu" | "third_country"; day?: number } = {},
): void {
  const net = items.reduce((sum, item) => sum + item.net, 0);
  seedExpense(number, net, 0, true, options.day);
  const id = Number((db().prepare("SELECT id FROM expenses WHERE internal_number = ?").all(number)[0] as { id: number }).id);
  db().prepare("DELETE FROM expense_items WHERE expense_id = ?").run(id);
  items.forEach((item, position) =>
    db()
      .prepare(
        "INSERT INTO expense_items (expense_id, position, description, vat_rate, line_total, reverse_charge_rate) VALUES (?, ?, 'Posten', 0, ?, ?)",
      )
      .run(id, position, item.net, item.rate),
  );
  db()
    .prepare("UPDATE expenses SET supply_kind = ?, reverse_charge_type = ? WHERE id = ?")
    .run(options.goods ? "goods" : "services", options.type ?? "intra_eu", id);
}

/** Goods from an EU supplier without Umsatzsteuer: an innergemeinschaftlicher Erwerb. */
function seedEuAcquisition(number: string, net: number, day = 10): void {
  seedExpense(number, net, 0, true, day);
  db().prepare("UPDATE expenses SET supply_kind = 'goods' WHERE internal_number = ?").run(number);
}

beforeEach(() => {
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual' WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

describe("summarizeUstva on a migrated database", () => {
  function seedQuarter(): void {
    // 19 %: 10.000,50 EUR, less a credit note of 1.000 EUR, plus a USD invoice worth 920 EUR net.
    seedInvoice({ number: "RE-19", day: 3, items: [{ rate: 19, net: 1_000_050 }], vat: 190_010 });
    seedInvoice({ number: "GS-19", day: 5, items: [{ rate: 19, net: 100_000 }], vat: 19_000, creditNote: true });
    seedInvoice({
      number: "RE-USD",
      day: 7,
      items: [{ rate: 19, net: 100_000 }],
      vat: 19_000,
      currency: "USD",
      eurTotalCent: 109_480,
    });
    // 7 %: 2.000,99 EUR.
    seedInvoice({ number: "RE-7", day: 9, items: [{ rate: 7, net: 200_099 }], vat: 14_007 });
    seedExpense("EX-1", 21_000, 4_000);
    // A § 13b expense of 500 EUR: 95 EUR tax in Kennzahl 47, deducted again in Kennzahl 67.
    seedExpense("EX-RC", 50_000, 0, true);
  }

  it("derives Umsatzsteuer, Vorsteuer and Zahllast from the truncated bases", async () => {
    seedQuarter();
    const report = await buildUstvaReport({ year: YEAR, kind: "quarter", index: QUARTER }, "accrual");

    // 19 %: 1.000.050 - 100.000 + 92.000 = 992.050, truncated to 992.000; 7 %: 200.099 truncated to 200.000.
    expect(summarizeUstva(report, false)).toEqual({
      kind: "computed",
      outputVatCent: 188_480 + 14_000 + 9_500,
      inputVatCent: 4_000 + 9_500,
      payableCent: 188_480 + 14_000 - 4_000,
    });
    expect(report.rows.find((row) => row.kz === "46")!.amount).toBe(50_000);
  });

  it("splits the quarter into its months, which add up to it", async () => {
    // inQuarter counts days from 1 November: -10 is 21 October, 35 is 5 December.
    seedInvoice({ number: "RE-OKT", day: -10, items: [{ rate: 19, net: 100_000 }], vat: 19_000 });
    seedInvoice({ number: "RE-NOV", day: 15, items: [{ rate: 19, net: 200_000 }], vat: 38_000 });
    seedInvoice({ number: "RE-DEZ", day: 35, items: [{ rate: 7, net: 300_000 }], vat: 21_000 });
    const amount = (report: UstvaReport, kz: string) => report.rows.find((row) => row.kz === kz)!.amount;

    const months = await Promise.all(
      [10, 11, 12].map((index) => buildUstvaReport({ year: YEAR, kind: "month", index }, "accrual")),
    );
    const quarter = await buildUstvaReport({ year: YEAR, kind: "quarter", index: QUARTER }, "accrual");

    expect(months.map((month) => amount(month, "81"))).toEqual([100_000, 200_000, 0]);
    expect(months.map((month) => amount(month, "86"))).toEqual([0, 0, 300_000]);
    expect(amount(quarter, "81")).toBe(300_000);
    expect(amount(quarter, "86")).toBe(300_000);
  });

  it("reports a refund as a negative payable amount", async () => {
    seedExpense("EX-BIG", 100_000, 19_000);
    const report = await buildUstvaReport({ year: YEAR, kind: "quarter", index: QUARTER }, "accrual");

    expect(summarizeUstva(report, false)).toMatchObject({ kind: "computed", payableCent: -19_000 });
  });

  it("has no Zahllast and no Vorsteuer for a Kleinunternehmer, although input VAT was recorded", async () => {
    seedInvoice({ number: "RE-KU", day: 3, items: [{ rate: 0, net: 500_000 }], vat: 0, kleinunternehmer: true });
    seedExpense("EX-1", 21_000, 4_000);
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const { report, summary } = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER });

    expect(report.rows.find((row) => row.kz === "66")!.amount).toBe(0);
    expect(summary).toEqual({ kind: "kleinunternehmer" });
  });

  it("owes the tax on § 13b purchases as a Kleinunternehmer, without deducting it", async () => {
    seedInvoice({ number: "RE-KU", day: 3, items: [{ rate: 0, net: 500_000 }], vat: 0, kleinunternehmer: true });
    seedExpense("EX-RC", 50_000, 0, true);
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const { report, summary } = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER });
    const amounts = Object.fromEntries(report.rows.map((row) => [row.kz, row.amount]));

    expect([amounts["46"], amounts["47"], amounts["67"]]).toEqual([50_000, 9_500, 0]);
    expect(summary).toEqual({ kind: "kleinunternehmerOwing", payableCent: 9_500 });
  });

  it("deducts the § 13b tax only from purchases after the Kleinunternehmer status ends", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${inQuarter(15) - 12 * 3600}, 0)`);
    seedExpense("EX-RC-BEFORE", 10_000, 0, true, 10);
    seedExpense("EX-RC-AFTER", 20_000, 0, true, 20);
    const { report, summary } = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER });

    expect(report.rows.find((row) => row.kz === "47")!.amount).toBe(1_900 + 3_800);
    expect(report.rows.find((row) => row.kz === "67")!.amount).toBe(3_800);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 5_700, inputVatCent: 3_800, payableCent: 1_900 });
  });

  it("declares an innergemeinschaftlicher Erwerb in 89 and deducts its tax in 61, apart from § 13b", async () => {
    seedEuAcquisition("EX-IGE", 100_050);
    seedExpense("EX-RC", 50_000, 0, true);
    const { report, summary } = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER });
    const amounts = Object.fromEntries(report.rows.map((row) => [row.kz, row.amount]));

    // 1.000,50 EUR truncate to 1.000 EUR; ELSTER takes 19 % of that, which 61 deducts again.
    expect([amounts["89"], amounts["61"]]).toEqual([100_000, 19_000]);
    expect([amounts["46"], amounts["47"], amounts["67"]]).toEqual([50_000, 9_500, 9_500]);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 28_500, inputVatCent: 28_500, payableCent: 0 });
  });

  it("owes the tax on an innergemeinschaftlicher Erwerb as a Kleinunternehmer, without deducting it", async () => {
    seedEuAcquisition("EX-IGE", 50_000);
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const { report, summary } = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER });
    const amounts = Object.fromEntries(report.rows.map((row) => [row.kz, row.amount]));

    expect([amounts["89"], amounts["61"], amounts["46"]]).toEqual([50_000, 0, 0]);
    expect(summary).toEqual({ kind: "kleinunternehmerOwing", payableCent: 9_500 });
  });

  it("deducts the tax on an innergemeinschaftlicher Erwerb only after the Kleinunternehmer status ends", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${inQuarter(15) - 12 * 3600}, 0)`);
    seedEuAcquisition("EX-IGE-BEFORE", 10_000, 10);
    seedEuAcquisition("EX-IGE-AFTER", 20_000, 20);
    const { report, summary } = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER });
    const amounts = Object.fromEntries(report.rows.map((row) => [row.kz, row.amount]));

    expect([amounts["89"], amounts["61"]]).toEqual([30_000, 3_800]);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 5_700, inputVatCent: 3_800, payableCent: 1_900 });
  });

  it.each([
    ["ends", 1, 0],
    ["begins", 0, 1],
  ])("marks a quarter in which the Kleinunternehmer status %s as partly under § 19, not the quarter before", async (_, before, after) => {
    db().exec(`UPDATE kleinunternehmer_periods SET is_kleinunternehmer = ${before}`);
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${inQuarter(15) - 12 * 3600}, ${after})`);

    expect((await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER })).partlyKleinunternehmer).toBe(true);
    expect((await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER - 1 })).partlyKleinunternehmer).toBe(false);
  });

  it("does not mark a quarter whose first day starts the new status", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const firstDay = Math.floor(new Date(YEAR, (QUARTER - 1) * 3, 1).getTime() / 1000);
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${firstDay}, 0)`);

    expect((await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER })).partlyKleinunternehmer).toBe(false);
    expect((await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER - 1 })).partlyKleinunternehmer).toBe(false);
  });

  it("computes a quarter in which the Kleinunternehmer status ends, with input VAT only from after the switch", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    db().exec(`INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${inQuarter(15) - 12 * 3600}, 0)`);
    seedInvoice({ number: "RE-KU", day: 3, items: [{ rate: 0, net: 500_000 }], vat: 0, kleinunternehmer: true });
    seedInvoice({ number: "RE-19", day: 20, items: [{ rate: 19, net: 100_000 }], vat: 19_000 });
    seedExpense("EX-BEFORE", 21_000, 4_000, false, 10);
    seedExpense("EX-AFTER", 10_000, 1_900, false, 15);
    const { report, summary } = await loadUstvaPeriod({ year: YEAR, kind: "quarter", index: QUARTER });

    expect(report.rows.find((row) => row.kz === "66")!.amount).toBe(1_900);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 19_000, inputVatCent: 1_900, payableCent: 17_100 });
  });
});

describe("reverse-charge purchases at 19 % and 7 % on a migrated database", () => {
  const quarter = { year: YEAR, kind: "quarter", index: QUARTER } as const;
  const amountsOf = (report: UstvaReport) => Object.fromEntries(report.rows.map((row) => [row.kz, row.amount]));

  it("taxes a § 13b expense at the rate of each position, with 46 showing the net of both", async () => {
    seedReverseChargeExpense("EX-RC", [
      { net: 100_000, rate: 19 },
      { net: 50_000, rate: 7 },
    ]);
    const { report, summary } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect([amounts["46"], amounts["47"], amounts["67"]]).toEqual([150_000, 19_000 + 3_500, 22_500]);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 22_500, inputVatCent: 22_500, payableCent: 0 });
  });

  it("taxes a § 13b expense with positions at 7 % only at 7 %", async () => {
    seedReverseChargeExpense("EX-RC7", [{ net: 20_000, rate: 7 }], { type: "third_country" });
    const { report } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect([amounts["84"], amounts["85"], amounts["67"], amounts["46"], amounts["47"]]).toEqual([20_000, 1_400, 1_400, 0, 0]);
  });

  it("keeps the figures of an expense without a chosen rate, as before: 19 %", async () => {
    seedExpense("EX-RC-OLD", 50_000, 0, true);
    const { report } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect([amounts["46"], amounts["47"], amounts["67"]]).toEqual([50_000, 9_500, 9_500]);
  });

  it("rounds the tax per rate group, not over the whole expense", async () => {
    // 19 % of 10,05 EUR = 1,9095 -> 1,91; 7 % of 10,05 EUR = 0,7035 -> 0,70; 19 % + 7 % of the sum would be 2,61.
    seedReverseChargeExpense("EX-RC", [
      { net: 1_005, rate: 19 },
      { net: 1_005, rate: 7 },
    ]);
    const { report } = await loadUstvaPeriod(quarter);

    expect(amountsOf(report)["47"]).toBe(191 + 70);
  });

  it("ignores a stored reverse-charge rate on an expense with invoiced VAT", async () => {
    seedExpense("EX-INVOICED", 100_000, 19_000);
    db().exec("UPDATE expense_items SET reverse_charge_rate = 7");
    const { report, summary } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect(["46", "47", "84", "85", "89", "93", "61", "67"].map((kz) => amounts[kz])).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(amounts["66"]).toBe(19_000);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 0, inputVatCent: 19_000, payableCent: -19_000 });
  });

  it("takes a negative § 13b position at 7 % back at its own rate", async () => {
    seedReverseChargeExpense("EX-RC", [{ net: 100_000, rate: 7 }]);
    seedReverseChargeExpense("EX-RC-CREDIT", [{ net: -40_000, rate: 7 }], { day: 12 });
    const { report } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect([amounts["46"], amounts["47"], amounts["67"]]).toEqual([60_000, 4_200, 4_200]);
  });

  it("declares an Erwerb at 7 % in 93, deducts its tax in 61 and owes it in the summary", async () => {
    seedReverseChargeExpense("EX-IGE7", [{ net: 100_050, rate: 7 }], { goods: true });
    const { report, summary } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    // 1.000,50 EUR truncate to 1.000 EUR; ELSTER takes 7 % of that.
    expect([amounts["89"], amounts["93"], amounts["61"]]).toEqual([0, 100_000, 7_000]);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 7_000, inputVatCent: 7_000, payableCent: 0 });
  });

  it("splits an Erwerb with positions at both rates over 89 and 93, each base truncated on its own", async () => {
    seedReverseChargeExpense("EX-IGE", [
      { net: 100_050, rate: 19 },
      { net: 200_090, rate: 7 },
    ], { goods: true });
    const { report, summary } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect([amounts["89"], amounts["93"], amounts["61"]]).toEqual([100_000, 200_000, 19_000 + 14_000]);
    expect(summary).toEqual({ kind: "computed", outputVatCent: 33_000, inputVatCent: 33_000, payableCent: 0 });
  });

  it("owes the tax on an Erwerb at 7 % as a Kleinunternehmer without deducting it", async () => {
    seedReverseChargeExpense("EX-IGE7", [{ net: 50_000, rate: 7 }], { goods: true });
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const { report, summary } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect([amounts["93"], amounts["61"]]).toEqual([50_000, 0]);
    expect(summary).toEqual({ kind: "kleinunternehmerOwing", payableCent: 3_500 });
  });

  it("owes the tax on a § 13b purchase at 7 % as a Kleinunternehmer without deducting it", async () => {
    seedReverseChargeExpense("EX-RC7", [{ net: 50_000, rate: 7 }]);
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    const { report, summary } = await loadUstvaPeriod(quarter);
    const amounts = amountsOf(report);

    expect([amounts["46"], amounts["47"], amounts["67"]]).toEqual([50_000, 3_500, 0]);
    expect(summary).toEqual({ kind: "kleinunternehmerOwing", payableCent: 3_500 });
  });
});

describe("summarizeUstva", () => {
  const TAX_KZ = ["47", "85", "61", "66", "67"];
  function row(kz: string, amount: number): UstvaRow {
    return { kz, label: kz, amount, wholeEuros: !TAX_KZ.includes(kz), computedFrom: "" };
  }
  const noReverseCharge = [row("47", 0), row("85", 0), row("67", 0), row("89", 0), row("93", 0), row("61", 0)];
  function report(rows: UstvaRow[]): UstvaReport {
    return { period: { year: YEAR, kind: "quarter", index: QUARTER }, dateFrom: 0, dateTo: 0, vatAccounting: "accrual", rows };
  }

  it("applies 19 % and 7 % to the whole-euro bases and subtracts the input VAT", () => {
    const summary = summarizeUstva(
      report([row("81", 452_000), row("86", 100_000), row("66", 14_155), ...noReverseCharge]),
      false,
    );
    expect(summary).toEqual({ kind: "computed", outputVatCent: 85_880 + 7_000, inputVatCent: 14_155, payableCent: 92_880 - 14_155 });
  });

  it("ignores the § 13b and tax-free bases, counting the § 13b tax and its Vorsteuer instead", () => {
    const summary = summarizeUstva(
      report([
        row("81", 10_000), row("86", 0), row("46", 999_900), row("41", 555_500), row("66", 0),
        row("47", 190), row("85", 95), row("67", 285), row("89", 0), row("93", 0), row("61", 0),
      ]),
      false,
    );
    expect(summary).toEqual({ kind: "computed", outputVatCent: 1_900 + 285, inputVatCent: 285, payableCent: 1_900 });
  });

  it("adds 19 % of the whole-euro Erwerb in 89 to the Umsatzsteuer and its Vorsteuer from 61", () => {
    const summary = summarizeUstva(
      report([row("81", 0), row("86", 0), row("66", 0), row("47", 0), row("85", 0), row("67", 0), row("89", 12_300), row("93", 0), row("61", 2_337)]),
      false,
    );
    expect(summary).toEqual({ kind: "computed", outputVatCent: 2_337, inputVatCent: 2_337, payableCent: 0 });
  });

  it("adds 7 % of the whole-euro Erwerb in 93 to the Umsatzsteuer and its Vorsteuer from 61", () => {
    const summary = summarizeUstva(
      report([row("81", 0), row("86", 0), row("66", 0), row("47", 0), row("85", 0), row("67", 0), row("89", 10_000), row("93", 20_000), row("61", 1_900 + 1_400)]),
      false,
    );
    expect(summary).toEqual({ kind: "computed", outputVatCent: 3_300, inputVatCent: 3_300, payableCent: 0 });
  });

  it("refuses to compute when a Kennzahl is missing instead of counting it as zero", () => {
    expect(() => summarizeUstva(report([row("81", 10_000), row("86", 0), ...noReverseCharge]), false)).toThrow("66");
  });

  it("has no Zahllast for a Kleinunternehmer without § 13b purchases or a Vorsteuer correction, whatever his turnover", () => {
    expect(summarizeUstva(report([row("81", 10_000), row("86", 5_000), row("66", 0), ...noReverseCharge]), true)).toEqual({
      kind: "kleinunternehmer",
    });
  });

  it("leaves a Kleinunternehmer the Vorsteuer a Skonto takes back from an earlier expense as Zahllast", () => {
    expect(summarizeUstva(report([row("66", -380), ...noReverseCharge]), true)).toEqual({
      kind: "kleinunternehmerOwing",
      payableCent: 380,
    });
  });

  it("adds a Kleinunternehmer's Vorsteuer correction to his § 13b tax", () => {
    expect(summarizeUstva(report([row("47", 190), row("85", 0), row("89", 0), row("93", 0), row("66", -380)]), true)).toEqual({
      kind: "kleinunternehmerOwing",
      payableCent: 570,
    });
  });

  it("leaves a Kleinunternehmer the § 13b tax of both Kennzahlen as Zahllast", () => {
    expect(summarizeUstva(report([row("47", 190), row("85", 95), row("67", 0), row("89", 0), row("93", 0), row("66", 0)]), true)).toEqual({
      kind: "kleinunternehmerOwing",
      payableCent: 285,
    });
  });

  it("leaves a Kleinunternehmer the tax on an Erwerb at 7 % as Zahllast", () => {
    expect(summarizeUstva(report([row("47", 0), row("85", 0), row("89", 0), row("93", 10_000), row("66", 0)]), true)).toEqual({
      kind: "kleinunternehmerOwing",
      payableCent: 700,
    });
  });

  it("leaves a Kleinunternehmer the tax on an innergemeinschaftlicher Erwerb as Zahllast", () => {
    expect(summarizeUstva(report([row("47", 0), row("85", 0), row("89", 10_000), row("93", 0), row("66", 0)]), true)).toEqual({
      kind: "kleinunternehmerOwing",
      payableCent: 1_900,
    });
  });
});
