import { describe, expect, it, vi } from "vitest";
import { periodForYear } from "$lib/dashboard/period";
import type { ReportAsset } from "$lib/assets/aveur";
import type { FlatRateEntry } from "$lib/flat-rates/effects";
import { UTF8_BOM } from "$lib/utils/csv";
vi.mock("$lib/db/client", () => ({ select: vi.fn() }));

import {
  composeEuerReport,
  euerToCsv,
  type EuerExpense,
  type EuerInvoice,
  type EuerPayment,
  type EuerReport,
  type EuerTransaction,
} from "./euer";

const GROSS_19_PERCENT = 11_900;
const NET_19_PERCENT = 10_000;

function at(year: number, month: number, day: number, hour = 12, minute = 0, second = 0): number {
  return Math.floor(new Date(year, month - 1, day, hour, minute, second).getTime() / 1000);
}

function payment(paidAt: number, amountCent: number, eurAmountCent: number | null = null): EuerPayment {
  return { paidAt, amountCent, eurAmountCent };
}

function invoice(overrides: Partial<EuerInvoice> = {}): EuerInvoice {
  return {
    number: "RE-2026-0001",
    isCreditNote: false,
    isKleinunternehmer: false,
    reverseChargeType: "none",
    total: GROSS_19_PERCENT,
    currency: "EUR",
    eurTotalCent: null,
    groups: [{ rate: 19, net: NET_19_PERCENT }],
    payments: [],
    ...overrides,
  };
}

function expense(overrides: Partial<EuerExpense> = {}): EuerExpense {
  return {
    number: "EX-2026-0001",
    currency: "EUR",
    isReverseCharge: false,
    isKleinunternehmer: false,
    total: 0,
    vatAmount: 0,
    items: [],
    hasAsset: false,
    payments: [],
    ...overrides,
  };
}

function report(
  year: number,
  /**
   * `isKleinunternehmer` stamps that status onto every expense. An expense without payments counts as
   * paid in full on the first day of the year, since most tests are about where an amount goes, not when.
   */
  input: {
    invoices?: EuerInvoice[];
    expenses?: EuerExpense[];
    transactions?: EuerTransaction[];
    flatRates?: FlatRateEntry[];
    assets?: ReportAsset[];
    isKleinunternehmer?: boolean;
    legalForm?: "freelancer" | "trade";
  } = {},
): EuerReport {
  const { start, end } = periodForYear(year);
  const { isKleinunternehmer } = input;
  return composeEuerReport({
    year,
    invoices: input.invoices ?? [],
    expenses: (input.expenses ?? []).map((e) => ({
      ...e,
      payments: e.payments.length > 0 ? e.payments : [{ paidAt: start, amountCent: e.total }],
      ...(isKleinunternehmer === undefined ? {} : { isKleinunternehmer }),
    })),
    transactions: input.transactions ?? [],
    flatRates: input.flatRates ?? [],
    assets: input.assets ?? [],
    from: start,
    to: end - 1,
    legalForm: input.legalForm ?? "freelancer",
  });
}

function amount(r: EuerReport, kz: string): number | null {
  const line = r.lines.find((l) => l.kz === kz);
  if (!line) throw new Error(`Kz ${kz} missing`);
  return line.amountCent;
}

