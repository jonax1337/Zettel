import { describe, it, expect } from "vitest";
import type { Expense, ExpenseItem, Invoice, InvoiceItem, Transaction } from "$lib/db/schema";
import { capFlatRates } from "$lib/flat-rates/effects";
import {
  buildDatevCsv,
  datevRangeError,
  defaultDatevFilename,
  SKR03,
  SKR04,
  UTF8_BOM,
  type DatevExportOpts,
  type DatevFlatRateInput,
} from "./datev";

const opts: DatevExportOpts = {
  beraternr: 1001,
  mandantennr: 1,
  wjBeginn: new Date(2026, 0, 1),
  dateFrom: new Date(2026, 0, 1),
  dateTo: new Date(2026, 11, 31),
  sachkontenlaenge: 4,
  bezeichnung: "Zettel Test Export",
  accounts: SKR03,
};

describe("buildDatevCsv (empty)", () => {
  const csv = buildDatevCsv({ invoices: [], expenses: [] }, opts, new Date(2026, 4, 17, 12, 0, 0));

  it("starts with UTF-8 BOM", () => {
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
  });

  it("uses CRLF line endings", () => {
    expect(csv).toContain("\r\n");
    expect(csv).not.toMatch(/[^\r]\n/);
  });

  it("emits exactly the header and column lines when no bookings", () => {
    const lines = csv.replace(UTF8_BOM, "").split("\r\n").filter(Boolean);
    expect(lines).toHaveLength(2);
  });

  it("header line starts with EXTF marker", () => {
    const firstLine = csv.replace(UTF8_BOM, "").split("\r\n")[0];
    expect(firstLine.startsWith('"EXTF"')).toBe(true);
  });

  it("includes consultant and client numbers in header", () => {
    const fields = csv.replace(UTF8_BOM, "").split("\r\n")[0].split(";");
    expect(fields[10]).toBe("1001");
    expect(fields[11]).toBe("1");
  });
});

describe("SKR03 vs SKR04 revenue accounts", () => {
  it("map 19 % revenue to 8400 (SKR03) and 4400 (SKR04)", () => {
    expect(SKR03.revenue19).toBe(8400);
    expect(SKR04.revenue19).toBe(4400);
  });
});

describe("defaultDatevFilename", () => {
  it("embeds local date and HHMM", () => {
    expect(defaultDatevFilename(new Date(2026, 4, 17, 14, 32))).toBe("EXTF_Buchungsstapel_20260517_1432.csv");
    expect(defaultDatevFilename(new Date(2026, 0, 5, 9, 7))).toBe("EXTF_Buchungsstapel_20260105_0907.csv");
  });
});

