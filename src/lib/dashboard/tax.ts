import { select } from "$lib/db/client";
import { isKleinunternehmerAt, kleinunternehmerAtSql, listKleinunternehmerPeriods } from "$lib/db/kleinunternehmer";
import { loadSettings } from "$lib/db/queries";
import { loadFlatRatesBetween } from "$lib/db/flat-rates";
import { loadReportAssets } from "$lib/db/assets";
import { loadExpenseItemsOfKz, loadRestrictedExpenseItems } from "$lib/db/restricted-expenses";
import type { ReportAsset } from "$lib/assets/aveur";
import { assetReserveEffect, fixedAssetPurchaseCorrection, vehicleAfaUntil } from "$lib/assets/reserve";
import { capCarFlatValues } from "$lib/flat-rates/cost-cap";
import { capFlatRates, privateUseVatCent, profitEffectCent, type FlatRateEntry } from "$lib/flat-rates/effects";
import {
  allowsInputVat,
  deductibleCent,
  restrictedExpenseCorrection,
  type RestrictedPosition,
} from "$lib/reports/euer-deduction";
import { EUER_KZ, FIXED_ASSET_KZ } from "$lib/reports/euer-form";
import { lineVatCent } from "$lib/utils/totals";
import { loadTransactionsPaidBetween, sumTaxPaidForPeriodYear, type ReportTransaction } from "$lib/db/transactions";
import { marginalIncomeTax, type FilingStatus, type IncomeTaxResult } from "$lib/tax/income";
import { reverseChargeTaxCent } from "$lib/tax/reverse-charge";
import { estimateTradeTax, type TradeTaxResult } from "$lib/tax/trade";
import { nowUnix } from "$lib/utils/date";
import { REVENUE_AMOUNT_SQL, REVENUE_NET_SQL, REVENUE_VAT_SQL } from "./queries";
import { deductibleExpenseCent, deductsExpensesGross } from "./reserve-expenses";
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
  profitYtdCent: number;
  projectedAnnualProfitCent: number;
  /** Umsatz YTD brutto (Cent) — Basis für den Pauschal-Modus. */
  revenueYtdGrossCent: number;
  /** Umsatzsteuer des Jahres bis heute (Cent), vor Zahlungen. Aus der Zeit als Kleinunternehmer nur die Steuer auf § 13b-Bezüge. */
  ustOwedYtdCent: number;
  /** Für das Jahr schon ans Finanzamt gezahlte Umsatzsteuer, abzüglich Erstattungen (Vorgänge). */
  ustPaidCent: number;
  /** Noch offene Umsatzsteuer: ustOwedYtdCent − ustPaidCent, nicht unter 0. */
  ustSchuldYtdCent: number;
  /** Sonstige Einkünfte/Jahr (z. B. Brutto-Lohn aus Anstellung), zvE in Cent. */
  otherIncomeAnnualCent: number;
  /** ESt- und GewSt-Zahlungen für das Jahr, abzüglich Erstattungen (Vorgänge). */
  prepaymentsCent: number;
  /** „Was wurde bisher ausgelöst?" — gerechnet aus YTD-Gewinn. */
  ytd: TaxScenario;
  /** „Was kommt aufs Jahr zu?" — gerechnet aus linearer Hochrechnung. */
  projected: TaxScenario;
  /** Pauschal-Wert: `revenueYtdGrossCent × pauschal_tax_percent / 100`. */
  pauschalReserveCent: number;
  /** Differenz (Projected − Pauschal). Positiv = Detail höher. */
  pauschalDeltaCent: number;
  flags: {
    isFreelancer: boolean;
    isKleinunternehmer: boolean;
    /** Ausgaben fließen brutto statt netto in den Gewinn (nur aus der Zeit als Kleinunternehmer). */
    expensesDeductedGross: boolean;
    usePauschal: boolean;
    pauschalPercent: number;
  };
}

const MAX_PAUSCHAL_PERCENT = 50;

interface YearAggRow {
  /** What Pauschalen and the company car add to the profit (negative: they lower it). */
  flatRateProfit: number;
  revenueNet: number;
  revenueGross: number;
  expenseNet: number;
  expenseNetWithKleinunternehmerGross: number;
  invoiceVat: number;
  expenseVat: number;
  /** Net of § 13b purchases dated in the time as Kleinunternehmer: their tax is owed and not deductible. */
  reverseChargeKleinunternehmerNet: number;
}

