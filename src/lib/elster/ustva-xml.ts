/**
 * Umsatzsteuer-Voranmeldung als XML-Datei für den Import in Mein ELSTER und als Nutzdaten für den
 * Versand über ERiC (`eric.ts`).
 *
 * Mein ELSTER nimmt beim Hochladen von Formulardaten nur den Nutzdatenteil ab
 * `<Anmeldungssteuern>`, im Zeichensatz ISO-8859-15, und übernimmt alles unter `Steuerfall`
 * außer Kennzahl 09 (ELSTER-Hilfe „Benutzeranleitung zum Hochladen von Formulardaten“).
 * Aufbau und Pflichtangaben folgen dem UStVA-Schema und der Jahresdokumentation im
 * ERiC-Paket: Kennzahl 09, 83 und der Datenlieferant (Name, Straße, PLZ, Ort) sind Pflicht,
 * 46/47 und 84/85 stehen nur gemeinsam, 61 nicht ohne 89 oder 93, Nullwerte bleiben weg. Den `Unternehmer`-Block lässt
 * Zettel weg; die Hausnummer müsste dort getrennt und rein numerisch stehen.
 */
import type { Settings } from "$lib/db/schema";
import { KZ_SMALL_BUSINESS_SUPPLIES, remainingPayableCent, type UstvaReport, type UstvaSummary } from "$lib/reports/ustva";
import { elsterZeitraum, type VatPeriod } from "$lib/reports/vat-period";
import { toElsterTaxNumber } from "./tax-number";

/** Years whose UStVA schema Zettel writes, the years the report offers (the current and two before). */
export const USTVA_XML_YEARS: readonly number[] = [2024, 2025, 2026];

/**
 * Kennzahl 09 carries the Hersteller-ID. Mein ELSTER ignores it on upload, but the schema rules
 * require it; 74931 is the ID of the official examples.
 */
const PORTAL_IGNORED_MANUFACTURER_ID = "74931";

/** The Kennzahlen Zettel fills, in the order of the schema (identical for 2024 to 2026). */
const KZ_ORDER = ["21", "39", "41", "43", "45", "46", "47", "48", "61", "66", "67", "81", "83", "84", "85", "86", "89", "93"] as const;
/** Base and tax that ELSTER only accepts together. */
const KZ_PAIRS: [base: string, tax: string][] = [
  ["46", "47"],
  ["84", "85"],
];
/**
 * Vorsteuer from an innergemeinschaftlicher Erwerb (61) needs an Erwerb beside it, in 89 (19 %) or 93 (7 %),
 * even when a small Erwerb truncates to 0 € (rule UstVA_Kz61_ohne_Kz89_Kz93_Kz95); 89 stands in when neither is
 * filled. Not the other way: a Kleinunternehmer declares 89 or 93 without 61.
 */
const KZ_ACQUISITIONS = ["89", "93"];
const KZ_ACQUISITION_INPUT_VAT = "61";
const KZ_PAYABLE = "83";

/** Field lengths of the DatenLieferant (Jahresdokumentation UStVA, sheet „Felder“). */
const SUPPLIER_LIMITS = { name: 45, street: 30, postalCode: 12, city: 30, phone: 20, email: 70 } as const;

const CENTS_PER_EURO = 100;

/**
 * Characters ELSTER accepts (Zeichensatz Standard_E_V2, from the schema): printable ASCII and
 * ISO-8859-15 without control characters, line breaks or the few unassigned signs.
 */
const ELSTER_TEXT = /^[\x20-\x7e\xa1-\xa3\xa5\xa7\xaa-\xac\xae-\xb3\xb5\xb9-\xbb\xbf-\xff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u20ac]+$/;

/** ISO-8859-15 differs from Latin-1 in eight positions. */
const LATIN9_REPLACEMENTS: Record<string, number> = {
  "\u20ac": 0xa4,
  "\u0160": 0xa6,
  "\u0161": 0xa8,
  "\u017d": 0xb4,
  "\u017e": 0xb8,
  "\u0152": 0xbc,
  "\u0153": 0xbd,
  "\u0178": 0xbe,
};
const LATIN1_REPLACED = new Set([0xa4, 0xa6, 0xa8, 0xb4, 0xb8, 0xbc, 0xbd, 0xbe]);
const MAX_SINGLE_BYTE = 0xff;

/** What the Voranmeldung declares: cents per Kennzahl (only the filled ones) and Kennzahl 83. */
export type UstvaFiledValues = { kennzahlen: Record<string, number>; payableCent: number };

type Supplier = { name: string; street: string; postalCode: string; city: string; phone: string; email: string };

