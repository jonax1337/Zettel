/**
 * Umsatzsteuererklärung (Vordruck USt 2 A, roadmap 3.6) as a filling aid: the lines and Kennzahlen Zettel can
 * fill, in the order of the form, from the Belege of the whole year. The Bemessungsgrundlagen are truncated
 * to whole euros once for the year, as the form asks, so they can differ by a few euros from the sum of the
 * Voranmeldungen; the tax on them is the rate of the whole euros, as ELSTER computes it. The § 13b tax and all
 * Vorsteuer keep the cents of the Belege, like in the Voranmeldung. The Vorauszahlungssoll is the sum of the
 * year's Voranmeldungen before the deduction of a Sondervorauszahlung, which the line includes.
 *
 * Lines follow the field `Vordruckzeile` of the ERiC Jahresdokumentation (E50) for 2025 and 2026. Who files:
 * everybody taxed regularly for some part of the year; a Kleinunternehmer for the whole year only with tax on
 * § 13b purchases or an innergemeinschaftlicher Erwerb (§ 18 Abs. 4a, § 19 Abs. 1 Satz 2 UStG).
 */
import { periodForYear } from "$lib/dashboard/period";
import {
  isKleinunternehmerThroughout,
  isRegularThroughout,
  listKleinunternehmerPeriods,
  type KleinunternehmerPeriod,
} from "$lib/db/kleinunternehmer";
import { loadSettings } from "$lib/db/queries";
import { latestAnnualFilings, type AnnualFiledValues } from "$lib/db/annual-filings";
import { CSV_LINE_BREAK, escapeCsvField, UTF8_BOM } from "$lib/utils/csv";
import { sameAnnualFiledValues } from "./euer-filing";
import { formatDate } from "$lib/utils/date";
import {
  acquisitionTaxCent,
  acquisitionTaxSumCent,
  loadUstvaPeriods,
  loadVatFigures,
  payableOf,
  truncateToWholeEuros,
  type VatAccounting,
  type VatFigures,
} from "./ustva";
import { vatPeriodKind, vatPeriodsOfYear } from "./vat-period";

export const VAT_RETURN_YEARS = [2025, 2026] as const;
export type VatReturnFormYear = (typeof VAT_RETURN_YEARS)[number];

const STANDARD_RATE = 19;
const REDUCED_RATE = 7;
const CENTS_PER_EURO = 100;

export type VatReturnLineKey = LineKey;

type LineKey =
  | "switchDate"
  | "accounting"
  | "supplies19"
  | "withdrawals19"
  | "privateUse19"
  | "supplies7"
  | "suppliesTaxSum"
  | "intraEuSupplies"
  | "exports"
  | "smallBusinessSupplies"
  | "euAcquisition19"
  | "euAcquisition7"
  | "euAcquisitionTaxSum"
  | "reverseChargeEu"
  | "reverseChargeOther"
  | "reverseChargeTaxSum"
  | "nonTaxableEuServices"
  | "otherNonTaxable"
  | "inputVat"
  | "inputVatEuAcquisition"
  | "inputVatReverseCharge"
  | "inputVatSum"
  | "suppliesTax"
  | "euAcquisitionTax"
  | "reverseChargeTax"
  | "subtotal"
  | "deductible"
  | "remainingAmount"
  | "taxOrSurplus"
  | "remaining"
  | "prepayments"
  | "balance";

