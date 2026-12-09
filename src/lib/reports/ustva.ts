/**
 * UStVA-Vorbereitungs-Aggregation.
 *
 * Liefert die ELSTER-Kennzahlen für die Umsatzsteuer-Voranmeldung eines Monats oder Quartals,
 * zum Eintragen in Mein ELSTER oder als XML-Datei für dessen Import (`$lib/elster/ustva-xml`).
 * Zettel ersetzt keine Steuerberatung — Werte muss der Anwender prüfen, auch vor dem Senden über ERiC.
 *
 * Berücksichtigte Kennzahlen:
 *  - 81: Lieferungen und Leistungen zu 19 % (Netto-Erlöse)
 *  - 86: Lieferungen und Leistungen zu 7 % (Netto-Erlöse)
 *  - 41: Innergemeinschaftliche Lieferungen (steuerfrei, intra_eu + Lieferung — ausgehend)
 *  - 21: Nicht steuerbare sonstige Leistungen im EU-Ausland (§ 18b S. 1 Nr. 2, intra_eu + Leistung)
 *  - 43: Steuerfreie Ausfuhrlieferungen (§ 4 Nr. 1a, third_country + Lieferung)
 *  - 45: Übrige nicht steuerbare Umsätze (Leistungsort im Drittland, third_country + Leistung)
 *  - 48: Umsätze nach § 19 Abs. 1 UStG, nur in der Voranmeldung eines Kleinunternehmers mit Steuer auf Bezüge
 *        und im Zeitraum eines Statuswechsels (Rechnungsdatum, sonstige Einnahmen zum Zahlungsdatum)
 *  - 46/47: §13b-Bezug von Leistungen eines EU-Unternehmers (§ 13b Abs. 1, eingehend), Bemessungsgrundlage und Steuer
 *  - 84/85: §13b-Bezug von Leistungen eines Drittland-Unternehmers (§ 13b Abs. 2 Nr. 1, eingehend), dito
 *  - 89/93: Innergemeinschaftlicher Erwerb zu 19 % / zu 7 % (§ 1a, Ware von einem EU-Lieferanten ohne Umsatzsteuer)
 *  - 61: Vorsteuer aus dem innergemeinschaftlichen Erwerb (§ 15 Abs. 1 Satz 1 Nr. 3), aus 89 und 93
 *  - 66: Abziehbare Vorsteuer (aus Eingangsrechnungen und sonstigen Ausgaben außerhalb der Zeit als Kleinunternehmer),
 *        gemindert um die Vorsteuer aus Skonti im Zeitraum des Skontos (§ 17 UStG)
 *  - 67: Vorsteuer aus §13b-Bezügen (§ 15 Abs. 1 Satz 1 Nr. 4), ebenfalls nicht aus der Zeit als Kleinunternehmer
 *
 * Bemessungsgrundlagen (81, 86, 41, 21, 43, 45, 48, 46, 84, 89, 93) sind wie in ELSTER auf volle
 * Euro abgeschnitten, Steuerbeträge (47, 85, 61, 66, 67) behalten die Cent.
 *
 * Die Steuer auf §13b-Bezüge (47/85) und auf den innergemeinschaftlichen Erwerb (aus 89 und 93)
 * schuldet auch ein Kleinunternehmer (§ 13b Abs. 5, § 1a; Voranmeldung nach § 18 Abs. 4a),
 * abziehen (67, 61) kann er sie nicht. Den Satz trägt jede Position selbst
 * (`expense_items.reverse_charge_rate`, 19 % oder 7 %): 46 und 84 zeigen die Bemessungsgrundlage
 * beider Sätze netto, 47 und 85 die Summe der Steuer je Satz, der Erwerb steht je Satz in 89 (19 %)
 * oder 93 (7 %).
 *
 * Sonstige Einnahmen und Ausgaben (Vorgänge) zählen in 81/86 und 66 zu ihrem Zahlungsdatum,
 * bei Soll- wie Ist-Versteuerung; Rechnung und Zahlung fallen bei ihnen zusammen. Die private
 * Nutzung des Firmenwagens ist eine unentgeltliche Wertabgabe (§ 3 Abs. 9a UStG): 80 % des
 * Werts nach der 1-%-Regel zählen in 81, zum Datum des Eintrags. Verkauf und Entnahme eines
 * Anlageguts zählen mit 19 % in 81, zum Datum des Abgangs.
 *
 * Bei Ist-Versteuerung (§ 20 UStG) folgen nur 81/86 dem Zahlungseingang. 41
 * (§ 18b Satz 2), 21, 43, 45 und die §13b-Bezüge bleiben beim Rechnungsdatum, die
 * Vorsteuer (66) beim Rechnungseingang. Für 21 verlangt § 18b Satz 3 eigentlich den
 * Zeitraum der Ausführung; Zettel bleibt wie die ZM beim Rechnungsdatum (Arbeitsannahme,
 * docs/roadmap-1.0.md, „Entscheidungen“).
 */