export type UstvaXmlInput = {
  report: UstvaReport;
  summary: UstvaSummary;
  settings: Settings;
  /** A Voranmeldung for the period was filed before: the file is a berichtigte Anmeldung (Kennzahl 10). */
  isCorrection: boolean;
  createdOn: Date;
};

/** The supplier's name as the data supplier of an ERiC transmission. */
export function ustvaSupplierName(settings: Settings): string {
  return supplierOf(settings).name;
}

/** The values a Voranmeldung of this report declares, or null when there is nothing to file. */
export function ustvaFiledValues(report: UstvaReport, summary: UstvaSummary): UstvaFiledValues | null {
  if (summary.kind === "kleinunternehmer") return null;
  const amounts = new Map(report.rows.map((row) => [row.kz, row.amount]));
  const filled = (kz: string) => (amounts.get(kz) ?? 0) !== 0;
  const pairedWithFilled = (kz: string) => KZ_PAIRS.some((pair) => pair.includes(kz) && pair.some(filled));
  const requiredByInputVat = (kz: string) =>
    kz === KZ_ACQUISITIONS[0] && filled(KZ_ACQUISITION_INPUT_VAT) && !KZ_ACQUISITIONS.some(filled);
  const kennzahlen: Record<string, number> = {};
  for (const kz of KZ_ORDER) {
    if (kz === KZ_PAYABLE) continue;
    if (filled(kz) || pairedWithFilled(kz) || requiredByInputVat(kz)) kennzahlen[kz] = amounts.get(kz) ?? 0;
  }
  return { kennzahlen, payableCent: remainingPayableCent(report, summary) };
}

/**
 * Whether `current` still declares what `filed` recorded. A filing from before Zettel filled Kennzahl 48 does not
 * carry it, because the user entered it in Mein ELSTER; the Kennzahl then does not count as changed.
 */
export function sameFiledValues(filed: UstvaFiledValues, current: UstvaFiledValues): boolean {
  const keys = new Set([...Object.keys(filed.kennzahlen), ...Object.keys(current.kennzahlen)]);
  if (!(KZ_SMALL_BUSINESS_SUPPLIES in filed.kennzahlen)) keys.delete(KZ_SMALL_BUSINESS_SUPPLIES);
  return filed.payableCent === current.payableCent && [...keys].every((kz) => filed.kennzahlen[kz] === current.kennzahlen[kz]);
}

function supplierOf(settings: Settings): Supplier {
  return {
    name: (settings.companyName || settings.ownerName).trim(),
    street: settings.street.trim(),
    postalCode: settings.postalCode.trim(),
    city: settings.city.trim(),
    phone: (settings.phone ?? "").trim(),
    email: settings.email.trim(),
  };
}

const SUPPLIER_LABELS: Record<keyof Supplier, string> = {
  name: "Firmenname",
  street: "Straße",
  postalCode: "PLZ",
  city: "Ort",
  phone: "Telefon",
  email: "E-Mail",
};
const REQUIRED_SUPPLIER_FIELDS: (keyof Supplier)[] = ["name", "street", "postalCode", "city"];

function supplierProblems(supplier: Supplier): string[] {
  const problems: string[] = [];
  for (const field of Object.keys(SUPPLIER_LIMITS) as (keyof Supplier)[]) {
    const value = supplier[field];
    const label = SUPPLIER_LABELS[field];
    if (value === "") {
      if (REQUIRED_SUPPLIER_FIELDS.includes(field)) problems.push(`${label} fehlt in den Firmendaten.`);
    } else if (value.length > SUPPLIER_LIMITS[field]) {
      problems.push(`${label} ist für ELSTER zu lang (höchstens ${SUPPLIER_LIMITS[field]} Zeichen).`);
    } else if (!ELSTER_TEXT.test(value)) {
      problems.push(`${label} enthält Zeichen, die ELSTER nicht annimmt.`);
    }
  }
  return problems;
}

