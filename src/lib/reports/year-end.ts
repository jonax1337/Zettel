/**
 * Jahresabschluss (roadmap 4.4): the facts about a year that decide whether its Anlage EÜR is
 * ready to file. A Beleg belongs to the year it was issued in; what is still unpaid counts in the
 * EÜR only in the year it is paid.
 */
import { periodForYear } from "$lib/dashboard/period";
import { listAnnualFilings, type AnnualFiling } from "$lib/db/annual-filings";
import { countBankBookingsOfYear } from "$lib/db/bank";
import { select } from "$lib/db/client";
import { isKleinunternehmerThroughout, listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import type { EuerReport } from "./euer";
import { euerFiledValues, sameAnnualFiledValues } from "./euer-filing";
import { buildEuerReport } from "./euer-load";
import { loadVatReturnStatusOfYears, type VatReturnStatus } from "./vat-return-status";

export type YearEndFacts = {
  year: number;
  /** Imported bank bookings of the year and how many still need a decision. */
  bank: { total: number; open: number };
  invoiceDrafts: number;
  expenseDrafts: number;
  /** Booked expenses without an attached document. */
  expensesWithoutDocument: number;
  unpaidInvoices: number;
  unpaidExpenses: number;
  vatReturns: VatReturnStatus;
  /** False when the whole year was under the Kleinunternehmer rule: no Umsatzsteuererklärung then. */
  regularTaxation: boolean;
  euer: EuerReport;
  filings: AnnualFiling[];
  /** The figures differ from the last filing; false without a filing. */
  changedSinceFiling: boolean;
};

type DocumentCounts = {
  invoice_drafts: number;
  expense_drafts: number;
  expenses_without_document: number;
  unpaid_invoices: number;
  unpaid_expenses: number;
};

async function countDocuments(start: number, end: number): Promise<DocumentCounts> {
  const inYear = "issue_date >= ? AND issue_date < ?";
  const [row] = await select<DocumentCounts>(
    `SELECT
       (SELECT COUNT(*) FROM invoices WHERE status = 'draft' AND ${inYear}) AS invoice_drafts,
       (SELECT COUNT(*) FROM expenses WHERE status = 'draft' AND ${inYear}) AS expense_drafts,
       (SELECT COUNT(*) FROM expenses
          WHERE status IN ('open', 'partial', 'paid') AND pdf_path IS NULL AND ${inYear}) AS expenses_without_document,
       (SELECT COUNT(*) FROM invoices WHERE status IN ('sent', 'partial') AND ${inYear}) AS unpaid_invoices,
       (SELECT COUNT(*) FROM expenses WHERE status IN ('open', 'partial') AND ${inYear}) AS unpaid_expenses`,
    [start, end, start, end, start, end, start, end, start, end],
  );
  return row;
}

export async function loadYearEndFacts(year: number, now: number): Promise<YearEndFacts> {
  const { start, end } = periodForYear(year);
  const [bank, counts, vatReturns, kleinunternehmerPeriods, euer, filings] = await Promise.all([
    countBankBookingsOfYear(year),
    countDocuments(start, end),
    loadVatReturnStatusOfYears([year], now),
    listKleinunternehmerPeriods(),
    buildEuerReport(year),
    listAnnualFilings("euer", year),
  ]);
  const lastFiling = filings.at(-1);
  return {
    year,
    bank,
    invoiceDrafts: counts.invoice_drafts,
    expenseDrafts: counts.expense_drafts,
    expensesWithoutDocument: counts.expenses_without_document,
    unpaidInvoices: counts.unpaid_invoices,
    unpaidExpenses: counts.unpaid_expenses,
    vatReturns,
    regularTaxation: !isKleinunternehmerThroughout(kleinunternehmerPeriods, start, end - 1),
    euer,
    filings,
    changedSinceFiling: lastFiling !== undefined && !sameAnnualFiledValues(lastFiling, euerFiledValues(euer)),
  };
}