import { latestAnnualFilings, type AnnualFiling } from "$lib/db/annual-filings";
import { select } from "$lib/db/client";
import {
  isKleinunternehmerThroughout,
  isRegularThroughout,
  kleinunternehmerAtSql,
  listKleinunternehmerPeriods,
  type KleinunternehmerPeriod,
} from "$lib/db/kleinunternehmer";
import { loadSettings } from "$lib/db/queries";
import { loadReportAssets } from "$lib/db/assets";
import { loadFlatRatesBetween, type ReportFlatRate } from "$lib/db/flat-rates";
import { disposalVatBase } from "$lib/assets/aveur";
import { loadRestrictedExpenseItems } from "$lib/db/restricted-expenses";
import { loadDiscountInputVatBetween } from "$lib/db/expense-discounts";
import { privateUseVatBaseCent } from "$lib/flat-rates/effects";
import { loadTransactionsPaidBetween, type ReportTransaction } from "$lib/db/transactions";
import type { Settings } from "$lib/db/schema";
import { REVERSE_CHARGE_RATES, reverseChargeTaxCent, type ReverseChargeRate } from "$lib/tax/reverse-charge";
import { CSV_LINE_BREAK, escapeCsvField, UTF8_BOM } from "$lib/utils/csv";
import { allowsInputVat, barredInputVatCent } from "./euer-deduction";
import { centsToEur } from "$lib/utils/money";
import { REDUCED_VAT_RATE, STANDARD_VAT_RATE } from "$lib/utils/vat";
import { formatDate } from "$lib/utils/date";
import {
  apportion,
  cashBasisNetByRate,
  eurNetTotal,
  isForeignCurrency,
  loadCashBasisRows,
  type RateNet,
} from "./ustva-cash";
import { vatPeriodContaining, vatPeriodKind, vatPeriodsOfYear, vatPeriodSpan, type VatPeriod } from "./vat-period";

export type VatAccounting = Settings["vatAccounting"];

export const VAT_ACCOUNTING_LABELS: Record<VatAccounting, string> = {
  accrual: "Soll-Versteuerung (nach Rechnungsdatum)",
  cash: "Ist-Versteuerung (nach Zahlungseingang, § 20 UStG)",
};

/** Kennzahlen the headline figures are derived from. */
const KZ_BASE_STANDARD = "81";
const KZ_BASE_REDUCED = "86";
export const KZ_INPUT_VAT = "66";
const KZ_REVERSE_CHARGE_TAX_EU = "47";
const KZ_REVERSE_CHARGE_TAX_THIRD_COUNTRY = "85";
const KZ_REVERSE_CHARGE_INPUT_VAT = "67";
/** Kennzahl of the innergemeinschaftliche Erwerbe per rate: 89 at 19 %, 93 at 7 %. */
const KZ_EU_ACQUISITION: Record<ReverseChargeRate, string> = { 19: "89", 7: "93" };
const KZ_EU_ACQUISITION_INPUT_VAT = "61";
const KZ_SPECIAL_PREPAYMENT = "39";
/** Umsätze nach § 19 Abs. 1 UStG; Zettel fills them only where a Voranmeldung asks for them (`asksForSmallBusinessSupplies`). */
export const KZ_SMALL_BUSINESS_SUPPLIES = "48";

export type UstvaRow = {
  kz: string;
  label: string;
  amount: number; // cents
  /** ELSTER takes Bemessungsgrundlagen as whole euros (truncated); tax amounts carry cents. */
  wholeEuros: boolean;
  computedFrom: string;
};

const CENTS_PER_EURO = 100;

/** Truncates towards zero to whole euros, as ELSTER expects for Bemessungsgrundlagen. */
export function truncateToWholeEuros(cents: number): number {
  return Math.trunc(cents / CENTS_PER_EURO) * CENTS_PER_EURO || 0;
}

function baseRow(kz: string, label: string, cents: number, computedFrom: string): UstvaRow {
  return { kz, label, amount: truncateToWholeEuros(cents), wholeEuros: true, computedFrom };
}

function taxRow(kz: string, label: string, cents: number, computedFrom: string): UstvaRow {
  return { kz, label, amount: cents, wholeEuros: false, computedFrom };
}

export function formatUstvaAmount(row: UstvaRow): string {
  if (!row.wholeEuros) return centsToEur(row.amount);
  return (row.amount / CENTS_PER_EURO).toLocaleString("de-DE", {
    style: "currency",
    currency: "EUR",
    maximumFractionDigits: 0,
  });
}

export type UstvaReport = {
  period: VatPeriod;
  dateFrom: number;
  dateTo: number;
  vatAccounting: VatAccounting;
  rows: UstvaRow[];
};

/** Inclusive unix-second range of the period. */
function periodRange(period: VatPeriod): { from: number; to: number } {
  const { start, end } = vatPeriodSpan(period);
  return { from: start, to: end - 1 };
}

/** Net revenue of one (vat_rate, reverse_charge_type, supply_kind, is_credit_note) group, in EUR cents. */
export type VatGroupRow = {
  vat_rate: number;
  is_credit_note: number;
  reverse_charge_type: string | null;
  supply_kind: string;
  net: number;
};

/** One VAT-rate group of an issued invoice; `net` is in the invoice currency (always positive). */
export type InvoiceGroupRow = VatGroupRow & {
  invoice_id: number;
  /** Signed gross total in the invoice currency (credit notes negative). */
  total: number;
  currency: string | null;
  /** Signed frozen EUR gross total; only meaningful for foreign-currency invoices. */
  eur_total_cent: number | null;
};

/** Aggregate invoice line items per invoice and VAT rate, still in the invoice currency. */
async function loadInvoiceGroups(from: number, to: number): Promise<InvoiceGroupRow[]> {
  return await selectInvoiceGroups("", from, to);
}

/** The groups of invoices issued as Kleinunternehmer for supplies in Germany: the Umsätze nach § 19 Abs. 1 UStG. */
async function loadSmallBusinessInvoiceGroups(from: number, to: number): Promise<InvoiceGroupRow[]> {
  return await selectInvoiceGroups("AND i.is_kleinunternehmer = 1 AND i.reverse_charge_type = 'none'", from, to);
}