describe("buildDatevCsv (bookings)", () => {
  const now = new Date(2026, 4, 17, 12, 0, 0);
  const issueDate = Math.floor(new Date(2026, 4, 10).getTime() / 1000);

  function invoiceInput(overrides: Partial<Invoice>, items: Array<Pick<InvoiceItem, "lineTotal" | "vatRate">>) {
    return {
      invoice: {
        number: "RE-2026-0001",
        issueDate,
        isKleinunternehmer: false,
        isReverseCharge: false,
        isCreditNote: false,
        currency: "EUR",
        eurTotalCent: null,
        ...overrides,
      } as Invoice,
      items: items as InvoiceItem[],
      customerName: "Muster GmbH",
      customerVatId: null,
    };
  }

  function reverseChargeExpense(
    type: "intra_eu" | "third_country",
    kind: "goods" | "services",
    isKleinunternehmer: boolean,
    items: Array<Pick<ExpenseItem, "lineTotal" | "reverseChargeRate"> & { datevAccount?: string }>,
  ) {
    return {
      expense: {
        number: "ER-3",
        internalNumber: "EX-2026-0003",
        issueDate,
        isReverseCharge: true,
        reverseChargeType: type,
        supplyKind: kind,
        status: "open",
      } as Expense,
      items: items.map((item) => ({ vatRate: 0, datevAccount: null, ...item })) as ExpenseItem[],
      vendorName: "Lieferant",
      vendorVatId: "ATU12345678",
      isKleinunternehmer,
    };
  }

  function bookingRows(csv: string): string[][] {
    return csv
      .replace(UTF8_BOM, "")
      .split("\r\n")
      .filter(Boolean)
      .slice(2)
      .map((line) => line.split(";"));
  }

  const COLUMN_AMOUNT = 0;
  const COLUMN_ACCOUNT = 6;
  const COLUMN_CONTRA_ACCOUNT = 7;

  it("books one row per VAT rate with per-line rounded gross amounts", () => {
    const input = invoiceInput({}, [
      { lineTotal: 10000, vatRate: 19 },
      { lineTotal: 5000, vatRate: 7 },
    ]);
    const rows = bookingRows(buildDatevCsv([input], opts, now));
    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_CONTRA_ACCOUNT]])).toEqual([
      ["53,50", String(SKR03.revenue7)],
      ["119,00", String(SKR03.revenue19)],
    ]);
    expect(rows.every((r) => r[COLUMN_ACCOUNT] === String(SKR03.debitor))).toBe(true);
  });

  it("assigns the foreign-currency rounding residual to the largest VAT group, not the first", () => {
    const input = invoiceInput({ currency: "USD", eurTotalCent: 505 }, [
      { lineTotal: 100, vatRate: 0 },
      { lineTotal: 10, vatRate: 7 },
      { lineTotal: 500, vatRate: 19 },
    ]);
    const rows = bookingRows(buildDatevCsv([input], opts, now));
    expect(rows.map((r) => r[COLUMN_AMOUNT])).toEqual(["0,72", "0,08", "4,25"]);
  });

  describe.each([
    ["SKR03", SKR03],
    ["SKR04", SKR04],
  ])("revenue account of reverse-charge invoices (%s)", (_name, accounts) => {
    const accountOpts = { ...opts, accounts };
    const expectations = [
      ["intra_eu", "goods", accounts.revenueIntraEuGoods],
      ["intra_eu", "services", accounts.revenueIntraEuServices],
      ["third_country", "goods", accounts.revenueThirdCountryGoods],
      ["third_country", "services", accounts.revenueThirdCountryServices],
    ] as const;

    it.each(expectations)("books %s + %s to account %i", (reverseChargeType, supplyKind, expected) => {
      const input = invoiceInput({ isReverseCharge: true, reverseChargeType, supplyKind }, [
        { lineTotal: 10000, vatRate: 19 },
      ]);
      const rows = bookingRows(buildDatevCsv([input], accountOpts, now));
      expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_CONTRA_ACCOUNT]])).toEqual([["100,00", String(expected)]]);
    });

    it("books a reverse-charge credit note to the same account as its invoice", () => {
      const input = invoiceInput(
        { isReverseCharge: true, reverseChargeType: "third_country", supplyKind: "goods", isCreditNote: true },
        [{ lineTotal: 10000, vatRate: 19 }],
      );
      const rows = bookingRows(buildDatevCsv([input], accountOpts, now));
      expect(rows.map((r) => r[COLUMN_CONTRA_ACCOUNT])).toEqual([String(accounts.revenueThirdCountryGoods)]);
    });

    it("keeps the domestic 19 % account for a regular invoice with goods", () => {
      const input = invoiceInput({ reverseChargeType: "none", supplyKind: "goods" }, [
        { lineTotal: 10000, vatRate: 19 },
      ]);
      const rows = bookingRows(buildDatevCsv([input], accountOpts, now));
      expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_CONTRA_ACCOUNT]])).toEqual([
        ["119,00", String(accounts.revenue19)],
      ]);
    });
  });

  it("uses the documented DATEV standard accounts", () => {
    expect([
      SKR03.revenueIntraEuGoods,
      SKR03.revenueIntraEuServices,
      SKR03.revenueThirdCountryGoods,
      SKR03.revenueThirdCountryServices,
      SKR04.revenueIntraEuGoods,
      SKR04.revenueIntraEuServices,
      SKR04.revenueThirdCountryGoods,
      SKR04.revenueThirdCountryServices,
    ]).toEqual([8125, 8336, 8120, 8338, 4125, 4336, 4120, 4338]);
  });

  const COLUMN_SOLL_HABEN = 1;

  it("books a credit line on its own VAT rate with flipped Soll/Haben", () => {
    const input = invoiceInput({}, [
      { lineTotal: 10000, vatRate: 19 },
      { lineTotal: -2000, vatRate: 7 },
    ]);
    const rows = bookingRows(buildDatevCsv([input], opts, now));
    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_SOLL_HABEN]])).toEqual([
      ["21,40", '"H"'],
      ["119,00", '"S"'],
    ]);
  });

  it("books a positive group of a credit note as Haben and its negative group as Soll", () => {
    const input = invoiceInput({ isCreditNote: true }, [
      { lineTotal: 10000, vatRate: 19 },
      { lineTotal: -2000, vatRate: 7 },
    ]);
    const rows = bookingRows(buildDatevCsv([input], opts, now));
    expect(rows.map((r) => r[COLUMN_SOLL_HABEN])).toEqual(['"S"', '"H"']);
  });

  it("books a foreign-currency credit note (negative eurTotalCent, positive items) as Haben", () => {
    const input = invoiceInput({ isCreditNote: true, currency: "USD", eurTotalCent: -11000 }, [
      { lineTotal: 10000, vatRate: 19 },
    ]);
    const rows = bookingRows(buildDatevCsv([input], opts, now));
    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_SOLL_HABEN]])).toEqual([["110,00", '"H"']]);
  });

  it("keeps the direction of a negative group on a foreign-currency credit note", () => {
    const input = invoiceInput({ isCreditNote: true, currency: "USD", eurTotalCent: -9760 }, [
      { lineTotal: 10000, vatRate: 19 },
      { lineTotal: -2000, vatRate: 7 },
    ]);
    const rows = bookingRows(buildDatevCsv([input], opts, now));
    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_SOLL_HABEN]])).toEqual([
      ["21,40", '"S"'],
      ["119,00", '"H"'],
    ]);
  });

  it("flips a negative expense group against the Soll/Haben of its document", () => {
    const expense = {
      expense: {
        number: "ER-1",
        internalNumber: "EX-2026-0001",
        issueDate,
        isReverseCharge: false,
        status: "open",
      },
      items: [
        { lineTotal: 10000, vatRate: 19, datevAccount: null },
        { lineTotal: -1000, vatRate: 7, datevAccount: null },
      ],
      vendorName: "Lieferant",
      vendorVatId: null,
    } as never;
    const rows = bookingRows(buildDatevCsv({ expenses: [expense] }, opts, now));
    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_SOLL_HABEN]])).toEqual([
      ["10,70", '"H"'],
      ["119,00", '"S"'],
    ]);
  });

  it("books the expense of a Kleinunternehmer gross on the account without Vorsteuer, unless a position names one", () => {
    const expense = {
      expense: { number: "ER-2", internalNumber: "EX-2026-0002", issueDate, isReverseCharge: false, status: "open" },
      items: [
        { lineTotal: 10000, vatRate: 19, datevAccount: null },
        { lineTotal: 2000, vatRate: 19, datevAccount: "4930" },
      ],
      vendorName: "Lieferant",
      vendorVatId: null,
      isKleinunternehmer: true,
    } as never;
    const rows = bookingRows(buildDatevCsv({ expenses: [expense] }, opts, now));
    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_ACCOUNT]])).toEqual([
      ["119,00", "3200"],
      ["23,80", "4930"],
    ]);
  });

  it.each([
    ["intra_eu", "services", false, "3123"],
    ["third_country", "services", false, "3125"],
    ["intra_eu", "goods", false, "3425"],
    ["intra_eu", "services", true, "3143"],
    ["third_country", "services", true, "3145"],
    ["intra_eu", "goods", true, "3435"],
  ] as const)("books a reverse-charge expense (%s, %s, Kleinunternehmer %s) on account %s", (type, kind, ku, account) => {
    const expense = reverseChargeExpense(type, kind, ku, [{ lineTotal: 10000, reverseChargeRate: 19 }]);
    const rows = bookingRows(buildDatevCsv({ expenses: [expense] }, opts, now));
    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_ACCOUNT]])).toEqual([["100,00", account]]);
  });

  it.each([
    ["intra_eu", "services", false, "3113", "5913"],
    ["third_country", "services", false, "3115", "5915"],
    ["intra_eu", "goods", false, "3420", "5420"],
    ["intra_eu", "services", true, "3133", "5933"],
    ["third_country", "services", true, "3135", "5935"],
    ["intra_eu", "goods", true, "3430", "5430"],
  ] as const)(
    "books a reverse-charge position at 7 %% (%s, %s, Kleinunternehmer %s) on %s in SKR03 and %s in SKR04",
    (type, kind, ku, skr03, skr04) => {
      const expense = reverseChargeExpense(type, kind, ku, [{ lineTotal: 10000, reverseChargeRate: 7 }]);
      const accountIn = (accounts: typeof SKR03) =>
        bookingRows(buildDatevCsv({ expenses: [expense] }, { ...opts, accounts }, now)).map((r) => [r[COLUMN_AMOUNT], r[COLUMN_ACCOUNT]]);

      expect(accountIn(SKR03)).toEqual([["100,00", skr03]]);
      expect(accountIn(SKR04)).toEqual([["100,00", skr04]]);
    },
  );

  it("books the positions of one reverse-charge expense on the account of their own rate", () => {
    const expense = reverseChargeExpense("intra_eu", "services", false, [
      { lineTotal: 10000, reverseChargeRate: 19 },
      { lineTotal: 5000, reverseChargeRate: 7 },
      { lineTotal: 2000, reverseChargeRate: 19 },
    ]);
    const rows = bookingRows(buildDatevCsv({ expenses: [expense] }, opts, now));

    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_ACCOUNT]])).toEqual([
      ["50,00", "3113"],
      ["120,00", "3123"],
    ]);
  });

  it("books a position with an account entered on it there, whatever its rate", () => {
    const expense = reverseChargeExpense("intra_eu", "services", false, [
      { lineTotal: 10000, reverseChargeRate: 7, datevAccount: "4964" },
    ]);
    const rows = bookingRows(buildDatevCsv({ expenses: [expense] }, opts, now));

    expect(rows.map((r) => r[COLUMN_ACCOUNT])).toEqual(["4964"]);
  });
});

