import { beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error The project has no @types/node; node:sqlite is only used to run the real SQL in tests.
import { DatabaseSync } from "node:sqlite";

type SqliteValue = string | number | null;
type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): { all(...bindings: SqliteValue[]): unknown[]; run(...bindings: SqliteValue[]): unknown };
};

const sqlite = vi.hoisted(() => ({ current: null as SqliteDatabase | null }));
const settings = vi.hoisted(() => ({ taxReserveExpensesGross: false }));
vi.mock("$lib/db/client", () => ({
  select: async (query: string, bindings: SqliteValue[] = []) =>
    sqlite.current!.prepare(query).all(...bindings),
}));
type TaxPaymentSeed = { taxType: "vat" | "income_tax" | "trade_tax"; amountCent: number; paidAt: number; periodYear: number };
const transactions = vi.hoisted(() => ({
  rows: [] as import("$lib/db/transactions").ReportTransaction[],
  payments: [] as TaxPaymentSeed[],
}));
vi.mock("$lib/db/transactions", () => ({
  loadTransactionsPaidBetween: async () => transactions.rows,
  // Same contract as the real query: payments for the period year made up to the cutoff.
  sumTaxPaidForPeriodYear: async (year: number, cutoff: number) => {
    const paid = { vat: 0, income_tax: 0, trade_tax: 0 };
    for (const p of transactions.payments) if (p.periodYear === year && p.paidAt <= cutoff) paid[p.taxType] += p.amountCent;
    return paid;
  },
}));
vi.mock("$lib/db/queries", () => ({
  loadSettings: async () => ({
    isKleinunternehmer: false,
    taxReserveExpensesGross: settings.taxReserveExpensesGross,
    otherIncomeAnnualCent: 0,
    legalForm: "freelancer",
    taxFilingStatus: "single",
    churchTaxRate: 0,
    tradeTaxRate: 4,
    pauschalTaxPercent: 30,
    usePauschalTaxReserve: false,
  }),
}));

import { fromIsoDate } from "$lib/utils/date";
import { computeTaxRücklage } from "./tax";

const PAST_YEAR = 2023;
const ISSUED_IN_YEAR = fromIsoDate("2023-03-15");

type InvoiceSeed = {
  subtotal: number;
  vatAmount: number;
  total: number;
  eurTotalCent?: number | null;
};

function seedInvoice(inv: InvoiceSeed): void {
  sqlite
    .current!.prepare(
      `INSERT INTO invoices (status, issue_date, subtotal, vat_amount, total, eur_total_cent)
       VALUES ('sent', ?, ?, ?, ?, ?)`,
    )
    .run(ISSUED_IN_YEAR, inv.subtotal, inv.vatAmount, inv.total, inv.eurTotalCent ?? null);
}

beforeEach(() => {
  sqlite.current = new DatabaseSync(":memory:") as SqliteDatabase;
  sqlite.current.exec(`
    CREATE TABLE invoices (
      id INTEGER PRIMARY KEY, status TEXT, issue_date INTEGER,
      subtotal INTEGER, vat_amount INTEGER, total INTEGER, eur_total_cent INTEGER);
    CREATE TABLE expenses (
      id INTEGER PRIMARY KEY, status TEXT, issue_date INTEGER,
      subtotal INTEGER, total INTEGER, vat_amount INTEGER, is_reverse_charge INTEGER);
    CREATE TABLE expense_items (
      id INTEGER PRIMARY KEY, expense_id INTEGER, line_total INTEGER, vat_rate INTEGER, category_id INTEGER);
    CREATE TABLE expense_categories (id INTEGER PRIMARY KEY, euer_kz TEXT);
    CREATE TABLE flat_rates (
      id INTEGER PRIMARY KEY, type TEXT, entry_date INTEGER, quantity INTEGER, distance_km INTEGER,
      list_price_cent INTEGER, list_price_percent INTEGER, amount_cent INTEGER, work_days INTEGER,
      allowance_cent INTEGER, description TEXT, notes TEXT, created_at INTEGER, updated_at INTEGER);
    CREATE TABLE kleinunternehmer_periods (id INTEGER PRIMARY KEY, valid_from INTEGER, is_kleinunternehmer INTEGER);
    CREATE TABLE assets (
      id INTEGER PRIMARY KEY, name TEXT, asset_group TEXT, method TEXT, acquired_on INTEGER,
      contributed INTEGER DEFAULT 0, cost_cent INTEGER, included_vat_cent INTEGER DEFAULT 0,
      useful_life_years INTEGER, building_rate_bp INTEGER, drive TEXT, special_depreciation TEXT DEFAULT '[]',
      expense_id INTEGER, disposed_on INTEGER, disposal_kind TEXT, disposal_proceeds_cent INTEGER,
      disposal_vat_rate INTEGER, notes TEXT, created_at INTEGER, updated_at INTEGER);
    INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (0, 0);`);
  settings.taxReserveExpensesGross = false;
  transactions.rows = [];
  transactions.payments = [];
});