async function selectInvoiceGroups(condition: string, from: number, to: number): Promise<InvoiceGroupRow[]> {
  return await select<InvoiceGroupRow>(
    `SELECT
       i.id AS invoice_id,
       ii.vat_rate AS vat_rate,
       i.is_credit_note AS is_credit_note,
       i.reverse_charge_type AS reverse_charge_type,
       i.supply_kind AS supply_kind,
       i.total AS total,
       i.currency AS currency,
       i.eur_total_cent AS eur_total_cent,
       SUM(ii.line_total) AS net
     FROM invoices i
     JOIN invoice_items ii ON ii.invoice_id = i.id
     WHERE i.status IN ('sent','partial','paid')
       AND i.issue_date >= ? AND i.issue_date <= ?
       ${condition}
     GROUP BY i.id, ii.vat_rate`,
    [from, to],
  );
}

/**
 * Converts foreign-currency invoices to EUR via their frozen EUR total, like the
 * Ist-Versteuerung and the DATEV export. The invoice's EUR net is split across
 * its VAT-rate groups so they add up to it exactly. EUR invoices pass unchanged.
 */
export function convertGroupsToEur<T extends InvoiceGroupRow>(rows: T[]): T[] {
  const byInvoice = new Map<number, T[]>();
  for (const row of rows) {
    byInvoice.set(row.invoice_id, [...(byInvoice.get(row.invoice_id) ?? []), row]);
  }
  return [...byInvoice.values()].flatMap(eurGroupsOfInvoice);
}

function eurGroupsOfInvoice<T extends InvoiceGroupRow>(groups: T[]): T[] {
  const [first] = groups;
  const grossTotal = Math.abs(first.total);
  if (!isForeignCurrency(first) || grossTotal === 0) return groups;

  const rateNets: RateNet[] = groups.map((g) => ({ rate: g.vat_rate, net: g.net }));
  const eurNets = apportion(rateNets, eurNetTotal(rateNets, grossTotal, Math.abs(first.eur_total_cent)));
  return groups.map((g, i) => ({ ...g, net: eurNets[i] }));
}

/**
 * Vorsteuer aus Eingangsrechnungen ohne Reverse-Charge, deren Datum nicht in
 * die Zeit als Kleinunternehmer fällt (§ 19 UStG schließt den Vorsteuerabzug
 * aus), ohne die nach § 15 Abs. 1a UStG gesperrte Vorsteuer (Geschenke über 50 €, nicht
 * abziehbare Betriebsausgaben). Stornierte Eingangsrechnungen fehlen absichtlich (Status-Filter offen, teilbezahlt, bezahlt). Nutzt die beim
 * Speichern berechnete `vat_amount` (Rundung je Position wie in der App); eine
 * SQL-ROUND-Neuberechnung rundet negative Halbcent-Werte von Null weg.
 */
async function loadDeductibleInputVat(from: number, to: number): Promise<number> {
  const barred = barredInputVatCent(await loadRestrictedExpenseItems(from, to));
  const rows = await select<{ vat: number | null }>(
    `SELECT SUM(e.vat_amount) AS vat
     FROM expenses e
     WHERE e.status IN ('open','partial','paid')
       AND e.is_reverse_charge = 0
       AND ${kleinunternehmerAtSql("e.issue_date")} = 0
       AND e.issue_date >= ? AND e.issue_date <= ?`,
    [from, to],
  );
  return (rows[0]?.vat ?? 0) - barred;
}

export type ReverseChargePurchaseRow = {
  reverse_charge_type: string;
  /** With intra_eu: goods are an innergemeinschaftlicher Erwerb, services a § 13b purchase. */
  supply_kind: string;
  /** Status at the expense date: 1 when it falls in the time as Kleinunternehmer. */
  is_kleinunternehmer: number;
  /** Rate the recipient owes on the positions. */
  rate: ReverseChargeRate;
  net: number;
};

/** Net purchases from reverse-charge supplier invoices, per reverse_charge_type, supply_kind, Kleinunternehmer status and rate. */
async function loadReverseChargePurchases(
  from: number,
  to: number,
): Promise<ReverseChargePurchaseRow[]> {
  return await select<ReverseChargePurchaseRow>(
    `SELECT
       e.reverse_charge_type AS reverse_charge_type,
       e.supply_kind AS supply_kind,
       ${kleinunternehmerAtSql("e.issue_date")} AS is_kleinunternehmer,
       ii.reverse_charge_rate AS rate,
       SUM(ii.line_total) AS net
     FROM expenses e
     JOIN expense_items ii ON ii.expense_id = e.id
     WHERE e.status IN ('open','partial','paid')
       AND e.is_reverse_charge = 1
       AND e.issue_date >= ? AND e.issue_date <= ?
     GROUP BY e.reverse_charge_type, e.supply_kind, is_kleinunternehmer, ii.reverse_charge_rate`,
    [from, to],
  );
}

type RateAmounts = Record<ReverseChargeRate, number>;

type ReverseChargePurchases = {
  netIntraEu: number;
  netThirdCountry: number;
  taxIntraEu: number;
  taxThirdCountry: number;
  /** Tax on the purchases outside the time as Kleinunternehmer, deductible as Vorsteuer. */
  deductibleTax: number;
  /** Innergemeinschaftlicher Erwerb per rate: all of it, and the part outside the time as Kleinunternehmer. */
  netEuAcquisition: RateAmounts;
  netDeductibleEuAcquisition: RateAmounts;
};

