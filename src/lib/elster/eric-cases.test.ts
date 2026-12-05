/**
 * Writes the returns Zettel sends (Voranmeldung, Umsatzsteuererklärung, Anlage EÜR, Zusammenfassende Meldung) as ERiC submissions for the ERiC acceptance test in Rust
 * (`cargo test --manifest-path src-tauri/Cargo.toml eric_accepts -- --ignored`, see docs/elster-eric.md).
 * Runs only with ZETTEL_ERIC_CASES set to the folder the Rust test reads.
 */
// @ts-expect-error The project has no @types/node; this generator only runs under Vitest on Node.
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Settings } from "$lib/db/schema";
import type { UstvaReport, UstvaRow, UstvaSummary, VatFigures } from "$lib/reports/ustva";
import { vatAnnualReturnOf } from "$lib/reports/vat-annual";
import type { VatPeriod } from "$lib/reports/vat-period";
import type { ReportAsset } from "$lib/assets/aveur";
import { ASSET_GROUPS, type AssetGroup } from "$lib/assets/rules";
import { composeEuerReport, type EuerReport } from "$lib/reports/euer";
import { euerProfitRows } from "$lib/reports/euer-form";
import type { ZmLine, ZmPeriod } from "$lib/reports/zm";
import { euerSubmission, ustSubmission, ustvaSubmission, zmSubmission, type EricSubmission } from "./eric";
import { euerXmlProblems } from "./euer-xml";
import { zmXmlProblems, type ZmXmlInput } from "./zm-xml";

const ENV = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const CASES_DIR = ENV.ZETTEL_ERIC_CASES;
/** ERiC rejects test cases with the example ID; the Rust test puts the real one into the envelope only. */
const KZ09_ID = ENV.ERIC_HERSTELLER_ID ?? "00000";

const SETTINGS = {
  companyName: "Müller IT-Services",
  ownerName: "Jana Müller",
  street: "Testgasse 13",
  postalCode: "10115",
  city: "Berlin",
  phone: "030 1234567",
  email: "jana@example.de",
  taxNumber: "97/815/08154",
  taxOfficeState: "BE",
  vatAccounting: "accrual",
  economicId: "DE123456788-00001",
  businessActivity: "Softwareentwicklung",
  legalForm: "freelancer",
  elsterLegalForm: null,
} as Settings;

function row(kz: string, amount: number, wholeEuros = true): UstvaRow {
  return { kz, label: "", amount, wholeEuros, computedFrom: "" };
}

type Case = { name: string; period: VatPeriod; rows: UstvaRow[]; payableCent: number; isCorrection?: boolean; kleinunternehmer?: true };

const CASES: Case[] = [
  { name: "2024-month", period: { year: 2024, kind: "month", index: 3 }, rows: [row("81", 1_000_000), row("86", 200_000), row("66", 50_000, false)], payableCent: 154_000 },
  {
    name: "2025-quarter-correction-13b",
    period: { year: 2025, kind: "quarter", index: 2 },
    rows: [row("81", 500_000), row("46", 100_000), row("47", 19_000, false), row("84", 20_000), row("85", 3_800, false), row("67", 22_800, false)],
    payableCent: 95_000,
    isCorrection: true,
  },
  {
    name: "2026-december-acquisition-special-prepayment",
    period: { year: 2026, kind: "month", index: 12 },
    rows: [row("81", 1_000_000), row("89", 50_000), row("93", 10_000), row("61", 10_200, false), row("39", 34_500, false)],
    payableCent: 155_500,
  },
  {
    name: "2026-refund-eu-and-exports",
    period: { year: 2026, kind: "quarter", index: 1 },
    rows: [row("41", 300_000), row("43", 120_000), row("21", 80_000), row("66", 45_678, false)],
    payableCent: -45_678,
  },
  {
    name: "2025-kleinunternehmer-13b-with-kz48",
    period: { year: 2025, kind: "quarter", index: 2 },
    rows: [row("46", 24_000), row("47", 4_560, false), row("48", 64_000)],
    payableCent: 4_560,
    kleinunternehmer: true,
  },
  {
    name: "2026-kleinunternehmer-acquisition",
    period: { year: 2026, kind: "month", index: 5 },
    rows: [row("89", 30_000), row("93", 10_000), row("48", 120_000)],
    payableCent: 6_400,
    kleinunternehmer: true,
  },
  {
    name: "2026-kleinunternehmer-discount-only",
    period: { year: 2026, kind: "quarter", index: 1 },
    rows: [row("66", -3_800, false)],
    payableCent: 3_800,
    kleinunternehmer: true,
  },
  {
    name: "2025-switch-period",
    period: { year: 2025, kind: "quarter", index: 3 },
    rows: [row("81", 400_000), row("48", 150_000), row("66", 2_000, false)],
    payableCent: 74_000,
  },
];

