import type { EuerLine } from "$lib/reports/euer";
import { EUER_KZ } from "$lib/reports/euer-form";

export type EuerSection = { title: string; lines: EuerLine[] };

/** The blocks of the form's expense part after the unrestricted ones, by their Kennzahlen. */
const RESTRICTED_KZ: ReadonlySet<string> = new Set([
  EUER_KZ.giftsDeductible,
  EUER_KZ.giftsNondeductible,
  EUER_KZ.entertainment,
  EUER_KZ.entertainmentNondeductible,
  EUER_KZ.meals,
  EUER_KZ.studyDeductible,
  EUER_KZ.studyNondeductible,
  EUER_KZ.homeOfficeDay,
  EUER_KZ.otherRestrictedDeductible,
  EUER_KZ.otherRestrictedNondeductible,
]);
const CAR_KZ: ReadonlySet<string> = new Set([
  EUER_KZ.carLeasing,
  EUER_KZ.carTaxesInsurance,
  EUER_KZ.carOther,
  EUER_KZ.privateCarTrips,
  EUER_KZ.commuteReduction,
  EUER_KZ.commuteAllowance,
]);

/**
 * The form's blocks, each income or expense part ending with its sum line: income, the expenses
 * (unrestricted, restricted, car and trips; the sum after the last one shown), then the
 * additional details (Entnahmen, Einlagen). Works on lines with empty ones already left out.
 */
export function splitEuerSections(lines: EuerLine[]): EuerSection[] {
  const incomeEnd = lines.findIndex((line) => line.kz === EUER_KZ.incomeSum) + 1;
  const expenseEnd = lines.findIndex((line) => line.kz === EUER_KZ.expenseSum) + 1;
  const expenses = lines.slice(incomeEnd, expenseEnd);
  const isSum = (line: EuerLine) => line.kz === EUER_KZ.expenseSum;
  const body = expenses.filter((line) => !isSum(line));
  const expenseSections = [
    { title: "Betriebsausgaben", lines: body.filter((line) => !RESTRICTED_KZ.has(line.kz) && !CAR_KZ.has(line.kz)) },
    { title: "Beschränkt abziehbare Betriebsausgaben", lines: body.filter((line) => RESTRICTED_KZ.has(line.kz)) },
    { title: "Kfz-Kosten und andere Fahrtkosten", lines: body.filter((line) => CAR_KZ.has(line.kz)) },
  ].filter((section) => section.lines.length > 0);
  const sum = expenses.filter(isSum);
  // With every expense line empty and hidden, the sum still needs a block.
  if (expenseSections.length === 0) expenseSections.push({ title: "Betriebsausgaben", lines: [] });
  expenseSections.at(-1)?.lines.push(...sum);
  return [
    { title: "Betriebseinnahmen", lines: lines.slice(0, incomeEnd) },
    ...expenseSections,
    { title: "Zusätzliche Angaben bei Einzelunternehmen", lines: lines.slice(expenseEnd) },
  ].filter((section) => section.lines.length > 0);
}

/**
 * A line without amount that has nothing to tell. Sums and lines with a hint stay visible,
 * because the hint says what the user has to add by hand (AfA, payments to the tax office).
 */
export function isEmptyEuerLine(line: EuerLine): boolean {
  return line.amountCent === null && line.kind !== "sum" && !line.hint;
}