describe("composeEuerReport income", () => {
  it("counts a payment on the last second of the year in that year only", () => {
    const paid = invoice({ payments: [payment(at(2025, 12, 31, 23, 59, 59), GROSS_19_PERCENT)] });

    expect(amount(report(2025, { invoices: [paid] }), "112")).toBe(NET_19_PERCENT);
    expect(amount(report(2026, { invoices: [paid] }), "112")).toBeNull();
  });

  it("counts a payment on the first second of the year in the new year only", () => {
    const paid = invoice({ payments: [payment(at(2026, 1, 1, 0, 0, 0), GROSS_19_PERCENT)] });

    expect(amount(report(2025, { invoices: [paid] }), "112")).toBeNull();
    expect(amount(report(2026, { invoices: [paid] }), "112")).toBe(NET_19_PERCENT);
  });

  it("splits net and collected VAT of a paid invoice", () => {
    const paid = invoice({ payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)] });
    const r = report(2026, { invoices: [paid] });

    expect(amount(r, "112")).toBe(10_000);
    expect(amount(r, "140")).toBe(1_900);
    expect(amount(r, "159")).toBe(11_900);
  });

  it("adds a partial payment across two years up to exactly the invoice", () => {
    const split = invoice({
      payments: [payment(at(2025, 12, 20), 5_950), payment(at(2026, 1, 10), 5_950)],
    });

    const in2025 = report(2025, { invoices: [split] });
    const in2026 = report(2026, { invoices: [split] });

    expect(amount(in2025, "112")).toBe(5_000);
    expect(amount(in2026, "112")).toBe(5_000);
    expect(amount(in2025, "140")).toBe(950);
    expect(amount(in2026, "140")).toBe(950);
  });

  it("adds uneven payments over three years up to the exact net and VAT", () => {
    const gross = 3_333 + 633 + 1_001 + 70;
    const uneven = invoice({
      total: gross,
      groups: [
        { rate: 19, net: 3_333 },
        { rate: 7, net: 1_001 },
      ],
      payments: [payment(at(2024, 6, 1), 1_679), payment(at(2025, 6, 1), 1_322), payment(at(2026, 6, 1), gross - 3_001)],
    });

    const years = [2024, 2025, 2026].map((year) => report(year, { invoices: [uneven] }));

    expect(years.reduce((sum, r) => sum + amount(r, "112")!, 0)).toBe(4_334);
    expect(years.reduce((sum, r) => sum + amount(r, "140")!, 0)).toBe(703);
  });

  it("caps an overpayment at the invoice amount", () => {
    const overpaid = invoice({ payments: [payment(at(2026, 3, 1), 15_000)] });
    const r = report(2026, { invoices: [overpaid] });

    expect(amount(r, "112")).toBe(10_000);
    expect(amount(r, "140")).toBe(1_900);
    expect(r.warnings).toEqual(["1 Rechnung mit Überzahlung – der überschüssige Betrag ist nicht enthalten: RE-2026-0001"]);
  });

  it("leaves the lines empty for an invoice that was settled before the year and overpaid within it", () => {
    const overpaid = invoice({ payments: [payment(at(2025, 11, 1), GROSS_19_PERCENT), payment(at(2026, 2, 1), 500)] });
    const r = report(2026, { invoices: [overpaid] });

    for (const kz of ["112", "140", "159"]) expect(amount(r, kz)).toBeNull();
    expect(r.warnings).toEqual(["1 Rechnung mit Überzahlung – der überschüssige Betrag ist nicht enthalten: RE-2026-0001"]);
  });

  it("does not warn when the payments add up to exactly the invoice", () => {
    const thirds = invoice({
      total: 10_000,
      groups: [{ rate: 0, net: 10_000 }],
      payments: [payment(at(2026, 1, 1), 3_333), payment(at(2026, 2, 1), 3_333), payment(at(2026, 3, 1), 3_334)],
    });

    expect(report(2026, { invoices: [thirds] }).warnings).toEqual([]);
  });

  it("books the refund of a credit note as negative income", () => {
    const creditNote = invoice({
      isCreditNote: true,
      total: -GROSS_19_PERCENT,
      payments: [payment(at(2026, 5, 1), GROSS_19_PERCENT)],
    });
    const r = report(2026, { invoices: [creditNote] });

    expect(amount(r, "112")).toBe(-10_000);
    expect(amount(r, "140")).toBe(-1_900);
    expect(amount(r, "159")).toBe(-11_900);
  });

  it("converts a foreign-currency invoice via its frozen EUR total", () => {
    const usd = invoice({
      currency: "USD",
      eurTotalCent: 11_000,
      payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)],
    });
    const r = report(2026, { invoices: [usd] });

    expect(amount(r, "112")).toBe(9_244);
    expect(amount(r, "140")).toBe(1_756);
    expect(r.warnings).toEqual([]);
  });

  it("prefers the EUR actually received over the frozen EUR total", () => {
    const usd = invoice({
      currency: "USD",
      eurTotalCent: 11_000,
      payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT, 10_500)],
    });
    const r = report(2026, { invoices: [usd] });

    expect(amount(r, "112")! + amount(r, "140")!).toBe(10_500);
  });

  it("warns about a foreign-currency invoice without a frozen EUR total", () => {
    const usd = invoice({ number: "RE-2026-0042", currency: "USD", payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)] });

    expect(report(2026, { invoices: [usd] }).warnings).toEqual([
      "1 Rechnung in Fremdwährung ohne EUR-Wert – Beträge prüfen: RE-2026-0042",
    ]);
  });

  it("ignores a foreign-currency invoice with a frozen EUR total of zero and names it in a warning", () => {
    const broken = invoice({
      number: "RE-2026-0099",
      currency: "USD",
      eurTotalCent: 0,
      payments: [payment(at(2026, 3, 1), 5_000, 4_500)],
    });
    const fine = invoice({ number: "RE-2026-0100", payments: [payment(at(2026, 3, 2), GROSS_19_PERCENT)] });
    const r = report(2026, { invoices: [broken, fine] });

    expect(amount(r, "112")).toBe(NET_19_PERCENT);
    expect(r.surplusCent).toBe(GROSS_19_PERCENT);
    expect(r.warnings).toEqual(["1 Rechnung in Fremdwährung mit EUR-Wert 0 – nicht berücksichtigt: RE-2026-0099"]);
  });

  it("sorts mixed VAT rates into taxable and tax-free income", () => {
    const mixed = invoice({
      total: 19_250,
      groups: [
        { rate: 19, net: 10_000 },
        { rate: 7, net: 5_000 },
        { rate: 0, net: 2_000 },
      ],
      payments: [payment(at(2026, 3, 1), 19_250)],
    });
    const r = report(2026, { invoices: [mixed] });

    expect(amount(r, "112")).toBe(15_000);
    expect(amount(r, "103")).toBe(2_000);
    expect(amount(r, "140")).toBe(2_250);
  });

  it("books the whole gross of a Kleinunternehmer invoice on Kz 111", () => {
    const small = invoice({
      isKleinunternehmer: true,
      total: 5_000,
      groups: [{ rate: 0, net: 5_000 }],
      payments: [payment(at(2026, 3, 1), 5_000)],
    });
    const r = report(2026, { invoices: [small] });

    expect(amount(r, "111")).toBe(5_000);
    expect(amount(r, "112")).toBeNull();
    expect(amount(r, "103")).toBeNull();
    expect(amount(r, "140")).toBeNull();
  });

  it.each(["intra_eu", "third_country"] as const)("books %s reverse-charge net on Kz 103", (reverseChargeType) => {
    const rc = invoice({
      reverseChargeType,
      total: 8_000,
      groups: [{ rate: 0, net: 8_000 }],
      payments: [payment(at(2026, 3, 1), 8_000)],
    });
    const r = report(2026, { invoices: [rc] });

    expect(amount(r, "103")).toBe(8_000);
    expect(amount(r, "112")).toBeNull();
    expect(amount(r, "140")).toBeNull();
  });
});