function submissionOf(c: Case): EricSubmission {
  const report: UstvaReport = { period: c.period, dateFrom: 0, dateTo: 0, vatAccounting: "accrual", rows: c.rows };
  const summary: UstvaSummary = c.kleinunternehmer
    ? { kind: "kleinunternehmerOwing", payableCent: c.payableCent }
    : { kind: "computed", outputVatCent: 0, inputVatCent: 0, payableCent: c.payableCent };
  return ustvaSubmission({ report, summary, settings: SETTINGS, isCorrection: c.isCorrection ?? false, createdOn: new Date(2026, 11, 3) }, KZ09_ID);
}

type UstCase = {
  name: string;
  year: number;
  figures: Partial<VatFigures>;
  prepaymentsCent: number;
  cash?: true;
  isCorrection?: true;
  kleinunternehmerOnly?: true;
  switchedOn?: Date;
};

const NO_FIGURES: VatFigures = {
  domestic: { net19: 0, net7: 0, computedFrom: () => "" },
  assetSaleBase: 0,
  withdrawalBase: 0,
  privateUseBase: 0,
  outgoing: { net19: 0, net7: 0, netIntraEuGoods: 0, netIntraEuServices: 0, netExportGoods: 0, netThirdCountryServices: 0 },
  smallBusinessNet: 0,
  purchases: {
    netIntraEu: 0,
    netThirdCountry: 0,
    taxIntraEu: 0,
    taxThirdCountry: 0,
    deductibleTax: 0,
    netEuAcquisition: { 19: 0, 7: 0 },
    netDeductibleEuAcquisition: { 19: 0, 7: 0 },
  },
  inputVat: 0,
};

