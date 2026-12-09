import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migratedDatabase, type SqliteDatabase, type SqliteState } from "$lib/db/sqlite-test-db";

const sqlite = vi.hoisted((): SqliteState => ({ current: null, beforeExecute: null }));
vi.mock("$lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("$lib/db/client")>()),
  ...(await import("$lib/db/sqlite-test-db")).sqliteClient(sqlite),
}));

import { createTransaction } from "$lib/db/transactions";
import { buildEuerReport } from "$lib/reports/euer-load";
import type { TransactionInput } from "$lib/transactions/rules";
import { computeTaxRücklage, projectAnnualProfitCent } from "./tax";

const PAST_YEAR = 2023;
const RUNNING_YEAR = 2026;
/** Noon on 30 June: 181 days of the running year have passed. */
const MID_YEAR = new Date(RUNNING_YEAR, 5, 30, 12);

function at(year: number, month: number, day: number): number {
  return Math.floor(new Date(year, month - 1, day, 12).getTime() / 1000);
}

function db(): SqliteDatabase {
  return sqlite.current!;
}

type SeedInvoice = { issuedAt: number; paidAt: number; net: number; vat: number };

function seedPaidInvoice({ issuedAt, paidAt, net, vat }: SeedInvoice): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO invoices (number, customer_id, customer_snapshot, issue_date, due_date, status, subtotal, vat_amount, total)
       VALUES ('RE-' || (SELECT COUNT(*) + 1 FROM invoices), 1, '{"name":"Acme GmbH"}', ?, ?, 'paid', ?, ?, ?)`,
    )
    .run(issuedAt, issuedAt, net, vat, net + vat);
  const id = Number(lastInsertRowid);
  db()
    .prepare("INSERT INTO invoice_items (invoice_id, position, description, vat_rate, line_total) VALUES (?, 0, 'Leistung', ?, ?)")
    .run(id, vat === 0 ? 0 : Math.round((vat / net) * 100), net);
  db().prepare("INSERT INTO invoice_payments (invoice_id, paid_at, amount_cent) VALUES (?, ?, ?)").run(id, paidAt, net + vat);
}

type SeedExpense = { issuedAt: number; net: number; vat: number; reverseCharge?: boolean };

function seedPaidExpense({ issuedAt, net, vat, reverseCharge = false }: SeedExpense): void {
  const { lastInsertRowid } = db()
    .prepare(
      `INSERT INTO expenses (internal_number, vendor_id, issue_date, paid_date, status, subtotal, vat_amount, total,
                             currency, is_reverse_charge, reverse_charge_type)
       VALUES ('EX-' || (SELECT COUNT(*) + 1 FROM expenses), 1, ?, ?, 'paid', ?, ?, ?, 'EUR', ?, ?)`,
    )
    .run(issuedAt, issuedAt, net, vat, net + vat, reverseCharge ? 1 : 0, reverseCharge ? "intra_eu" : "none");
  const id = Number(lastInsertRowid);
  db()
    .prepare(
      `INSERT INTO expense_items (expense_id, position, description, category_id, vat_rate, line_total)
       VALUES (?, 0, 'Posten', (SELECT id FROM expense_categories WHERE name = 'Software / SaaS'), 19, ?)`,
    )
    .run(id, net);
  db().prepare("INSERT INTO expense_payments (expense_id, paid_at, amount_cent) VALUES (?, ?, ?)").run(id, issuedAt, net + vat);
}

function seedLinearAsset(acquiredOn: number, costCent: number, years: number): void {
  db()
    .prepare(
      `INSERT INTO assets (name, asset_group, method, acquired_on, cost_cent, useful_life_years)
       VALUES ('Maschine', 'other', 'linear', ?, ?, ?)`,
    )
    .run(acquiredOn, costCent, years);
}

const vorgang = (overrides: Partial<TransactionInput>): TransactionInput => ({
  kind: "income",
  paidAt: at(PAST_YEAR, 5, 4),
  amountCent: 11_900,
  vatRate: 19,
  categoryId: null,
  taxType: null,
  periodYear: null,
  periodQuarter: null,
  booksInPriorYear: false,
  paymentMethod: "bank",
  counterparty: null,
  description: "Vorgang",
  notes: null,
  pdfPath: null,
  ...overrides,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(MID_YEAR);
  sqlite.current = migratedDatabase();
  db().exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db().exec("INSERT INTO vendors (id, vendor_number, name) VALUES (1, 'L-0001', 'Lieferant')");
  db().exec("UPDATE settings SET vat_accounting = 'accrual', vat_filing_period = 'quarter', pauschal_tax_percent = 30 WHERE id = 1");
  db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 0");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("computeTaxRücklage for a past year", () => {
  it("takes the profit from the Anlage EÜR to the cent, by payment date and with the year's AfA", async () => {
    seedPaidInvoice({ issuedAt: at(PAST_YEAR, 2, 5), paidAt: at(PAST_YEAR, 2, 20), net: 10_000, vat: 1_900 });
    seedPaidInvoice({ issuedAt: at(PAST_YEAR, 12, 10), paidAt: at(PAST_YEAR + 1, 1, 15), net: 20_000, vat: 3_800 });
    seedPaidExpense({ issuedAt: at(PAST_YEAR, 3, 10), net: 2_000, vat: 380 });
    seedLinearAsset(at(PAST_YEAR, 3, 15), 120_000, 3);
    // Paid in the ten days of January and booked into the past year (§ 11 Abs. 2 EStG).
    await createTransaction(
      vorgang({ kind: "tax_payment", taxType: "vat", periodYear: PAST_YEAR, periodQuarter: 4, amountCent: 1_000, vatRate: 0, paidAt: at(PAST_YEAR + 1, 1, 8), booksInPriorYear: true }),
    );

    const [r, euer] = [await computeTaxRücklage(PAST_YEAR), await buildEuerReport(PAST_YEAR)];

    // March to December: 10 of 36 months; the invoice paid in January counts next year, the VAT payment this year.
    expect(r.profitYtdCent).toBe(10_000 + 1_900 - 2_000 - 380 - 33_333 - 1_000);
    expect(r.profitYtdCent).toBe(euer.surplusCent);
    expect(r.projectedAnnualProfitCent).toBe(r.profitYtdCent);
  });

  it("takes the Umsatzsteuer from the Voranmeldungen, by invoice date or by payment as set", async () => {
    seedPaidInvoice({ issuedAt: at(PAST_YEAR, 12, 10), paidAt: at(PAST_YEAR + 1, 1, 15), net: 20_000, vat: 3_800 });

    expect((await computeTaxRücklage(PAST_YEAR)).ustOwedYtdCent).toBe(3_800);
    db().exec("UPDATE settings SET vat_accounting = 'cash' WHERE id = 1");
    expect((await computeTaxRücklage(PAST_YEAR)).ustOwedYtdCent).toBe(0);
  });

  it("owes the § 13b tax of a Kleinunternehmer and deducts the purchase net", async () => {
    db().exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedPaidExpense({ issuedAt: at(PAST_YEAR, 3, 15), net: 50_000, vat: 0, reverseCharge: true });

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.profitYtdCent, r.ustSchuldYtdCent, r.flags.isKleinunternehmer]).toEqual([-50_000, 9_500, true]);
  });

  it("subtracts the VAT paid for the year, also after it ended, and counts ESt and GewSt payments as prepayments", async () => {
    seedPaidInvoice({ issuedAt: at(PAST_YEAR, 2, 5), paidAt: at(PAST_YEAR, 2, 20), net: 100_000, vat: 19_000 });
    const payment = (taxType: TransactionInput["taxType"], amountCent: number, paidAt: number, periodYear = PAST_YEAR) =>
      createTransaction(vorgang({ kind: "tax_payment", taxType, periodYear, amountCent, vatRate: 0, paidAt }));
    await payment("vat", 12_000, at(PAST_YEAR + 1, 1, 8));
    await payment("income_tax", 30_000, at(PAST_YEAR, 6, 10));
    await payment("trade_tax", 5_000, at(PAST_YEAR + 1, 9, 15));
    await payment("vat", 99_000, at(PAST_YEAR, 6, 10), PAST_YEAR - 1);

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.ustOwedYtdCent, r.ustPaidCent, r.ustSchuldYtdCent, r.prepaymentsCent]).toEqual([19_000, 12_000, 7_000, 35_000]);
  });

  it("bases the Pauschal reserve on the Betriebseinnahmen, without VAT refunds", async () => {
    seedPaidInvoice({ issuedAt: at(PAST_YEAR, 2, 5), paidAt: at(PAST_YEAR, 2, 20), net: 10_000, vat: 1_900 });
    await createTransaction(vorgang({ kind: "tax_refund", taxType: "vat", periodYear: PAST_YEAR - 1, amountCent: 500, vatRate: 0 }));

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.receiptsYtdCent, r.pauschalReserveCent]).toEqual([11_900, 3_570]);
  });
});

describe("computeTaxRücklage for the running year", () => {
  it("projects only what was earned and carries the Umsatzsteuer in the surplus over as it is", async () => {
    seedPaidInvoice({ issuedAt: at(RUNNING_YEAR, 2, 5), paidAt: at(RUNNING_YEAR, 2, 20), net: 10_000, vat: 1_900 });

    const r = await computeTaxRücklage(RUNNING_YEAR);

    expect([r.daysElapsed, r.daysInYear]).toEqual([181, 365]);
    expect(r.profitYtdCent).toBe(11_900);
    // 10.000 earned in 181 days, projected to 365, plus the 1.900 still owed to the Finanzamt.
    expect(r.projectedAnnualProfitCent).toBe(20_165 + 1_900);
    expect(r.ustSchuldYtdCent).toBe(1_900);
  });

  it("counts monthly AfA only up to today and leaves out what is dated later", async () => {
    seedLinearAsset(at(RUNNING_YEAR, 1, 1), 1_200_000, 6);
    seedPaidInvoice({ issuedAt: at(RUNNING_YEAR, 7, 1), paidAt: at(RUNNING_YEAR, 7, 2), net: 10_000, vat: 1_900 });

    // January to June: 6 of 72 months of 12.000 €.
    expect((await computeTaxRücklage(RUNNING_YEAR)).profitYtdCent).toBe(-100_000);
  });
});

describe("otherIncomeAnnualCent in the Steuerrücklage", () => {
  /** Profit of 5.850 € in the running year without VAT, so the EÜR surplus is exactly that. */
  async function incomeTaxWithOtherIncome(otherIncomeCent: number, status: "single" | "married") {
    db()
      .prepare(
        "UPDATE settings SET other_income_annual_cent = ?, tax_filing_status = ?, church_tax_rate = 0.09 WHERE id = 1",
      )
      .run(otherIncomeCent, status);
    seedPaidInvoice({ issuedAt: at(RUNNING_YEAR, 2, 5), paidAt: at(RUNNING_YEAR, 2, 20), net: 585_000, vat: 0 });
    const r = await computeTaxRücklage(RUNNING_YEAR);
    expect(r.profitYtdCent).toBe(585_000);
    return r.ytd.income;
  }

  it("treats the other annual income as zvE, not gross salary", async () => {
    // § 32a EStG 2026, Grundtarif, Zone 3 (17.800 bis 69.878 €): ESt = (173,10 × z + 2.397) × z + 1.034,87,
    // z = (zvE − 17.799) / 10.000, abgerundet auf volle Euro.
    //   zvE 43.850 (38.000 + 5.850): z = 2,6051 -> 1.174,75 + 6.244,42 + 1.034,87 = 8.454,04 -> 8.454 €
    //   zvE 38.000:                  z = 2,0201 ->   706,39 + 4.842,18 + 1.034,87 = 6.583,44 -> 6.583 €
    // ESt-Aufschlag 8.454 − 6.583 = 1.871 €. KiSt 9 % je Betrag abgerundet: 760 − 592 = 168 €.
    // Soli: beide ESt unter der Freigrenze (20.350 €), also 0. Summe 2.039 €.
    expect(await incomeTaxWithOtherIncome(3_800_000, "single")).toMatchObject({
      est: 187_100,
      soli: 0,
      kist: 16_800,
      total: 203_900,
    });
  });

  it("treats the other annual income as joint zvE when filing jointly", async () => {
    // Splittingtarif: ESt = 2 × ESt_Grundtarif(zvE / 2), Zone 3 wie oben, je Hälfte auf volle Euro abgerundet.
    //   zvE 43.850 -> 21.925: z = 0,4126 -> 71,42 + 2.468,42 × 0,4126 = 1.018,47; + 1.034,87 = 2.053,34 -> 2.053 € -> 4.106 €
    //   zvE 38.000 -> 19.000: z = 0,1201 -> 20,79 + 2.417,79 × 0,1201 = 290,38; + 1.034,87 = 1.325,25 -> 1.325 € -> 2.650 €
    // ESt-Aufschlag 4.106 − 2.650 = 1.456 €. KiSt 9 % je Betrag abgerundet: 369 − 238 = 131 €.
    // Soli: beide ESt unter der doppelten Freigrenze (40.700 €), also 0. Summe 1.587 €.
    expect(await incomeTaxWithOtherIncome(3_800_000, "married")).toMatchObject({
      est: 145_600,
      soli: 0,
      kist: 13_100,
      total: 158_700,
    });
  });
});

describe("projectAnnualProfitCent", () => {
  it("leaves a full year as it is", () => {
    expect(projectAnnualProfitCent(50_000, 3_000, 365, 365)).toBe(50_000);
  });

  it("projects a loss downwards", () => {
    expect(projectAnnualProfitCent(-10_000, 0, 73, 365)).toBe(-50_000);
  });
});