describe("composeEuerReport expenses", () => {
  const software = { lineTotal: 10_000, vatRate: 19, euerKz: "228" };
  const unmapped = { lineTotal: 5_000, vatRate: 19, euerKz: null };

  it("books net per mapped Kz and the input VAT on Kz 185", () => {
    const r = report(2026, { expenses: [expense({ total: 17_850, vatAmount: 2_850, items: [software, unmapped] })] });

    expect(amount(r, "228")).toBe(10_000);
    expect(amount(r, "183")).toBe(5_000);
    expect(amount(r, "185")).toBe(2_850);
    expect(amount(r, "199")).toBe(17_850);
  });

  it.each(["", "999", "130", "199"])("books an item with the unknown Kz '%s' on Kz 183", (euerKz) => {
    const r = report(2026, { expenses: [expense({ total: 5_000, items: [{ lineTotal: 5_000, vatRate: 19, euerKz }] })] });

    expect(amount(r, "183")).toBe(5_000);
    expect(amount(r, "199")).toBe(5_000);
  });

  it("books an item with an unknown Kz of a Kleinunternehmer expense gross on Kz 183", () => {
    const gross = expense({ total: 5_950, vatAmount: 950, items: [{ lineTotal: 5_000, vatRate: 19, euerKz: "999" }] });
    const r = report(2026, { expenses: [gross], isKleinunternehmer: true });

    expect(amount(r, "183")).toBe(5_950);
    expect(amount(r, "199")).toBe(5_950);
  });

  it("books items without a mapping on Kz 183", () => {
    const r = report(2026, { expenses: [expense({ total: 5_000, items: [unmapped] })] });

    expect(amount(r, "183")).toBe(5_000);
  });

  it("books Kleinunternehmer expenses gross and without input VAT", () => {
    const gross = expense({ total: 17_850, vatAmount: 2_850, items: [software, unmapped] });
    const r = report(2026, { expenses: [gross], isKleinunternehmer: true });

    expect(amount(r, "228")).toBe(11_900);
    expect(amount(r, "183")).toBe(5_950);
    expect(amount(r, "185")).toBeNull();
    expect(amount(r, "199")).toBe(17_850);
  });

  it("books each expense by the status at its own date, in a year with a switch", () => {
    const beforeSwitch = expense({ isKleinunternehmer: true, total: 11_900, vatAmount: 1_900, items: [software] });
    const afterSwitch = expense({ isKleinunternehmer: false, total: 11_900, vatAmount: 1_900, items: [software] });
    const r = report(2026, { expenses: [beforeSwitch, afterSwitch] });

    expect(amount(r, "228")).toBe(21_900);
    expect(amount(r, "185")).toBe(1_900);
  });

  it("books a reverse-charge purchase net without input VAT", () => {
    const rc = expense({ isReverseCharge: true, total: 11_900, vatAmount: 1_900, items: [software] });

    for (const isKleinunternehmer of [false, true]) {
      const r = report(2026, { expenses: [rc], isKleinunternehmer });
      expect(amount(r, "228")).toBe(10_000);
      expect(amount(r, "185")).toBeNull();
    }
  });

  it("returns foreign-currency expenses as a warning but still counts them", () => {
    const usd = expense({ number: "EX-2026-0007", currency: "USD", total: 5_000, items: [unmapped] });
    const r = report(2026, { expenses: [usd] });

    expect(amount(r, "183")).toBe(5_000);
    expect(r.warnings).toEqual(["1 Ausgabe in Fremdwährung ohne EUR-Kurs – Beträge prüfen: EX-2026-0007"]);
  });
});

describe("composeEuerReport sums and empty lines", () => {
  it("leaves every line empty instead of 0,00 when nothing was paid", () => {
    const r = report(2026);

    expect(r.lines.every((line) => line.amountCent === null)).toBe(true);
    expect(r.surplusCent).toBe(0);
  });

  it("keeps a real zero amount as zero", () => {
    const paid = invoice({ payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)] });
    const refunded = invoice({
      number: "RE-2026-0002",
      isCreditNote: true,
      total: -GROSS_19_PERCENT,
      payments: [payment(at(2026, 4, 1), GROSS_19_PERCENT)],
    });
    const r = report(2026, { invoices: [paid, refunded] });

    expect(amount(r, "112")).toBe(0);
    expect(amount(r, "140")).toBe(0);
    expect(amount(r, "159")).toBe(0);
  });

  it("sums the filled income and expense lines and reports the surplus", () => {
    const paid = invoice({ payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)] });
    const bought = expense({ total: 5_950, vatAmount: 950, items: [{ lineTotal: 5_000, vatRate: 19, euerKz: "229" }] });
    const r = report(2026, { invoices: [paid], expenses: [bought] });

    expect(amount(r, "159")).toBe(11_900);
    expect(amount(r, "199")).toBe(5_950);
    expect(r.surplusCent).toBe(5_950);
  });

  it("never fills the lines Zettel does not record", () => {
    const paid = invoice({ payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)] });
    const r = report(2026, { invoices: [paid] });

    for (const kz of ["141", "186", "130"]) expect(amount(r, kz)).toBeNull();
  });
});