/** Vordruckzeile per field, from the ERiC Jahresdokumentation USt 2 A. */
const LINES: Record<VatReturnFormYear, Record<LineKey, number>> = {
  2025: {
    switchDate: 16, accounting: 19, supplies19: 22, withdrawals19: 23, privateUse19: 24, supplies7: 25,
    suppliesTaxSum: 37, intraEuSupplies: 38, exports: 41, smallBusinessSupplies: 48, euAcquisition19: 51, euAcquisition7: 52, euAcquisitionTaxSum: 56,
    reverseChargeEu: 65, reverseChargeOther: 67, reverseChargeTaxSum: 68, nonTaxableEuServices: 74,
    otherNonTaxable: 75, inputVat: 79, inputVatEuAcquisition: 80, inputVatReverseCharge: 83, inputVatSum: 87,
    suppliesTax: 103, euAcquisitionTax: 104, reverseChargeTax: 107, subtotal: 108, deductible: 109,
    remainingAmount: 111, taxOrSurplus: 116, remaining: 118, prepayments: 119, balance: 120,
  },
  2026: {
    switchDate: 18, accounting: 21, supplies19: 24, withdrawals19: 25, privateUse19: 26, supplies7: 27,
    suppliesTaxSum: 41, intraEuSupplies: 42, exports: 45, smallBusinessSupplies: 53, euAcquisition19: 57, euAcquisition7: 58, euAcquisitionTaxSum: 62,
    reverseChargeEu: 71, reverseChargeOther: 73, reverseChargeTaxSum: 74, nonTaxableEuServices: 80,
    otherNonTaxable: 81, inputVat: 85, inputVatEuAcquisition: 86, inputVatReverseCharge: 89, inputVatSum: 93,
    suppliesTax: 109, euAcquisitionTax: 110, reverseChargeTax: 113, subtotal: 114, deductible: 115,
    remainingAmount: 117, taxOrSurplus: 122, remaining: 124, prepayments: 125, balance: 126,
  },
};

/** Kennzahl 816 holds the result of the return; a filing records it as its result. */
export const VAT_RETURN_RESULT_KZ = "816";

export type VatReturnLine = {
  key: LineKey;
  line: number;
  /** Kennzahl of the field; null for lines without one (sums and the calculation). */
  kz: string | null;
  label: string;
  /** Bemessungsgrundlage in cents of whole euros; null where the line has none. */
  baseCent: number | null;
  /** Kennzahl of the tax column where it has one of its own (§ 13b). */
  taxKz?: string;
  /** Steuer or amount in cents; null where the line has none. */
  amountCent: number | null;
  /** A value that is no amount, such as the Besteuerungsart or a date. */
  text?: string;
  hint?: string;
  kind: "entry" | "sum";
};

export type VatReturnSection = { title: string; lines: VatReturnLine[] };

export type VatAnnualReturn =
  /** A Kleinunternehmer for the whole year without tax on purchases or a Vorsteuer correction files none. */
  | { kind: "none"; year: number }
  | {
      kind: "return";
      year: number;
      /** False when Zettel has no line numbers for the year; the figures are shown without them. */
      formYear: VatReturnFormYear | null;
      /** A Kleinunternehmer for the whole year, filing for the tax on purchases and Vorsteuer corrections only. */
      kleinunternehmerOnly: boolean;
      /** The day the Kleinunternehmer status ended within the year (Kz 136). */
      switchedOn: number | null;
      sections: VatReturnSection[];
      /** Kennzahl 816: Umsatzsteuer less Vorsteuer for the year. */
      remainingCent: number;
      /** Sum of the year's Voranmeldungen, Sondervorauszahlung included. */
      prepaymentsCent: number;
      /** Kennzahl 820: still to pay (positive) or to be refunded (negative). */
      balanceCent: number;
      hints: string[];
    };

const taxAt = (rate: number, wholeEuroBaseCent: number) => (wholeEuroBaseCent * rate) / CENTS_PER_EURO;

function isFormYear(year: number): year is VatReturnFormYear {
  return (VAT_RETURN_YEARS as readonly number[]).includes(year);
}

/** The day the status switched from Kleinunternehmer to Regelbesteuerung within the year, if it did (Kz 136). */
function switchToRegularIn(periods: KleinunternehmerPeriod[], start: number, end: number): number | null {
  const sorted = [...periods].sort((a, b) => a.validFrom - b.validFrom);
  const index = sorted.findIndex(
    (p, i) => i > 0 && !p.isKleinunternehmer && sorted[i - 1].isKleinunternehmer && p.validFrom >= start && p.validFrom < end,
  );
  return index < 0 ? null : sorted[index].validFrom;
}

