import { EUER_CATEGORY_LINES, EUER_KZ, EUER_LINE_NUMBERS, FIXED_ASSET_KZ } from "$lib/reports/euer-form";

const FIXED_ASSET_LABEL = "Anlagegut · wird über die AfA abgeschrieben (Anlage AVEÜR)";

/** The lines a category can be booked on, with their number in the given year's form, and the asset marker. */
export function euerLineItems(formYear: number): { value: string; label: string }[] {
  return [
    ...EUER_CATEGORY_LINES.map((line) => ({
      value: line.kz,
      label: `Kz ${line.kz} · Zeile ${EUER_LINE_NUMBERS[formYear][line.kz]} · ${line.categoryLabel ?? line.label}`,
    })),
    { value: FIXED_ASSET_KZ, label: FIXED_ASSET_LABEL },
  ];
}

/** No Kennzahl means Kz 183, the other deductible expenses. */
export function euerLineSummary(euerKz: string | null, formYear: number): string {
  if (euerKz === FIXED_ASSET_KZ) return FIXED_ASSET_LABEL;
  const kz = euerKz ?? EUER_KZ.expenseOther;
  const line = EUER_CATEGORY_LINES.find((l) => l.kz === kz);
  if (!line) return `Kz ${kz}`;
  return `Zeile ${EUER_LINE_NUMBERS[formYear][kz]} · ${line.categoryLabel ?? line.label}`;
}