describe("buildDatevCsv (reverse-charge rate edge cases)", () => {
  const now = new Date(2026, 4, 17, 12, 0, 0);
  const issueDate = Math.floor(new Date(2026, 4, 10).getTime() / 1000);
  const COLUMN_AMOUNT = 0;
  const COLUMN_SOLL_HABEN = 1;
  const COLUMN_ACCOUNT = 6;

  function expenseOf(isReverseCharge: boolean, items: Array<Pick<ExpenseItem, "lineTotal" | "vatRate" | "reverseChargeRate">>) {
    return {
      expense: {
        number: "ER-4",
        internalNumber: "EX-2026-0004",
        issueDate,
        isReverseCharge,
        reverseChargeType: isReverseCharge ? "intra_eu" : "none",
        supplyKind: "services",
        status: "open",
      } as Expense,
      items: items.map((item) => ({ datevAccount: null, ...item })) as ExpenseItem[],
      vendorName: "Lieferant",
      vendorVatId: null,
      isKleinunternehmer: false,
    };
  }

  function bookingRows(expense: ReturnType<typeof expenseOf>): string[][] {
    return buildDatevCsv({ expenses: [expense] }, opts, now)
      .replace(UTF8_BOM, "")
      .split("\r\n")
      .filter(Boolean)
      .slice(2)
      .map((line) => line.split(";"));
  }

  it("ignores the stored reverse-charge rate of an expense with invoiced VAT", () => {
    const rows = bookingRows(expenseOf(false, [{ lineTotal: 10000, vatRate: 19, reverseChargeRate: 7 }]));

    expect(rows.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_ACCOUNT]])).toEqual([["119,00", String(SKR03.expense19)]]);
  });

  it("books a negative reverse-charge position at 7 % on the 7 % account against the Soll/Haben of a positive one", () => {
    const positive = bookingRows(expenseOf(true, [{ lineTotal: 10000, vatRate: 0, reverseChargeRate: 7 }]));
    const negative = bookingRows(expenseOf(true, [{ lineTotal: -10000, vatRate: 0, reverseChargeRate: 7 }]));

    expect(negative.map((r) => [r[COLUMN_AMOUNT], r[COLUMN_ACCOUNT]])).toEqual([["100,00", "3113"]]);
    expect(negative[0][COLUMN_SOLL_HABEN]).not.toBe(positive[0][COLUMN_SOLL_HABEN]);
  });
});