const noAmounts = (): RateAmounts => ({ 19: 0, 7: 0 });

/**
 * Splits reverse-charge purchases: goods from the EU are an innergemeinschaftlicher Erwerb (Kennzahl 89 at 19 %,
 * 93 at 7 %), services go by the supplier's seat (EU → Kennzahl 46/47, third country → 84/85). Goods from a
 * third country are no § 13b case (their import VAT goes through customs); an expense marked like that counts
 * with the third-country services, as before supply_kind existed. The tax is rounded per group of one rate, so
 * Kennzahl 67 equals 47 + 85 exactly when no purchase falls in the time as Kleinunternehmer.
 */
export function sumReverseChargePurchases(rows: ReverseChargePurchaseRow[]): ReverseChargePurchases {
  const sums: ReverseChargePurchases = {
    netIntraEu: 0,
    netThirdCountry: 0,
    taxIntraEu: 0,
    taxThirdCountry: 0,
    deductibleTax: 0,
    netEuAcquisition: noAmounts(),
    netDeductibleEuAcquisition: noAmounts(),
  };
  for (const r of rows) {
    if (r.reverse_charge_type === "intra_eu" && r.supply_kind === "goods") {
      sums.netEuAcquisition[r.rate] += r.net;
      if (r.is_kleinunternehmer !== 1) sums.netDeductibleEuAcquisition[r.rate] += r.net;
      continue;
    }
    const tax = reverseChargeTaxCent(r.net, r.rate);
    if (r.reverse_charge_type === "intra_eu") {
      sums.netIntraEu += r.net;
      sums.taxIntraEu += tax;
    } else if (r.reverse_charge_type === "third_country") {
      sums.netThirdCountry += r.net;
      sums.taxThirdCountry += tax;
    } else {
      continue;
    }
    if (r.is_kleinunternehmer !== 1) sums.deductibleTax += tax;
  }
  return sums;
}

type OutgoingNet = {
  net19: number;
  net7: number;
  netIntraEuGoods: number;
  netIntraEuServices: number;
  netExportGoods: number;
  netThirdCountryServices: number;
};

/** Sums the net revenue into the Kennzahlen buckets; credit notes count negative. */
export function sumOutgoingNet(groups: VatGroupRow[]): OutgoingNet {
  const sums: OutgoingNet = {
    net19: 0,
    net7: 0,
    netIntraEuGoods: 0,
    netIntraEuServices: 0,
    netExportGoods: 0,
    netThirdCountryServices: 0,
  };
  for (const g of groups) {
    const net = g.is_credit_note === 1 ? -g.net : g.net;
    const isServices = g.supply_kind === "services";
    if (g.reverse_charge_type === "intra_eu") {
      if (isServices) sums.netIntraEuServices += net;
      else sums.netIntraEuGoods += net;
    } else if (g.reverse_charge_type === "third_country") {
      if (isServices) sums.netThirdCountryServices += net;
      else sums.netExportGoods += net;
    } else if (g.vat_rate === STANDARD_VAT_RATE) {
      sums.net19 += net;
    } else if (g.vat_rate === REDUCED_VAT_RATE) {
      sums.net7 += net;
    }
    // Kleinunternehmer (vat_rate=0) zählt in keine der hier abgebildeten Kennzahlen.
  }
  return sums;
}

type TransactionVat = { net19: number; net7: number; inputVat: number };

/**
 * Other income at 19 % or 7 % and the input VAT of other expenses, outside the time as
 * Kleinunternehmer and without the input VAT § 15 Abs. 1a UStG bars. Income without VAT is no
 * turnover these Kennzahlen show.
 */
export function sumTransactionVat(transactions: ReportTransaction[]): TransactionVat {
  const sums: TransactionVat = { net19: 0, net7: 0, inputVat: 0 };
  for (const t of transactions) {
    if (t.isKleinunternehmer) continue;
    const net = t.amountCent - t.vatCent;
    if (t.kind === "income" && t.vatRate === STANDARD_VAT_RATE) sums.net19 += net;
    else if (t.kind === "income" && t.vatRate === REDUCED_VAT_RATE) sums.net7 += net;
    else if (t.kind === "expense" && (t.euerKz === null || allowsInputVat(t.euerKz))) sums.inputVat += t.vatCent;
  }
  return sums;
}

/**
 * Umsätze nach § 19 Abs. 1 UStG: the net of the invoices issued as Kleinunternehmer for supplies in Germany (by
 * invoice date, credit notes negative) and of other income from the time as Kleinunternehmer, which Zettel cannot
 * tell apart from supplies (like the Gesamtumsatz).
 */
export function sumSmallBusinessNet(invoiceGroups: VatGroupRow[], transactions: ReportTransaction[]): number {
  const invoices = invoiceGroups.reduce((sum, g) => sum + (g.is_credit_note === 1 ? -g.net : g.net), 0);
  const other = transactions
    .filter((t) => t.kind === "income" && t.isKleinunternehmer)
    .reduce((sum, t) => sum + t.amountCent - t.vatCent, 0);
  return invoices + other;
}

/** Bemessungsgrundlage of the private use of the company car and of assets, outside the time as Kleinunternehmer. */
export function sumPrivateUseBase(entries: ReportFlatRate[]): number {
  return entries
    .filter((entry) => entry.type === "company_car_private_use" || entry.type === "asset_private_use")
    .reduce((total, entry) => total + privateUseVatBaseCent(entry), 0);
}

