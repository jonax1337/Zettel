/**
 * Zusammenfassende Meldung (Datenart ZMDO, Verfahren ElsterExtern) as Nutzdaten for ERiC, after schema
 * zm_000005 and the Jahresdokumentation ZMDO: one line per USt-IdNr. and kind in whole euros, the
 * Meldezeitraum as code of the field `quart`, and the Teilnehmernummer every ERiC transmission carries.
 * A berichtigte Meldung holds only the lines that changed, as the form asks (§ 18a Abs. 10 UStG).
 */
import type { Settings } from "$lib/db/schema";
import { zmCorrectionLines, zmPeriodLabel, type ZmLine, type ZmPeriod, type ZmReport } from "$lib/reports/zm";
import { elsterWholeEuros, escapeXml, senderName, splitStreet, textProblems } from "./elster-xml";

const NAMESPACE = "http://www.elster.de/elsterxml/schema/v11";
const SCHEMA_VERSION = "000005";
/** Paginierbuchstabe and number for ERiC: the BZSt issues no Teilnehmernummern any more. */
const PARTICIPANT_LETTER = "N";
const PARTICIPANT_NUMBER = "1111111";
const EURO = "1";
const REPORT_TYPES = { first: "10", correction: "11" } as const;
const OWN_VAT_ID = /^DE\d{9}$/;
const GERMAN_POSTAL_CODE = /^\d{5}$/;
const COUNTRY_CODE = /^[A-Z]{2}$/;
/** Since the Brexit the form takes XI or XU instead (rule 170045020). */
const UNITED_KINGDOM = "GB";
const LIMITS = { name: 100, street: 30, city: 30 } as const;
const MONTHS_PER_QUARTER = 3;
/** `quart` codes: 1 to 4 a quarter, 11 to 14 its first two months, 21 to 32 a single month. */
const TWO_MONTHS_CODE_BASE = 10;
const MONTH_CODE_BASE = 20;

export type ZmXmlInput = {
  report: ZmReport;
  /** The lines of the last filing for the period; null before the first one. */
  filedLines: ZmLine[] | null;
  settings: Settings;
};

/** The code of a Meldezeitraum in the field `quart`. */
export function zmPeriodCode(period: ZmPeriod): number {
  const { firstMonth, lastMonth } = period;
  if (firstMonth === lastMonth) return MONTH_CODE_BASE + firstMonth;
  const quarter = Math.ceil(lastMonth / MONTHS_PER_QUARTER);
  const startsQuarter = firstMonth % MONTHS_PER_QUARTER === 1;
  if (startsQuarter && lastMonth === firstMonth + 2) return quarter;
  if (startsQuarter && lastMonth === firstMonth + 1) return TWO_MONTHS_CODE_BASE + quarter;
  throw new Error(`${zmPeriodLabel(period)} ist kein Meldezeitraum der ZM.`);
}

/** The lines this transmission carries: all of them, or for a berichtigte Meldung those that changed. */
export function zmLinesToSend(input: Pick<ZmXmlInput, "report" | "filedLines">): ZmLine[] {
  return input.filedLines === null ? input.report.lines : zmCorrectionLines(input.filedLines, input.report.lines);
}

function ownVatId(settings: Settings): string {
  return (settings.vatId ?? "").toUpperCase().replace(/[\s.\-/]/g, "");
}