describe("datevRangeError", () => {
  const wjBeginn = new Date(2026, 0, 1);

  it("accepts a range inside the Wirtschaftsjahr", () => {
    expect(
      datevRangeError({ wjBeginn, dateFrom: new Date(2026, 0, 1), dateTo: new Date(2026, 11, 31, 23, 59, 59) }),
    ).toBeNull();
  });

  it("rejects a range running into the next year", () => {
    expect(
      datevRangeError({ wjBeginn, dateFrom: new Date(2026, 10, 1), dateTo: new Date(2027, 0, 15) }),
    ).toContain("mehr als ein Wirtschaftsjahr");
  });

  it("rejects a range starting before the Wirtschaftsjahr", () => {
    expect(
      datevRangeError({ wjBeginn, dateFrom: new Date(2025, 11, 20), dateTo: new Date(2026, 0, 15) }),
    ).not.toBeNull();
  });

  it("makes buildDatevCsv refuse a two-year range", () => {
    const twoYears = { ...opts, dateTo: new Date(2027, 2, 31) };
    expect(() => buildDatevCsv([], twoYears)).toThrow("Wirtschaftsjahr");
  });
});


describe("buildDatevCsv (Vorgänge)", () => {
  const now = new Date(2026, 4, 17, 12, 0, 0);
  const paidAt = Math.floor(new Date(2026, 4, 10).getTime() / 1000);
  const rows = (csv: string) =>
    csv.replace(UTF8_BOM, "").split("\r\n").filter(Boolean).slice(2).map((line) => line.split(";"));
  const AMOUNT = 0;
  const SOLL_HABEN = 1;
  const ACCOUNT = 6;
  const CONTRA = 7;
  const BELEGFELD = 10;
  const TEXT = 13;

  const vorgang = (
    overrides: Partial<Transaction>,
    extra: { categoryAccount?: string | null; categoryKz?: string | null; isKleinunternehmer?: boolean } = {},
  ) => ({
    transaction: {
      id: 7,
      kind: "income",
      paidAt,
      amountCent: 11_900,
      vatRate: 19,
      vatCent: 1_900,
      taxType: null,
      paymentMethod: "bank",
      description: "Vortrag",
      ...overrides,
    } as Transaction,
    categoryAccount: extra.categoryAccount ?? null,
    categoryKz: extra.categoryKz ?? null,
    isKleinunternehmer: extra.isKleinunternehmer ?? false,
  });

  it("books the non-deductible 30 % of a Bewirtung on its own account", () => {
    const meal = vorgang({ kind: "expense" }, { categoryAccount: "4650", categoryKz: "175" });
    const booked = rows(buildDatevCsv({ transactions: [meal] }, opts, now)).map((r) => [r[AMOUNT], r[ACCOUNT], r[CONTRA]]);
    expect(booked).toEqual([
      ["83,30", "4650", "1200"],
      ["35,70", "4654", "1200"],
    ]);
  });

  it("books a gift above the limit without a category account on the account without input VAT", () => {
    expect(accountsOf(vorgang({ kind: "expense" }, { categoryKz: "164" }))).toEqual([["3200", "1200", '"S"']]);
  });

  const accountsOf = (input: ReturnType<typeof vorgang>, accounts = SKR03) =>
    rows(buildDatevCsv({ transactions: [input] }, { ...opts, accounts }, now)).map((r) => [r[ACCOUNT], r[CONTRA], r[SOLL_HABEN]]);

  it("books income from the bank onto the revenue account of its rate, with reference and text", () => {
    const [row] = rows(buildDatevCsv({ transactions: [vorgang({})] }, opts, now));
    expect([row[AMOUNT], row[ACCOUNT], row[CONTRA], row[BELEGFELD], row[TEXT]]).toEqual([
      "119,00",
      "1200",
      "8400",
      '"VG-0007"',
      '"Sonstige Einnahme Vortrag"',
    ]);
    expect(accountsOf(vorgang({}, { isKleinunternehmer: true }))).toEqual([["1200", "8200", '"S"']]);
  });

  it("books an expense paid in cash on the category's account, else on the account of its rate", () => {
    const cash = { kind: "expense", paymentMethod: "cash" } as const;
    expect(accountsOf(vorgang(cash, { categoryAccount: "4930" }))).toEqual([["4930", "1000", '"S"']]);
    expect(accountsOf(vorgang({ ...cash, vatRate: 7 }))).toEqual([["3300", "1000", '"S"']]);
    expect(accountsOf(vorgang(cash, { isKleinunternehmer: true }))).toEqual([["3200", "1000", '"S"']]);
  });

  it("books private withdrawals and deposits and the tax payments on their SKR03 and SKR04 accounts", () => {
    const plain = { vatRate: 0, vatCent: 0 };
    expect(accountsOf(vorgang({ ...plain, kind: "private_withdrawal" }))).toEqual([["1800", "1200", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "private_deposit" }))).toEqual([["1200", "1890", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "tax_payment", taxType: "vat" }))).toEqual([["1780", "1200", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "tax_refund", taxType: "vat" }))).toEqual([["1200", "1780", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "tax_payment", taxType: "income_tax" }))).toEqual([["1810", "1200", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "tax_payment", taxType: "trade_tax" }))).toEqual([["4320", "1200", '"S"']]);

    expect(accountsOf(vorgang({ ...plain, kind: "private_withdrawal" }), SKR04)).toEqual([["2100", "1800", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "private_deposit", paymentMethod: "cash" }), SKR04)).toEqual([["1600", "2180", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "tax_payment", taxType: "vat" }), SKR04)).toEqual([["3820", "1800", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "tax_payment", taxType: "income_tax" }), SKR04)).toEqual([["2150", "1800", '"S"']]);
    expect(accountsOf(vorgang({ ...plain, kind: "tax_payment", taxType: "trade_tax" }), SKR04)).toEqual([["7610", "1800", '"S"']]);
  });
});

