/**
 * Direct filing with ELSTER through ERiC. Rust loads ERiC, wraps the Nutzdaten in the ElsterXML
 * envelope with the Hersteller-ID and decides whether a send is a test (`src-tauri/src/eric`); this
 * module builds the Nutzdaten and reads ERiC's answers.
 */
import { device } from "$lib/device/commands";
import type { AnnualFiledValues } from "$lib/db/annual-filings";
import type { EricFilingRecord } from "$lib/db/eric-filings";
import { buildUstvaPayload, ustvaFiledValues, ustvaSupplierName, type UstvaXmlInput } from "./ustva-xml";
import { senderName } from "./elster-xml";
import { toElsterTaxNumber } from "./tax-number";
import { buildUstPayload, type UstXmlInput } from "./ust-xml";
import { buildEuerPayload, type EuerXmlInput } from "./euer-xml";
import { buildZmPayload, type ZmXmlInput } from "./zm-xml";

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
  /** A real send ELSTER accepted, until its filing is recorded. */
  pending: PendingEricFiling | null;
  protocolError: string | null;
  /** Why this computer could not keep the accepted send (`pending.id` is then null). */
  keepError: string | null;
  testTransmission: boolean;
};

/**
 * A send ELSTER accepted whose filing is not recorded yet. Rust keeps it on this computer from the moment ERiC
 * returns (`src-tauri/src/eric/pending.rs`) until the filing is recorded where the data lives (`eric-pending.ts`).
 */
export type PendingEricFiling = {
  /** Null when this computer could not keep the send: then it lives only as long as the dialog. */
  id: string | null;
  /** The data set the return was built from (`dataSetKey`); the filing is recorded there and nowhere else. */
  dataSet: string;
  record: EricFilingRecord;
  transferTicket: string;
  /** When ELSTER accepted the return (Unix seconds); the filing's date. */
  acceptedAt: number;
  /** ERiC's protocol PDF on this computer, if it printed one. */
  protocolPath: string | null;
};

/** A send Rust kept but cannot read: its folder and why, so the user can check it in Mein ELSTER. */
export type UnreadableEricFiling = { folder: string; error: string };

/** The sends Rust keeps: those it can read, and the folders of those it cannot. */
export type KeptEricFilings = { filings: PendingEricFiling[]; unreadable: UnreadableEricFiling[] };

/**
 * Whether a round may record a kept send now (`pending::claim`): `held` while another round records it (another window
 * or another Zettel on this computer), `gone` once it was forgotten because its filing is recorded.
 */
export type EricClaim = "claimed" | "held" | "gone";

/** `unknown`: the connection broke off, only Mein ELSTER tells whether the return arrived. */
export type EricDelivery = "accepted" | "notAccepted" | "unknown";

export type EricFinding = { kind: "error" | "hint"; field: string | null; text: string };

/** ERiC's code for success. */
const ERIC_OK = 0;
const ERIC_HINTS_ONLY = 610_001_003;
/** The first four digits of the 13-digit ELSTER tax number name the Finanzamt. */
const TAX_OFFICE_DIGITS = 4;

export function ericStatus(): Promise<EricStatus> {
  return device.call("eric_status");
}

/** Opens the tax administration's privacy information that ships with ERiC. */
export function openEricPrivacyNotice(): Promise<void> {
  return device.call("eric_open_privacy_notice");
}

export function recordEricConsent(): Promise<number> {
  return device.call("eric_record_consent");
}

export function validateWithEric(submission: EricSubmission): Promise<EricResult> {
  return device.call("eric_validate", { submission });
}

/** What a send needs besides the return: the user's credentials, and what an accepted send records where. */
export type EricSendRequest = {
  certificatePath: string;
  pin: string;
  /** The name the protocol PDF gets in the documents folder, without extension. */
  protocolStem: string;
  dataSet: string;
  record: EricFilingRecord;
};

export function sendWithEric(submission: EricSubmission, request: EricSendRequest): Promise<EricResult> {
  return device.call("eric_send", { submission, ...request });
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
  /** What the filing records once ELSTER accepted the return. */
  record: EricFilingRecord;
};

export function ustvaEricFiling(input: UstvaXmlInput): EricFiling {
  return {
    submission: (manufacturerId) => ustvaSubmission(input, manufacturerId),
    record: ustvaFilingRecord(input),
  };
}

/**
 * An annual return; its Nutzdaten carry no Hersteller-ID, Rust puts it into the envelope. `isCorrection` is what the
 * return built by `build` says.
 */
export function annualEricFiling(
  filing: { kind: "vat_return" | "euer"; year: number; values: AnnualFiledValues; isCorrection: boolean },
  build: () => EricSubmission,
): EricFiling {
  const { kind, year, values, isCorrection } = filing;
  return { submission: build, record: { table: "annual", filing: { ...values, kind, year, isCorrection } } };
}

/** The ZM; the filing keeps every line the BZSt has afterwards, also after a berichtigte Meldung. */
export function zmEricFiling(input: ZmXmlInput): EricFiling {
  return {
    submission: () => zmSubmission(input),
    record: {
      table: "zm",
      filing: { period: input.report.period, lines: input.report.lines, isCorrection: input.filedLines !== null },
    },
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

/** What a sent Voranmeldung records: the declared values of its period. */
export function ustvaFilingRecord(input: UstvaXmlInput): Extract<EricFilingRecord, { table: "vat" }> {
  const values = ustvaFiledValues(input.report, input.summary);
  if (values === null) throw new Error("Für diesen Zeitraum ist keine Voranmeldung abzugeben.");
  return { table: "vat", filing: { ...values, period: input.report.period, isCorrection: input.isCorrection } };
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