describe("composeEuerReport form year", () => {
  it("shows the line numbers of the form for the tax year", () => {
    const line = (r: EuerReport, kz: string) => r.lines.find((l) => l.kz === kz)!.line;

    expect(line(report(2025), "185")).toBe("57");
    expect(line(report(2026), "185")).toBe("58");
    expect(report(2026).formYearExact).toBe(true);
  });

  it("falls back to the nearest known form for other years", () => {
    const r = report(2027);

    expect(r.formYear).toBe(2026);
    expect(r.formYearExact).toBe(false);
    expect(r.lines.find((l) => l.kz === "199")!.line).toBe("76");
  });
});

describe("euerToCsv", () => {
  it("writes a BOM, semicolons, decimal commas and empty cells for empty lines", () => {
    const paid = invoice({ payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)] });
    const csv = euerToCsv(report(2026, { invoices: [paid] }));

    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toContain("Zeile;Kz;Bezeichnung;Betrag (EUR)\r\n");
    expect(csv).toContain("\r\n15;112;Umsatzsteuerpflichtige Betriebseinnahmen (netto);100,00\r\n");
    expect(csv).toContain("\r\n18;141;Vom Finanzamt erstattete und ggf. verrechnete Umsatzsteuer;\r\n");
    expect(csv).toContain("\r\n34;130;AfA auf bewegliche Wirtschaftsgüter;\r\n");
    expect(csv).toContain("Zeile;Kz;Bezeichnung;Betrag (EUR)\r\n8;103;Einkunftsart;3 = Selbständige Arbeit\r\n");
    expect(csv).toContain("\r\n98;219;Steuerpflichtiger Gewinn/Verlust;119,00\r\n107;122;");
    expect(csv.trimEnd().split("\r\n").at(-1)).toMatch(/^108;123;/);
  });

  it("writes negative amounts with a minus sign", () => {
    const creditNote = invoice({
      isCreditNote: true,
      total: -GROSS_19_PERCENT,
      payments: [payment(at(2026, 5, 1), GROSS_19_PERCENT)],
    });

    expect(euerToCsv(report(2026, { invoices: [creditNote] }))).toContain(";-100,00\r\n");
  });
});


describe("Vorgänge", () => {
  const tx = (overrides: Partial<EuerTransaction>): EuerTransaction => ({
    kind: "income",
    amountCent: 11_900,
    vatCent: 1_900,
    taxType: null,
    euerKz: null,
    isKleinunternehmer: false,
    ...overrides,
  });

  it("books other income like an invoice: net to Kz 112, VAT to 140, without VAT to 103, as Kleinunternehmer gross to 111", () => {
    const r = report(2026, {
      transactions: [tx({}), tx({ amountCent: 5_000, vatCent: 0 }), tx({ amountCent: 3_000, vatCent: 0, isKleinunternehmer: true })],
    });
    expect([amount(r, "112"), amount(r, "140"), amount(r, "103"), amount(r, "111")]).toEqual([10_000, 1_900, 5_000, 3_000]);
  });

  it("books an expense on its category's line, net with input VAT, or gross as Kleinunternehmer", () => {
    const r = report(2026, {
      transactions: [
        tx({ kind: "expense", euerKz: "228" }),
        tx({ kind: "expense", amountCent: 1_190, vatCent: 190, isKleinunternehmer: true }),
      ],
    });
    expect([amount(r, "228"), amount(r, "185"), amount(r, "183")]).toEqual([10_000, 1_900, 1_190]);
  });

  it("books VAT payments on Kz 186 and refunds on Kz 141, trade tax as not deductible on Kz 168, no income tax", () => {
    const r = report(2026, {
      transactions: [
        tx({ kind: "tax_payment", amountCent: 40_000, vatCent: 0, taxType: "vat" }),
        tx({ kind: "tax_refund", amountCent: 7_000, vatCent: 0, taxType: "vat" }),
        tx({ kind: "tax_payment", amountCent: 99_000, vatCent: 0, taxType: "income_tax" }),
        tx({ kind: "tax_payment", amountCent: 55_000, vatCent: 0, taxType: "trade_tax" }),
      ],
    });
    expect([amount(r, "186"), amount(r, "141"), amount(r, "168")]).toEqual([40_000, 7_000, 55_000]);
    expect([amount(r, "199"), amount(r, "159"), r.surplusCent]).toEqual([40_000, 7_000, -33_000]);
  });

  it("shows private withdrawals and deposits on Kz 122 and 123 without touching the profit", () => {
    const r = report(2026, {
      transactions: [
        tx({ kind: "private_withdrawal", amountCent: 200_000, vatCent: 0 }),
        tx({ kind: "private_deposit", amountCent: 50_000, vatCent: 0 }),
      ],
    });
    expect([amount(r, "122"), amount(r, "123")]).toEqual([200_000, 50_000]);
    expect([amount(r, "159"), amount(r, "199"), r.surplusCent]).toEqual([null, null, 0]);
    expect(r.lines.find((l) => l.kz === "122")?.line).toBe("107");
  });
});

