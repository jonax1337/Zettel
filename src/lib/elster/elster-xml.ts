/**
 * Pieces shared by the ELSTER documents Zettel writes: the character set, escaping, the amount formats of the
 * ElsterErklaerung data types and the `Vorsatz` that opens every Erklärung (USt, EÜR).
 */
import type { Settings } from "$lib/db/schema";
import { toElsterTaxNumber } from "./tax-number";

/**
 * Characters ELSTER accepts (Zeichensatz Standard_E_V2, from the schema): printable ASCII and
 * ISO-8859-15 without control characters, line breaks or the few unassigned signs.
 */
export const ELSTER_TEXT = /^[\x20-\x7e\xa1-\xa3\xa5\xa7\xaa-\xac\xae-\xb3\xb5\xb9-\xbb\xbf-\xff\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u20ac]+$/;

const CENTS_PER_EURO = 100;
/** Copyright of the software, required in the Vorsatz (at most 50 characters). */
const COPYRIGHT = "Zettel";
/** ELSTER offers to send the Bescheid electronically; Zettel cannot fetch it, so it declines (2 = nein). */
const NO_ELECTRONIC_NOTICE = "2";
/** Field lengths of the sender in the Vorsatz (Jahresdokumentation, sheet „Vorsatz – Felder“). */
const SENDER_LIMITS = { name: 45, street: 30, city: 29 } as const;
const GERMAN_POSTAL_CODE = /^\d{5}$/;

/** "Testgasse 13a": street, house number (up to four digits) and suffix. */
const STREET_WITH_NUMBER = /^(.*\S)\s+(\d{1,4})\s*([^\s\d][^\s]{0,5})?$/;

export type StreetParts = { street: string; number: string | null; suffix: string | null };

/** Splits the house number off a street; a street that ends in no number stays whole. */
export function splitStreet(text: string): StreetParts {
  const match = STREET_WITH_NUMBER.exec(text);
  if (!match) return { street: text, number: null, suffix: null };
  return { street: match[1], number: match[2], suffix: match[3] ?? null };
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** "GeldBetragMitCent": "1234,56", "-0,50". */
export function elsterCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.trunc(abs / CENTS_PER_EURO)},${String(abs % CENTS_PER_EURO).padStart(2, "0")}`;
}

/** "GeldBetragOhneCent" from cents of whole euros: "1234", "-12". */
export function elsterWholeEuros(cents: number): string {
  return String(Math.trunc(cents / CENTS_PER_EURO));
}

/** "Datum TT.MM.JJJJ", in local time. */
export function elsterDate(unix: number): string {
  const date = new Date(unix * 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}`;
}

/** One value of an Erklärung: its path below the form element, e.g. `Umsaetze/Tabelle/Ums_erm/E3004401`. */
export type ElsterField = { path: string; value: string };

/**
 * The fields as nested elements. Fields must come in the order of the schema, so that the children of every
 * element are next to each other.
 */
export function nestedXml(fields: ElsterField[], indent: number): string[] {
  const lines: string[] = [];
  let open: string[] = [];
  const closed = new Set<string>();
  for (const { path, value } of fields) {
    const steps = path.split("/");
    const parents = steps.slice(0, -1);
    let shared = 0;
    while (shared < open.length && shared < parents.length && open[shared] === parents[shared]) shared++;
    for (let i = open.length - 1; i >= shared; i--) {
      lines.push(`${"  ".repeat(indent + i)}</${open[i]}>`);
      closed.add(open.slice(0, i + 1).join("/"));
    }
    for (let i = shared; i < parents.length; i++) {
      const parent = parents.slice(0, i + 1).join("/");
      if (closed.has(parent)) throw new Error(`${path} kommt nach anderen Feldern als seine Geschwister unter ${parent}.`);
      lines.push(`${"  ".repeat(indent + i)}<${parents[i]}>`);
    }
    open = parents;
    const name = steps[steps.length - 1];
    lines.push(`${"  ".repeat(indent + parents.length)}<${name}>${escapeXml(value)}</${name}>`);
  }
  for (let i = open.length - 1; i >= 0; i--) lines.push(`${"  ".repeat(indent + i)}</${open[i]}>`);
  return lines;
}

type Sender = { name: string; street: string; postalCode: string; city: string };

function senderOf(settings: Settings): Sender {
  return {
    name: (settings.companyName || settings.ownerName).trim(),
    street: settings.street.trim(),
    postalCode: settings.postalCode.trim(),
    city: settings.city.trim(),
  };
}

const SENDER_LABELS: Record<keyof Sender, string> = { name: "Firmenname", street: "Straße", postalCode: "PLZ", city: "Ort" };

/** Why the Vorsatz cannot be written from these settings; empty when it can. */
export function vorsatzProblems(settings: Settings): string[] {
  const sender = senderOf(settings);
  const problems: string[] = [];
  for (const field of Object.keys(SENDER_LABELS) as (keyof Sender)[]) {
    const value = sender[field];
    const label = SENDER_LABELS[field];
    const limit = field === "postalCode" ? null : SENDER_LIMITS[field];
    if (value === "") problems.push(`${label} fehlt in den Firmendaten.`);
    else if (limit !== null && value.length > limit) problems.push(`${label} ist für ELSTER zu lang (höchstens ${limit} Zeichen).`);
    else if (!ELSTER_TEXT.test(value)) problems.push(`${label} enthält Zeichen, die ELSTER nicht annimmt.`);
  }
  if (sender.postalCode !== "" && !GERMAN_POSTAL_CODE.test(sender.postalCode)) {
    problems.push("Die PLZ muss für ELSTER eine fünfstellige deutsche Postleitzahl sein.");
  }
  const taxNumber = toElsterTaxNumber(settings.taxNumber, settings.taxOfficeState);
  if (!taxNumber.ok) problems.push(taxNumber.reason);
  return problems;
}

/** Labelled texts that ELSTER would reject for their characters; empty ones are skipped. */
export function textProblems(texts: [label: string, value: string | null | undefined][]): string[] {
  return texts
    .filter(([, value]) => value?.trim() && !ELSTER_TEXT.test(value.trim()))
    .map(([label]) => `${label} enthält Zeichen, die ELSTER nicht annimmt.`);
}

/** The sender's name as the data supplier of an ERiC transmission. */
export function senderName(settings: Settings): string {
  return senderOf(settings).name;
}

/** The `Vorsatz` of an Erklärung; call `vorsatzProblems` first. */
export function vorsatzLines(subcase: string, year: number, settings: Settings, indent: number): string[] {
  const taxNumber = toElsterTaxNumber(settings.taxNumber, settings.taxOfficeState);
  if (!taxNumber.ok) throw new Error(taxNumber.reason);
  const sender = senderOf(settings);
  const pad = "  ".repeat(indent);
  return [
    `${pad}<Vorsatz>`,
    ...nestedXml(
      [
        { path: "Unterfallart", value: subcase },
        { path: "Vorgang", value: "01" },
        { path: "StNr", value: taxNumber.value },
        { path: "Zeitraum", value: String(year) },
        { path: "AbsName", value: sender.name },
        { path: "AbsStr", value: sender.street },
        { path: "AbsPlz", value: sender.postalCode },
        { path: "AbsOrt", value: sender.city },
        { path: "Copyright", value: COPYRIGHT },
        { path: "OrdNrArt", value: "S" },
        { path: "Rueckuebermittlung/Bescheid", value: NO_ELECTRONIC_NOTICE },
      ],
      indent + 1,
    ),
    `${pad}</Vorsatz>`,
  ];
}
