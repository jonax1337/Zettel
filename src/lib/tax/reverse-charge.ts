import { REDUCED_VAT_RATE, STANDARD_VAT_RATE } from "$lib/utils/vat";

/**
 * Rates of the tax the recipient owes on § 13b purchases and an innergemeinschaftlicher Erwerb, per position.
 * The supplier invoices none, so the rate is no part of the invoice: the user picks it, 19 % by default.
 */
export const REVERSE_CHARGE_RATES = [STANDARD_VAT_RATE, REDUCED_VAT_RATE] as const;
export type ReverseChargeRate = (typeof REVERSE_CHARGE_RATES)[number];

export const REVERSE_CHARGE_RATE_ITEMS = REVERSE_CHARGE_RATES.map((rate) => ({
  value: String(rate),
  label: `${rate} %`,
}));

/** The reverse-charge rate a position invoiced at `vatRate` would have: 7 % stays, everything else is 19 %. */
export function reverseChargeRateFor(vatRate: number): ReverseChargeRate {
  return vatRate === REDUCED_VAT_RATE ? REDUCED_VAT_RATE : STANDARD_VAT_RATE;
}

/** Tax owed on a § 13b net amount (cents) at the rate the recipient applies. */
export function reverseChargeTaxCent(netCent: number, rate: ReverseChargeRate): number {
  return Math.round((netCent * rate) / 100);
}