type Inputs = {
  year: number;
  figures: VatFigures;
  vatAccounting: VatAccounting;
  switchedOn: number | null;
  prepaymentsCent: number;
  kleinunternehmerOnly: boolean;
  /** Part of the year was under the Kleinunternehmer rule. */
  partlyKleinunternehmer: boolean;
};

/** Builds the return from the year's figures; pure, so the arithmetic is testable without a database. */
export function vatAnnualReturnOf(input: Inputs): Extract<VatAnnualReturn, { kind: "return" }> {
  const { year, vatAccounting } = input;
  // A Kleinunternehmer for the whole year declares only the tax he still owes, like the Voranmeldung.
  const figures = input.kleinunternehmerOnly ? owedFiguresOnly(input.figures) : input.figures;
  const formYear = isFormYear(year) ? year : null;
  const lineOf = (key: LineKey) => (formYear ? LINES[formYear][key] : 0);
  const base = (cents: number) => truncateToWholeEuros(cents);

  const supplies19 = base(figures.domestic.net19 + figures.assetSaleBase);
  const withdrawals19 = base(figures.withdrawalBase);
  const privateUse19 = base(figures.privateUseBase);
  const supplies7 = base(figures.domestic.net7);
  const suppliesTax =
    taxAt(STANDARD_RATE, supplies19) + taxAt(STANDARD_RATE, withdrawals19) + taxAt(STANDARD_RATE, privateUse19) +
    taxAt(REDUCED_RATE, supplies7);
  const { purchases } = figures;
  const euAcquisition19 = base(purchases.netEuAcquisition[STANDARD_RATE]);
  const euAcquisition7 = base(purchases.netEuAcquisition[REDUCED_RATE]);
  const euAcquisitionTax = acquisitionTaxSumCent(purchases.netEuAcquisition);
  const reverseChargeTax = purchases.taxIntraEu + purchases.taxThirdCountry;
  const inputVatEuAcquisition = acquisitionTaxSumCent(purchases.netDeductibleEuAcquisition);
  const deductible = figures.inputVat + inputVatEuAcquisition + purchases.deductibleTax;
  const subtotal = suppliesTax + euAcquisitionTax + reverseChargeTax;
  const remainingCent = subtotal - deductible;
  // § 18 Abs. 4a UStG asks a Kleinunternehmer for a return for tax on purchases, not for a Skonto that takes back Vorsteuer.
  const filesForPurchases = input.kleinunternehmerOnly && recipientTaxCent(input.figures) !== 0;
  const switchYear = input.partlyKleinunternehmer && !input.kleinunternehmerOnly;
  const smallBusinessSupplies = filesForPurchases || switchYear ? base(input.figures.smallBusinessNet) : 0;

  const entry = (key: LineKey, kz: string | null, label: string, baseCent: number | null, amountCent: number | null, hint?: string): VatReturnLine =>
    ({ key, line: lineOf(key), kz, label, baseCent, amountCent, hint, kind: "entry" });
  const sum = (key: LineKey, label: string, amountCent: number, hint?: string): VatReturnLine =>
    ({ key, line: lineOf(key), kz: null, label, baseCent: null, amountCent, hint, kind: "sum" });

  const general: VatReturnLine[] = [
    ...(input.switchedOn === null
      ? []
      : [{ ...entry("switchDate", "136", "Wechsel von der Kleinunternehmer-Regelung zur Regelbesteuerung", null, null), text: formatDate(input.switchedOn) }]),
    // Zeile 19 stays empty for a year wholly under § 19 UStG (Anleitung zur Umsatzsteuererklärung, Zeile 19).
    ...(input.kleinunternehmerOnly
      ? []
      : [
          {
            ...entry("accounting", "133", "Die Steuer wurde berechnet nach", null, null),
            text: vatAccounting === "cash" ? "vereinnahmten Entgelten" : "vereinbarten Entgelten",
          },
        ]),
  ];
  const supplies: VatReturnLine[] = [
    entry("supplies19", "177", "Lieferungen und sonstige Leistungen zu 19 %", supplies19, taxAt(STANDARD_RATE, supplies19),
      "Rechnungen und sonstige Einnahmen zu 19 %, Verkäufe von Anlagegütern."),
    entry("withdrawals19", "178", "Lieferungen nach § 3 Abs. 1b UStG zu 19 %", withdrawals19, taxAt(STANDARD_RATE, withdrawals19),
      "Entnahmen von Anlagegütern aus dem Anlageverzeichnis."),
    entry("privateUse19", "179", "Sonstige Leistungen nach § 3 Abs. 9a UStG zu 19 %", privateUse19, taxAt(STANDARD_RATE, privateUse19),
      "80 % der privaten Nutzung des Firmenwagens nach der 1-%-Regel."),
    entry("supplies7", "275", "Lieferungen und sonstige Leistungen zu 7 %", supplies7, taxAt(REDUCED_RATE, supplies7)),
    sum("suppliesTaxSum", "Summe der Steuer", suppliesTax),
  ];
  const taxFree: VatReturnLine[] = [
    entry("intraEuSupplies", "741", "Innergemeinschaftliche Lieferungen an Abnehmer mit USt-IdNr.", base(figures.outgoing.netIntraEuGoods), null),
    entry("exports", "752", "Ausfuhrlieferungen (§ 4 Nr. 1 Buchst. a UStG)", base(figures.outgoing.netExportGoods), null),
    // Kennzahl 236 is in the Vordrucke 2025 and 2026; the Vordruck 2024 has Kennzahlen 238/239 instead.
    ...(formYear === null
      ? []
      : [
          entry("smallBusinessSupplies", "236", "Umsätze nach § 19 Abs. 1 UStG (Kleinunternehmer)", smallBusinessSupplies, null,
            "Rechnungen als Kleinunternehmer:in an Kunden im Inland (Rechnungsdatum) und sonstige Einnahmen aus dieser Zeit (Zahlungsdatum); nur in einer Erklärung wegen Steuer auf Bezüge und im Jahr eines Statuswechsels."),
        ]),
  ];
  const acquisitions: VatReturnLine[] = [
    entry("euAcquisition19", "781", "Innergemeinschaftliche Erwerbe zu 19 %", euAcquisition19, acquisitionTaxCent(euAcquisition19, STANDARD_RATE)),
    entry("euAcquisition7", "793", "Innergemeinschaftliche Erwerbe zu 7 %", euAcquisition7, acquisitionTaxCent(euAcquisition7, REDUCED_RATE)),
    sum("euAcquisitionTaxSum", "Summe der Steuer", euAcquisitionTax),
  ];
  const reverseCharge: VatReturnLine[] = [
    { ...entry("reverseChargeEu", "846", "Sonstige Leistungen eines im übrigen Gemeinschaftsgebiet ansässigen Unternehmers (§ 13b Abs. 1 UStG)", base(purchases.netIntraEu), purchases.taxIntraEu), taxKz: "847" },
    { ...entry("reverseChargeOther", "877", "Andere Leistungen (§ 13b Abs. 2 Nr. 1, 2, 4 bis 12 UStG)", base(purchases.netThirdCountry), purchases.taxThirdCountry,
      "Leistungen von Unternehmern aus dem Drittland."), taxKz: "878" },
    sum("reverseChargeTaxSum", "Summe der Steuer", reverseChargeTax),
  ];
  const additional: VatReturnLine[] = [
    entry("nonTaxableEuServices", "721", "Nicht steuerbare sonstige Leistungen nach § 18b Satz 1 Nr. 2 UStG", base(figures.outgoing.netIntraEuServices), null),
    entry("otherNonTaxable", "205", "Übrige nicht steuerbare Umsätze (Leistungsort nicht im Inland)", base(figures.outgoing.netThirdCountryServices), null),
  ];
  const inputVat: VatReturnLine[] = [
    entry("inputVat", "320", "Vorsteuer aus Rechnungen von anderen Unternehmern", null, figures.inputVat),
    entry("inputVatEuAcquisition", "761", "Vorsteuer aus innergemeinschaftlichen Erwerben", null, inputVatEuAcquisition),
    entry("inputVatReverseCharge", "467", "Vorsteuer aus Leistungen im Sinne des § 13b UStG", null, purchases.deductibleTax),
    sum("inputVatSum", "Summe der Vorsteuerbeträge", deductible),
  ];
  const balanceCent = remainingCent - input.prepaymentsCent;
  const calculation: VatReturnLine[] = [
    sum("suppliesTax", "Umsatzsteuer auf Lieferungen, sonstige Leistungen und unentgeltliche Wertabgaben", suppliesTax),
    sum("euAcquisitionTax", "Umsatzsteuer auf innergemeinschaftliche Erwerbe", euAcquisitionTax),
    sum("reverseChargeTax", "Umsatzsteuer, die du als Leistungsempfänger nach § 13b UStG schuldest", reverseChargeTax),
    sum("subtotal", "Zwischensumme", subtotal),
    sum("deductible", "Abziehbare Vorsteuerbeträge", deductible),
    sum("remainingAmount", "Verbleibender Betrag", remainingCent),
    sum("taxOrSurplus", "Umsatzsteuer / Überschuss", remainingCent),
    { ...entry("remaining", VAT_RETURN_RESULT_KZ, "Verbleibende Umsatzsteuer / verbleibender Überschuss", null, remainingCent), kind: "sum" },
    { ...entry("prepayments", null, `Vorauszahlungssoll ${year} (einschließlich Sondervorauszahlung)`, null, input.prepaymentsCent,
      "Summe der Voranmeldungen des Jahres, wie Zettel sie rechnet; stimmt sie nicht mit dem Kontoauszug des Finanzamts überein, gilt der."), kind: "sum" },
    { ...entry("balance", "820", balanceCent < 0 ? "Erstattungsanspruch" : "Noch an die Finanzkasse zu entrichten (Abschlusszahlung)", null, balanceCent), kind: "sum" },
  ];

  // Years without a known Vordruck have no Kennzahl 236 line; the user enters the Umsätze where the form asks.
  const manualSupplies = (supplies: string) =>
    `${supplies} trägt Zettel nicht ein; in den Vordrucken 2025 und 2026 gehören sie in Kennzahl 236, für ${year} sagt es die Anleitung.`;
  const hints = [
    ...(formYear === null ? [`Für ${year} kennt Zettel die Zeilen des Vordrucks nicht; die Kennzahlen stimmen trotzdem.`] : []),
    ...(formYear === null && filesForPurchases ? [manualSupplies("Deine Umsätze als Kleinunternehmer:in")] : []),
    ...(formYear === null && switchYear ? [manualSupplies("Die Umsätze aus der Zeit als Kleinunternehmer:in")] : []),
  ];
  return {
    kind: "return",
    year,
    formYear,
    kleinunternehmerOnly: input.kleinunternehmerOnly,
    switchedOn: input.switchedOn,
    sections: [
      { title: "Allgemeine Angaben", lines: general },
      { title: "Steuerpflichtige Lieferungen, sonstige Leistungen und unentgeltliche Wertabgaben", lines: supplies },
      { title: "Steuerfreie Lieferungen und sonstige Leistungen", lines: taxFree },
      { title: "Innergemeinschaftliche Erwerbe", lines: acquisitions },
      { title: "Leistungsempfänger als Steuerschuldner (§ 13b UStG)", lines: reverseCharge },
      { title: "Ergänzende Angaben zu Umsätzen", lines: additional },
      { title: "Abziehbare Vorsteuerbeträge", lines: inputVat },
      { title: "Berechnung der zu entrichtenden Umsatzsteuer", lines: calculation },
    ],
    remainingCent,
    prepaymentsCent: input.prepaymentsCent,
    balanceCent,
    hints,
  };
}