function otherIncomeOf(rate: number): string {
  const income = `sonstige Einnahmen zu ${rate} %`;
  return rate === STANDARD_VAT_RATE
    ? `${income}, 80 % der privaten Nutzung des Firmenwagens, die private Nutzung von Anlagegütern mit Vorsteuerabzug und Verkäufe oder Entnahmen von Anlagegütern`
    : income;
}

type DomesticNet = { net19: number; net7: number; computedFrom: (rate: number) => string };

async function loadDomesticNet(
  vatAccounting: VatAccounting,
  from: number,
  to: number,
  outgoing: OutgoingNet,
): Promise<DomesticNet> {
  if (vatAccounting === "accrual") {
    return {
      net19: outgoing.net19,
      net7: outgoing.net7,
      computedFrom: (rate) =>
        `Rechnungen mit USt-Satz ${rate} % (Status versendet, teilbezahlt oder bezahlt), Stornos negativ, dazu ${otherIncomeOf(rate)}.`,
    };
  }
  const netByRate = cashBasisNetByRate(await loadCashBasisRows(from, to));
  return {
    net19: netByRate.get(STANDARD_VAT_RATE) ?? 0,
    net7: netByRate.get(REDUCED_VAT_RATE) ?? 0,
    computedFrom: (rate) =>
      `Ist-Versteuerung: im Zeitraum vereinnahmte Zahlungen auf Rechnungen mit USt-Satz ${rate} %, ` +
      `bei Teilzahlung anteilig. Erstattungen zu Stornorechnungen mindern im Zeitraum der Rückzahlung. ` +
      `Dazu ${otherIncomeOf(rate)}.`,
  };
}

/** Monthly filers with a Dauerfristverlängerung owe a Sondervorauszahlung each year (§ 47 UStDV). */
export function owesSpecialPrepayment(settings: Pick<Settings, "vatFilingPeriod" | "vatDeadlineExtension">): boolean {
  return settings.vatFilingPeriod === "month" && settings.vatDeadlineExtension;
}

/**
 * The Sondervorauszahlung the last Voranmeldung of `year` deducts (Kennzahl 39). Only a recorded Anmeldung counts,
 * because the Kennzahl takes the festgesetzte amount; without one the row shows 0 and says so.
 */
export type SpecialPrepaymentDeduction = { year: number; filing: AnnualFiling | null };

function specialPrepaymentRow({ year, filing }: SpecialPrepaymentDeduction): UstvaRow {
  return taxRow(
    KZ_SPECIAL_PREPAYMENT,
    "Abzug der Sondervorauszahlung (Dauerfristverlängerung)",
    filing?.resultCent ?? 0,
    filing
      ? `Sondervorauszahlung ${year}, angemeldet am ${formatDate(filing.filedAt)}; die letzte Voranmeldung des Jahres zieht sie ab.`
      : `Für ${year} ist keine Anmeldung der Sondervorauszahlung vermerkt. Vermerke sie unten, dann zieht Zettel sie hier ab.`,
  );
}

/**
 * The amounts behind the Kennzahlen of an inclusive unix-second span, in EUR cents and not yet truncated: the
 * Voranmeldung truncates them per period, the Umsatzsteuererklärung once for the year.
 */
export type VatFigures = {
  /** Invoices and other income at 19 % and 7 %, without unentgeltliche Wertabgaben and sales of fixed assets. */
  domestic: DomesticNet;
  /** Sales of fixed assets at 19 %. */
  assetSaleBase: number;
  /** Withdrawals of fixed assets, Lieferungen nach § 3 Abs. 1b UStG at 19 %. */
  withdrawalBase: number;
  /** 80 % of the private use of the company car and the private use of assets, sonstige Leistungen nach § 3 Abs. 9a UStG at 19 %. */
  privateUseBase: number;
  outgoing: OutgoingNet;
  /** Umsätze nach § 19 Abs. 1 UStG, net and not truncated. */
  smallBusinessNet: number;
  purchases: ReverseChargePurchases;
  inputVat: number;
};

export async function loadVatFigures(from: number, to: number, vatAccounting: VatAccounting): Promise<VatFigures> {
  const [invoiceGroups, smallBusinessGroups, invoiceInputVat, discountInputVat, reverseChargePurchases, transactions, flatRates, assets] = await Promise.all([
    loadInvoiceGroups(from, to),
    loadSmallBusinessInvoiceGroups(from, to),
    loadDeductibleInputVat(from, to),
    loadDiscountInputVatBetween(from, to),
    loadReverseChargePurchases(from, to),
    loadTransactionsPaidBetween(from, to + 1),
    loadFlatRatesBetween(from, to + 1),
    loadReportAssets(),
  ]);
  const outgoing = sumOutgoingNet(convertGroupsToEur(invoiceGroups));
  const invoiceDomestic = await loadDomesticNet(vatAccounting, from, to, outgoing);
  const other = sumTransactionVat(transactions);
  const isWithdrawal = (asset: (typeof assets)[number]) => asset.disposalKind === "withdrawal";
  return {
    domestic: {
      ...invoiceDomestic,
      net19: invoiceDomestic.net19 + other.net19,
      net7: invoiceDomestic.net7 + other.net7,
    },
    assetSaleBase: disposalVatBase(assets.filter((a) => !isWithdrawal(a)), from, to).baseCent,
    withdrawalBase: disposalVatBase(assets.filter(isWithdrawal), from, to).baseCent,
    privateUseBase: sumPrivateUseBase(flatRates),
    outgoing,
    smallBusinessNet: sumSmallBusinessNet(convertGroupsToEur(smallBusinessGroups), transactions),
    purchases: sumReverseChargePurchases(reverseChargePurchases),
    inputVat: invoiceInputVat - discountInputVat + other.inputVat,
  };
}

