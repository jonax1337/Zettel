/**
 * Direct filing with ELSTER through ERiC. Rust loads ERiC, wraps the Nutzdaten in the ElsterXML
 * envelope with the Hersteller-ID and decides whether a send is a test (`src-tauri/src/eric`); this
 * module builds the Nutzdaten and reads ERiC's answers.
 */
import { invoke } from "@tauri-apps/api/core";
import { recordAnnualFiling, type AnnualFiledValues, type AnnualReturnKind } from "$lib/db/annual-filings";
import { recordVatFiling, type NewVatFiling } from "$lib/db/vat-filings";
import { buildUstvaPayload, ustvaFiledValues, ustvaSupplierName, type UstvaXmlInput } from "./ustva-xml";
import { senderName } from "./elster-xml";
import { toElsterTaxNumber } from "./tax-number";
import { buildUstPayload, type UstXmlInput } from "./ust-xml";
import { buildEuerPayload, type EuerXmlInput } from "./euer-xml";
import { buildZmPayload, type ZmXmlInput } from "./zm-xml";
import { recordZmFiling } from "$lib/db/zm-filings";

export type EricStatus = {
  available: boolean;
  /** Why this build or installation cannot file through ERiC. */
  problem: string | null;
  manufacturerId: string | null;
  /** Development builds send test cases that ELSTER accepts but never processes. */
  testTransmission: boolean;
  /** When the user acknowledged ERiC's privacy information (Unix seconds). */
  consentedAt: number | null;
  logDir: string | null;
};

export type EricReturnKind = "ustva" | "ust" | "euer" | "zm";

export type EricSubmission = {
  return: { kind: EricReturnKind; year: number };
  payload: string;
  /** The Finanzamt receiving the return; null for the ZM, which goes to the BZSt. */
  taxOffice: string | null;
  supplier: string;
};

export type EricResult = {
  code: number;
  message: string;
  details: string;
  serverResponse: string | null;
  transferTicket: string | null;
  /** Only for a send, judged by ELSTER's answer: a failed protocol print still means filed. */
  delivery: EricDelivery | null;
  protocolPath: string | null;
  protocolError: string | null;
  testTransmission: boolean;
};

/** `unknown`: the connection broke off, only Mein ELSTER tells whether the return arrived. */
export type EricDelivery = "accepted" | "notAccepted" | "unknown";

export type EricFinding = { kind: "error" | "hint"; field: string | null; text: string };

/** ERiC's code for success. */
const ERIC_OK = 0;
const ERIC_HINTS_ONLY = 610_001_003;
/** The first four digits of the 13-digit ELSTER tax number name the Finanzamt. */
const TAX_OFFICE_DIGITS = 4;

export function ericStatus(): Promise<EricStatus> {
  return invoke<EricStatus>("eric_status");
}

/** Opens the tax administration's privacy information that ships with ERiC. */
export function openEricPrivacyNotice(): Promise<void> {
  return invoke("eric_open_privacy_notice");
}

export function recordEricConsent(): Promise<number> {
  return invoke<number>("eric_record_consent");
}

export function validateWithEric(submission: EricSubmission): Promise<EricResult> {
  return invoke<EricResult>("eric_validate", { submission });
}

export function sendWithEric(
  submission: EricSubmission,
  certificatePath: string,
  pin: string,
  protocolStem: string,
): Promise<EricResult> {
  return invoke<EricResult>("eric_send", { submission, certificatePath, pin, protocolStem });
}

/** The Voranmeldung as ERiC submission; call `ustvaXmlProblems` first. */
export function ustvaSubmission(input: UstvaXmlInput, manufacturerId: string): EricSubmission {
  return {
    return: { kind: "ustva", year: input.report.period.year },
    payload: buildUstvaPayload(input, manufacturerId),
    taxOffice: taxOfficeOf(input.settings),
    supplier: ustvaSupplierName(input.settings),
  };
}

/** The Umsatzsteuererklärung as ERiC submission; call `ustXmlProblems` first. */
export function ustSubmission(input: UstXmlInput): EricSubmission {
  return {
    return: { kind: "ust", year: input.vatReturn.year },
    payload: buildUstPayload(input),
    taxOffice: taxOfficeOf(input.settings),
    supplier: senderName(input.settings),
  };
}

/** The Anlage EÜR with the Anlage AVEÜR as ERiC submission; call `euerXmlProblems` first. */
export function euerSubmission(input: EuerXmlInput): EricSubmission {
  return {
    return: { kind: "euer", year: input.report.year },
    payload: buildEuerPayload(input),
    taxOffice: taxOfficeOf(input.settings),
    supplier: senderName(input.settings),
  };
}

/** The Zusammenfassende Meldung as ERiC submission; call `zmXmlProblems` first. */
export function zmSubmission(input: ZmXmlInput): EricSubmission {
  return {
    return: { kind: "zm", year: input.report.period.year },
    payload: buildZmPayload(input),
    taxOffice: null,
    supplier: senderName(input.settings),
  };
}