/**
 * What a Kleinunternehmer still declares: the tax on purchases and, in Kennzahl 320, the Vorsteuer Skonti take back
 * from expenses of the time under Regelbesteuerung (§ 17 UStG). Wholly under the rule, the input VAT of the
 * figures holds nothing else, because expenses from that time deduct none.
 */
function owedFiguresOnly(figures: VatFigures): VatFigures {
  const noOutgoing = { net19: 0, net7: 0, netIntraEuGoods: 0, netIntraEuServices: 0, netExportGoods: 0, netThirdCountryServices: 0 };
  return {
    ...figures,
    domestic: { ...figures.domestic, net19: 0, net7: 0 },
    assetSaleBase: 0,
    withdrawalBase: 0,
    privateUseBase: 0,
    outgoing: noOutgoing,
  };
}

/** Tax the recipient owes on purchases: on § 13b services and an innergemeinschaftlicher Erwerb. */
function recipientTaxCent(figures: VatFigures): number {
  const { purchases } = figures;
  return purchases.taxIntraEu + purchases.taxThirdCountry + acquisitionTaxSumCent(purchases.netEuAcquisition);
}

export async function loadVatAnnualReturn(year: number): Promise<VatAnnualReturn> {
  const { start, end } = periodForYear(year);
  const [settings, periods] = await Promise.all([loadSettings(), listKleinunternehmerPeriods()]);
  const figures = await loadVatFigures(start, end - 1, settings.vatAccounting);
  const kleinunternehmerThroughout = isKleinunternehmerThroughout(periods, start, end - 1);
  if (kleinunternehmerThroughout && recipientTaxCent(figures) === 0 && figures.inputVat === 0) return { kind: "none", year };
  const prepaymentsCent =
    settings.vatFilingPeriod === "none"
      ? 0
      : (await loadUstvaPeriods(vatPeriodsOfYear(year, vatPeriodKind(settings.vatFilingPeriod)))).reduce(
          (total, { summary }) => total + payableOf(summary),
          0,
        );
  return vatAnnualReturnOf({
    year,
    figures,
    vatAccounting: settings.vatAccounting,
    switchedOn: switchToRegularIn(periods, start, end),
    prepaymentsCent,
    kleinunternehmerOnly: kleinunternehmerThroughout,
    partlyKleinunternehmer: !kleinunternehmerThroughout && !isRegularThroughout(periods, start, end - 1),
  });
}