describe("computeTaxRücklage in a year that ends the Kleinunternehmer status", () => {
  const SWITCH = fromIsoDate("2023-07-01");

  function seedExpense(issueDate: number, net: number, vat: number): void {
    sqlite
      .current!.prepare(
        `INSERT INTO expenses (status, issue_date, subtotal, total, vat_amount, is_reverse_charge)
         VALUES ('paid', ?, ?, ?, ?, 0)`,
      )
      .run(issueDate, net, net + vat, vat);
  }

  beforeEach(() => {
    sqlite.current!.exec(`UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1;
      INSERT INTO kleinunternehmer_periods (valid_from, is_kleinunternehmer) VALUES (${SWITCH}, 0);`);
    seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000 });
    seedExpense(ISSUED_IN_YEAR, 10_000, 1_900);
    seedExpense(fromIsoDate("2023-08-01"), 20_000, 3_800);
  });

  it("deducts input VAT only from the expenses after the switch", async () => {
    const result = await computeTaxRücklage(PAST_YEAR);

    expect(result.ustSchuldYtdCent).toBe(19_000 - 3_800);
    expect(result.flags.isKleinunternehmer).toBe(false);
  });

  it("counts only the expenses from the time as Kleinunternehmer gross when opted in", async () => {
    settings.taxReserveExpensesGross = true;
    const result = await computeTaxRücklage(PAST_YEAR);

    expect(result.profitYtdCent).toBe(100_000 - 11_900 - 20_000);
  });
});

describe("computeTaxRücklage with § 13b purchases", () => {
  function seedReverseChargeExpense(net: number): void {
    sqlite
      .current!.prepare(
        `INSERT INTO expenses (status, issue_date, subtotal, total, vat_amount, is_reverse_charge)
         VALUES ('paid', ?, ?, ?, 0, 1)`,
      )
      .run(ISSUED_IN_YEAR, net, net);
  }

  it("leaves the USt-Schuld unchanged outside the time as Kleinunternehmer, as tax and Vorsteuer cancel out", async () => {
    seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000 });
    seedReverseChargeExpense(50_000);

    expect((await computeTaxRücklage(PAST_YEAR)).ustSchuldYtdCent).toBe(19_000);
  });

  it("adds the § 13b tax a Kleinunternehmer owes without deducting it", async () => {
    sqlite.current!.exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    seedInvoice({ subtotal: 100_000, vatAmount: 0, total: 100_000 });
    seedReverseChargeExpense(50_000);

    const result = await computeTaxRücklage(PAST_YEAR);

    expect(result.ustSchuldYtdCent).toBe(9_500);
    expect(result.flags.isKleinunternehmer).toBe(true);
  });
});

