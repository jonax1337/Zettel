/**
 * Anlage EÜR als Daten: welche Kennzahlen (Kz) Zettel ausfüllt und in welcher
 * Zeile sie im amtlichen Vordruck stehen. Die Kennzahlen sind in allen Jahren
 * gleich, nur die Zeilennummern wandern.
 *
 * Quellen: BMF-Schreiben vom 29.08.2025 (Anlage EÜR 2025) und 01.09.2026
 * (Anlage EÜR 2026), bundesfinanzministerium.de.
 */

import type { Settings } from "$lib/db/schema";

type LegalForm = Settings["legalForm"];

/** "nondeductible" is the form's column "nicht abziehbar": shown, but not part of Kz 199. */
export type EuerLineKind = "income" | "expense" | "nondeductible" | "sum" | "info";

/** Where the amount of a line comes from. */
export type EuerLineSource =
  | "payments"
  | "categories"
  | "expenses"
  | "transactions"
  | "flatRates"
  /** The Anlageverzeichnis: AfA, Sammelposten, disposals. */
  | "assets"
  /** The non-deductible share of a line that is split, filled together with it. */
  | "split"
  | "sum"
  | "none";

export type EuerLineDef = {
  kz: string;
  label: string;
  kind: EuerLineKind;
  filledBy: EuerLineSource;
  /** Shown for lines Zettel cannot fill or fills with a caveat; keeps the line visible when empty. */
  hint?: string;
  /** Like `hint`, but only shown once the line has an amount. */
  note?: string;
  /** The form subtracts the line from the sum (Kz 142). */
  subtracts?: true;
  /** How the category picker names the line when the label alone would mislead. */
  categoryLabel?: string;
};

export const EUER_KZ = {
  incomeKleinunternehmer: "111",
  incomeTaxable: "112",
  incomeTaxFree: "103",
  incomeVat: "140",
  incomeSum: "159",
  vatRefunded: "141",
  assetDisposals: "102",
  privateCarUse: "106",
  otherUseWithdrawals: "108",
  expenseInputVat: "185",
  vatPaid: "186",
  afaBuildings: "136",
  afaIntangible: "131",
  afaMovable: "130",
  specialDepreciation: "134",
  gwg: "132",
  poolDissolution: "137",
  residualBookValues: "135",
  expenseOther: "183",
  giftsDeductible: "174",
  giftsNondeductible: "164",
  entertainment: "175",
  entertainmentNondeductible: "165",
  meals: "171",
  studyDeductible: "172",
  studyNondeductible: "162",
  homeOfficeDay: "163",
  otherRestrictedDeductible: "177",
  otherRestrictedNondeductible: "168",
  carLeasing: "144",
  carTaxesInsurance: "145",
  carOther: "146",
  privateCarTrips: "147",
  commuteReduction: "142",
  commuteAllowance: "176",
  expenseSum: "199",
  withdrawals: "122",
  deposits: "123",
  taxableProfit: "219",
} as const;

