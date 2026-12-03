/**
 * Sondervorauszahlung under a Dauerfristverlängerung (§§ 46 to 48 UStDV): a monthly filer announces and pays
 * one eleventh of the previous year's Vorauszahlungen by 10 February, and the last Voranmeldung of the year
 * deducts it (Kennzahl 39). Zettel proposes the amount from its own Voranmeldungen of the previous year; what
 * was announced is recorded as an annual filing, and only that recorded amount is deducted.
 */
import { listAnnualFilings } from "$lib/db/annual-filings";
import { loadSettings } from "$lib/db/queries";
import { specialPrepaymentDueDate } from "$lib/tax/deadlines";
import { loadUstvaPeriods, owesSpecialPrepayment, payableOf } from "./ustva";
import { vatPeriodsOfYear } from "./vat-period";

const MONTHS_FOR_ONE_ELEVENTH = 11;
const CENTS_PER_EURO = 100;

export type SpecialPrepaymentProposal = {
  year: number;
  /**
   * The previous year's Vorauszahlungen before the deduction of its own Sondervorauszahlung: the remaining
   * Vorauszahlungen (Kennzahl 83) plus that Sondervorauszahlung, line 8 of the form USt 1 H.
   */
  baseCent: number;
  /** One eleventh in whole euros, 0 for a surplus: what goes into Kennzahl 38. */
  amountCent: number;
  dueDate: number;
};

/** One eleventh of the base, cut to whole euros like every amount of the Anmeldung; a surplus gives 0. */
export function specialPrepaymentOf(baseCent: number): number {
  if (baseCent <= 0) return 0;
  return Math.floor(baseCent / MONTHS_FOR_ONE_ELEVENTH / CENTS_PER_EURO) * CENTS_PER_EURO;
}

export async function loadSpecialPrepaymentProposal(year: number): Promise<SpecialPrepaymentProposal> {
  const [previousYear, settings] = await Promise.all([
    loadUstvaPeriods(vatPeriodsOfYear(year - 1, "month")),
    loadSettings(),
  ]);
  const baseCent = previousYear.reduce((total, { summary }) => total + payableOf(summary), 0);
  return {
    year,
    baseCent,
    amountCent: specialPrepaymentOf(baseCent),
    dueDate: specialPrepaymentDueDate(year, settings.taxOfficeState),
  };
}

export type DueSpecialPrepayment = { year: number; dueDate: number };

/** The current year's Sondervorauszahlung while it is owed and not recorded, for the to-do list. */
export async function loadDueSpecialPrepayment(now: number): Promise<DueSpecialPrepayment | null> {
  const year = new Date(now * 1000).getFullYear();
  const [settings, filings] = await Promise.all([loadSettings(), listAnnualFilings("vat_special_prepayment", year)]);
  if (!owesSpecialPrepayment(settings) || filings.length > 0) return null;
  return { year, dueDate: specialPrepaymentDueDate(year, settings.taxOfficeState) };
}