/** Why the ZM cannot be sent as it stands; empty when it can. */
export function zmXmlProblems(input: ZmXmlInput): string[] {
  const { report, settings } = input;
  const problems: string[] = [];
  if (zmLinesToSend(input).length === 0) problems.push("Es gibt keine Meldezeilen zu senden.");
  if (report.problems.length > 0) {
    problems.push(`${report.problems.length === 1 ? "Eine Rechnung fehlt" : `${report.problems.length} Rechnungen fehlen`} in der Meldung (siehe oben).`);
  }
  if (!OWN_VAT_ID.test(ownVatId(settings))) {
    problems.push("Die eigene USt-IdNr. fehlt oder ist keine deutsche (DE und neun Ziffern).");
  }
  const name = senderName(settings);
  const { street } = splitStreet(settings.street.trim());
  const city = settings.city.trim();
  const country = settings.country.trim().toUpperCase();
  if (!name) problems.push("Der Name des Unternehmens fehlt.");
  else if (name.length > LIMITS.name) problems.push(`Der Name ist länger als ${LIMITS.name} Zeichen.`);
  if (!street) problems.push("Die Straße fehlt.");
  else if (street.length > LIMITS.street) problems.push(`Die Straße ist ohne Hausnummer länger als ${LIMITS.street} Zeichen.`);
  if (!city) problems.push("Der Ort fehlt.");
  else if (city.length > LIMITS.city) problems.push(`Der Ort ist länger als ${LIMITS.city} Zeichen.`);
  if (!COUNTRY_CODE.test(country) || country === UNITED_KINGDOM) problems.push("Das Land der Anschrift fehlt oder ist ungültig.");
  if (country === "DE" && !GERMAN_POSTAL_CODE.test(settings.postalCode.trim())) problems.push("Die PLZ muss fünfstellig sein.");
  problems.push(...textProblems([["Der Name", name], ["Die Straße", street], ["Der Ort", city]]));
  return problems;
}

function element(indent: number, name: string, value: string): string {
  return `${" ".repeat(indent)}<${name}>${escapeXml(value)}</${name}>`;
}

function addressLines(settings: Settings, indent: number): string[] {
  const { street, number, suffix } = splitStreet(settings.street.trim());
  const postalCode = settings.postalCode.trim();
  return [
    element(indent, "name", senderName(settings)),
    element(indent, "strasse", street),
    ...(number ? [element(indent, "hausnr", number)] : []),
    ...(suffix ? [element(indent, "hausnrzusatz", suffix)] : []),
    ...(postalCode ? [element(indent, "plz", postalCode)] : []),
    element(indent, "ort", settings.city.trim()),
    element(indent, "staat", settings.country.trim().toUpperCase()),
  ];
}

function lineXml(line: ZmLine, indent: number): string[] {
  const pad = " ".repeat(indent);
  return [
    `${pad}<zeile umsatzart="${line.kind}">`,
    element(indent + 2, "knre", `${line.countryCode}${line.vatNumber}`),
    element(indent + 2, "betrag", elsterWholeEuros(line.amountCent)),
    `${pad}</zeile>`,
  ];
}

/** The `<zm>` element without XML declaration; call `zmXmlProblems` first. */
export function buildZmPayload(input: ZmXmlInput): string {
  const { report, settings } = input;
  const reportType = input.filedLines === null ? REPORT_TYPES.first : REPORT_TYPES.correction;
  return [
    `        <zm xmlns="${NAMESPACE}" version="${SCHEMA_VERSION}">`,
    "          <unternehmer>",
    element(12, "knri", ownVatId(settings)),
    "            <zulassNr>",
    element(14, "zulnr1", PARTICIPANT_LETTER),
    element(14, "zulnr2", PARTICIPANT_NUMBER),
    "            </zulassNr>",
    "            <anschrift>",
    ...addressLines(settings, 14),
    "            </anschrift>",
    `            <zm-zeilen waehrung="${EURO}" meldeart="${reportType}">`,
    // Zettel offers neither the monthly ZM by choice nor its withdrawal (§ 18a Abs. 1 Satz 2 UStG).
    element(14, "anzeige", "false"),
    element(14, "widerruf", "false"),
    "              <mzr>",
    element(16, "quart", String(zmPeriodCode(report.period))),
    element(16, "jahr", String(report.period.year)),
    "              </mzr>",
    ...zmLinesToSend(input).flatMap((line) => lineXml(line, 14)),
    "            </zm-zeilen>",
    "          </unternehmer>",
    "        </zm>",
  ].join("\n");
}