export const EUER_LINES: EuerLineDef[] = [
  {
    kz: "111",
    label: "Betriebseinnahmen als umsatzsteuerlicher Kleinunternehmer (§ 19 Abs. 1 UStG)",
    kind: "income",
    filledBy: "payments",
  },
  { kz: "112", label: "Umsatzsteuerpflichtige Betriebseinnahmen (netto)", kind: "income", filledBy: "payments" },
  {
    kz: "103",
    label: "Umsatzsteuerfreie und nicht steuerbare Betriebseinnahmen, auch § 13b UStG (Reverse Charge)",
    kind: "income",
    filledBy: "payments",
  },
  { kz: "140", label: "Vereinnahmte Umsatzsteuer", kind: "income", filledBy: "payments" },
  {
    kz: "141",
    label: "Vom Finanzamt erstattete und ggf. verrechnete Umsatzsteuer",
    kind: "income",
    filledBy: "transactions",
  },
  {
    kz: "102",
    label: "Veräußerung oder Entnahme von Anlagevermögen",
    kind: "income",
    filledBy: "assets",
    note: "Verkaufspreise ohne Umsatzsteuer und Teilwerte der Entnahmen aus dem Anlageverzeichnis.",
  },
  {
    kz: "106",
    label: "Private Kfz-Nutzung",
    kind: "income",
    filledBy: "flatRates",
    note: "Nach der 1-%-Regel aus den Pauschalen, höchstens die Kfz-Kosten samt AfA (Kostendeckelung, ohne Schuldzinsen). Mit Fahrtenbuch selbst ermitteln.",
  },
  {
    kz: "108",
    label: "Sonstige Sach-, Nutzungs- und Leistungsentnahmen",
    kind: "income",
    filledBy: "flatRates",
    note: "Die private Nutzung von Anlagegütern aus den Pauschalen, bewertet mit dem privaten Anteil an der AfA des Jahres.",
  },
  { kz: "159", label: "Summe Betriebseinnahmen", kind: "sum", filledBy: "sum" },
  { kz: "100", label: "Waren, Rohstoffe und Hilfsstoffe einschließlich Nebenkosten", kind: "expense", filledBy: "categories" },
  { kz: "110", label: "Bezogene Fremdleistungen", kind: "expense", filledBy: "categories" },
  { kz: "136", label: "AfA auf Grundstücke/grundstücksgleiche Rechte", kind: "expense", filledBy: "assets" },
  { kz: "131", label: "AfA auf immaterielle Wirtschaftsgüter", kind: "expense", filledBy: "assets" },
  { kz: "130", label: "AfA auf bewegliche Wirtschaftsgüter", kind: "expense", filledBy: "assets" },
  {
    kz: "134",
    label: "Sonderabschreibungen nach § 7b EStG und § 7g Abs. 5 und 6 EStG",
    kind: "expense",
    filledBy: "assets",
  },
  {
    kz: "132",
    label: "Aufwendungen für geringwertige Wirtschaftsgüter (§ 6 Abs. 2 EStG)",
    kind: "expense",
    filledBy: "categories",
  },
  { kz: "137", label: "Auflösung Sammelposten nach § 6 Abs. 2a EStG", kind: "expense", filledBy: "assets" },
  { kz: "135", label: "Restbuchwerte der ausgeschiedenen Anlagegüter", kind: "expense", filledBy: "assets" },
  { kz: "150", label: "Miete/Pacht für Geschäftsräume", kind: "expense", filledBy: "categories" },
  { kz: "280", label: "Aufwendungen für Telekommunikation (z. B. Telefon, Internet)", kind: "expense", filledBy: "categories" },
  { kz: "221", label: "Übernachtungs- und Reisenebenkosten bei Geschäftsreisen", kind: "expense", filledBy: "categories" },
  { kz: "281", label: "Fortbildungskosten (ohne Reisekosten)", kind: "expense", filledBy: "categories" },
  { kz: "194", label: "Kosten für Rechts- und Steuerberatung, Buchführung", kind: "expense", filledBy: "categories" },
  { kz: "228", label: "Laufende EDV-Kosten", kind: "expense", filledBy: "categories" },
  { kz: "229", label: "Arbeitsmittel (z. B. Bürobedarf, Porto, Fachliteratur)", kind: "expense", filledBy: "categories" },
  { kz: "224", label: "Werbekosten", kind: "expense", filledBy: "categories" },
  {
    kz: "185",
    label: "Gezahlte und nach § 15 UStG abziehbare Vorsteuerbeträge",
    kind: "expense",
    filledBy: "expenses",
    hint: "Nicht bei Kleinunternehmern. Vorsteuer aus § 13b-Bezügen gehört laut amtlicher Anleitung nicht hierher.",
  },
  {
    kz: "186",
    label: "An das Finanzamt gezahlte und ggf. verrechnete Umsatzsteuer",
    kind: "expense",
    filledBy: "transactions",
  },
  { kz: "183", label: "Übrige unbeschränkt abziehbare Betriebsausgaben", kind: "expense", filledBy: "categories" },
  { kz: "174", label: "Geschenke, abziehbar", kind: "expense", filledBy: "categories", categoryLabel: "Geschenke bis 50 € je Empfänger und Jahr (abziehbar)" },
  {
    kz: "164",
    label: "Geschenke, nicht abziehbar",
    kind: "nondeductible",
    filledBy: "categories",
    categoryLabel: "Geschenke über 50 € je Empfänger und Jahr (nicht abziehbar, ohne Vorsteuer)",
    note: "Brutto: Die Vorsteuer ist nicht abziehbar (§ 15 Abs. 1a UStG).",
  },
  {
    kz: "175",
    label: "Bewirtungsaufwendungen, abziehbar (70 %)",
    kind: "expense",
    filledBy: "categories",
    categoryLabel: "Bewirtungsaufwendungen (70 % abziehbar, 30 % nicht abziehbar)",
  },
  { kz: "165", label: "Bewirtungsaufwendungen, nicht abziehbar (30 %)", kind: "nondeductible", filledBy: "split" },
  { kz: "171", label: "Verpflegungsmehraufwendungen", kind: "expense", filledBy: "flatRates" },
  {
    kz: "172",
    label: "Aufwendungen für ein häusliches Arbeitszimmer, abziehbar",
    kind: "expense",
    filledBy: "categories",
    categoryLabel: "Häusliches Arbeitszimmer als Mittelpunkt der Tätigkeit (abziehbar)",
    note: "Tatsächliche Kosten oder die Jahrespauschale aus den Pauschalen, nicht beides.",
  },
  {
    kz: "162",
    label: "Aufwendungen für ein häusliches Arbeitszimmer, nicht abziehbar",
    kind: "nondeductible",
    filledBy: "categories",
    categoryLabel: "Häusliches Arbeitszimmer, nicht abziehbar",
  },
  {
    kz: "163",
    label: "Tagespauschale für die Tätigkeit in der häuslichen Wohnung",
    kind: "expense",
    filledBy: "flatRates",
  },
  {
    kz: "177",
    label: "Sonstige beschränkt abziehbare Betriebsausgaben, abziehbar",
    kind: "expense",
    filledBy: "categories",
  },
  {
    kz: "168",
    label: "Sonstige beschränkt abziehbare Betriebsausgaben, nicht abziehbar",
    kind: "nondeductible",
    filledBy: "categories",
    categoryLabel: "Nicht abziehbare Betriebsausgaben, z. B. Geldbußen (ohne Vorsteuer)",
    note: "Enthält die Gewerbesteuer aus den Vorgängen, Erstattungen mindern sie. Brutto: Die Vorsteuer ist nicht abziehbar (§ 15 Abs. 1a UStG).",
  },
  { kz: "144", label: "Kfz-Kosten: Leasingkosten", kind: "expense", filledBy: "categories" },
  { kz: "145", label: "Kfz-Kosten: Steuern, Versicherungen und Maut", kind: "expense", filledBy: "categories" },
  {
    kz: "146",
    label: "Sonstige tatsächliche Fahrtkosten ohne AfA und Zinsen (z. B. Reparaturen, Treibstoff, öffentliche Verkehrsmittel)",
    kind: "expense",
    filledBy: "categories",
  },
  {
    kz: "147",
    label: "Fahrtkosten für nicht zum Betriebsvermögen gehörende Fahrzeuge (Nutzungseinlage)",
    kind: "expense",
    filledBy: "flatRates",
  },
  {
    kz: "142",
    label: "Fahrtkosten für Wege zwischen Wohnung und erster Betriebsstätte (Kürzung)",
    kind: "expense",
    filledBy: "flatRates",
    subtracts: true,
    note: "Mit dem Firmenwagen nach der 0,03-%-Regel aus den Pauschalen; wird von der Summe abgezogen.",
  },
  {
    kz: "176",
    label: "Mindestens abziehbare Fahrtkosten für Wege zwischen Wohnung und erster Betriebsstätte (Entfernungspauschale)",
    kind: "expense",
    filledBy: "flatRates",
  },
  { kz: "199", label: "Summe Betriebsausgaben", kind: "sum", filledBy: "sum" },
  {
    kz: "122",
    label: "Entnahmen einschließlich Sach-, Leistungs- und Nutzungsentnahmen",
    kind: "info",
    filledBy: "transactions",
    hint: "Die als Privatentnahme erfassten Geldbeträge und die private Nutzung von Firmenwagen und Anlagegütern samt Umsatzsteuer. Andere Sach- und Nutzungsentnahmen sowie private Steuern vom Geschäftskonto selbst ergänzen.",
  },
  {
    kz: "123",
    label: "Einlagen einschließlich Sach-, Leistungs- und Nutzungseinlagen",
    kind: "info",
    filledBy: "transactions",
    hint: "Die als Privateinlage erfassten Geldbeträge und die Pauschalen, deren Kosten du privat getragen hast. Andere Sach- und Nutzungseinlagen selbst ergänzen.",
  },
];