const UST_CASES: UstCase[] = [
  {
    name: "ust-2025-regular-everything",
    year: 2025,
    figures: {
      domestic: { net19: 5_000_050, net7: 200_000, computedFrom: () => "" },
      assetSaleBase: 80_000,
      withdrawalBase: 50_000,
      privateUseBase: 120_099,
      outgoing: { net19: 0, net7: 0, netIntraEuGoods: 300_000, netIntraEuServices: 150_000, netExportGoods: 100_000, netThirdCountryServices: 80_000 },
      purchases: {
        netIntraEu: 100_000,
        netThirdCountry: 40_000,
        taxIntraEu: 19_000,
        taxThirdCountry: 7_600,
        deductibleTax: 26_600,
        netEuAcquisition: { 19: 50_000, 7: 10_000 },
        netDeductibleEuAcquisition: { 19: 50_000, 7: 10_000 },
      },
      inputVat: 450_012,
    },
    prepaymentsCent: 800_000,
  },
  {
    name: "ust-2026-cash-refund-correction",
    year: 2026,
    figures: { domestic: { net19: 1_000_000, net7: 0, computedFrom: () => "" }, inputVat: 230_000 },
    prepaymentsCent: 10_000,
    cash: true,
    isCorrection: true,
  },
  {
    name: "ust-2025-kleinunternehmer-13b",
    year: 2025,
    figures: {
      smallBusinessNet: 1_500_000,
      purchases: { ...NO_FIGURES.purchases, netIntraEu: 30_000, taxIntraEu: 5_700 },
    },
    prepaymentsCent: 5_700,
    kleinunternehmerOnly: true,
  },
  {
    name: "ust-2025-output-equals-input",
    year: 2025,
    figures: { domestic: { net19: 1_000_000, net7: 0, computedFrom: () => "" }, inputVat: 190_000 },
    prepaymentsCent: 0,
  },
  {
    name: "ust-2026-tax-free-only",
    year: 2026,
    figures: { outgoing: { ...NO_FIGURES.outgoing, netIntraEuServices: 900_000, netExportGoods: 250_000 }, inputVat: 12_345 },
    prepaymentsCent: -12_345,
  },
  {
    name: "ust-2025-credit-notes-exceed-sales",
    year: 2025,
    figures: { domestic: { net19: -150_000, net7: 0, computedFrom: () => "" }, inputVat: 5_000 },
    prepaymentsCent: -30_000,
  },
  {
    name: "ust-2026-switch-year",
    year: 2026,
    figures: { domestic: { net19: 2_000_000, net7: 0, computedFrom: () => "" }, smallBusinessNet: 800_000, inputVat: 120_000 },
    prepaymentsCent: 260_000,
    switchedOn: new Date(2026, 6, 1),
  },
  {
    name: "ust-2025-switch-without-regular-sales",
    year: 2025,
    figures: { smallBusinessNet: 800_000, inputVat: 0 },
    prepaymentsCent: 0,
    switchedOn: new Date(2025, 6, 1),
  },
];

function ustSubmissionOf(c: UstCase): EricSubmission {
  const vatReturn = vatAnnualReturnOf({
    year: c.year,
    figures: { ...NO_FIGURES, ...c.figures },
    vatAccounting: c.cash ? "cash" : "accrual",
    switchedOn: c.switchedOn ? c.switchedOn.getTime() / 1000 : null,
    prepaymentsCent: c.prepaymentsCent,
    kleinunternehmerOnly: c.kleinunternehmerOnly ?? false,
    partlyKleinunternehmer: c.switchedOn !== undefined,
  });
  const settings = { ...SETTINGS, vatAccounting: c.cash ? "cash" : "accrual" } as Settings;
  return ustSubmission({ vatReturn, settings, isCorrection: c.isCorrection ?? false });
}

const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime() / 1000;

function asset(patch: Partial<ReportAsset>): ReportAsset {
  return {
    id: 1,
    name: "Anlagegut",
    group: "office",
    method: "linear",
    acquiredOn: day(2023, 3, 1),
    contributed: false,
    costCent: 180_000,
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
    ...patch,
  };
}

/** Method and figures each asset group takes; office and other carry a § 7g Sonderabschreibung. */
const ASSET_KIND: Record<AssetGroup, Partial<ReportAsset>> = {
  land: { method: "none", usefulLifeYears: null },
  building: { method: "building", usefulLifeYears: null, buildingRateBp: 300 },
  office_land: { method: "none", usefulLifeYears: null },
  office_building: { method: "building", usefulLifeYears: null, buildingRateBp: 300 },
  intangible: { method: "linear", usefulLifeYears: 5 },
  vehicle: { method: "linear", usefulLifeYears: 6, drive: "combustion" },
  office: { method: "linear", usefulLifeYears: 10, specialDepreciation: [{ year: 2025, amountCent: 200_000 }] },
  other: { method: "linear", usefulLifeYears: 10, specialDepreciation: [{ year: 2025, amountCent: 200_000 }] },
};

type EuerCase = {
  name: string;
  amounts: Record<string, number>;
  assets?: ReportAsset[];
  legalForm: Settings["legalForm"];
  settings?: Partial<Settings>;
};

