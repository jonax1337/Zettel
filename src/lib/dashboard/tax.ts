import { isKleinunternehmerAt, listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import { loadSettings } from "$lib/db/queries";
import { sumTaxPaidForPeriodYear } from "$lib/db/transactions";
import type { EuerReport } from "$lib/reports/euer";
import { EUER_KZ } from "$lib/reports/euer-form";
import { buildEuerReport } from "$lib/reports/euer-load";
import { sumUstvaPayableOfYear } from "$lib/reports/ustva";
import { marginalIncomeTax, type FilingStatus, type IncomeTaxResult } from "$lib/tax/income";
import { estimateTradeTax, type TradeTaxResult } from "$lib/tax/trade";
import { nowUnix } from "$lib/utils/date";
import { resolveTaxYearWindow } from "./tax-year";

export interface TaxScenario {
  /** Selbst-Gewinn auf den hier gerechnet wurde (Cent). */
  profitCent: number;
  /**
   * ESt + Soli + KiSt durch die Selbst-Tätigkeit — als Aufschlag oberhalb
   * der ESt, die schon auf die `otherIncome`-Schicht fällt.
   */
  income: IncomeTaxResult;
  trade: TradeTaxResult;
  /** GewSt nach § 35 EStG-Anrechnung. */
  gewStNetCent: number;
  /** Summe aller Steuer-Lasten (Detail-Berechnung). */
  totalTaxBurdenCent: number;
  /** Detail-Rücklage = totalTaxBurden − Vorauszahlungen, unten geclamped. */
  recommendedReserveCent: number;
}

export interface TaxRücklageResult {
  year: number;
  daysElapsed: number;
  daysInYear: number;
  /** Überschuss der Anlage EÜR bis heute (Zufluss und Abfluss, § 11 EStG). */
  profitYtdCent: number;
  projectedAnnualProfitCent: number;
  /** Betriebseinnahmen der EÜR bis heute (mit Umsatzsteuer, ohne deren Erstattungen) — Basis für den Pauschal-Modus. */
  receiptsYtdCent: number;
  /** Umsatzsteuer des Jahres laut den Voranmeldungen der begonnenen Zeiträume, vor Zahlungen. */
  ustOwedYtdCent: number;
  /** Für das Jahr schon ans Finanzamt gezahlte Umsatzsteuer, abzüglich Erstattungen (Vorgänge). */
  ustPaidCent: number;
  /** Noch offene Umsatzsteuer: ustOwedYtdCent − ustPaidCent, nicht unter 0. */
  ustSchuldYtdCent: number;
  /** zvE der übrigen Einkünfte des Jahres (ohne den Gewinn aus der Selbstständigkeit), z. B. aus Anstellung, in Cent. */
  otherIncomeAnnualCent: number;
  /** ESt- und GewSt-Zahlungen für das Jahr, abzüglich Erstattungen (Vorgänge). */
  prepaymentsCent: number;
  /** „Was wurde bisher ausgelöst?" — gerechnet aus YTD-Gewinn. */
  ytd: TaxScenario;
  /** „Was kommt aufs Jahr zu?" — gerechnet aus linearer Hochrechnung. */
  projected: TaxScenario;
  /** Pauschal-Wert: `receiptsYtdCent × pauschal_tax_percent / 100`. */
  pauschalReserveCent: number;
  /** Differenz (Projected − Pauschal). Positiv = Detail höher. */
  pauschalDeltaCent: number;
  flags: {
    isFreelancer: boolean;
    isKleinunternehmer: boolean;
    usePauschal: boolean;
    pauschalPercent: number;
  };
}

const MAX_PAUSCHAL_PERCENT = 50;

function amountOf(report: EuerReport, kz: string): number {
  return report.lines.find((line) => line.kz === kz)?.amountCent ?? 0;
}

/** What the Umsatzsteuer adds to the EÜR surplus: collected and refunded tax minus input tax and payments. */
export function vatInSurplusCent(report: EuerReport): number {
  return (
    amountOf(report, EUER_KZ.incomeVat) +
    amountOf(report, EUER_KZ.vatRefunded) -
    amountOf(report, EUER_KZ.expenseInputVat) -
    amountOf(report, EUER_KZ.vatPaid)
  );
}

/**
 * The year's profit, projected linearly from the days so far. The Umsatzsteuer in the surplus is
 * not earned over the year: what was collected and not yet paid on goes out with the next
 * Voranmeldung, so it is carried over as it is instead of being projected.
 */
export function projectAnnualProfitCent(
  profitYtdCent: number,
  vatInProfitCent: number,
  daysElapsed: number,
  daysInYear: number,
): number {
  const earnedCent = profitYtdCent - vatInProfitCent;
  return Math.floor((earnedCent / daysElapsed) * daysInYear) + vatInProfitCent;
}

interface ScenarioInput {
  profitCent: number;
  otherIncomeCent: number;
  ustSchuldCent: number;
  prepaymentsCent: number;
  status: FilingStatus;
  churchRate: number;
  tradeTaxRate: number;
  isFreelancer: boolean;
  year: number;
}

function computeScenario(i: ScenarioInput): TaxScenario {
  const selbstProfitClamped = Math.max(0, i.profitCent);

  const income = marginalIncomeTax(
    selbstProfitClamped,
    i.otherIncomeCent,
    i.status,
    i.churchRate,
    i.year,
  );

  const trade = estimateTradeTax(selbstProfitClamped, i.tradeTaxRate, i.isFreelancer);
  const gewStNetCent = Math.max(0, trade.tradeTax - trade.estCredit);

  const totalTaxBurdenCent = income.total + gewStNetCent + i.ustSchuldCent;
  const recommendedReserveCent = Math.max(0, totalTaxBurdenCent - i.prepaymentsCent);

  return {
    profitCent: selbstProfitClamped,
    income,
    trade,
    gewStNetCent,
    totalTaxBurdenCent,
    recommendedReserveCent,
  };
}

/**
 * @param year Steuerjahr (Default = aktuelles Kalenderjahr). Gerechnet wird die
 *   Anlage EÜR vom 1. Januar bis heute bzw. bis zum Jahresende für vergangene
 *   Jahre; zukünftige Jahre zeigen nichts.
 */
export async function computeTaxRücklage(year?: number): Promise<TaxRücklageResult> {
  const now = nowUnix();
  const targetYear = year ?? new Date(now * 1000).getFullYear();
  const { cutoff, daysElapsed, daysInYear } = resolveTaxYearWindow(targetYear, now);
  // Payments count for the year they are for, not the year they were made in: a Q4 payment in
  // January or a later Nachzahlung belongs to the past year, so the window is "until now", not the year.
  const [settings, periods, euer, ustOwedCent, taxPaid] = await Promise.all([
    loadSettings(),
    listKleinunternehmerPeriods(),
    buildEuerReport(targetYear, cutoff),
    sumUstvaPayableOfYear(targetYear, cutoff),
    sumTaxPaidForPeriodYear(targetYear, now),
  ]);

  const profitYtdCent = euer.surplusCent;
  const projectedAnnualProfitCent = projectAnnualProfitCent(profitYtdCent, vatInSurplusCent(euer), daysElapsed, daysInYear);

  const ustPaidCent = taxPaid.vat;
  // A received refund (negative payment) settles a credit balance; it must not turn into a debt.
  const ustSchuldYtdCent = Math.max(0, ustOwedCent - ustPaidCent);
  const prepaymentsCent = taxPaid.income_tax + taxPaid.trade_tax;
  const otherIncomeCent = Math.max(0, settings.otherIncomeAnnualCent);
  const isFreelancer = settings.legalForm === "freelancer";

  const baseInput = {
    otherIncomeCent,
    ustSchuldCent: ustSchuldYtdCent,
    prepaymentsCent,
    status: settings.taxFilingStatus,
    churchRate: settings.churchTaxRate,
    tradeTaxRate: settings.tradeTaxRate,
    isFreelancer,
    year: targetYear,
  };

  const ytd = computeScenario({ ...baseInput, profitCent: profitYtdCent });
  const projected = computeScenario({ ...baseInput, profitCent: projectedAnnualProfitCent });

  const receiptsYtdCent = amountOf(euer, EUER_KZ.incomeSum) - amountOf(euer, EUER_KZ.vatRefunded);
  const pauschalPercent = Math.max(0, Math.min(MAX_PAUSCHAL_PERCENT, settings.pauschalTaxPercent));
  const pauschalReserveCent = Math.max(0, Math.round((receiptsYtdCent * pauschalPercent) / 100));

  return {
    year: targetYear,
    daysElapsed,
    daysInYear,
    profitYtdCent,
    projectedAnnualProfitCent,
    receiptsYtdCent,
    ustOwedYtdCent: Math.max(0, ustOwedCent),
    ustPaidCent,
    ustSchuldYtdCent,
    otherIncomeAnnualCent: otherIncomeCent,
    prepaymentsCent,
    ytd,
    projected,
    pauschalReserveCent,
    pauschalDeltaCent: projected.recommendedReserveCent - pauschalReserveCent,
    flags: {
      isFreelancer,
      isKleinunternehmer: isKleinunternehmerAt(periods, cutoff),
      usePauschal: settings.usePauschalTaxReserve,
      pauschalPercent,
    },
  };
}