async function loadYearAgg(yearStart: number, cutoff: number): Promise<YearAggRow> {
  // Storno-Rechnungen sind in `invoices` mit negativem subtotal/vat/total
  // gespeichert (siehe invoices.ts: `sign = isCreditNote ? -1 : 1`), daher
  // nettet ein simples SUM(...) sie korrekt heraus. Fremdwährungsrechnungen
  // fließen über ihren eingefrorenen EUR-Gegenwert ein (wie die Dashboard-KPIs).
  // RC-Eingangsrechnungen (is_reverse_charge=1) und Ausgaben aus der Zeit als
  // Kleinunternehmer (Status zum Rechnungsdatum) ziehen keine Vorsteuer. Die Steuer auf § 13b-Bezüge hebt
  // sich mit der Vorsteuer auf, außer in der Zeit als Kleinunternehmer: dann bleibt sie geschuldet.
  const inv = await select<{
    revenue_net: number;
    revenue_gross: number;
    invoice_vat: number;
  }>(
    `SELECT
       COALESCE(SUM(${REVENUE_NET_SQL}), 0) AS revenue_net,
       COALESCE(SUM(${REVENUE_AMOUNT_SQL}), 0) AS revenue_gross,
       COALESCE(SUM(${REVENUE_VAT_SQL}), 0) AS invoice_vat
     FROM invoices
     WHERE status IN ('sent','partial','paid')
       AND issue_date >= ? AND issue_date <= ?`,
    [yearStart, cutoff],
  );
  const exp = await select<{
    expense_net: number;
    expense_net_ku_gross: number;
    expense_vat: number;
    reverse_charge_ku_net: number;
  }>(
    `SELECT
       COALESCE(SUM(subtotal), 0) AS expense_net,
       COALESCE(SUM(CASE WHEN ku = 1 THEN total ELSE subtotal END), 0) AS expense_net_ku_gross,
       COALESCE(SUM(CASE WHEN is_reverse_charge = 1 OR ku = 1 THEN 0 ELSE vat_amount END), 0) AS expense_vat,
       COALESCE(SUM(CASE WHEN is_reverse_charge = 1 AND ku = 1 THEN subtotal ELSE 0 END), 0) AS reverse_charge_ku_net
     FROM (
       SELECT e.subtotal, e.total, e.vat_amount, e.is_reverse_charge, ${kleinunternehmerAtSql("e.issue_date")} AS ku
       FROM expenses e
       WHERE e.status IN ('open','partial','paid')
         AND e.issue_date >= ? AND e.issue_date <= ?
     )`,
    [yearStart, cutoff],
  );
  const transactions = await loadTransactionsPaidBetween(yearStart, cutoff + 1);
  const fromTransactions = sumTransactionAgg(transactions);
  // The sums above count every position in full; Bewirtung, gifts and the like are not, and
  // purchases of fixed assets are no expense at all: their AfA counts instead.
  const restricted = restrictedExpenseCorrection(await loadRestrictedExpenseItems(yearStart, cutoff));
  const assetPurchases = fixedAssetPurchaseCorrection(await loadExpenseItemsOfKz(yearStart, cutoff, [FIXED_ASSET_KZ]));
  const assets = await loadReportAssets();
  const year = new Date(yearStart * 1000).getFullYear();
  const fromAssets = assetReserveEffect(assets, year, cutoff);
  const costsOfCar = carCosts(await loadExpenseItemsOfKz(yearStart, cutoff, CAR_COST_KZ), transactions);
  const flatRates = sumFlatRateAgg(await loadFlatRatesBetween(yearStart, cutoff + 1), carCostCapInput(assets, year, cutoff, costsOfCar));
  return {
    flatRateProfit: flatRates.profit + fromAssets.profitCent,
    revenueNet: Math.round(inv[0]?.revenue_net ?? 0) + fromTransactions.revenueNet,
    revenueGross: Math.round(inv[0]?.revenue_gross ?? 0) + fromTransactions.revenueGross,
    expenseNet: (exp[0]?.expense_net ?? 0) - restricted.netCent - assetPurchases.netCent + fromTransactions.expenseNet,
    expenseNetWithKleinunternehmerGross:
      (exp[0]?.expense_net_ku_gross ?? 0) -
      restricted.netWithKleinunternehmerGrossCent -
      assetPurchases.netWithKleinunternehmerGrossCent +
      fromTransactions.expenseNetWithKleinunternehmerGross,
    invoiceVat: Math.round(inv[0]?.invoice_vat ?? 0) + fromTransactions.invoiceVat + flatRates.vat + fromAssets.vatCent,
    expenseVat: (exp[0]?.expense_vat ?? 0) - restricted.inputVatCent + fromTransactions.expenseVat,
    reverseChargeKleinunternehmerNet: exp[0]?.reverse_charge_ku_net ?? 0,
  };
}

