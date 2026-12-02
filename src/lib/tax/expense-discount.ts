/**
 * Skonto on an expense (§ 17 UStG): the discount lowers the price paid, so the Vorsteuer deducted
 * from the expense shrinks by the discount's VAT share. Shared by the expense page, the UStVA and
 * the DATEV export, so all three book the same split.
 */
import { allowsInputVat } from "$lib/reports/euer-deduction";
import { apportion } from "$lib/reports/ustva-cash";
import { lineVatCent } from "$lib/utils/totals";

/** A position of the discounted expense, with the Kennzahl of its category. */
export type DiscountedItem = { lineTotal: number; vatRate: number; euerKz: string | null };

/** The part of a discount on one VAT rate; rate 0 holds the positions whose Vorsteuer was never deducted. */
export type DiscountShare = { vatRate: number; grossCent: number; inputVatCent: number };

const PERCENT = 100;

/**
 * Splits `discountCent` over the expense's VAT rates in proportion to their gross amounts, rounded
 * so the parts add up to the discount. Positions without deducted Vorsteuer (the expense dates from
 * the time as Kleinunternehmer, or § 15 Abs. 1a UStG bars it) count at rate 0: their share lowers
 * the cost only. Highest rate first.
 */
export function splitDiscount(items: DiscountedItem[], discountCent: number, isKleinunternehmer: boolean): DiscountShare[] {
  const grossByRate = new Map<number, number>();
  for (const item of items) {
    const deducted = !isKleinunternehmer && (item.euerKz === null || allowsInputVat(item.euerKz));
    const rate = deducted ? item.vatRate : 0;
    const gross = item.lineTotal + lineVatCent(item.lineTotal, item.vatRate);
    grossByRate.set(rate, (grossByRate.get(rate) ?? 0) + gross);
  }
  const groups = [...grossByRate]
    .map(([vatRate, gross]) => ({ vatRate, net: gross }))
    .sort((a, b) => b.vatRate - a.vatRate);
  const grossShares = apportion(groups, discountCent);
  return groups
    .map((group, i) => ({
      vatRate: group.vatRate,
      grossCent: grossShares[i],
      inputVatCent: Math.round((grossShares[i] * group.vatRate) / (PERCENT + group.vatRate)),
    }))
    .filter((share) => share.grossCent !== 0);
}

/** Skonto is rarely more than 3 %; a larger rest is more likely a part still to pay. */
const TYPICAL_DISCOUNT_MAX_PERCENT = 3;

/** Whether the rest left open on an expense is small enough to suggest booking it as a Skonto. */
export function restLooksLikeDiscount(restCent: number, totalCent: number): boolean {
  return restCent > 0 && restCent * PERCENT <= totalCent * TYPICAL_DISCOUNT_MAX_PERCENT;
}

/** The Vorsteuer the discount takes back: what Kennzahl 66 loses in the period of the discount. */
export function discountInputVatCent(shares: DiscountShare[]): number {
  return shares.reduce((total, share) => total + share.inputVatCent, 0);
}