/** Expense categories can be assigned to these lines. */
export const EUER_CATEGORY_LINES = EUER_LINES.filter((line) => line.filledBy === "categories");

/**
 * Not a Kennzahl: a category with this value holds purchases of fixed assets. Their cost
 * reaches the EÜR through the Anlage AVEÜR (AfA, GWG, Sammelposten), not as an expense; the
 * input VAT still counts when paid.
 */
export const FIXED_ASSET_KZ = "AV";

/** Line number in the official form per tax year; ranges are written with an en dash. */
export const EUER_LINE_NUMBERS: Record<number, Record<string, string>> = {
  2025: {
    "111": "12",
    "112": "15",
    "103": "16",
    "140": "17",
    "141": "18",
    "102": "19",
    "106": "20",
    "108": "21",
    "159": "23",
    "100": "27",
    "110": "29",
    "136": "31",
    "131": "32",
    "130": "33",
    "134": "34",
    "132": "36",
    "137": "37",
    "135": "38",
    "150": "39",
    "280": "43",
    "221": "44",
    "281": "45",
    "194": "46",
    "228": "50",
    "229": "51",
    "224": "54",
    "185": "57",
    "186": "58",
    "183": "60",
    "174": "62",
    "164": "62",
    "175": "63",
    "165": "63",
    "171": "64",
    "172": "65",
    "162": "65",
    "163": "66",
    "177": "67",
    "168": "67",
    "144": "68",
    "145": "69",
    "146": "70",
    "147": "71",
    "142": "72",
    "176": "73",
    "199": "75",
    "122": "106",
    "123": "107",
  },
  2026: {
    "111": "12",
    "112": "15",
    "103": "16",
    "140": "17",
    "141": "18",
    "102": "19",
    "106": "20",
    "108": "21",
    "159": "23",
    "100": "29",
    "110": "30",
    "136": "32",
    "131": "33",
    "130": "34",
    "134": "35",
    "132": "37",
    "137": "38",
    "135": "39",
    "150": "40",
    "280": "44",
    "221": "45",
    "281": "46",
    "194": "47",
    "228": "51",
    "229": "52",
    "224": "55",
    "185": "58",
    "186": "59",
    "183": "61",
    "174": "63",
    "164": "63",
    "175": "64",
    "165": "64",
    "171": "65",
    "172": "66",
    "162": "66",
    "163": "67",
    "177": "68",
    "168": "68",
    "144": "69",
    "145": "70",
    "146": "71",
    "147": "72",
    "142": "73",
    "176": "74",
    "199": "76",
    "122": "107",
    "123": "108",
  },
};