export async function buildUstvaReport(
  period: VatPeriod,
  vatAccounting: VatAccounting,
  specialPrepayment: SpecialPrepaymentDeduction | null = null,
): Promise<UstvaReport> {
  const { from, to } = periodRange(period);
  const figures = await loadVatFigures(from, to, vatAccounting);
  const { outgoing, purchases, inputVat } = figures;
  const domestic = {
    ...figures.domestic,
    net19: figures.domestic.net19 + figures.assetSaleBase + figures.withdrawalBase + figures.privateUseBase,
  };

  const rows: UstvaRow[] = [
    baseRow(
      KZ_BASE_STANDARD,
      "Lieferungen und Leistungen zu 19 %",
      domestic.net19,
      domestic.computedFrom(STANDARD_VAT_RATE),
    ),
    baseRow(
      KZ_BASE_REDUCED,
      "Lieferungen und Leistungen zu 7 %",
      domestic.net7,
      domestic.computedFrom(REDUCED_VAT_RATE),
    ),
    baseRow(
      "41",
      "Innergemeinschaftliche Lieferungen (steuerfrei)",
      outgoing.netIntraEuGoods,
      "Rechnungen mit Reverse-Charge intra_eu als Lieferung (Netto, Rechnungsdatum).",
    ),
    baseRow(
      "21",
      "Nicht steuerbare sonstige Leistungen im EU-Ausland (§ 18b S. 1 Nr. 2 UStG)",
      outgoing.netIntraEuServices,
      "Rechnungen mit Reverse-Charge intra_eu als sonstige Leistung (Netto, Rechnungsdatum).",
    ),
    baseRow(
      "43",
      "Steuerfreie Ausfuhrlieferungen (§ 4 Nr. 1a UStG)",
      outgoing.netExportGoods,
      "Rechnungen mit Reverse-Charge Drittland als Lieferung (Netto, Rechnungsdatum).",
    ),
    baseRow(
      "45",
      "Übrige nicht steuerbare Umsätze (Leistungsort nicht im Inland)",
      outgoing.netThirdCountryServices,
      "Rechnungen mit Reverse-Charge Drittland als sonstige Leistung (Netto, Rechnungsdatum).",
    ),
    baseRow(
      KZ_SMALL_BUSINESS_SUPPLIES,
      "Steuerfreie Umsätze als Kleinunternehmer (§ 19 Abs. 1 UStG)",
      figures.smallBusinessNet,
      "Rechnungen als Kleinunternehmer an Kunden im Inland (Netto, Rechnungsdatum) und sonstige Einnahmen aus der Zeit als Kleinunternehmer (Netto, Zahlungsdatum). Nur in einer Voranmeldung, die du wegen Steuer auf Bezüge oder wegen eines Statuswechsels im Zeitraum abgibst.",
    ),
    baseRow(
      "46",
      "§13b-Leistungen eines EU-Unternehmers (Bemessungsgrundlage)",
      purchases.netIntraEu,
      "Eingangsrechnungen mit Reverse-Charge intra_eu (Netto, Rechnungsdatum).",
    ),
    taxRow(
      KZ_REVERSE_CHARGE_TAX_EU,
      "Steuer auf §13b-Leistungen eines EU-Unternehmers",
      purchases.taxIntraEu,
      "Steuer zum Satz der Position (19 % oder 7 %) auf die Eingangsrechnungen aus KZ 46, je Gruppe gleichen Satzes gerundet.",
    ),
    baseRow(
      "84",
      "§13b-Leistungen eines Drittland-Unternehmers (Bemessungsgrundlage)",
      purchases.netThirdCountry,
      "Eingangsrechnungen mit Reverse-Charge Drittland (Netto, Rechnungsdatum).",
    ),
    taxRow(
      KZ_REVERSE_CHARGE_TAX_THIRD_COUNTRY,
      "Steuer auf §13b-Leistungen eines Drittland-Unternehmers",
      purchases.taxThirdCountry,
      "Steuer zum Satz der Position (19 % oder 7 %) auf die Eingangsrechnungen aus KZ 84, je Gruppe gleichen Satzes gerundet.",
    ),
    ...REVERSE_CHARGE_RATES.map((rate) =>
      baseRow(
        KZ_EU_ACQUISITION[rate],
        `Innergemeinschaftliche Erwerbe zu ${rate} %`,
        purchases.netEuAcquisition[rate],
        `Eingangsrechnungen über Ware von EU-Lieferanten ohne Umsatzsteuer, Positionen zu ${rate} % (Netto, Rechnungsdatum). Die Steuer darauf rechnet ELSTER.`,
      ),
    ),
    taxRow(
      KZ_EU_ACQUISITION_INPUT_VAT,
      "Vorsteuer aus dem innergemeinschaftlichen Erwerb",
      acquisitionTaxSumCent(purchases.netDeductibleEuAcquisition),
      "Steuer auf KZ 89 und 93, ohne Erwerbe aus der Zeit als Kleinunternehmer (kein Vorsteuerabzug).",
    ),
    {
      kz: KZ_INPUT_VAT,
      label: "Abziehbare Vorsteuer (aus Eingangsrechnungen)",
      amount: inputVat,
      wholeEuros: false,
      computedFrom:
        "Vorsteuer aus Eingangsrechnungen ohne §13b (Status offen, teilbezahlt oder bezahlt) und aus sonstigen Ausgaben, nicht aus der Zeit als Kleinunternehmer. Ein Skonto mindert sie im Zeitraum des Skontos um seinen Steueranteil (§ 17 UStG).",
    },
    taxRow(
      KZ_REVERSE_CHARGE_INPUT_VAT,
      "Vorsteuer aus §13b-Leistungen",
      purchases.deductibleTax,
      "Steuer aus KZ 47 und 85, ohne Eingangsrechnungen aus der Zeit als Kleinunternehmer (kein Vorsteuerabzug).",
    ),
    ...(specialPrepayment ? [specialPrepaymentRow(specialPrepayment)] : []),
  ];

  return { period, dateFrom: from, dateTo: to, vatAccounting, rows };
}

