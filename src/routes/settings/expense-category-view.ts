import { EUER_CATEGORY_LINES, EUER_KZ, EUER_LINE_NUMBERS } from "$lib/reports/euer-form";

/** The lines a category can be booked on, with their number in the given year's form. */
export function euerLineItems(formYear: number): { value: string; label: string }[] {
  return EUER_CATEGORY_LINES.map((line) => ({
    value: line.kz,
    label: `Kz ${line.kz} · Zeile ${EUER_LINE_NUMBERS[formYear][line.kz]} · ${line.categoryLabel ?? line.label}`,
  }));
}

/** No Kennzahl means Kz 183, the other deductible expenses. */
export function euerLineSummary(euerKz: string | null, formYear: number): string {
  const kz = euerKz ?? EUER_KZ.expenseOther;
  const line = EUER_CATEGORY_LINES.find((l) => l.kz === kz);
  if (!line) return `Kz ${kz}`;
  return `Zeile ${EUER_LINE_NUMBERS[formYear][kz]} · ${line.categoryLabel ?? line.label}`;
}