describe("computeTaxRücklage currency handling", () => {
  it("counts a USD invoice by its frozen EUR value, not by its USD cents", async () => {
    // 1.000,00 USD net + 190,00 USD VAT, frozen as 920,00 EUR gross => 773,11 EUR net, 146,89 EUR VAT
    seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000, eurTotalCent: 92_000 });

    const result = await computeTaxRücklage(PAST_YEAR);

    expect(result.revenueYtdGrossCent).toBe(92_000);
    expect(result.ustSchuldYtdCent).toBe(14_689);
    expect(result.profitYtdCent).toBe(77_311);
  });

  it("derives the Pauschal reserve from EUR gross revenue", async () => {
    seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000, eurTotalCent: 92_000 });

    const result = await computeTaxRücklage(PAST_YEAR);

    expect(result.pauschalReserveCent).toBe(27_600);
  });

  it("leaves EUR invoices without a frozen total unchanged", async () => {
    seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000 });

    const result = await computeTaxRücklage(PAST_YEAR);

    expect(result.revenueYtdGrossCent).toBe(119_000);
    expect(result.ustSchuldYtdCent).toBe(19_000);
    expect(result.profitYtdCent).toBe(100_000);
  });
});


describe("computeTaxRücklage with Vorgänge", () => {
  const vorgang = (overrides: Partial<import("$lib/db/transactions").ReportTransaction>) =>
    ({
      id: 1,
      kind: "income",
      paidAt: ISSUED_IN_YEAR,
      amountCent: 11_900,
      vatRate: 19,
      vatCent: 1_900,
      categoryId: null,
      taxType: null,
      periodYear: null,
      periodQuarter: null,
      booksInPriorYear: false,
      paymentMethod: "bank",
      counterparty: null,
      description: "Vorgang",
      notes: null,
      bankTransactionId: null,
      createdAt: 0,
      updatedAt: 0,
      isKleinunternehmer: false,
      euerKz: null,
      ...overrides,
    }) as import("$lib/db/transactions").ReportTransaction;

  it("counts other income and expenses in profit and VAT, but private movements not at all", async () => {
    transactions.rows = [
      vorgang({}),
      vorgang({ kind: "expense", amountCent: 2_380, vatCent: 380 }),
      vorgang({ kind: "private_withdrawal", amountCent: 500_000, vatRate: 0, vatCent: 0 }),
    ];

    const r = await computeTaxRücklage(PAST_YEAR);

    expect(r.profitYtdCent).toBe(10_000 - 2_000);
    expect(r.revenueYtdGrossCent).toBe(11_900);
    expect(r.ustOwedYtdCent).toBe(1_900 - 380);
  });

  it("subtracts the VAT already paid for the year and counts ESt and GewSt payments as prepayments", async () => {
    seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000 });
    const paidAt = fromIsoDate("2023-06-10");
    transactions.payments = [
      { taxType: "vat", amountCent: 12_000, paidAt, periodYear: PAST_YEAR },
      { taxType: "income_tax", amountCent: 30_000, paidAt, periodYear: PAST_YEAR },
      { taxType: "trade_tax", amountCent: 5_000, paidAt, periodYear: PAST_YEAR },
      { taxType: "vat", amountCent: 99_000, paidAt, periodYear: PAST_YEAR - 1 },
    ];

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.ustOwedYtdCent, r.ustPaidCent, r.ustSchuldYtdCent, r.prepaymentsCent]).toEqual([19_000, 12_000, 7_000, 35_000]);
  });

  it("counts a payment for a past year made after that year ended", async () => {
    seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000 });
    transactions.payments = [
      { taxType: "vat", amountCent: 19_000, paidAt: fromIsoDate(`${PAST_YEAR + 1}-01-08`), periodYear: PAST_YEAR },
      { taxType: "income_tax", amountCent: 40_000, paidAt: fromIsoDate(`${PAST_YEAR + 1}-09-15`), periodYear: PAST_YEAR },
    ];

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.ustPaidCent, r.ustSchuldYtdCent, r.prepaymentsCent]).toEqual([19_000, 0, 40_000]);
  });

  it("does not turn a received VAT refund into a debt", async () => {
    transactions.rows = [vorgang({ kind: "expense", amountCent: 11_900, vatCent: 1_900 })];
    transactions.payments = [{ taxType: "vat", amountCent: -1_900, paidAt: fromIsoDate("2023-08-01"), periodYear: PAST_YEAR }];

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.ustOwedYtdCent, r.ustSchuldYtdCent]).toEqual([0, 0]);
  });
});