export type UstvaSummary =
  /**
   * Kleinunternehmer for the whole period without § 13b purchases, ig. Erwerb or a Vorsteuer correction owe no
   * Umsatzsteuer, so there is no Zahllast.
   */
  | { kind: "kleinunternehmer" }
  /**
   * Kleinunternehmer still owe the tax on § 13b purchases (KZ 47, 85) and on an innergemeinschaftlicher Erwerb
   * (from KZ 89 and 93) and cannot deduct it (§ 18 Abs. 4a UStG). They also pay back the Vorsteuer a Skonto takes back
   * from an expense of the time under Regelbesteuerung (§ 17 Abs. 1 UStG, negative KZ 66).
   */
  | { kind: "kleinunternehmerOwing"; payableCent: number }
  | {
      kind: "computed";
      outputVatCent: number;
      inputVatCent: number;
      /** Positive: Zahllast; negative: Erstattung. */
      payableCent: number;
    };

function amountOfKz(report: UstvaReport, kz: string): number {
  const row = report.rows.find((r) => r.kz === kz);
  if (!row) throw new Error(`UStVA-Kennzahl ${kz} fehlt im Bericht`);
  return row.amount;
}

/** Tax on a whole-euro Bemessungsgrundlage of an innergemeinschaftlicher Erwerb, as ELSTER computes it. */
export function acquisitionTaxCent(netCent: number, rate: ReverseChargeRate): number {
  return Math.round((truncateToWholeEuros(netCent) * rate) / CENTS_PER_EURO);
}

/** The tax on the Erwerbe of all rates (Kennzahl 89 and 93), each base truncated to whole euros on its own. */
export function acquisitionTaxSumCent(netByRate: RateAmounts): number {
  return REVERSE_CHARGE_RATES.reduce((sum, rate) => sum + acquisitionTaxCent(netByRate[rate], rate), 0);
}

/**
 * Umsatzsteuer, Vorsteuer and their difference, the way ELSTER derives them from the entered Kennzahlen,
 * § 13b (tax in KZ 47 and 85, Vorsteuer in KZ 67) and the innergemeinschaftlicher Erwerb (tax from KZ 89 and 93,
 * Vorsteuer in KZ 61) included. A Sondervorauszahlung (KZ 39) is not part of it.
 */
export function summarizeUstva(report: UstvaReport, isKleinunternehmer: boolean): UstvaSummary {
  const recipientTaxCent = recipientTaxOf(report);
  if (isKleinunternehmer) {
    // Wholly under the rule, KZ 66 holds only the Vorsteuer Skonti take back from earlier expenses.
    const inputVatCorrectionCent = amountOfKz(report, KZ_INPUT_VAT);
    return recipientTaxCent === 0 && inputVatCorrectionCent === 0
      ? { kind: "kleinunternehmer" }
      : { kind: "kleinunternehmerOwing", payableCent: recipientTaxCent - inputVatCorrectionCent };
  }
  const outputVatCent =
    Math.round(
      (amountOfKz(report, KZ_BASE_STANDARD) * STANDARD_VAT_RATE +
        amountOfKz(report, KZ_BASE_REDUCED) * REDUCED_VAT_RATE) /
        CENTS_PER_EURO,
    ) + recipientTaxCent;
  const inputVatCent =
    amountOfKz(report, KZ_INPUT_VAT) +
    amountOfKz(report, KZ_REVERSE_CHARGE_INPUT_VAT) +
    amountOfKz(report, KZ_EU_ACQUISITION_INPUT_VAT);
  return { kind: "computed", outputVatCent, inputVatCent, payableCent: outputVatCent - inputVatCent };
}

/** Tax the recipient owes in the period: on § 13b purchases (KZ 47, 85) and on innergemeinschaftliche Erwerbe (from KZ 89, 93). */
export function recipientTaxOf(report: UstvaReport): number {
  return (
    amountOfKz(report, KZ_REVERSE_CHARGE_TAX_EU) +
    amountOfKz(report, KZ_REVERSE_CHARGE_TAX_THIRD_COUNTRY) +
    acquisitionTaxSumCent({
      19: amountOfKz(report, KZ_EU_ACQUISITION[19]),
      7: amountOfKz(report, KZ_EU_ACQUISITION[7]),
    })
  );
}

export type LoadedUstva = {
  report: UstvaReport;
  summary: UstvaSummary;
  /** The Kleinunternehmer status changed within the period, so part of it fell under § 19 UStG. */
  partlyKleinunternehmer: boolean;
};