describe("beschränkt abziehbare Betriebsausgaben", () => {
  const item = (euerKz: string, lineTotal = 10_000) => ({ lineTotal, vatRate: 19, euerKz });

  it("splits Bewirtung 70/30 into Kz 175 and 165, keeps the full input VAT and sums only the 70 %", () => {
    const meal = expense({ total: 11_900, vatAmount: 1_900, items: [item("175")] });
    const r = report(2026, { expenses: [meal] });

    expect([amount(r, "175"), amount(r, "165"), amount(r, "185")]).toEqual([7_000, 3_000, 1_900]);
    expect(amount(r, "199")).toBe(8_900);
  });

  it("splits an odd Bewirtung amount so both parts add up to the amount exactly", () => {
    const meal = expense({ total: 1_000, items: [{ lineTotal: 1_001, vatRate: 0, euerKz: "175" }] });
    const r = report(2026, { expenses: [meal] });

    expect((amount(r, "175") ?? 0) + (amount(r, "165") ?? 0)).toBe(1_001);
  });

  it("splits a Kleinunternehmer's Bewirtung gross", () => {
    const meal = expense({ total: 11_900, vatAmount: 1_900, items: [item("175")] });
    const r = report(2026, { expenses: [meal], isKleinunternehmer: true });

    expect([amount(r, "175"), amount(r, "165"), amount(r, "185")]).toEqual([8_330, 3_570, null]);
  });

  it("books gifts above the limit gross on Kz 164, without input VAT and outside the sum", () => {
    const gift = expense({ total: 23_800, vatAmount: 3_800, items: [item("164"), item("229")] });
    const r = report(2026, { expenses: [gift] });

    expect([amount(r, "164"), amount(r, "229"), amount(r, "185")]).toEqual([11_900, 10_000, 1_900]);
    expect(amount(r, "199")).toBe(11_900);
  });

  it("books deductible gifts on Kz 174 with input VAT", () => {
    const gift = expense({ total: 11_900, vatAmount: 1_900, items: [item("174")] });
    const r = report(2026, { expenses: [gift] });

    expect([amount(r, "174"), amount(r, "185"), amount(r, "199")]).toEqual([10_000, 1_900, 11_900]);
  });

  it("keeps the input VAT of a study that is not deductible (Kz 162)", () => {
    const study = expense({ total: 11_900, vatAmount: 1_900, items: [item("162")] });
    const r = report(2026, { expenses: [study] });

    expect([amount(r, "162"), amount(r, "185"), amount(r, "199")]).toEqual([10_000, 1_900, 1_900]);
  });

  it("books a Vorgang on Kz 168 gross without input VAT", () => {
    const fine = { kind: "expense" as const, amountCent: 11_900, vatCent: 1_900, taxType: null, euerKz: "168", isKleinunternehmer: false };
    const r = report(2026, { transactions: [fine] });

    expect([amount(r, "168"), amount(r, "185"), amount(r, "199")]).toEqual([11_900, null, null]);
  });

  it("lowers Kz 168 by trade tax refunds and warns when it turns negative", () => {
    const refund = { kind: "tax_refund" as const, amountCent: 5_000, vatCent: 0, taxType: "trade_tax" as const, euerKz: null, isKleinunternehmer: false };
    const r = report(2026, { transactions: [refund] });

    expect(amount(r, "168")).toBe(-5_000);
    expect(r.warnings.some((w) => w.includes("Kz 168 ist negativ"))).toBe(true);
  });
});

