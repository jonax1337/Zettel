/**
 * Jahresabschluss (roadmap 4.4): the facts about a year that decide whether its Anlage EÜR is
 * ready to file. A Beleg belongs to the year it was issued in; what is still unpaid counts in the
 * EÜR only in the year it is paid.
 */
import { periodForYear } from "$lib/dashboard/period";
import { listAnnualFilings, type AnnualFiling } from "$lib/db/annual-filings";
import { countBankBookingsOfYear } from "$lib/db/bank";
import { loadAccountStatements, type AccountStatements } from "$lib/db/bank-statements";
import { select } from "$lib/db/client";
import type { EuerReport } from "./euer";
import { euerFiledValues, sameAnnualFiledValues } from "./euer-filing";
import { buildEuerReport } from "./euer-load";
import { loadVatReturnStatusOfYears, type VatReturnStatus } from "./vat-return-status";
import { loadVatAnnualReturn, vatAnnualFiledValues, type VatAnnualReturn } from "./vat-annual";
import { loadZmStatusOfYears, type ZmStatus } from "./zm-status";

export type YearEndFacts = {
  year: number;
  /** Imported bank bookings of the year and how many still need a decision. */
  bank: { total: number; open: number };
  /** The Saldenprüfung of the bank statements per account, for accounts with bookings or statements in the year. */
  bankStatements: AccountStatements[];
  invoiceDrafts: number;
  expenseDrafts: number;
  /** Booked expenses without an attached document. */
  expensesWithoutDocument: number;
  /** Vorgänge paid in the year that are other income or expenses and have no Beleg; private movements and tax payments need none. */
  transactionsWithoutDocument: number;
  unpaidInvoices: number;
  unpaidExpenses: number;
  vatReturns: VatReturnStatus;
  /** The Umsatzsteuererklärung of the year, its filings and whether its figures changed since the last one. */
  vatAnnualReturn: VatAnnualReturn;
  vatAnnualFilings: AnnualFiling[];
  vatAnnualChangedSinceFiling: boolean;
  zm: ZmStatus;
  euer: EuerReport;
  filings: AnnualFiling[];
  /** The figures differ from the last filing; false without a filing. */
  changedSinceFiling: boolean;
};

type DocumentCounts = {
  invoice_drafts: number;
  expense_drafts: number;
  expenses_without_document: number;
  transactions_without_document: number;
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
       (SELECT COUNT(*) FROM transactions
          WHERE kind IN ('income', 'expense') AND pdf_path IS NULL AND paid_at >= ? AND paid_at < ?) AS transactions_without_document,
       (SELECT COUNT(*) FROM invoices WHERE status IN ('sent', 'partial') AND ${inYear}) AS unpaid_invoices,
       (SELECT COUNT(*) FROM expenses WHERE status IN ('open', 'partial') AND ${inYear}) AS unpaid_expenses`,
    [start, end, start, end, start, end, start, end, start, end, start, end],
  );
  return row;
}

export async function loadYearEndFacts(year: number, now: number): Promise<YearEndFacts> {
  const { start, end } = periodForYear(year);
  const [bank, bankStatements, counts, vatReturns, vatAnnualReturn, vatAnnualFilings, zm, euer, filings] = await Promise.all([
    countBankBookingsOfYear(year),
    loadAccountStatements(year),
    countDocuments(start, end),
    loadVatReturnStatusOfYears([year], now),
    loadVatAnnualReturn(year),
    listAnnualFilings("vat_return", year),
    loadZmStatusOfYears([year], now),
    buildEuerReport(year),
    listAnnualFilings("euer", year),
  ]);
  const lastFiling = filings.at(-1);
  const lastVatAnnualFiling = vatAnnualFilings.at(-1);
  return {
    year,
    bank,
    bankStatements,
    invoiceDrafts: counts.invoice_drafts,
    expenseDrafts: counts.expense_drafts,
    expensesWithoutDocument: counts.expenses_without_document,
    transactionsWithoutDocument: counts.transactions_without_document,
    unpaidInvoices: counts.unpaid_invoices,
    unpaidExpenses: counts.unpaid_expenses,
    vatReturns,
    vatAnnualReturn,
    vatAnnualFilings,
    vatAnnualChangedSinceFiling:
      lastVatAnnualFiling !== undefined &&
      (vatAnnualReturn.kind === "none" ||
        !sameAnnualFiledValues(lastVatAnnualFiling, vatAnnualFiledValues(vatAnnualReturn))),
    zm,
    euer,
    filings,
    changedSinceFiling: lastFiling !== undefined && !sameAnnualFiledValues(lastFiling, euerFiledValues(euer)),
  };
}