async function loadUstvaUnder(
  period: VatPeriod,
  vatAccounting: VatAccounting,
  kleinunternehmerPeriods: KleinunternehmerPeriod[],
  specialPrepayment: SpecialPrepaymentDeduction | null,
): Promise<LoadedUstva> {
  const built = await buildUstvaReport(period, vatAccounting, specialPrepayment);
  const kleinunternehmer = isKleinunternehmerThroughout(kleinunternehmerPeriods, built.dateFrom, built.dateTo);
  const partlyKleinunternehmer = !kleinunternehmer && !isRegularThroughout(kleinunternehmerPeriods, built.dateFrom, built.dateTo);
  const summary = summarizeUstva(built, kleinunternehmer);
  const report = asksForSmallBusinessSupplies(built, summary, partlyKleinunternehmer) ? built : withoutSmallBusinessSupplies(built);
  return { report, summary, partlyKleinunternehmer };
}

/**
 * Whether the Voranmeldung declares the Umsätze nach § 19 Abs. 1 UStG (Kennzahl 48): the one a Kleinunternehmer
 * files for tax on purchases (§ 18 Abs. 4a UStG) and the one of a period the status changed in. A Kleinunternehmer
 * whose only figure is Vorsteuer a Skonto takes back (§ 17 UStG) files under no rule that asks for them.
 */
function asksForSmallBusinessSupplies(report: UstvaReport, summary: UstvaSummary, partlyKleinunternehmer: boolean): boolean {
  return partlyKleinunternehmer || (summary.kind === "kleinunternehmerOwing" && recipientTaxOf(report) !== 0);
}

function withoutSmallBusinessSupplies(report: UstvaReport): UstvaReport {
  return {
    ...report,
    rows: report.rows.map((row) => (row.kz === KZ_SMALL_BUSINESS_SUPPLIES ? { ...row, amount: 0 } : row)),
  };
}

/** The period's report with its summary, under the status that applied in the period. */
export async function loadUstvaPeriod(period: VatPeriod): Promise<LoadedUstva> {
  const [loaded] = await loadUstvaPeriods([period]);
  return loaded;
}

function isLastPeriodOfYear(period: VatPeriod): boolean {
  return period.index === vatPeriodsOfYear(period.year, period.kind).length;
}

/** Like `loadUstvaPeriod` for several periods, reading settings, status history and Sondervorauszahlungen once. */
export async function loadUstvaPeriods(periods: VatPeriod[]): Promise<LoadedUstva[]> {
  const [settings, kleinunternehmerPeriods, specialPrepayments] = await Promise.all([
    loadSettings(),
    listKleinunternehmerPeriods(),
    latestAnnualFilings("vat_special_prepayment"),
  ]);
  const deductionIn = (period: VatPeriod): SpecialPrepaymentDeduction | null => {
    if (!isLastPeriodOfYear(period)) return null;
    const filing = specialPrepayments.get(period.year) ?? null;
    return filing || owesSpecialPrepayment(settings) ? { year: period.year, filing } : null;
  };
  return await Promise.all(
    periods.map((p) => loadUstvaUnder(p, settings.vatAccounting, kleinunternehmerPeriods, deductionIn(p))),
  );
}

/**
 * What a period's Voranmeldung comes to: Zahllast positive, Erstattung negative, nothing for a Kleinunternehmer.
 * A deducted Sondervorauszahlung is not taken off: it is tax of the year, paid in February.
 */
export function payableOf(summary: UstvaSummary): number {
  return summary.kind === "kleinunternehmer" ? 0 : summary.payableCent;
}

/** Kennzahl 83: what the Voranmeldung comes to, less the Sondervorauszahlung it deducts (Kennzahl 39). */
export function remainingPayableCent(report: UstvaReport, summary: UstvaSummary): number {
  const deducted = report.rows.find((row) => row.kz === KZ_SPECIAL_PREPAYMENT)?.amount ?? 0;
  return payableOf(summary) - deducted;
}

/**
 * The Umsatzsteuer of `year` as the Voranmeldungen add up: every month or quarter (as the settings
 * say) that has begun by `until`. The running period counts with everything dated in it so far.
 */
export async function sumUstvaPayableOfYear(year: number, until: number): Promise<number> {
  const { vatFilingPeriod } = await loadSettings();
  const begun = vatPeriodsOfYear(year, vatPeriodKind(vatFilingPeriod)).filter((p) => vatPeriodSpan(p).start <= until);
  const loaded = await loadUstvaPeriods(begun);
  return loaded.reduce((total, { summary }) => total + payableOf(summary), 0);
}

/** The month or quarter the day falls in, as the Voranmeldungszeitraum in the settings says. */
export async function loadUstvaContaining(day: Date): Promise<LoadedUstva> {
  const { vatFilingPeriod } = await loadSettings();
  return await loadUstvaPeriod(vatPeriodContaining(day, vatPeriodKind(vatFilingPeriod)));
}

export function ustvaToCsv(report: UstvaReport): string {
  // Excel-freundliches CSV: UTF-8-BOM, Semikolon, Komma als Dezimaltrenner.
  const lines = ["Kennzahl;Beschreibung;Betrag (EUR);Berechnet aus"];
  for (const r of report.rows) {
    const euros = (r.amount / CENTS_PER_EURO).toFixed(r.wholeEuros ? 0 : 2).replace(".", ",");
    lines.push(`${r.kz};${escapeCsvField(r.label)};${euros};${escapeCsvField(r.computedFrom)}`);
  }
  return UTF8_BOM + lines.join(CSV_LINE_BREAK) + CSV_LINE_BREAK;
}