describe("Pauschalen und Firmenwagen", () => {
  let nextId = 1;
  const entry = (overrides: Partial<FlatRateEntry>): FlatRateEntry => ({
    id: nextId++,
    type: "home_office_day",
    entryDate: at(2026, 3, 31),
    amountCent: 6_000,
    allowanceCent: null,
    quantity: 1,
    listPriceCent: null,
    listPricePercent: null,
    vatBaseCent: null,
    isKleinunternehmer: false,
    ...overrides,
  });

  it("books the Tagespauschale on Kz 163, also as Einlage on Kz 123, capped at 1.260 € a year", () => {
    const r = report(2026, {
      flatRates: [entry({ amountCent: 120_000 }), entry({ amountCent: 12_000, entryDate: at(2026, 12, 31) })],
    });

    expect([amount(r, "163"), amount(r, "123"), amount(r, "199")]).toEqual([126_000, 126_000, 126_000]);
    expect(r.warnings.some((w) => w.includes("1.260 €"))).toBe(true);
  });

  it("books Verpflegung on Kz 171, private car trips on 147 and the Entfernungspauschale on 176", () => {
    const r = report(2026, {
      flatRates: [
        entry({ type: "meals_partial", amountCent: 2_800 }),
        entry({ type: "meals_full", amountCent: 5_600 }),
        entry({ type: "private_car_trips", amountCent: 9_000 }),
        entry({ type: "commute", amountCent: 76_000 }),
      ],
    });

    expect([amount(r, "171"), amount(r, "147"), amount(r, "176"), amount(r, "199")]).toEqual([8_400, 9_000, 76_000, 93_400]);
  });

  it("books the private use of the company car on Kz 106 with VAT on 80 % (Kz 140) and as Entnahme (Kz 122)", () => {
    const r = report(2026, { flatRates: [entry({ type: "company_car_private_use", amountCent: 480_000 })] });

    expect([amount(r, "106"), amount(r, "140"), amount(r, "122"), amount(r, "159")]).toEqual([480_000, 72_960, 552_960, 552_960]);
  });

  it("books the private use of a Kleinunternehmer without VAT", () => {
    const r = report(2026, { flatRates: [entry({ type: "company_car_private_use", amountCent: 480_000, isKleinunternehmer: true })] });

    expect([amount(r, "106"), amount(r, "140"), amount(r, "122")]).toEqual([480_000, null, 480_000]);
  });

  it("subtracts the 0,03 % reduction (Kz 142) from the sum and adds the Entfernungspauschale (Kz 176)", () => {
    const r = report(2026, {
      flatRates: [entry({ type: "company_car_commute", amountCent: 216_000, allowanceCent: 167_200 })],
      transactions: [{ kind: "expense", amountCent: 500_000, vatCent: 0, taxType: null, euerKz: "146", isKleinunternehmer: false }],
    });

    expect([amount(r, "142"), amount(r, "176"), amount(r, "123")]).toEqual([216_000, 167_200, null]);
    expect(amount(r, "199")).toBe(500_000 - 216_000 + 167_200);
  });

  it("shows the note of a line only once it has an amount, and marks Kz 142 as subtracted", () => {
    const empty = report(2026).lines.find((l) => l.kz === "142")!;
    const filled = report(2026, { flatRates: [entry({ type: "company_car_commute", amountCent: 100, allowanceCent: 50 })] }).lines.find(
      (l) => l.kz === "142",
    )!;

    expect([empty.hint, empty.subtracts]).toEqual([undefined, true]);
    expect(filled.hint).toMatch(/0,03/);
  });

  it("warns when the Tagespauschale and a study fall in the same year", () => {
    const r = report(2026, { flatRates: [entry({}), entry({ type: "study_annual", amountCent: 10_500 })] });

    expect(r.warnings.some((w) => w.includes("Tagespauschale und Arbeitszimmer"))).toBe(true);
  });
});

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;

function fixedAsset(overrides: Partial<ReportAsset> = {}): ReportAsset {
  return {
    id: 1,
    name: "Laptop",
    group: "other",
    method: "linear",
    acquiredOn: day(2026, 1, 10),
    contributed: false,
    costCent: 120_000,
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
    disposalIsKleinunternehmer: false,
    ...overrides,
  };
}

describe("composeEuerReport fixed assets", () => {
  const purchase = expense({
    total: 142_800,
    vatAmount: 22_800,
    items: [{ lineTotal: 120_000, vatRate: 19, euerKz: "AV" }],
    hasAsset: true,
  });

  it("counts an asset purchase through the AfA, not as an expense, and keeps its input VAT", () => {
    const r = report(2026, { expenses: [purchase], assets: [fixedAsset()] });

    expect(amount(r, "183")).toBeNull();
    expect(amount(r, "130")).toBe(40_000);
    expect(amount(r, "185")).toBe(22_800);
    expect(amount(r, "199")).toBe(62_800);
  });

  it("leaves a Kleinunternehmer's asset purchase out completely, the gross cost is the asset's", () => {
    const r = report(2026, { expenses: [purchase], isKleinunternehmer: true });

    expect(amount(r, "183")).toBeNull();
    expect(amount(r, "199")).toBeNull();
  });

  it("treats a Vorgang in the asset category like the purchase on an invoice", () => {
    const bought: EuerTransaction = { kind: "expense", amountCent: 142_800, vatCent: 22_800, taxType: null, euerKz: "AV", isKleinunternehmer: false };
    const r = report(2026, { transactions: [bought] });

    expect(amount(r, "183")).toBeNull();
    expect(amount(r, "185")).toBe(22_800);
  });

  it("warns about an asset purchase without an entry in the Anlageverzeichnis", () => {
    const r = report(2026, { expenses: [{ ...purchase, hasAsset: false }] });

    expect(r.warnings.join(" ")).toContain("ohne Eintrag im Anlageverzeichnis");
  });

  it("warns when an expense bought an asset but books it in an ordinary category", () => {
    const r = report(2026, { expenses: [{ ...purchase, items: [{ lineTotal: 120_000, vatRate: 19, euerKz: "228" }] }] });

    expect(r.warnings.join(" ")).toContain("der Kauf zählt doppelt");
  });

  it("fills the AfA lines, the disposal lines and the AVEÜR", () => {
    const sold = fixedAsset({ acquiredOn: day(2025, 3, 15), disposedOn: day(2026, 6, 10), disposalKind: "sale", disposalProceedsCent: 50_000, disposalVatRate: 19 });
    const r = report(2026, { assets: [sold] });

    expect(amount(r, "102")).toBe(50_000);
    expect(amount(r, "140")).toBe(9_500);
    expect(amount(r, "130")).toBe(20_000);
    expect(amount(r, "135")).toBe(66_667);
    expect(amount(r, "159")).toBe(59_500);
    expect(amount(r, "199")).toBe(86_667);
    expect(r.aveur.map((s) => s.title)).toEqual(["Andere bewegliche Wirtschaftsgüter (z. B. Computer, Maschinen)", "Summen"]);
  });
});

