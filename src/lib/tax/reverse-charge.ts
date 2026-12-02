import { STANDARD_VAT_RATE } from "$lib/utils/vat";

/**
 * Rate of the tax the recipient owes on § 13b purchases. Reverse-charge expense items are stored without a
 * VAT rate, so the standard rate applies; purchases at the reduced rate are not told apart.
 */
export const REVERSE_CHARGE_VAT_RATE = STANDARD_VAT_RATE;

/** Tax owed on a § 13b net amount (cents). */
export function reverseChargeTaxCent(netCent: number): number {
  return Math.round((netCent * REVERSE_CHARGE_VAT_RATE) / 100);
}