/**
 * Rows of the form around the income and expense lines that Zettel can fill: from "Allgemeine
 * Angaben zum Betrieb" the Einkunftsart, the Betriebsinhaber and the land question, and "Ermittlung
 * des Gewinns" down to the taxable profit. Their Kennzahlen repeat numbers of the income and expense
 * lines, so they have line numbers of their own.
 */
export type EuerFrameRow =
  | "incomeType"
  | "owner"
  | "landDisposed"
  | "incomeCarry"
  | "expenseCarry"
  | "correctedProfit"
  | "profitBeforeOverWithdrawals"
  | "overWithdrawals"
  | "taxableProfit";

export const EUER_FRAME_LINE_NUMBERS: Record<number, Record<EuerFrameRow, string>> = {
  2025: {
    incomeType: "8",
    owner: "9",
    landDisposed: "11",
    incomeCarry: "76",
    expenseCarry: "77",
    correctedProfit: "92",
    profitBeforeOverWithdrawals: "95",
    overWithdrawals: "96",
    taxableProfit: "97",
  },
  2026: {
    incomeType: "8",
    owner: "9",
    landDisposed: "11",
    incomeCarry: "77",
    expenseCarry: "78",
    correctedProfit: "93",
    profitBeforeOverWithdrawals: "96",
    overWithdrawals: "97",
    taxableProfit: "98",
  },
};

/** A form row outside the income and expense lines; `text` holds the key of a choice field. */
export type EuerFormRow = {
  key: EuerFrameRow;
  line: string;
  /** Empty for the carried-over sums, which have no Kennzahl. */
  kz: string;
  label: string;
  amountCent: number | null;
  text?: string;
  hint?: string;
  subtracts?: true;
};

const INCOME_TYPE_CHOICES: Record<LegalForm, string> = {
  trade: "2 = Gewerbebetrieb",
  freelancer: "3 = Selbständige Arbeit",
};