describe("buildDatevCsv (restricted expense positions)", () => {
  const now = new Date(2026, 4, 17, 12, 0, 0);
  const issueDate = Math.floor(new Date(2026, 4, 10).getTime() / 1000);
  const rows = (csv: string) =>
    csv.replace(UTF8_BOM, "").split("\r\n").filter(Boolean).slice(2).map((line) => line.split(";"));

  const expenseInput = (items: Array<Partial<ExpenseItem> & { euerKz?: string | null }>) => ({
    expense: { internalNumber: "EX-2026-0001", number: null, issueDate, status: "paid", isReverseCharge: false } as Expense,
    items: items.map((item) => ({ lineTotal: 10_000, vatRate: 19, datevAccount: null, ...item })) as (ExpenseItem & {
      euerKz?: string | null;
    })[],
    vendorName: "Restaurant",
    vendorVatId: null,
    isKleinunternehmer: false,
  });

  it("splits a Bewirtung into 70 % on its account and 30 % on the non-deductible account, both gross", () => {
    const booked = rows(buildDatevCsv({ expenses: [expenseInput([{ datevAccount: "4650", euerKz: "175" }])] }, opts, now));
    expect(booked.map((r) => [r[0], r[6], r[7]])).toEqual([
      ["83,30", "4650", "70000"],
      ["35,70", "4654", "70000"],
    ]);
  });

  it("keeps a gift above the limit off the accounts with automatic input VAT", () => {
    const booked = rows(buildDatevCsv({ expenses: [expenseInput([{ euerKz: "164" }])] }, { ...opts, accounts: SKR04 }, now));
    expect(booked.map((r) => [r[0], r[6]])).toEqual([["119,00", "5200"]]);
  });
});