function taxOfficeOf(settings: UstXmlInput["settings"]): string {
  const taxNumber = toElsterTaxNumber(settings.taxNumber, settings.taxOfficeState);
  if (!taxNumber.ok) throw new Error(taxNumber.reason);
  return taxNumber.value.slice(0, TAX_OFFICE_DIGITS);
}

/**
 * One return as the send dialog handles it, built once from what the page shows so that what is sent and what
 * is recorded always match.
 */
export type EricFiling = {
  submission: (manufacturerId: string) => EricSubmission;
  /** Records the filing after ELSTER accepted it. */
  record: (result: EricResult, filedAt: number) => Promise<unknown>;
};

export function ustvaEricFiling(input: UstvaXmlInput): EricFiling {
  return {
    submission: (manufacturerId) => ustvaSubmission(input, manufacturerId),
    record: (result, filedAt) => recordVatFiling(ericVatFiling(input, result, filedAt)),
  };
}

/** An annual return; its Nutzdaten carry no Hersteller-ID, Rust puts it into the envelope. */
export function annualEricFiling(
  kind: AnnualReturnKind,
  year: number,
  values: AnnualFiledValues,
  build: () => EricSubmission,
): EricFiling {
  return {
    submission: build,
    record: (result, filedAt) =>
      recordAnnualFiling({
        ...values,
        kind,
        year,
        filedAt,
        channel: "eric",
        transferTicket: result.transferTicket,
        protocolPath: result.protocolPath,
        note: null,
      }),
  };
}

/** The ZM; the filing keeps every line the BZSt has afterwards, also after a berichtigte Meldung. */
export function zmEricFiling(input: ZmXmlInput): EricFiling {
  return {
    submission: () => zmSubmission(input),
    record: (result, filedAt) =>
      recordZmFiling({
        period: input.report.period,
        filedAt,
        channel: "eric",
        lines: input.report.lines,
        transferTicket: result.transferTicket,
        protocolPath: result.protocolPath,
        note: null,
      }),
  };
}

/** Validation passed: no error, possibly hints. */
export function passedValidation(result: EricResult): boolean {
  return result.code === ERIC_OK || result.code === ERIC_HINTS_ONLY;
}

const FINDING_BLOCK = /<(FehlerRegelpruefung|Hinweis)>([\s\S]*?)<\/\1>/g;

/** Plausibility errors and hints from ERiC's return buffer. */
export function ericFindings(details: string): EricFinding[] {
  return [...details.matchAll(FINDING_BLOCK)].map(([, tag, body]) => ({
    kind: tag === "Hinweis" ? "hint" : "error",
    field: fieldLabel(lastStep(childText(body, "Feldidentifikator"))),
    text: readableText(childText(body, "Text") ?? ""),
  }));
}

/** The messages in ELSTER's answer to a send that report a problem (return code other than 0). */
export function serverProblems(serverResponse: string | null): string[] {
  if (!serverResponse) return [];
  return [...serverResponse.matchAll(/<Rueckgabe>([\s\S]*?)<\/Rueckgabe>/g)]
    .map(([, body]) => ({ code: childText(body, "Code"), text: childText(body, "Text") }))
    .filter(({ code, text }) => code !== null && code !== "0" && text)
    .map(({ text }) => text as string);
}

/** What a successful send records: the declared values, ELSTER's ticket and the stored protocol. */
export function ericVatFiling(input: UstvaXmlInput, result: EricResult, filedAt: number): NewVatFiling {
  const values = ustvaFiledValues(input.report, input.summary);
  if (values === null) throw new Error("Für diesen Zeitraum ist keine Voranmeldung abzugeben.");
  return {
    ...values,
    period: input.report.period,
    filedAt,
    channel: "eric",
    transferTicket: result.transferTicket,
    protocolPath: result.protocolPath,
    note: null,
  };
}

function childText(body: string, tag: string): string | null {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(body);
  return match ? decodeEntities(match[1].trim()) : null;
}

/** "/Anmeldungssteuern[1]/Steuerfall[1]/Umsatzsteuervoranmeldung[1]/Kz46[1]" → "Kz46". */
function lastStep(path: string | null): string | null {
  return path?.split("/").at(-1)?.replace(/\[\d+\]$/, "") || null;
}

/** Field names of the ZM (Jahresdokumentation ZMDO) as the report calls them. */
const ZM_FIELD_LABELS: Record<string, string> = {
  knri_UStIdNr_Inland: "eigene USt-IdNr.",
  knre_UstIdNr_Erwerber: "USt-IdNr. des Kunden",
  betrag: "Summe",
  umsatzart: "Art der Leistung",
};

/** "Kz46" → "Kennzahl 46", ZM fields by their name in the report; other elements keep their name. */
function fieldLabel(element: string | null): string | null {
  if (element === null) return null;
  return ZM_FIELD_LABELS[element] ?? element.replace(/^Kz(\d+)$/, "Kennzahl $1");
}

/** ERiC quotes fields as '$/Elster[1]/…/Kz46[1]$'; the text names them as "Kennzahl 46". */
function readableText(text: string): string {
  return text.replace(/'\$([^$']*)\$'/g, (_, path: string) => fieldLabel(lastStep(path)) ?? path);
}

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
