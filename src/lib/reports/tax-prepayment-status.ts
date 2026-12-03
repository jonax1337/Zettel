import { loadSettings } from "$lib/db/queries";
import { listRecordedPrepayments } from "$lib/db/transactions";
import { unpaidTaxPrepayments, type UnpaidTaxPrepayment } from "$lib/tax/prepayments";

/** The unpaid Vorauszahlungen of the previous and the current year for the taxes the user pays them for, for the to-do list. */
export async function loadUnpaidTaxPrepayments(now: number): Promise<UnpaidTaxPrepayment[]> {
  const year = new Date(now * 1000).getFullYear();
  const [recorded, settings] = await Promise.all([listRecordedPrepayments(year - 1), loadSettings()]);
  return unpaidTaxPrepayments(recorded, year, settings.taxOfficeState);
}