/** What a filing of the return records: every Kennzahl with an amount, and Kennzahl 816 as the result. */
export function vatAnnualFiledValues(ret: Extract<VatAnnualReturn, { kind: "return" }>): AnnualFiledValues {
  const kennzahlen: Record<string, number> = {};
  for (const line of ret.sections.flatMap((s) => s.lines)) {
    if (line.kz === null || line.text !== undefined) continue;
    const value = line.baseCent ?? line.amountCent;
    if (value !== null && value !== 0) kennzahlen[line.kz] = value;
    if (line.taxKz && line.amountCent) kennzahlen[line.taxKz] = line.amountCent;
  }
  return { resultCent: ret.remainingCent, kennzahlen };
}

/** Years whose Umsatzsteuererklärung no longer shows what was last filed for it, oldest first. */
export async function loadChangedVatReturnYears(): Promise<number[]> {
  const filings = [...(await latestAnnualFilings("vat_return"))].sort(([a], [b]) => a - b);
  const returns = await Promise.all(filings.map(([year]) => loadVatAnnualReturn(year)));
  return filings
    .filter(([, filing], i) => {
      const current = returns[i];
      return current.kind === "none" || !sameAnnualFiledValues(filing, vatAnnualFiledValues(current));
    })
    .map(([year]) => year);
}

function euros(cents: number | null): string {
  return cents === null ? "" : (cents / CENTS_PER_EURO).toFixed(2).replace(".", ",");
}

/** The return as CSV for Excel: UTF-8 with BOM, semicolons, decimal commas. */
export function vatAnnualToCsv(ret: Extract<VatAnnualReturn, { kind: "return" }>): string {
  const rows = ["Zeile;Kennzahl;Bezeichnung;Bemessungsgrundlage (EUR);Steuer oder Betrag (EUR)"];
  for (const section of ret.sections) {
    for (const line of section.lines) {
      const amount = line.text ?? euros(line.amountCent);
      rows.push(
        [line.line || "", line.kz ?? "", escapeCsvField(line.label), euros(line.baseCent), escapeCsvField(amount)].join(";"),
      );
    }
  }
  return UTF8_BOM + rows.join(CSV_LINE_BREAK) + CSV_LINE_BREAK;
}
