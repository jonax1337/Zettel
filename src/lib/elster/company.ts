/**
 * Angaben zum Unternehmen, die nur ELSTER braucht: die Wirtschafts-Identifikationsnummer und der
 * Rechtsformschlüssel der Anlage EÜR.
 */
import type { Settings } from "$lib/db/schema";

type LegalForm = Settings["legalForm"];
export type ElsterLegalForm = NonNullable<Settings["elsterLegalForm"]>;

/** "DE" and nine digits, optionally the five-digit Unterscheidungsmerkmal of the activity (§ 139c AO). */
const ECONOMIC_ID = /^DE\d{9}(-\d{5})?$/;
const ECONOMIC_ID_BASE_LENGTH = 11;

/** The Rechtsformschlüssel a natural person can have for each legal form; the first is the default. */
export const ELSTER_LEGAL_FORMS: Record<LegalForm, { value: ElsterLegalForm; label: string }[]> = {
  trade: [
    { value: "120", label: "Sonstige Einzelgewerbetreibende (120)" },
    { value: "110", label: "Hausgewerbetreibende oder gleichgestellte Person (110)" },
  ],
  freelancer: [
    { value: "140", label: "Angehörige der freien Berufe (140)" },
    { value: "150", label: "Sonstige selbstständig tätige Person (150)" },
  ],
};

/** As typed, without spaces and in capitals: "de 123 456 789" → "DE123456789". */
export function normalizeEconomicId(text: string): string {
  return text.replace(/\s+/g, "").toUpperCase();
}

export function economicIdProblem(economicId: string): string | null {
  if (economicId === "") return null;
  if (!ECONOMIC_ID.test(economicId)) {
    return "Die W-IdNr. hat die Form DE123456788, mit Unterscheidungsmerkmal DE123456788-00001.";
  }
  const digits = economicId.slice(2, ECONOMIC_ID_BASE_LENGTH);
  return checkDigitOf(digits.slice(0, -1)) === Number(digits.at(-1)) ? null : "Die W-IdNr. ist ungültig: Die Prüfziffer passt nicht.";
}

/** ISO 7064 MOD 11,10 over the first eight digits, as for the German USt-IdNr.; ERiC checks it. */
function checkDigitOf(eightDigits: string): number {
  let product = 10;
  for (const digit of eightDigits) {
    const sum = (Number(digit) + product) % 10 || 10;
    product = (2 * sum) % 11;
  }
  const check = 11 - product;
  return check === 10 ? 0 : check;
}

/** The W-IdNr. without the Unterscheidungsmerkmal, as the Umsatzsteuererklärung takes it; empty when unset. */
export function economicIdBase(settings: Settings): string {
  return settings.economicId.slice(0, ECONOMIC_ID_BASE_LENGTH);
}

/** The W-IdNr. with the Unterscheidungsmerkmal, as the Anlage EÜR takes it; empty when not entered that way. */
export function economicIdWithSuffix(settings: Settings): string {
  return settings.economicId.length > ECONOMIC_ID_BASE_LENGTH ? settings.economicId : "";
}

/** The chosen key when it fits the legal form, else the legal form's default. */
export function elsterLegalFormOf(settings: Settings): ElsterLegalForm {
  const choices = ELSTER_LEGAL_FORMS[settings.legalForm];
  return choices.find((choice) => choice.value === settings.elsterLegalForm)?.value ?? choices[0].value;
}