export function euerGeneralRows(formYear: number, legalForm: LegalForm, landDisposed: boolean): EuerFormRow[] {
  const lines = EUER_FRAME_LINE_NUMBERS[formYear];
  return [
    {
      key: "incomeType",
      line: lines.incomeType,
      kz: "103",
      label: "Einkunftsart",
      amountCent: null,
      text: INCOME_TYPE_CHOICES[legalForm],
      hint: "Aus der Rechtsform unter Einstellungen → Steuern.",
    },
    {
      key: "owner",
      line: lines.owner,
      kz: "104",
      label: "Betriebsinhaber",
      amountCent: null,
      // Zettel keeps the books of one person; 2 and 3 are only for spouses filing jointly (Anleitung, Zeile 9).
      text: "1 = Steuerpflichtige Person",
      hint: "1 = steuerpflichtige Person. Zusammen veranlagte Ehegatten, die die Anlage EÜR unter derselben Steuernummer wie die Einkommensteuererklärung übermitteln und deren Betrieb nicht allein Person A gehört, tragen einen anderen Wert selbst ein.",
    },
    {
      key: "landDisposed",
      line: lines.landDisposed,
      kz: "120",
      label: "Wurden Grundstücke oder grundstücksgleiche Rechte entnommen oder veräußert?",
      amountCent: null,
      text: landDisposed ? "1 = Ja" : "2 = Nein",
      hint: "Aus dem Anlageverzeichnis.",
    },
  ];
}

/**
 * "Ermittlung des Gewinns" for a sole proprietor without the corrections Zettel does not record
 * (tax-free income, Investitionsabzugsbeträge, partnerships), so every profit line is the surplus.
 */
export function euerProfitRows(formYear: number, incomeCent: number, expenseCent: number): EuerFormRow[] {
  const lines = EUER_FRAME_LINE_NUMBERS[formYear];
  const surplusCent = incomeCent - expenseCent;
  return [
    { key: "incomeCarry", line: lines.incomeCarry, kz: "", label: "Summe der Betriebseinnahmen (Übertrag)", amountCent: incomeCent },
    {
      key: "expenseCarry",
      line: lines.expenseCarry,
      kz: "",
      label: "abzüglich Summe der Betriebsausgaben (Übertrag)",
      amountCent: expenseCent,
      subtracts: true,
    },
    {
      key: "correctedProfit",
      line: lines.correctedProfit,
      kz: "290",
      label: "Korrigierter Gewinn/Verlust",
      amountCent: surplusCent,
      hint: "Steuerfreie Einnahmen, Investitionsabzugsbeträge und Beteiligungen erfasst Zettel nicht; die Zeilen dafür bleiben leer.",
    },
    {
      key: "profitBeforeOverWithdrawals",
      line: lines.profitBeforeOverWithdrawals,
      kz: "293",
      label: "Steuerpflichtiger Gewinn/Verlust vor Anwendung des § 4 Abs. 4a EStG",
      amountCent: surplusCent,
    },
    {
      key: "overWithdrawals",
      line: lines.overWithdrawals,
      kz: "271",
      label: "Hinzurechnungsbetrag nach § 4 Abs. 4a EStG",
      amountCent: null,
      hint: "Nicht abziehbare Schuldzinsen bei Überentnahmen. Zettel erfasst keine Schuldzinsen; ab 2.050 € Schuldzinsen im Jahr gehört die Anlage SZ dazu.",
    },
    {
      key: "taxableProfit",
      line: lines.taxableProfit,
      kz: EUER_KZ.taxableProfit,
      label: "Steuerpflichtiger Gewinn/Verlust",
      amountCent: surplusCent,
      hint: "Dieser Betrag geht in die Anlage G (Gewerbebetrieb) oder S (selbständige Arbeit) der Einkommensteuererklärung.",
    },
  ];
}

export type FormYear = {
  year: number;
  /** False when the tax year has no form of its own and the nearest known form is shown. */
  exact: boolean;
};

/** The form whose line numbers apply to `taxYear`: its own, otherwise the nearest known one (the newer on a tie). */
export function formYearFor(taxYear: number): FormYear {
  const knownYears = Object.keys(EUER_LINE_NUMBERS).map(Number);
  const nearest = knownYears.reduce((best, year) => {
    const distance = Math.abs(year - taxYear);
    const bestDistance = Math.abs(best - taxYear);
    return distance < bestDistance || (distance === bestDistance && year > best) ? year : best;
  });
  return { year: nearest, exact: nearest === taxYear };
}