describe("composeEuerReport Kostendeckelung", () => {
  const privateUse = (amountCent: number): FlatRateEntry => ({
    id: 1,
    type: "company_car_private_use",
    entryDate: day(2026, 12, 31),
    amountCent,
    allowanceCent: null,
    quantity: 12,
    listPriceCent: null,
    listPricePercent: null,
    vatBaseCent: null,
    isKleinunternehmer: true,
  });
  const carCosts = (lineTotal: number) =>
    expense({ total: lineTotal, items: [{ lineTotal, vatRate: 0, euerKz: "146" }], isKleinunternehmer: false });
  const car = fixedAsset({ group: "vehicle", drive: "combustion", costCent: 1_200_000, usefulLifeYears: 6, acquiredOn: day(2026, 1, 1) });

  it("caps the private use at the car costs plus the car's AfA and lowers the Entnahme with it", () => {
    // Costs 1.000 € + AfA 2.000 € = 3.000 € < 4.800 € by the 1-%-Regel.
    const r = report(2026, { expenses: [carCosts(100_000)], assets: [car], flatRates: [privateUse(480_000)] });

    expect(amount(r, "106")).toBe(300_000);
    expect(amount(r, "122")).toBe(300_000);
    expect(r.warnings.join(" ")).toContain("Kostendeckelung");
    expect(r.warnings.join(" ")).not.toContain("Umsatzsteuer");
  });

  it("points at the VAT, which then needs an estimate, when the private use carried VAT", () => {
    const taxed = { ...privateUse(480_000), isKleinunternehmer: false };
    const r = report(2026, { expenses: [carCosts(100_000)], assets: [car], flatRates: [taxed] });

    expect(r.warnings.join(" ")).toContain("UStAE 15.23 Abs. 5");
  });

  it("leaves the private use when the costs are higher", () => {
    const r = report(2026, { expenses: [carCosts(400_000)], assets: [car], flatRates: [privateUse(480_000)] });

    expect(amount(r, "106")).toBe(480_000);
    expect(r.warnings.join(" ")).not.toContain("Kostendeckelung");
  });

  it("does not cap without a car in the Anlageverzeichnis or leasing costs: the costs are unknown", () => {
    const r = report(2026, { expenses: [carCosts(100_000)], flatRates: [privateUse(480_000)] });

    expect(amount(r, "106")).toBe(480_000);
  });

  it("caps a leased car at its costs", () => {
    const leasing = expense({ total: 200_000, items: [{ lineTotal: 200_000, vatRate: 0, euerKz: "144" }] });
    const r = report(2026, { expenses: [leasing], flatRates: [privateUse(480_000)] });

    expect(amount(r, "106")).toBe(200_000);
  });

  it("does not cap with two cars, it cannot tell whose costs they are", () => {
    const r = report(2026, { expenses: [carCosts(100_000)], assets: [car, { ...car, id: 2 }], flatRates: [privateUse(480_000)] });

    expect(amount(r, "106")).toBe(480_000);
    expect(r.warnings.join(" ")).toContain("Mehrere Fahrzeuge");
  });
});