/** Why no XML file can be written for this report; empty when it can. */
export function ustvaXmlProblems(report: UstvaReport, summary: UstvaSummary, settings: Settings): string[] {
  if (summary.kind === "kleinunternehmer") return ["Als Kleinunternehmer gibst du für diesen Zeitraum keine Voranmeldung ab."];
  const problems: string[] = [];
  if (!USTVA_XML_YEARS.includes(report.period.year)) {
    problems.push(`Für ${report.period.year} kennt Zettel das Formular der Voranmeldung nicht.`);
  }
  const taxNumber = toElsterTaxNumber(settings.taxNumber, settings.taxOfficeState);
  if (!taxNumber.ok) problems.push(taxNumber.reason);
  return [...problems, ...supplierProblems(supplierOf(settings))];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wholeEuros(cents: number): string {
  return String(cents / CENTS_PER_EURO);
}

function euroWithCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.trunc(abs / CENTS_PER_EURO)}.${String(abs % CENTS_PER_EURO).padStart(2, "0")}`;
}

function yyyymmdd(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
}

function element(indent: number, name: string, value: string): string {
  return `${"  ".repeat(indent)}<${name}>${escapeXml(value)}</${name}>`;
}

function supplierLines(supplier: Supplier, indent: number): string[] {
  const optional = (name: string, value: string) => (value === "" ? [] : [element(indent, name, value)]);
  return [
    element(indent, "Name", supplier.name),
    element(indent, "Strasse", supplier.street),
    element(indent, "PLZ", supplier.postalCode),
    element(indent, "Ort", supplier.city),
    ...optional("Telefon", supplier.phone),
    ...optional("Email", supplier.email),
  ];
}

function kennzahlLines(report: UstvaReport, values: UstvaFiledValues, indent: number): string[] {
  const wholeEuroKz = new Set(report.rows.filter((row) => row.wholeEuros).map((row) => row.kz));
  return KZ_ORDER.flatMap((kz) => {
    if (kz === KZ_PAYABLE) return [element(indent, `Kz${kz}`, euroWithCents(values.payableCent))];
    const cents = values.kennzahlen[kz];
    if (cents === undefined) return [];
    return [element(indent, `Kz${kz}`, wholeEuroKz.has(kz) ? wholeEuros(cents) : euroWithCents(cents))];
  });
}

/** The `<Anmeldungssteuern>` document as text, for the upload in Mein ELSTER; call `ustvaXmlProblems` first. */
export function buildUstvaXml(input: UstvaXmlInput): string {
  return [`<?xml version="1.0" encoding="ISO-8859-15" standalone="no"?>`, ...anmeldungLines(input, PORTAL_IGNORED_MANUFACTURER_ID)].join("\n");
}

/**
 * The `<Anmeldungssteuern>` element without XML declaration, as the Nutzdaten of an ERiC transmission;
 * there Kennzahl 09 must name Zettel's own Hersteller-ID.
 */
export function buildUstvaPayload(input: UstvaXmlInput, manufacturerId: string): string {
  return anmeldungLines(input, manufacturerId).join("\n");
}

function anmeldungLines({ report, summary, settings, isCorrection, createdOn }: UstvaXmlInput, manufacturerId: string): string[] {
  const problems = ustvaXmlProblems(report, summary, settings);
  const values = ustvaFiledValues(report, summary);
  const taxNumber = toElsterTaxNumber(settings.taxNumber, settings.taxOfficeState);
  if (problems.length > 0 || values === null || !taxNumber.ok) {
    throw new Error(`UStVA-XML nicht möglich: ${problems.join(" ")}`);
  }
  const { year } = report.period;
  return [
    `<Anmeldungssteuern xmlns="http://finkonsens.de/elster/elsteranmeldung/ustva/v${year}" version="${year}">`,
    element(1, "Erstellungsdatum", yyyymmdd(createdOn)),
    "  <DatenLieferant>",
    ...supplierLines(supplierOf(settings), 2),
    "  </DatenLieferant>",
    "  <Steuerfall>",
    "    <Umsatzsteuervoranmeldung>",
    element(3, "Jahr", String(year)),
    element(3, "Zeitraum", elsterZeitraum(report.period)),
    element(3, "Steuernummer", taxNumber.value),
    element(3, "Kz09", manufacturerId),
    ...(isCorrection ? [element(3, "Kz10", "1")] : []),
    ...kennzahlLines(report, values, 3),
    "    </Umsatzsteuervoranmeldung>",
    "  </Steuerfall>",
    "</Anmeldungssteuern>",
    "",
  ];
}

/** Encodes text as ISO-8859-15; throws on a character the charset lacks. */
export function encodeLatin9(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const code = char.charCodeAt(0);
    const byte = LATIN9_REPLACEMENTS[char] ?? (code <= MAX_SINGLE_BYTE && !LATIN1_REPLACED.has(code) ? code : null);
    if (byte === null) throw new Error(`Zeichen „${char}“ gibt es in ISO-8859-15 nicht.`);
    bytes[i] = byte;
  }
  return bytes;
}

/** "UStVA_2026-11.xml", "UStVA_2026-Q4.xml", with "_berichtigt" for a correction. */
export function ustvaXmlFileName(period: VatPeriod, isCorrection: boolean): string {
  const part = period.kind === "month" ? String(period.index).padStart(2, "0") : `Q${period.index}`;
  return `UStVA_${period.year}-${part}${isCorrection ? "_berichtigt" : ""}.xml`;
}