describe("buildDatevCsv (Pauschalen und Firmenwagen)", () => {
  const now = new Date(2026, 4, 17, 12, 0, 0);
  const entryDate = Math.floor(new Date(2026, 4, 31).getTime() / 1000);
  const rows = (csv: string) =>
    csv.replace(UTF8_BOM, "").split("\r\n").filter(Boolean).slice(2).map((line) => line.split(";"));
  let nextId = 1;
  const entries = (...overrides: Partial<DatevFlatRateInput>[]): DatevFlatRateInput[] =>
    capFlatRates(
      overrides.map((o) => ({
        id: nextId++,
        type: "home_office_day" as const,
        entryDate,
        amountCent: 6_000,
        allowanceCent: null,
        quantity: 1,
        listPriceCent: null,
        listPricePercent: null,
        vatBaseCent: null,
        isKleinunternehmer: false,
        description: "Mai",
        ...o,
      })),
    );
  const booked = (input: DatevFlatRateInput[], accounts = SKR03) =>
    rows(buildDatevCsv({ flatRates: input }, { ...opts, accounts }, now)).map((r) => [r[0], r[1], r[6], r[7], r[10]]);

  it("books a Pauschale on its expense account against Privateinlagen, with its reference", () => {
    expect(booked(entries({ id: 3 }))).toEqual([["60,00", '"S"', "4287", "1890", '"PA-0003"']]);
    expect(booked(entries({ type: "meals_full", amountCent: 2_800 }), SKR04)).toEqual([
      ["28,00", '"S"', "6674", "2180", expect.any(String)],
    ]);
  });

  it("books only up to the Höchstbetrag and nothing beyond it", () => {
    const capped = entries({ amountCent: 120_000 }, { amountCent: 12_000 }, { amountCent: 6_000 });
    expect(booked(capped).map((r) => r[0])).toEqual(["1200,00", "60,00"]);
  });

  it("books the private use as Entnahme: 80 % gross with VAT, 20 % without, all without VAT as Kleinunternehmer", () => {
    expect(booked(entries({ type: "company_car_private_use", amountCent: 48_000 })).map((r) => [r[0], r[2], r[3]])).toEqual([
      ["456,96", "1800", "8921"],
      ["96,00", "1800", "8924"],
    ]);
    expect(
      booked(entries({ type: "company_car_private_use", amountCent: 48_000, isKleinunternehmer: true }), SKR04).map((r) => [r[0], r[2], r[3]]),
    ).toEqual([["480,00", "2100", "4639"]]);
  });

  it("books the VAT of an electric car from the full list price and corrects the value on the account without VAT", () => {
    // Half of 40.000 €: 200 € value; VAT base 80 % of 1 % of 40.000 € = 320 €, so 120 € come back on 8924.
    const electric = entries({ type: "company_car_private_use", quantity: 1, listPriceCent: 4_000_000, listPricePercent: 50, amountCent: 20_000 });
    expect(booked(electric).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ["380,80", '"S"', "1800", "8921"],
      ["120,00", '"H"', "1800", "8924"],
    ]);
  });

  it("books the private use of an asset: the VAT base with VAT, the rest of the value without", () => {
    // Value 111,11 €, VAT base 66,67 € + 12,67 € VAT
    expect(booked(entries({ type: "asset_private_use", amountCent: 11_111, vatBaseCent: 6_667 })).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ['79,34', '"S"', "1800", "8920"],
      ["44,44", '"S"', "1800", "8906"],
    ]);
    // A base above the value (long useful life) takes the difference back
    expect(booked(entries({ type: "asset_private_use", amountCent: 5_000, vatBaseCent: 8_000 }), SKR04).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ["95,20", '"S"', "2100", "4640"],
      ["30,00", '"H"', "2100", "4637"],
    ]);
    expect(
      booked(entries({ type: "asset_private_use", amountCent: 8_000, vatBaseCent: 6_667, isKleinunternehmer: true })).map((r) => [r[0], r[3]]),
    ).toEqual([["80,00", "8906"]]);
  });

  it("books the trips with the company car net of the Entfernungspauschale, reversed when the allowance is higher", () => {
    expect(booked(entries({ type: "company_car_commute", amountCent: 21_600, allowanceCent: 16_720 })).map((r) => [r[0], r[1], r[2], r[3]])).toEqual([
      ["48,80", '"S"', "4679", "4680"],
    ]);
    expect(booked(entries({ type: "company_car_commute", amountCent: 10_000, allowanceCent: 16_000 })).map((r) => [r[0], r[1]])).toEqual([
      ["60,00", '"H"'],
    ]);
  });
});