/** The report Zettel composes for the assets, with the income and expense lines of the case on top. */
function euerReportOf(c: EuerCase): EuerReport {
  const base = composeEuerReport({
    year: 2025,
    invoices: [],
    expenses: [],
    transactions: [],
    flatRates: [],
    assets: c.assets ?? [],
    from: day(2025, 1, 1),
    to: day(2026, 1, 1) - 1,
    legalForm: c.legalForm,
  });
  const lines = base.lines.map((line) => ({ ...line, amountCent: c.amounts[line.kz] ?? line.amountCent }));
  const sum = (kind: string) =>
    lines.filter((l) => l.kind === kind).reduce((total, l) => total + (l.subtracts ? -1 : 1) * (l.amountCent ?? 0), 0);
  const income = sum("income");
  const expense = sum("expense");
  return {
    ...base,
    lines: lines.map((l) => (l.kz === "159" ? { ...l, amountCent: income } : l.kz === "199" ? { ...l, amountCent: expense } : l)),
    profit: euerProfitRows(base.formYear, income, expense),
    surplusCent: income - expense,
  };
}

const EUER_CASES: EuerCase[] = [
  {
    name: "euer-2025-freelancer-assets",
    legalForm: "freelancer",
    amounts: {
      "112": 5_000_000, "140": 950_000, "141": 30_000,
      "110": 200_000, "280": 60_000, "228": 120_000, "229": 30_000, "185": 150_000, "186": 600_000,
      "174": 10_000, "164": 8_000, "175": 14_000, "165": 6_000, "171": 28_000, "163": 126_000,
      "146": 40_000, "176": 90_000, "122": 2_000_000, "123": 100_000,
    },
    assets: [
      asset({ id: 1, name: "Laptop" }),
      asset({ id: 2, name: "E-Auto", group: "vehicle", acquiredOn: day(2024, 6, 1), costCent: 3_000_000, usefulLifeYears: 6, drive: "electric" }),
      asset({ id: 3, name: "Monitore", method: "pool", acquiredOn: day(2025, 2, 1), costCent: 60_000, usefulLifeYears: null }),
      asset({ id: 4, name: "Regal", group: "other", method: "gwg", acquiredOn: day(2025, 4, 1), costCent: 40_000, usefulLifeYears: null }),
    ],
    settings: { economicId: "DE123456788-00001" },
  },
  {
    name: "euer-2025-trade-loss-kleinunternehmer",
    legalForm: "trade",
    amounts: { "111": 800_000, "100": 500_000, "150": 360_000, "183": 120_000, "224": 90_000 },
    settings: { elsterLegalForm: "110", economicId: "" },
  },
  { name: "euer-2025-minimal", legalForm: "freelancer", amounts: { "112": 1_000_000, "140": 190_000, "110": 1_000 } },
  {
    name: "euer-2025-every-line-and-asset-group",
    legalForm: "trade",
    amounts: {
      "111": 200_000, "112": 6_000_000, "103": 150_000, "140": 1_140_000, "141": 20_000, "106": 360_000, "108": 40_000,
      "100": 800_000, "110": 300_000, "150": 600_000, "280": 90_000, "221": 70_000, "281": 50_000, "194": 120_000,
      "228": 80_000, "229": 40_000, "224": 60_000, "185": 400_000, "186": 700_000, "183": 30_000,
      "164": 5_000, "174": 3_000, "165": 9_000, "175": 21_000, "171": 28_000, "172": 120_000, "162": 30_000,
      "177": 10_000, "168": 20_000, "144": 240_000, "145": 110_000, "146": 90_000, "147": 30_000, "142": 70_000,
      "176": 50_000, "122": 3_000_000, "123": 200_000,
    },
    assets: [
      asset({ id: 1, name: "Grundstück", group: "land", method: "none", acquiredOn: day(2020, 5, 1), costCent: 5_000_000, usefulLifeYears: null, disposedOn: day(2025, 9, 1), disposalKind: "sale", disposalProceedsCent: 6_000_000, disposalVatRate: 0 }),
      asset({ id: 2, name: "Lagerhalle", group: "building", method: "building", acquiredOn: day(2022, 1, 15), costCent: 20_000_000, usefulLifeYears: null, buildingRateBp: 300 }),
      asset({ id: 3, name: "Arbeitszimmer Boden", group: "office_land", method: "none", acquiredOn: day(2022, 1, 15), costCent: 1_000_000, usefulLifeYears: null }),
      asset({ id: 4, name: "Arbeitszimmer", group: "office_building", method: "building", acquiredOn: day(2022, 1, 15), costCent: 3_000_000, usefulLifeYears: null, buildingRateBp: 300 }),
      asset({ id: 5, name: "Software", group: "intangible", acquiredOn: day(2024, 4, 1), costCent: 300_000 }),
      asset({ id: 6, name: "Transporter", group: "vehicle", acquiredOn: day(2025, 2, 1), costCent: 4_000_000, usefulLifeYears: 6, drive: "combustion", specialDepreciation: [{ year: 2025, amountCent: 400_000 }] }),
      asset({ id: 7, name: "Laptop", acquiredOn: day(2023, 3, 1) }),
      asset({ id: 8, name: "Drucker", acquiredOn: day(2022, 6, 1), costCent: 120_000, disposedOn: day(2025, 5, 1), disposalKind: "sale", disposalProceedsCent: 20_000, disposalVatRate: 19 }),
      asset({ id: 9, name: "Maschine", group: "other", method: "degressive", acquiredOn: day(2025, 8, 1), costCent: 1_000_000, usefulLifeYears: 10 }),
      ...[2021, 2022, 2023, 2024, 2025].map((year, i) =>
        asset({ id: 10 + i, name: `Sammelposten ${year}`, method: "pool", acquiredOn: day(year, 3, 1), costCent: 60_000, usefulLifeYears: null }),
      ),
      asset({ id: 15, name: "Stuhl", group: "other", method: "gwg", acquiredOn: day(2025, 4, 1), costCent: 50_000, usefulLifeYears: null }),
    ],
  },
  {
    name: "euer-2025-asset-additions-and-disposals",
    legalForm: "freelancer",
    amounts: { "112": 2_000_000, "140": 380_000 },
    assets: ASSET_GROUPS.flatMap((group, i) => {
      const kind = ASSET_KIND[group];
      return [
        asset({ ...kind, id: 2 * i + 1, name: `Zugang ${group}`, group, acquiredOn: day(2025, 3, 1), costCent: 2_400_000 }),
        asset({
          ...kind,
          id: 2 * i + 2,
          name: `Abgang ${group}`,
          group,
          acquiredOn: day(2023, 1, 1),
          costCent: 2_400_000,
          disposedOn: day(2025, 10, 1),
          disposalKind: "withdrawal",
          disposalProceedsCent: 1_000_000,
          disposalVatRate: 19,
        }),
      ];
    }),
  },
];