describe("composeEuerReport expenses paid in parts", () => {
  const software = { lineTotal: 10_000, vatRate: 19, euerKz: "228" };
  const unmapped = { lineTotal: 5_000, vatRate: 19, euerKz: null };
  const twoItems = { total: 17_850, vatAmount: 2_850, items: [software, unmapped] };

  it("counts two payments in the year like one payment of the whole", () => {
    const whole = report(2026, { expenses: [expense({ ...twoItems, payments: [payment(at(2026, 3, 1), 17_850)] })] });
    const parts = report(2026, {
      expenses: [expense({ ...twoItems, payments: [payment(at(2026, 3, 1), 7_000), payment(at(2026, 5, 1), 10_850)] })],
    });

    expect(parts.lines).toEqual(whole.lines);
  });

  it("counts the share paid in each year, and the years add up to the expense", () => {
    const paidOverTwoYears = expense({
      ...twoItems,
      payments: [payment(at(2026, 12, 1), 5_950), payment(at(2027, 1, 15), 11_900)],
    });
    const first = report(2026, { expenses: [paidOverTwoYears] });
    const second = report(2027, { expenses: [paidOverTwoYears] });

    expect(amount(first, "228")).toBe(3_333);
    expect(amount(first, "183")).toBe(1_667);
    expect(amount(first, "185")).toBe(950);
    expect(amount(first, "199")).toBe(5_950);
    expect(amount(second, "228")).toBe(6_667);
    expect(amount(second, "183")).toBe(3_333);
    expect(amount(second, "185")).toBe(1_900);
    expect(amount(second, "199")).toBe(11_900);
  });

  it("leaves out an expense whose payments all fall into another year", () => {
    const paidBefore = expense({ ...twoItems, payments: [payment(at(2025, 12, 20), 17_850)] });

    expect(amount(report(2026, { expenses: [paidBefore] }), "199")).toBeNull();
  });

  it("does not count more than the expense when it was overpaid", () => {
    const overpaid = expense({ ...twoItems, payments: [payment(at(2026, 3, 1), 17_850), payment(at(2026, 4, 1), 100)] });

    expect(amount(report(2026, { expenses: [overpaid] }), "199")).toBe(17_850);
  });

  it("counts an expense of 0,00 € whose items cancel out in the year of its payment", () => {
    const credited = expense({
      total: 0,
      items: [software, { lineTotal: -10_000, vatRate: 19, euerKz: null }],
      vatAmount: 0,
      payments: [payment(at(2026, 4, 1), 0)],
    });
    const r = report(2026, { expenses: [credited] });

    expect(amount(r, "228")).toBe(10_000);
    expect(amount(r, "183")).toBe(-10_000);
    expect(amount(report(2027, { expenses: [credited] }), "228")).toBeNull();
  });

  it("counts the paid share gross for a Kleinunternehmer", () => {
    const half = expense({ ...twoItems, isKleinunternehmer: true, payments: [payment(at(2026, 6, 1), 8_925)] });
    const r = report(2026, { expenses: [half] });

    expect(amount(r, "228")).toBe(5_950);
    expect(amount(r, "183")).toBe(2_975);
    expect(amount(r, "185")).toBeNull();
  });
});

describe("euerToCsv with the Anlage AVEÜR", () => {
  it("appends the AVEÜR rows after the EÜR", () => {
    const csv = euerToCsv(report(2026, { assets: [fixedAsset()] }));

    expect(csv).toContain("\r\n\r\nAnlage AVEÜR\r\nZeile;Kz;Bezeichnung;Betrag (EUR)\r\n");
    expect(csv).toContain("\r\n57;422;Andere bewegliche Wirtschaftsgüter (z. B. Computer, Maschinen): Summe Zugänge;1200,00\r\n");
    expect(csv).toContain("\r\n63;490;Summen: Summe AfA aller beweglichen Wirtschaftsgüter;400,00\r\n");
  });
});

describe("Allgemeine Angaben", () => {
  const generalText = (r: EuerReport, kz: string) => r.general.find((row) => row.kz === kz)?.text;

  it.each([
    ["freelancer", "3 = Selbständige Arbeit"],
    ["trade", "2 = Gewerbebetrieb"],
  ] as const)("derives the Einkunftsart of a %s", (legalForm, text) => {
    expect(generalText(report(2026, { legalForm }), "103")).toBe(text);
  });

  it.each([2025, 2026])("names the taxpayer as the Betriebsinhaber in line 9 of %i", (year) => {
    const owner = report(year).general.find((row) => row.kz === "104");
    expect(owner).toMatchObject({ line: "9", text: "1 = Steuerpflichtige Person" });
    // The Anleitung allows another value only to spouses filing the Anlage under the Steuernummer of their joint return.
    expect(owner?.hint).toContain("unter derselben Steuernummer wie die Einkommensteuererklärung");
  });

  it("answers the land question from sales and withdrawals of land and buildings in the year", () => {
    const sold = fixedAsset({ group: "land", method: "none", disposedOn: day(2026, 6, 1), disposalKind: "sale" });
    const withdrawn = fixedAsset({ group: "office_building", method: "building", disposedOn: day(2026, 6, 1), disposalKind: "withdrawal" });

    expect(generalText(report(2026, { assets: [sold] }), "120")).toBe("1 = Ja");
    expect(generalText(report(2026, { assets: [withdrawn] }), "120")).toBe("1 = Ja");
  });

  it.each([
    ["without a disposal", fixedAsset({ group: "land", method: "none" })],
    ["for a sale in the year before", fixedAsset({ group: "land", method: "none", disposedOn: day(2025, 12, 31), disposalKind: "sale" })],
    ["for a demolished building", fixedAsset({ group: "building", method: "building", disposedOn: day(2026, 6, 1), disposalKind: "scrapped" })],
    ["for a sold laptop", fixedAsset({ disposedOn: day(2026, 6, 1), disposalKind: "sale" })],
  ])("answers no %s", (_, asset) => {
    expect(generalText(report(2026, { assets: [asset] }), "120")).toBe("2 = Nein");
  });
});

describe("Ermittlung des Gewinns", () => {
  it("ends with the surplus as the taxable profit (Kz 219)", () => {
    const paid = invoice({ payments: [payment(at(2026, 3, 1), GROSS_19_PERCENT)] });
    const r = report(2026, { invoices: [paid], expenses: [expense({ total: 5_000, items: [{ lineTotal: 5_000, vatRate: 0, euerKz: "183" }] })] });

    expect(r.profit.find((row) => row.kz === "219")?.amountCent).toBe(r.surplusCent);
    expect(r.surplusCent).toBe(GROSS_19_PERCENT - 5_000);
  });
});