describe("computeTaxRücklage with restricted expenses and Pauschalen", () => {
  function seedExpenseWithItem(euerKz: string, net: number, vat: number, reverseCharge = false): void {
    const db = sqlite.current!;
    db.prepare("INSERT INTO expense_categories (euer_kz) VALUES (?)").run(euerKz);
    db.prepare(
      `INSERT INTO expenses (status, issue_date, subtotal, total, vat_amount, is_reverse_charge)
       VALUES ('paid', ?, ?, ?, ?, ?)`,
    ).run(ISSUED_IN_YEAR, net, net + vat, vat, reverseCharge ? 1 : 0);
    db.prepare(
      `INSERT INTO expense_items (expense_id, line_total, vat_rate, category_id)
       VALUES ((SELECT MAX(id) FROM expenses), ?, 19, (SELECT MAX(id) FROM expense_categories))`,
    ).run(net);
  }

  function seedFlatRate(type: string, amountCent: number, allowanceCent: number | null = null): void {
    sqlite
      .current!.prepare(
        "INSERT INTO flat_rates (type, entry_date, quantity, amount_cent, allowance_cent) VALUES (?, ?, 1, ?, ?)",
      )
      .run(type, ISSUED_IN_YEAR, amountCent, allowanceCent);
  }

  beforeEach(() => seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000 }));

  it("lowers the profit by 70 % of a Bewirtung and keeps its full input VAT", async () => {
    seedExpenseWithItem("175", 10_000, 1_900);

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.profitYtdCent, r.ustOwedYtdCent]).toEqual([100_000 - 7_000, 19_000 - 1_900]);
  });

  it("does not deduct a gift above the limit, nor its input VAT", async () => {
    seedExpenseWithItem("164", 10_000, 1_900);

    const r = await computeTaxRücklage(PAST_YEAR);

    expect([r.profitYtdCent, r.ustOwedYtdCent]).toEqual([100_000, 19_000]);
  });

  it("takes a § 13b Bewirtung and gift of a Kleinunternehmer off at their net amounts, also when counting gross", async () => {
    sqlite.current!.exec("UPDATE kleinunternehmer_periods SET is_kleinunternehmer = 1");
    settings.taxReserveExpensesGross = true;
    seedExpenseWithItem("175", 10_000, 0, true);
    seedExpenseWithItem("164", 10_000, 0, true);

    // Bewirtung 70 % of 100 € deductible, the gift nothing; § 13b positions carry no VAT to add.
    expect((await computeTaxRücklage(PAST_YEAR)).profitYtdCent).toBe(100_000 - 7_000);
  });

  it("lowers the profit by Pauschalen up to the Höchstbetrag", async () => {
    seedFlatRate("home_office_day", 100_000);
    seedFlatRate("home_office_day", 50_000);
    seedFlatRate("meals_full", 2_800);

    expect((await computeTaxRücklage(PAST_YEAR)).profitYtdCent).toBe(100_000 - 126_000 - 2_800);
  });

  it("raises profit and VAT by the private use of the company car", async () => {
    seedFlatRate("company_car_private_use", 48_000);
    seedFlatRate("company_car_commute", 21_600, 16_720);

    const r = await computeTaxRücklage(PAST_YEAR);

    expect(r.profitYtdCent).toBe(100_000 + 48_000 + 21_600 - 16_720);
    expect(r.ustOwedYtdCent).toBe(19_000 + 7_296);
  });
});