function euerSubmissionOf(c: EuerCase): EricSubmission {
  const settings = { ...SETTINGS, legalForm: c.legalForm, ...c.settings } as Settings;
  return euerSubmission({ report: euerReportOf(c), settings });
}

const ZM_SETTINGS = { ...SETTINGS, country: "DE", vatId: "DE123456788" } as Settings;
const zmLine = (vatId: string, kind: ZmLine["kind"], euros: number): ZmLine => ({
  countryCode: vatId.slice(0, 2),
  vatNumber: vatId.slice(2),
  kind,
  amountCent: euros * 100,
});
const zmPeriod = (firstMonth: number, lastMonth: number): ZmPeriod => ({ year: 2025, firstMonth, lastMonth });

type ZmCase = { name: string; period: ZmPeriod; lines: ZmLine[]; filedLines?: ZmLine[] };

const ZM_CASES: ZmCase[] = [
  {
    name: "zm-2025-q3-goods-and-services",
    period: zmPeriod(7, 9),
    lines: [zmLine("PL5630292567", "L", 12_345), zmLine("DK13585627", "S", 4_800), zmLine("ATU13585627", "S", -120)],
  },
  { name: "zm-2025-two-months-april-may", period: zmPeriod(4, 5), lines: [zmLine("FR40303265045", "L", 61_000)] },
  { name: "zm-2025-month-november", period: zmPeriod(11, 11), lines: [zmLine("NL004495445B01", "L", 18_000), zmLine("XI123456789", "L", 900)] },
  {
    name: "zm-2025-q2-berichtigt",
    period: zmPeriod(4, 6),
    filedLines: [zmLine("PL5630292567", "L", 12_345), zmLine("DK13585627", "S", 4_800)],
    lines: [zmLine("PL5630292567", "L", 11_000)],
  },
];

