/**
 * Beschränkt abziehbare Betriebsausgaben: how an amount booked on a Kennzahl splits into the
 * form's columns "abziehbar" and "nicht abziehbar", and which Kennzahlen lose the input VAT.
 * Shared by the Anlage EÜR, the UStVA, the tax reserve and the DATEV export, so all four agree.
 */
import { lineVatCent } from "$lib/utils/totals";
import { EUER_KZ, EUER_LINES } from "./euer-form";

/** § 4 Abs. 5 Satz 1 Nr. 2 EStG: 70 % of appropriate, documented business meals are deductible. */
export const ENTERTAINMENT_DEDUCTIBLE_PERCENT = 70;

export type KzAmount = { kz: string; cents: number };

/**
 * The parts of an amount booked on `kz`. Only Bewirtung splits; the deductible part is rounded,
 * the non-deductible part is the rest, so both add up to the amount exactly.
 */
export function splitByKz(kz: string, cents: number): KzAmount[] {
  if (kz !== EUER_KZ.entertainment) return [{ kz, cents }];
  const deductible = Math.round((cents * ENTERTAINMENT_DEDUCTIBLE_PERCENT) / 100);
  return [
    { kz: EUER_KZ.entertainment, cents: deductible },
    { kz: EUER_KZ.entertainmentNondeductible, cents: cents - deductible },
  ];
}

/**
 * § 15 Abs. 1a UStG bars the input VAT on expenses § 4 Abs. 5 Satz 1 Nr. 1 to 4 and 7 EStG bars:
 * gifts above the limit and the other non-deductible expenses. They count gross instead
 * (Anleitung zur Anlage EÜR, Zeile 57/58). Bewirtung and the study keep their input VAT.
 */
const WITHOUT_INPUT_VAT: ReadonlySet<string> = new Set([EUER_KZ.giftsNondeductible, EUER_KZ.otherRestrictedNondeductible]);

export function allowsInputVat(kz: string): boolean {
  return !WITHOUT_INPUT_VAT.has(kz);
}

const NONDEDUCTIBLE_KZ: ReadonlySet<string> = new Set(
  EUER_LINES.filter((line) => line.kind === "nondeductible").map((line) => line.kz),
);

/** Kennzahlen on which an amount is not deductible in full, or loses its input VAT. */
export const RESTRICTED_KZ: readonly string[] = [...NONDEDUCTIBLE_KZ, EUER_KZ.entertainment];

/** The part of an amount booked on `kz` that lowers the profit. */
export function deductibleCent(kz: string, cents: number): number {
  return splitByKz(kz, cents)
    .filter((part) => !NONDEDUCTIBLE_KZ.has(part.kz))
    .reduce((total, part) => total + part.cents, 0);
}

/** An expense position booked on a Kennzahl, with what decides about its input VAT. */
export type RestrictedPosition = {
  lineTotal: number;
  vatRate: number;
  euerKz: string;
  isReverseCharge: boolean;
  /** Status at the expense's date: without input VAT deduction the position counts gross. */
  isKleinunternehmer: boolean;
};

function inputVatOf(p: RestrictedPosition): number {
  return p.isKleinunternehmer || p.isReverseCharge ? 0 : lineVatCent(p.lineTotal, p.vatRate);
}

/** Input VAT on the positions § 15 Abs. 1a UStG bars; it must not reach UStVA Kz 66 or EÜR Kz 185. */
export function barredInputVatCent(positions: RestrictedPosition[]): number {
  return positions.filter((p) => !allowsInputVat(p.euerKz)).reduce((total, p) => total + inputVatOf(p), 0);
}

export type ExpenseCorrection = {
  /** Non-deductible part of the net amounts. */
  netCent: number;
  /** The same, gross for positions from the time as Kleinunternehmer. */
  netWithKleinunternehmerGrossCent: number;
  inputVatCent: number;
};

/**
 * What restricted positions take off sums that count every position in full (the tax reserve):
 * the non-deductible part and the barred input VAT. A position without input VAT deduction
 * is not deductible gross, so its whole gross amount leaves the profit. A § 13b position
 * counts net even for a Kleinunternehmer, like in the Anlage EÜR.
 */
export function restrictedExpenseCorrection(positions: RestrictedPosition[]): ExpenseCorrection {
  const correction: ExpenseCorrection = { netCent: 0, netWithKleinunternehmerGrossCent: 0, inputVatCent: 0 };
  for (const p of positions) {
    const gross = p.lineTotal + lineVatCent(p.lineTotal, p.vatRate);
    const nondeductibleNet = p.lineTotal - deductibleCent(p.euerKz, p.lineTotal);
    correction.netCent += nondeductibleNet;
    correction.netWithKleinunternehmerGrossCent +=
      p.isKleinunternehmer && !p.isReverseCharge ? gross - deductibleCent(p.euerKz, gross) : nondeductibleNet;
    if (!allowsInputVat(p.euerKz)) correction.inputVatCent += inputVatOf(p);
  }
  return correction;
}