describe("buildDatevCsv (Skonto on expenses)", () => {
  const discountedAt = Math.floor(new Date(2026, 3, 2).getTime() / 1000);
  const discount = {
    discountedAt,
    expenseInternalNumber: "EX-2026-0001",
    vendorName: "Papierladen",
    shares: [
      { vatRate: 19, grossCent: 238, inputVatCent: 38 },
      { vatRate: 7, grossCent: 214, inputVatCent: 14 },
      { vatRate: 0, grossCent: 100, inputVatCent: 0 },
    ],
  };

  function discountRows(accounts = SKR03): string[][] {
    return buildDatevCsv({ expenseDiscounts: [discount] }, { ...opts, accounts }, new Date(2026, 4, 17))
      .replace(UTF8_BOM, "")
      .split("\r\n")
      .filter(Boolean)
      .slice(2)
      .map((line) => line.split(";"));
  }

  it("books Kreditor an Erhaltene Skonti per VAT rate, gross, on the day of the discount", () => {
    expect(discountRows().map((r) => [r[0], r[1], r[6], r[7], r[9], r[10], r[13]])).toEqual([
      ["2,38", '"S"', "70000", "3736", "0204", '"EX-2026-0001"', '"Skonto Papierladen"'],
      ["2,14", '"S"', "70000", "3731", "0204", '"EX-2026-0001"', '"Skonto Papierladen"'],
      ["1,00", '"S"', "70000", "3730", "0204", '"EX-2026-0001"', '"Skonto Papierladen"'],
    ]);
  });

  it("uses the SKR04 accounts", () => {
    expect(discountRows(SKR04).map((r) => [r[6], r[7]])).toEqual([
      ["73000", "5736"],
      ["73000", "5731"],
      ["73000", "5730"],
    ]);
  });
});