function zmInputOf(c: ZmCase): ZmXmlInput {
  return { report: { period: c.period, lines: c.lines, problems: [], periodHints: [] }, filedLines: c.filedLines ?? null, settings: ZM_SETTINGS };
}

describe.skipIf(!CASES_DIR)("ERiC acceptance cases", () => {
  it("writes each Voranmeldung, and a broken one as negative control", () => {
    const dir = CASES_DIR as string;
    mkdirSync(dir, { recursive: true });
    for (const c of CASES) {
      writeFileSync(`${dir}/${c.name}.json`, JSON.stringify({ expectValid: true, submission: submissionOf(c) }));
    }
    const valid = submissionOf(CASES[1]);
    const broken = { ...valid, payload: valid.payload.replace(/ *<Kz46>[^<]*<\/Kz46>\n/, "") };
    expect(broken.payload).not.toBe(valid.payload);
    writeFileSync(`${dir}/negative-kz47-without-kz46.json`, JSON.stringify({ expectValid: false, submission: broken }));
  });

  it("writes each Umsatzsteuererklärung, and one without the required Vorauszahlungssoll as negative control", () => {
    const dir = CASES_DIR as string;
    for (const c of UST_CASES) {
      writeFileSync(`${dir}/${c.name}.json`, JSON.stringify({ expectValid: true, submission: ustSubmissionOf(c) }));
    }
    const valid = ustSubmissionOf(UST_CASES[0]);
    const broken = { ...valid, payload: valid.payload.replace(/ *<E3011301>[^<]*<\/E3011301>\n/, "") };
    expect(broken.payload).not.toBe(valid.payload);
    writeFileSync(`${dir}/negative-ust-without-prepayments.json`, JSON.stringify({ expectValid: false, submission: broken }));
  });

  it("writes each Anlage EÜR, and one without the Art des Betriebs as negative control", () => {
    const dir = CASES_DIR as string;
    for (const c of EUER_CASES) {
      expect(euerXmlProblems({ report: euerReportOf(c), settings: { ...SETTINGS, legalForm: c.legalForm, ...c.settings } as Settings })).toEqual([]);
      writeFileSync(`${dir}/${c.name}.json`, JSON.stringify({ expectValid: true, submission: euerSubmissionOf(c) }));
    }
    const valid = euerSubmissionOf(EUER_CASES[2]);
    const broken = { ...valid, payload: valid.payload.replace(/ *<E6000017>[^<]*<\/E6000017>\n/, "") };
    expect(broken.payload).not.toBe(valid.payload);
    writeFileSync(`${dir}/negative-euer-without-business-activity.json`, JSON.stringify({ expectValid: false, submission: broken }));
  });

  it("writes each Zusammenfassende Meldung, and one with a Northern Irish number for a service as negative control", () => {
    const dir = CASES_DIR as string;
    for (const c of ZM_CASES) {
      expect(zmXmlProblems(zmInputOf(c))).toEqual([]);
      writeFileSync(`${dir}/${c.name}.json`, JSON.stringify({ expectValid: true, submission: zmSubmission(zmInputOf(c)) }));
    }
    const broken = zmSubmission(zmInputOf({ name: "", period: zmPeriod(1, 3), lines: [zmLine("XI123456789", "S", 500)] }));
    writeFileSync(`${dir}/negative-zm-northern-ireland-service.json`, JSON.stringify({ expectValid: false, submission: broken }));
  });
});