describe("computeTaxRücklage with fixed assets", () => {
  function seedPurchase(euerKz: string, net: number, vat: number): void {
    const db = sqlite.current!;
    db.prepare("INSERT INTO expense_categories (euer_kz) VALUES (?)").run(euerKz);
    db.prepare(
      `INSERT INTO expenses (status, issue_date, subtotal, total, vat_amount, is_reverse_charge)
       VALUES ('paid', ?, ?, ?, ?, 0)`,
    ).run(ISSUED_IN_YEAR, net, net + vat, vat);
    db.prepare(
      `INSERT INTO expense_items (expense_id, line_total, vat_rate, category_id)
       VALUES ((SELECT MAX(id) FROM expenses), ?, 19, (SELECT MAX(id) FROM expense_categories))`,
    ).run(net);
  }

  function seedAsset(values: { group?: string; drive?: string | null; acquiredOn: number; costCent: number; years: number; disposedOn?: number; proceeds?: number }): void {
    sqlite
      .current!.prepare(
        `INSERT INTO assets (name, asset_group, method, acquired_on, cost_cent, useful_life_years, drive,
           disposed_on, disposal_kind, disposal_proceeds_cent, disposal_vat_rate)
         VALUES ('Gut', ?, 'linear', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        values.group ?? "other",
        values.acquiredOn,
        values.costCent,
        values.years,
        values.drive ?? null,
        values.disposedOn ?? null,
        values.disposedOn ? "sale" : null,
        values.proceeds ?? null,
        values.disposedOn ? 19 : null,
      );
  }

  beforeEach(() => seedInvoice({ subtotal: 100_000, vatAmount: 19_000, total: 119_000 }));

  it("counts the AfA instead of the purchase and keeps the input VAT", async () => {
    seedPurchase("AV", 120_000, 22_800);
    seedAsset({ acquiredOn: ISSUED_IN_YEAR, costCent: 120_000, years: 3 });

    const r = await computeTaxRücklage(PAST_YEAR);

    // March to December: 10 of 36 months.
    expect(r.profitYtdCent).toBe(100_000 - 33_333);
    expect(r.ustOwedYtdCent).toBe(0);
  });

  it("counts a sale with its proceeds, its VAT and the Restbuchwert", async () => {
    seedAsset({ acquiredOn: fromIsoDate("2022-01-01"), costCent: 120_000, years: 3, disposedOn: fromIsoDate("2023-06-30"), proceeds: 50_000 });

    const r = await computeTaxRücklage(PAST_YEAR);

    expect(r.profitYtdCent).toBe(100_000 - 20_000 - 60_000 + 50_000);
    expect(r.ustOwedYtdCent).toBe(19_000 + 9_500);
  });

  it("caps the private use of the company car at its costs plus AfA, like the EÜR", async () => {
    seedPurchase("146", 100_000, 19_000);
    seedAsset({ group: "vehicle", drive: "combustion", acquiredOn: fromIsoDate("2023-01-01"), costCent: 1_200_000, years: 6 });
    sqlite
      .current!.prepare("INSERT INTO flat_rates (type, entry_date, quantity, amount_cent) VALUES ('company_car_private_use', ?, 12, 480000)")
      .run(ISSUED_IN_YEAR);

    const r = await computeTaxRücklage(PAST_YEAR);

    // Costs 1.000 € + AfA 2.000 € cap the 4.800 € at 3.000 €.
    expect(r.profitYtdCent).toBe(100_000 - 100_000 - 200_000 + 300_000);
  });
});

describe("sumTransactionAgg with restricted categories", () => {
  it("counts 70 % of a Bewirtung and nothing of a gift above the limit, without its input VAT", async () => {
    const { sumTransactionAgg } = await import("./tax");
    const base = { kind: "expense", amountCent: 11_900, vatCent: 1_900, isKleinunternehmer: false } as const;
    const agg = sumTransactionAgg([
      { ...base, euerKz: "175" },
      { ...base, euerKz: "164" },
    ] as import("$lib/db/transactions").ReportTransaction[]);

    expect([agg.expenseNet, agg.expenseVat]).toEqual([7_000, 1_900]);
  });
});
