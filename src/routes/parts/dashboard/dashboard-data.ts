import { comparisonPeriod, oneYearEarlier, type Period } from "$lib/dashboard/period";
import type { AgeBucket } from "$lib/dashboard/age-buckets";
import {
  draftInvoiceSummary,
  expectedPaymentsByWeek,
  monthlyExpensesNet,
  receivablesByAge,
  type DraftSummary,
  type MonthAmount,
} from "$lib/dashboard/overview-queries";
import {
  cashFlowForecast30d,
  loadFollowUps,
  loadKpis,
  monthlyRevenueInPeriod,
  oldestOverdue,
  openInvoiceRows,
  topCustomersInPeriod,
  type CashFlowForecast,
  type FollowUpItem,
  type Kpis,
  type MonthPoint,
  type OldestOverdue,
  type TopCustomerRow,
} from "$lib/dashboard/queries";
import { loadKleinunternehmerTurnover } from "$lib/dashboard/kleinunternehmer-turnover";
import { loadUnfiledAnnualReturns, type UnfiledAnnualReturn } from "$lib/reports/annual-return-status";
import { loadUnpaidTaxPrepayments } from "$lib/reports/tax-prepayment-status";
import { loadVatReturnStatus, type VatReturnStatus } from "$lib/reports/vat-return-status";
import { loadChangedEuerYears } from "$lib/reports/euer-filing";
import { loadChangedVatReturnYears } from "$lib/reports/vat-annual";
import { loadDueSpecialPrepayment, type DueSpecialPrepayment } from "$lib/reports/vat-special-prepayment";
import { loadZmStatus, type ZmStatus } from "$lib/reports/zm-status";
import { countOpenBankBookings } from "$lib/db/bank";
import { listInbox } from "$lib/inbox";
import type { ExpectedPayments } from "$lib/dashboard/weeks";
import type { KleinunternehmerTurnover } from "$lib/tax/kleinunternehmer-limits";
import type { UnpaidTaxPrepayment } from "$lib/tax/prepayments";
import { listCustomers } from "$lib/db/queries";
import { expireDueOffers, openOffersStats } from "$lib/db/offers";
import { dueRecurring, type RecurringListRow } from "$lib/db/recurring";
import { dueRecurringExpenses, type RecurringExpenseListRow } from "$lib/db/recurring-expenses";
import { listTimeEntries } from "$lib/db/time-entries";
import { summarizeEntries } from "$lib/time/summary";
import { nowUnix } from "$lib/utils/date";
import type { UnbilledTime } from "./todo";

const TOP_CUSTOMER_COUNT = 5;

type OfferStats = {
  count: number;
  total: number;
  unconvertedCount: number;
  expiringSoonCount: number;
};

/** Everything that does not depend on the selected period: what needs doing and what is owed. */
export type OverviewData = {
  customerCount: number;
  receivables: OldestOverdue;
  ageBuckets: AgeBucket[];
  followUps: FollowUpItem[];
  offerStats: OfferStats;
  dueTemplates: RecurringListRow[];
  dueExpenseTemplates: RecurringExpenseListRow[];
  cashFlow: CashFlowForecast;
  expectedPayments: ExpectedPayments;
  drafts: DraftSummary;
  unbilled: UnbilledTime;
  /** Null when the Kleinunternehmer status does not apply now. */
  kleinunternehmer: KleinunternehmerTurnover | null;
  openBankBookings: number;
  inboxReceipts: number;
  vatReturns: VatReturnStatus;
  changedEuerYears: number[];
  changedVatReturnYears: number[];
  specialPrepayment: DueSpecialPrepayment | null;
  taxPrepayments: UnpaidTaxPrepayment[];
  annualReturns: UnfiledAnnualReturn[];
  zm: ZmStatus;
};

/** The figures of the selected period and of the same span one year earlier. */
export type PeriodData = {
  kpis: Kpis;
  /** The same span one year earlier, up to the same day while the period is still running. */
  previousKpis: Kpis;
  revenueByMonth: MonthPoint[];
  expensesByMonth: MonthAmount[];
  lastYearRevenueByMonth: MonthPoint[];
  topCustomers: TopCustomerRow[];
};

async function loadUnbilledTime(): Promise<UnbilledTime> {
  const entries = await listTimeEntries({ status: "open" });
  const summary = summarizeEntries(entries);
  // A running timer has no duration yet and is left out of the sums, so it is left out of the count too.
  const projectIds = new Set(entries.filter((e) => e.durationMinutes !== null).map((e) => e.projectId));
  return { minutes: summary.openMinutes, amountCent: summary.openAmountCent, projectCount: projectIds.size };
}

export async function loadOverviewData(): Promise<OverviewData> {
  const now = nowUnix();
  const [, openInvoices] = await Promise.all([expireDueOffers(), openInvoiceRows()]);
  const [
    customers,
    receivables,
    ageBuckets,
    followUps,
    offerStats,
    dueTemplates,
    dueExpenseTemplates,
    cashFlow,
    expectedPayments,
    drafts,
    unbilled,
    kleinunternehmer,
    openBankBookings,
    inboxReceipts,
    vatReturns,
    changedEuerYears,
    changedVatReturnYears,
    specialPrepayment,
    taxPrepayments,
    annualReturns,
    zm,
  ] = await Promise.all([
    listCustomers(),
    oldestOverdue(openInvoices),
    receivablesByAge(now, openInvoices),
    loadFollowUps(),
    openOffersStats(),
    dueRecurring(),
    dueRecurringExpenses(),
    cashFlowForecast30d(),
    expectedPaymentsByWeek(now, openInvoices),
    draftInvoiceSummary(),
    loadUnbilledTime(),
    loadKleinunternehmerTurnover(now),
    countOpenBankBookings(),
    // The folder is a convenience: an unreachable documents root must not take the overview down.
    listInbox().then((files) => files.length).catch(() => 0),
    loadVatReturnStatus(now),
    loadChangedEuerYears(),
    loadChangedVatReturnYears(),
    loadDueSpecialPrepayment(now),
    loadUnpaidTaxPrepayments(now),
    loadUnfiledAnnualReturns(now),
    loadZmStatus(now),
  ]);
  return {
    customerCount: customers.length,
    receivables,
    ageBuckets,
    followUps,
    offerStats,
    dueTemplates,
    dueExpenseTemplates,
    cashFlow,
    expectedPayments,
    drafts,
    unbilled,
    kleinunternehmer,
    openBankBookings,
    inboxReceipts,
    vatReturns,
    changedEuerYears,
    changedVatReturnYears,
    specialPrepayment,
    taxPrepayments,
    annualReturns,
    zm,
  };
}

export async function loadPeriodData(period: Period): Promise<PeriodData> {
  const [kpis, previousKpis, revenueByMonth, expensesByMonth, lastYearRevenueByMonth, topCustomers] =
    await Promise.all([
      loadKpis(period),
      loadKpis(comparisonPeriod(period, nowUnix())),
      monthlyRevenueInPeriod(period),
      monthlyExpensesNet(period),
      monthlyRevenueInPeriod(oneYearEarlier(period)),
      topCustomersInPeriod(period, TOP_CUSTOMER_COUNT),
    ]);
  return { kpis, previousKpis, revenueByMonth, expensesByMonth, lastYearRevenueByMonth, topCustomers };
}