const CAR_COST_KZ: readonly string[] = [EUER_KZ.carLeasing, EUER_KZ.carTaxesInsurance, EUER_KZ.carOther];

export type CarCosts = { totalCent: number; leasingCent: number };

/** Car costs of Kz 144 to 146 as the EÜR counts them: net, gross without input VAT deduction. */
export function carCosts(positions: RestrictedPosition[], transactions: ReportTransaction[]): CarCosts {
  const costs: CarCosts = { totalCent: 0, leasingCent: 0 };
  const add = (kz: string, cents: number) => {
    costs.totalCent += cents;
    if (kz === EUER_KZ.carLeasing) costs.leasingCent += cents;
  };
  for (const p of positions) {
    const gross = p.isKleinunternehmer && !p.isReverseCharge;
    add(p.euerKz, p.lineTotal + (gross ? lineVatCent(p.lineTotal, p.vatRate) : 0));
  }
  for (const t of transactions) {
    if (t.kind !== "expense" || t.euerKz === null || !CAR_COST_KZ.includes(t.euerKz)) continue;
    add(t.euerKz, t.isKleinunternehmer ? t.amountCent : t.amountCent - t.vatCent);
  }
  return costs;
}

/** The car's actual costs up to `cutoff` for the Kostendeckelung, or null when Zettel does not know them (as in the EÜR). */
export function carCostCapInput(assets: ReportAsset[], year: number, cutoff: number, costs: CarCosts): number | null {
  const cars = vehicleAfaUntil(assets, year, cutoff);
  if (cars.vehicles > 1) return null;
  if (cars.vehicles === 0 && costs.leasingCent <= 0) return null;
  return costs.totalCent + cars.afaCent;
}

/**
 * Profit effect and VAT of the year's Pauschalen and company car entries, within the
 * Höchstbeträge and, given the car's actual costs, the Kostendeckelung.
 */
export function sumFlatRateAgg(entries: FlatRateEntry[], carActualCostCent: number | null = null): { profit: number; vat: number } {
  const counted = capFlatRates(entries);
  let profit = counted.reduce((total, entry) => total + profitEffectCent(entry), 0);
  if (carActualCostCent !== null) {
    const sumOfType = (type: FlatRateEntry["type"]) =>
      counted.filter((entry) => entry.type === type).reduce((total, entry) => total + entry.amountCent, 0);
    const privateUseCent = sumOfType("company_car_private_use");
    if (privateUseCent > 0) {
      const commuteReductionCent = sumOfType("company_car_commute");
      const capped = capCarFlatValues({ privateUseCent, commuteReductionCent }, carActualCostCent);
      profit -= privateUseCent - capped.privateUseCent + (commuteReductionCent - capped.commuteReductionCent);
    }
  }
  return {
    profit,
    vat: counted
      .filter((entry) => entry.type === "company_car_private_use")
      .reduce((total, entry) => total + privateUseVatCent(entry), 0),
  };
}

type TransactionAgg = Omit<YearAggRow, "reverseChargeKleinunternehmerNet" | "flatRateProfit">;

/**
 * Other income and expenses count like invoices and supplier invoices: VAT only outside the
 * time as Kleinunternehmer, restricted categories only with their deductible part. Private
 * movements and tax payments are no profit.
 */
