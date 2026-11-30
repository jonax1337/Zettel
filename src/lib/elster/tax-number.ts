/**
 * Steuernummer im ELSTER-Format (13 Stellen), wie sie die Voranmeldung verlangt.
 *
 * Quelle: Bayerisches Landesamt für Steuern, „Prüfung der Steuer- und
 * Steueridentifikationsnummer“ (Stand 02.09.2026), Kapitel 3 bis 5. Das ELSTER-Format ist
 * FFFF0BBBUUUUP (NRW FFFF0BBBBUUUP): vierstellige Bundesfinanzamtsnummer, eine 0, dann
 * Bezirk, Unterscheidungsnummer und Prüfziffer. Auf dem Bescheid steht die Finanzamtsnummer
 * ohne die Landesziffern davor, deshalb braucht die Umrechnung das Bundesland.
 */

export type FederalState = {
  code: string;
  name: string;
  /** Leading digits of the Bundesfinanzamtsnummer that the Bescheid leaves out. */
  prefix: string;
};

export const FEDERAL_STATES: readonly FederalState[] = [
  { code: "BW", name: "Baden-Württemberg", prefix: "28" },
  { code: "BY", name: "Bayern", prefix: "9" },
  { code: "BE", name: "Berlin", prefix: "11" },
  { code: "BB", name: "Brandenburg", prefix: "3" },
  { code: "HB", name: "Bremen", prefix: "24" },
  { code: "HH", name: "Hamburg", prefix: "22" },
  { code: "HE", name: "Hessen", prefix: "26" },
  { code: "MV", name: "Mecklenburg-Vorpommern", prefix: "4" },
  { code: "NI", name: "Niedersachsen", prefix: "23" },
  { code: "NW", name: "Nordrhein-Westfalen", prefix: "5" },
  { code: "RP", name: "Rheinland-Pfalz", prefix: "27" },
  { code: "SL", name: "Saarland", prefix: "1" },
  { code: "SN", name: "Sachsen", prefix: "3" },
  { code: "ST", name: "Sachsen-Anhalt", prefix: "3" },
  { code: "SH", name: "Schleswig-Holstein", prefix: "21" },
  { code: "TH", name: "Thüringen", prefix: "4" },
];

const ELSTER_TAX_NUMBER_LENGTH = 13;
const FEDERAL_OFFICE_DIGITS = 4;
/** Bezirk, Unterscheidungsnummer and Prüfziffer: the part after the office number. */
const LOCAL_DIGITS = 8;
const FORMAT_KEY = "0";
/** Hessen prints the office number as 0FF; tax advisers often drop the 0. */
const HESSEN_CODE = "HE";
const TAX_ID_LENGTH = 11;
const TAX_ID_CHECKSUM_MODULUS = 11;
const DIGIT_BASE = 10;
/** Rechnungen brauchen Steuernummer oder USt-IdNr. (§ 14 Abs. 4 UStG, § 34a UStDV), nie die Steuer-ID. */
const TAX_ID_INSTEAD =
  "Das ist die Steuer-ID (11 Ziffern, persönlich), nicht die Steuernummer, die das Finanzamt für den Betrieb vergibt.";

export type ElsterTaxNumber = { ok: true; value: string } | { ok: false; reason: string };

function fail(reason: string): ElsterTaxNumber {
  return { ok: false, reason };
}

function isElsterFormat(digits: string): boolean {
  return digits.length === ELSTER_TAX_NUMBER_LENGTH && digits[FEDERAL_OFFICE_DIGITS] === FORMAT_KEY;
}

/** The digits of the Bescheid number without Hessen's optional leading 0 before the office number. */
function bescheidDigits(digits: string, state: FederalState): string {
  const officeDigits = FEDERAL_OFFICE_DIGITS - state.prefix.length;
  const withLeadingZero = officeDigits + 1 + LOCAL_DIGITS;
  return state.code === HESSEN_CODE && digits.length === withLeadingZero && digits.startsWith("0")
    ? digits.slice(1)
    : digits;
}

/**
 * Whether the digits form a Steuerliche Identifikationsnummer: 11 digits, the first not 0, exactly one
 * digit twice or three times among the first ten, and the check digit of ISO 7064 MOD 11,10 (BayLfSt,
 * „Prüfung der Steuer- und Steueridentifikationsnummer“, Kapitel 2.2).
 * People mix it up with the Steuernummer; the IdNr belongs to the person, not to the business.
 */
export function isTaxIdentificationNumber(digits: string): boolean {
  if (!/^[1-9]\d{10}$/.test(digits)) return false;
  const counts = new Map<string, number>();
  for (const digit of digits.slice(0, TAX_ID_LENGTH - 1)) counts.set(digit, (counts.get(digit) ?? 0) + 1);
  const repeated = [...counts.values()].filter((count) => count > 1);
  if (repeated.length !== 1 || repeated[0] > 3) return false;
  let product = DIGIT_BASE;
  for (const digit of digits.slice(0, TAX_ID_LENGTH - 1)) {
    const sum = (Number(digit) + product) % DIGIT_BASE || DIGIT_BASE;
    product = (sum * 2) % TAX_ID_CHECKSUM_MODULUS;
  }
  const check = (TAX_ID_CHECKSUM_MODULUS - product) % DIGIT_BASE;
  return check === Number(digits[TAX_ID_LENGTH - 1]);
}

/**
 * Converts the Steuernummer from the Bescheid (any separators) into the 13-digit ELSTER format.
 * A number already in ELSTER format is kept; it must belong to the chosen Land.
 */
export function toElsterTaxNumber(taxNumber: string, stateCode: string): ElsterTaxNumber {
  const digits = taxNumber.replace(/\D/g, "");
  if (digits === "") return fail("Die Steuernummer fehlt.");
  const state = FEDERAL_STATES.find((s) => s.code === stateCode);
  if (!state) {
    return fail(isTaxIdentificationNumber(digits) ? TAX_ID_INSTEAD : "Das Bundesland des Finanzamts fehlt.");
  }

  if (isElsterFormat(digits)) {
    return digits.startsWith(state.prefix)
      ? { ok: true, value: digits }
      : fail(`Die Steuernummer gehört nicht zu einem Finanzamt in ${state.name}.`);
  }

  const officeDigits = FEDERAL_OFFICE_DIGITS - state.prefix.length;
  const local = bescheidDigits(digits, state);
  if (local.length === LOCAL_DIGITS) {
    return fail("Die Steuernummer braucht die Finanzamtsnummer davor, so wie auf dem Bescheid.");
  }
  if (local.length !== officeDigits + LOCAL_DIGITS) {
    if (isTaxIdentificationNumber(digits)) return fail(TAX_ID_INSTEAD);
    return fail(`Eine Steuernummer aus ${state.name} hat ${officeDigits + LOCAL_DIGITS} Ziffern.`);
  }
  return { ok: true, value: state.prefix + local.slice(0, officeDigits) + FORMAT_KEY + local.slice(officeDigits) };
}
