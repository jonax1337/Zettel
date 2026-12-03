export const STANDARD_VAT_RATE = 19;
export const REDUCED_VAT_RATE = 7;

/** The German VAT rates Zettel books: none, reduced, standard. */
export const VAT_RATES: readonly number[] = [0, REDUCED_VAT_RATE, STANDARD_VAT_RATE];

export const VAT_RATE_ITEMS = VAT_RATES.map((rate) => ({ value: String(rate), label: `${rate} %` }));

export function vatRateForNewItem(vatExempt: boolean): number {
  return vatExempt ? 0 : STANDARD_VAT_RATE;
}