export function sumTransactionAgg(transactions: ReportTransaction[]): TransactionAgg {
  const agg: TransactionAgg = {
    revenueNet: 0,
    revenueGross: 0,
    expenseNet: 0,
    expenseNetWithKleinunternehmerGross: 0,
    invoiceVat: 0,
    expenseVat: 0,
  };
  for (const t of transactions) {
    const vat = t.isKleinunternehmer ? 0 : t.vatCent;
    if (t.kind === "income") {
      agg.revenueNet += t.amountCent - vat;
      agg.revenueGross += t.amountCent;
      agg.invoiceVat += vat;
    } else if (t.kind === "expense") {
      if (t.euerKz === FIXED_ASSET_KZ) {
        agg.expenseVat += vat;
        continue;
      }
      const kz = t.euerKz ?? EUER_KZ.expenseOther;
      // Without input VAT deduction the gross amount is the expense, deductible or not.
      const net = allowsInputVat(kz) ? t.amountCent - t.vatCent : t.amountCent;
      agg.expenseNet += deductibleCent(kz, net);
      agg.expenseNetWithKleinunternehmerGross += deductibleCent(kz, t.isKleinunternehmer ? t.amountCent : net);
      agg.expenseVat += allowsInputVat(kz) ? vat : 0;
    }
  }
  return agg;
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
 * @param year Steuerjahr (Default = aktuelles Kalenderjahr). Aggregiert wird
 *   Jan 1 → 31. Dez des Jahres, capped bei „jetzt" für laufende Jahre.
 *   Vergangene Jahre nehmen das volle Jahr, zukünftige Jahre fallen auf das
 *   aktuelle Datum zurück (zeigt dann nichts).
 */
export async function computeTaxRücklage(year?: number): Promise<TaxRücklageResult> {
  const [settings, periods] = await Promise.all([loadSettings(), listKleinunternehmerPeriods()]);
  const targetYear = year ?? new Date().getFullYear();
  const { yearStart, cutoff, daysElapsed, daysInYear } = resolveTaxYearWindow(
    targetYear,
    nowUnix(),
  );

  const agg = await loadYearAgg(yearStart, cutoff);
  const deductibleExpense = deductibleExpenseCent(
    { netCent: agg.expenseNet, netWithKleinunternehmerGrossCent: agg.expenseNetWithKleinunternehmerGross },
    settings.taxReserveExpensesGross,
  );
  const profitYtdCent = agg.revenueNet - deductibleExpense + agg.flatRateProfit;
  const projectedAnnualProfitCent = Math.floor((profitYtdCent / daysElapsed) * daysInYear);

  // Rechnungen aus der Zeit als Kleinunternehmer tragen keine USt, ihre Ausgaben keine abziehbare Vorsteuer.
  const ustBalanceCent =
    agg.invoiceVat - agg.expenseVat + reverseChargeTaxCent(agg.reverseChargeKleinunternehmerNet);
  const ustOwedYtdCent = Math.max(0, ustBalanceCent);
  const isKleinunternehmer = isKleinunternehmerAt(periods, cutoff);

  // Payments count for the year they are for, not the year they were made in: a Q4 payment in
  // January or a later Nachzahlung belongs to the past year, so the window is "until now", not the year.
  const taxPaid = await sumTaxPaidForPeriodYear(targetYear, nowUnix());
  const ustPaidCent = taxPaid.vat;
  // A received refund (negative payment) settles a credit balance; it must not turn into a debt.
  const ustSchuldYtdCent = Math.max(0, ustBalanceCent - ustPaidCent);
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

  const pauschalPercent = Math.max(0, Math.min(MAX_PAUSCHAL_PERCENT, settings.pauschalTaxPercent));
  const pauschalReserveCent = Math.max(
    0,
    Math.round((agg.revenueGross * pauschalPercent) / 100),
  );

  return {
    year: targetYear,
    daysElapsed,
    daysInYear,
    profitYtdCent,
    projectedAnnualProfitCent,
    revenueYtdGrossCent: agg.revenueGross,
    ustOwedYtdCent,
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
      isKleinunternehmer,
      expensesDeductedGross: deductsExpensesGross({
        isKleinunternehmer,
        taxReserveExpensesGross: settings.taxReserveExpensesGross,
      }),
      usePauschal: settings.usePauschalTaxReserve,
      pauschalPercent,
    },
  };
}
