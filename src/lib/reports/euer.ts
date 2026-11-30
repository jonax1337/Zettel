/**
 * Anlage EÜR: Betriebseinnahmen und -ausgaben nach dem Zufluss-/Abflussprinzip
 * (§ 11 EStG), unabhängig von der Umsatzsteuer-Einstellung. Reine Berechnung
 * ohne Datenbankzugriff; geladen wird in `euer-load.ts`.
 *
 * Eine Zahlung zählt in dem Jahr, in dem sie eingeht. Wie bei der
 * Ist-Versteuerung (`ustva-cash.ts`) wird der Anteil der Rechnung, den die
 * Zahlungen bis zum Stichtag begleichen, kumuliert berechnet: Die Jahre
 * ergeben zusammen exakt den Rechnungsbetrag, Überzahlungen bleiben außen vor.
 * Ausgaben zählen genauso nach ihren Zahlungen.
 */
import { CSV_LINE_BREAK, escapeCsvField, UTF8_BOM } from "$lib/utils/csv";
import type { Settings } from "$lib/db/schema";
import {
  EUER_CATEGORY_LINES,
  EUER_KZ,
  EUER_LINE_NUMBERS,
  EUER_LINES,
  euerGeneralRows,
  euerProfitRows,
  FIXED_ASSET_KZ,
  formYearFor,
  type EuerFormRow,
  type EuerLineKind,
} from "./euer-form";
import { assetEuerAmounts, aveurSections, mixesPoolAndGwg, vehicleAfa, type AveurSection, type ReportAsset } from "$lib/assets/aveur";
import { isRealEstate } from "$lib/assets/rules";
import { capCarFlatValues } from "$lib/flat-rates/cost-cap";
import { capFlatRates, euerAmountsOf, isCapped, type FlatRateEntry } from "$lib/flat-rates/effects";
import { centsToEur } from "$lib/utils/money";
import { allowsInputVat, splitByKz } from "./euer-deduction";
import { apportion, isForeignCurrency, recognisedEurNet, type RateNet } from "./ustva-cash";
import { lineVatCent } from "$lib/utils/totals";

const CENTS_PER_EURO = 100;
// Float sums of payment shares can overshoot 1 by rounding noise; real overpayments are far above this.
const OVERPAYMENT_TOLERANCE = 1e-9;
const CATEGORY_KZ = new Set(EUER_CATEGORY_LINES.map((line) => line.kz));

export type EuerPayment = {
  paidAt: number;
  /** In the invoice currency; refunds on credit notes are positive. */
  amountCent: number;
  /** EUR actually received; when set it replaces the conversion via the frozen EUR total. */
  eurAmountCent: number | null;
};

export type EuerInvoice = {
  number: string;
  isCreditNote: boolean;
  isKleinunternehmer: boolean;
  reverseChargeType: "none" | "intra_eu" | "third_country";
  /** Signed gross total in the invoice currency. */
  total: number;
  currency: string | null;
  /** Signed frozen EUR gross total; only meaningful for foreign-currency invoices. */
  eurTotalCent: number | null;
  /** Net per VAT rate in the invoice currency (always positive). */
  groups: RateNet[];
  payments: EuerPayment[];
};

export type EuerExpenseItem = {
  lineTotal: number;
  vatRate: number;
  /** Kennzahl of the item's category; null when it has none. */
  euerKz: string | null;
};

export type EuerExpense = {
  number: string;
  currency: string;
  isReverseCharge: boolean;
  /** Status at the expense's date: a Kleinunternehmer cannot deduct the input VAT, so the expense counts gross. */
  isKleinunternehmer: boolean;
  total: number;
  vatAmount: number;
  items: EuerExpenseItem[];
  /** An asset in the Anlageverzeichnis points at this expense. */
  hasAsset: boolean;
  /** Payments up to the end of the year, signed like `total`. */
  payments: EuerExpensePayment[];
};

export type EuerExpensePayment = { paidAt: number; amountCent: number };

/** A Vorgang counted in the year's EÜR (already filtered by `euerYearOf`). */
export type EuerTransaction = {
  kind: "income" | "expense" | "private_withdrawal" | "private_deposit" | "tax_payment" | "tax_refund";
  amountCent: number;
  vatCent: number;
  taxType: "vat" | "income_tax" | "trade_tax" | null;
  /** Kennzahl of the expense's category; null without one. */
  euerKz: string | null;
  /** Status on the payment day: without input VAT deduction an expense counts gross, income goes to Kz 111. */
  isKleinunternehmer: boolean;
};

export type EuerLine = {
  kz: string;
  /** Line number in the official form, e.g. "57". */
  line: string;
  label: string;
  kind: EuerLineKind;
  /** Null when no document contributes: the form wants such lines empty, not 0,00. */
  amountCent: number | null;
  hint?: string;
  /** Entered as a positive amount that the form subtracts from the sum (Kz 142). */
  subtracts?: true;
};

export type EuerReport = {
  year: number;
  formYear: number;
  formYearExact: boolean;
  /** "Allgemeine Angaben zum Betrieb" that Zettel knows. */
  general: EuerFormRow[];
  lines: EuerLine[];
  /** "Ermittlung des Gewinns", from the sums to the taxable profit (Kz 219). */
  profit: EuerFormRow[];
  /** Anlage AVEÜR: the sections with an asset in the year. */
  aveur: AveurSection[];
  /** Summe Betriebseinnahmen − Summe Betriebsausgaben; the form applies further corrections. */
  surplusCent: number;
  warnings: string[];
};

type Amounts = Map<string, number>;

function addTo(amounts: Amounts, kz: string, cents: number): void {
  amounts.set(kz, (amounts.get(kz) ?? 0) + cents);
}

/** Books an expense amount on its Kennzahl, Bewirtung split into the deductible and the non-deductible column. */
function addExpenseAmount(amounts: Amounts, kz: string, cents: number): void {
  for (const part of splitByKz(kz, cents)) addTo(amounts, part.kz, part.cents);
}

function sumOf(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function shareOf(part: number, whole: number): number {
  return whole === 0 ? 0 : part / whole;
}

/** Share of the invoice that the payments up to `cutoff` cover; above 1 when overpaid. */
function paidShare(invoice: EuerInvoice, cutoff: number): number {
  let paidInvoiceCurrency = 0;
  let paidEur = 0;
  for (const payment of invoice.payments) {
    if (payment.paidAt > cutoff) continue;
    if (payment.eurAmountCent === null) paidInvoiceCurrency += payment.amountCent;
    else paidEur += payment.eurAmountCent;
  }
  return shareOf(paidInvoiceCurrency, Math.abs(invoice.total)) + shareOf(paidEur, eurGrossOf(invoice));
}

/** Share of the invoice that the payments up to `cutoff` settle, 0..1. */
function settledRatio(invoice: EuerInvoice, cutoff: number): number {
  return Math.min(1, paidShare(invoice, cutoff));
}

/** The frozen EUR gross total of a foreign-currency invoice; null for invoices that are already in EUR. */
function frozenEurGross(invoice: EuerInvoice): number | null {
  const foreign = { currency: invoice.currency, eur_total_cent: invoice.eurTotalCent };
  return isForeignCurrency(foreign) ? Math.abs(foreign.eur_total_cent) : null;
}

function eurGrossOf(invoice: EuerInvoice): number {
  return frozenEurGross(invoice) ?? Math.abs(invoice.total);
}

/** Cumulative EUR net per VAT group and EUR gross of the share `ratio` (0..1) of the invoice that is settled. */
function recognised(invoice: EuerInvoice, ratio: number): { net: number[]; gross: number } {
  return {
    net: recognisedEurNet(invoice.groups, Math.abs(invoice.total), frozenEurGross(invoice), ratio),
    gross: Math.round(eurGrossOf(invoice) * ratio),
  };
}

function addInvoiceIncome(amounts: Amounts, invoice: EuerInvoice, from: number, to: number): void {
  // An invoice without a payment in the year is no income of it, however much it was paid before.
  if (!invoice.payments.some((p) => p.paidAt >= from && p.paidAt <= to)) return;
  const ratioBefore = settledRatio(invoice, from - 1);
  const ratioThrough = settledRatio(invoice, to);
  // Fully settled earlier: a further payment is an overpayment, not income of the year.
  if (ratioThrough === ratioBefore) return;
  const before = recognised(invoice, ratioBefore);
  const through = recognised(invoice, ratioThrough);
  const sign = invoice.isCreditNote ? -1 : 1;
  const net = through.net.map((n, i) => (n - before.net[i]) * sign);
  const gross = (through.gross - before.gross) * sign;

  if (invoice.isKleinunternehmer) {
    addTo(amounts, EUER_KZ.incomeKleinunternehmer, gross);
    return;
  }
  if (invoice.reverseChargeType !== "none") {
    addTo(amounts, EUER_KZ.incomeTaxFree, sumOf(net));
    return;
  }
  const taxable = invoice.groups.flatMap((g, i) => (g.rate > 0 ? [net[i]] : []));
  const taxFree = invoice.groups.flatMap((g, i) => (g.rate === 0 ? [net[i]] : []));
  if (taxable.length > 0) {
    addTo(amounts, EUER_KZ.incomeTaxable, sumOf(taxable));
    addTo(amounts, EUER_KZ.incomeVat, gross - sumOf(net));
  }
  if (taxFree.length > 0) addTo(amounts, EUER_KZ.incomeTaxFree, sumOf(taxFree));
}

/** Without a category Kz, or with one the form does not know, an expense counts as "Übrige Betriebsausgaben". */
function kzOf(euerKz: string | null): string {
  return euerKz !== null && CATEGORY_KZ.has(euerKz) ? euerKz : EUER_KZ.expenseOther;
}

/** A fixed asset's cost reaches the EÜR through the Anlage AVEÜR, not as an expense. */
function isFixedAsset(euerKz: string | null): boolean {
  return euerKz === FIXED_ASSET_KZ;
}

/** Share of the expense that its payments up to `cutoff` cover, 0..1; an expense of 0,00 € is paid by its payment. */
function expensePaidRatio(expense: EuerExpense, cutoff: number): number {
  const payments = expense.payments.filter((p) => p.paidAt <= cutoff);
  if (expense.total === 0) return payments.length > 0 ? 1 : 0;
  const paid = sumOf(payments.map((p) => p.amountCent));
  return Math.min(1, Math.max(0, shareOf(paid, expense.total)));
}

/** The part `ratio` of an expense, rounded per item; the whole expense at 1. */
function expenseShare(expense: EuerExpense, ratio: number): EuerExpense {
  if (ratio === 1) return expense;
  const lineTotals = apportion(
    expense.items.map((item) => ({ net: item.lineTotal })),
    Math.round(sumOf(expense.items.map((item) => item.lineTotal)) * ratio),
  );
  return {
    ...expense,
    total: Math.round(expense.total * ratio),
    vatAmount: Math.round(expense.vatAmount * ratio),
    items: expense.items.map((item, i) => ({ ...item, lineTotal: lineTotals[i] })),
  };
}

/**
 * An expense counts when it is paid (§ 11 Abs. 2 EStG): each payment of the year adds its share,
 * computed as the paid share up to the year's end less the share paid before it, so the shares of
 * several years add up to the whole expense without rounding drift.
 */
function addPaidExpense(amounts: Amounts, expense: EuerExpense, from: number, to: number): void {
  if (!expense.payments.some((p) => p.paidAt >= from && p.paidAt <= to)) return;
  const ratioBefore = expensePaidRatio(expense, from - 1);
  const ratioThrough = expensePaidRatio(expense, to);
  if (ratioThrough === ratioBefore) return;
  const through: Amounts = new Map();
  const before: Amounts = new Map();
  addExpense(through, expenseShare(expense, ratioThrough));
  if (ratioBefore > 0) addExpense(before, expenseShare(expense, ratioBefore));
  for (const [kz, cents] of through) addTo(amounts, kz, cents - (before.get(kz) ?? 0));
}

function addExpense(amounts: Amounts, expense: EuerExpense): void {
  const bookGross = expense.isKleinunternehmer && !expense.isReverseCharge;

  if (bookGross) {
    const grossShares = apportion(
      expense.items.map((item) => ({ net: item.lineTotal })),
      expense.total,
    );
    expense.items.forEach((item, i) => {
      if (!isFixedAsset(item.euerKz)) addExpenseAmount(amounts, kzOf(item.euerKz), grossShares[i]);
    });
    return;
  }
  // A § 13b purchase carries no deductible input VAT: the owed tax is deducted at once.
  const deductsInputVat = !expense.isKleinunternehmer && !expense.isReverseCharge;
  let barredInputVat = 0;
  for (const item of expense.items) {
    if (isFixedAsset(item.euerKz)) continue;
    const kz = kzOf(item.euerKz);
    const vat = deductsInputVat && !allowsInputVat(kz) ? lineVatCent(item.lineTotal, item.vatRate) : 0;
    addExpenseAmount(amounts, kz, item.lineTotal + vat);
    barredInputVat += vat;
  }
  const inputVat = expense.vatAmount - barredInputVat;
  if (deductsInputVat && inputVat !== 0) addTo(amounts, EUER_KZ.expenseInputVat, inputVat);
}

/**
 * Income and expenses like invoices and supplier invoices, private withdrawals and deposits as
 * information (no profit effect), VAT payments and refunds on Kz 186 and 141. Trade tax goes to
 * the non-deductible column of Kz 168 (refunds lower it), income tax is private and stays out.
 */
function addTransaction(amounts: Amounts, t: EuerTransaction): void {
  const net = t.amountCent - t.vatCent;
  switch (t.kind) {
    case "income":
      if (t.isKleinunternehmer) addTo(amounts, EUER_KZ.incomeKleinunternehmer, t.amountCent);
      else if (t.vatCent > 0) {
        addTo(amounts, EUER_KZ.incomeTaxable, net);
        addTo(amounts, EUER_KZ.incomeVat, t.vatCent);
      } else addTo(amounts, EUER_KZ.incomeTaxFree, t.amountCent);
      return;
    case "expense": {
      if (isFixedAsset(t.euerKz)) {
        if (!t.isKleinunternehmer && t.vatCent > 0) addTo(amounts, EUER_KZ.expenseInputVat, t.vatCent);
        return;
      }
      const kz = kzOf(t.euerKz);
      if (t.isKleinunternehmer || !allowsInputVat(kz)) {
        addExpenseAmount(amounts, kz, t.amountCent);
        return;
      }
      addExpenseAmount(amounts, kz, net);
      if (t.vatCent > 0) addTo(amounts, EUER_KZ.expenseInputVat, t.vatCent);
      return;
    }
    case "private_withdrawal":
      addTo(amounts, EUER_KZ.withdrawals, t.amountCent);
      return;
    case "private_deposit":
      addTo(amounts, EUER_KZ.deposits, t.amountCent);
      return;
    case "tax_payment":
      if (t.taxType === "vat") addTo(amounts, EUER_KZ.vatPaid, t.amountCent);
      if (t.taxType === "trade_tax") addTo(amounts, EUER_KZ.otherRestrictedNondeductible, t.amountCent);
      return;
    case "tax_refund":
      if (t.taxType === "vat") addTo(amounts, EUER_KZ.vatRefunded, t.amountCent);
      if (t.taxType === "trade_tax") addTo(amounts, EUER_KZ.otherRestrictedNondeductible, -t.amountCent);
      return;
  }
}

function addFlatRates(amounts: Amounts, entries: FlatRateEntry[]): void {
  for (const entry of capFlatRates(entries)) {
    for (const part of euerAmountsOf(entry)) addTo(amounts, part.kz, part.cents);
  }
}

function addAssets(amounts: Amounts, assets: ReportAsset[], year: number, to: number): void {
  for (const asset of assets) {
    for (const part of assetEuerAmounts(asset, year, to)) addTo(amounts, part.kz, part.cents);
  }
}

const CAR_COST_KZ = [EUER_KZ.carLeasing, EUER_KZ.carTaxesInsurance, EUER_KZ.carOther];

/**
 * Kostendeckelung of the 1-%-Regel: the private use (Kz 106) and the reduction (Kz 142) are
 * capped at the car costs of Kz 144 to 146 plus the car's AfA. Zettel only knows those costs
 * for one car in the Anlageverzeichnis or a leased one; without either it leaves the values.
 * Interest on a car loan is not recorded in Zettel and stays out.
 */
function applyCarCostCap(
  amounts: Amounts,
  assets: ReportAsset[],
  flatRates: FlatRateEntry[],
  year: number,
  to: number,
): string[] {
  const privateUseCent = amounts.get(EUER_KZ.privateCarUse) ?? 0;
  if (privateUseCent <= 0) return [];
  const cars = vehicleAfa(assets, year, to);
  if (cars.vehicles > 1) {
    return [
      "Mehrere Fahrzeuge im Anlageverzeichnis: Die Kostendeckelung der 1-%-Regel gilt je Fahrzeug, die Kfz-Kosten sind keinem Fahrzeug zugeordnet – selbst prüfen.",
    ];
  }
  const isLeased = (amounts.get(EUER_KZ.carLeasing) ?? 0) > 0;
  if (cars.vehicles === 0 && !isLeased) return [];
  const actualCostCent = sumOf(CAR_COST_KZ.map((kz) => amounts.get(kz) ?? 0)) + cars.afaCent;
  const commuteReductionCent = amounts.get(EUER_KZ.commuteReduction) ?? 0;
  const capped = capCarFlatValues({ privateUseCent, commuteReductionCent }, actualCostCent);
  if (capped.privateUseCent === privateUseCent && capped.commuteReductionCent === commuteReductionCent) return [];
  const cut = privateUseCent - capped.privateUseCent;
  amounts.set(EUER_KZ.privateCarUse, capped.privateUseCent);
  addTo(amounts, EUER_KZ.withdrawals, -cut);
  if (capped.commuteReductionCent !== commuteReductionCent) amounts.set(EUER_KZ.commuteReduction, capped.commuteReductionCent);
  const chargedVat = flatRates.some((e) => e.type === "company_car_private_use" && !e.isKleinunternehmer);
  return [
    `Kostendeckelung: Die Kfz-Kosten samt AfA (${centsToEur(actualCostCent)}, ohne Schuldzinsen) liegen unter der 1-%-Regel; Kz 106 ist auf ${centsToEur(capped.privateUseCent)} begrenzt.` +
      (chargedVat
        ? " Die Umsatzsteuer auf die private Nutzung ist dann zu schätzen statt nach der 1-%-Regel (UStAE 15.23 Abs. 5); Zettel lässt sie unverändert – mit der Steuerberatung klären."
        : ""),
  ];
}

function assetWarnings(input: EuerInput): string[] {
  const warnings = [
    ...warningAbout(
      input.expenses.filter((e) => !e.hasAsset && e.items.some((item) => isFixedAsset(item.euerKz))),
      EXPENSE_NOUNS,
      "mit Positionen der Kategorie Anlagegut, aber ohne Eintrag im Anlageverzeichnis – ohne ihn fehlt die AfA",
    ),
    ...warningAbout(
      input.expenses.filter((e) => e.hasAsset && !e.items.some((item) => isFixedAsset(item.euerKz))),
      EXPENSE_NOUNS,
      "mit einem Anlagegut, aber ohne Position der Kategorie Anlagegut – der Kauf zählt doppelt, als Ausgabe und über die AfA",
    ),
  ];
  if (mixesPoolAndGwg(input.assets, input.year)) {
    warnings.push(
      "Sammelposten und GWG über 250 € im selben Jahr: Das Wahlrecht nach § 6 Abs. 2a EStG gilt einheitlich für alle Anschaffungen eines Jahres.",
    );
  }
  return warnings;
}

function warningAbout(
  documents: { number: string }[],
  nouns: { one: string; many: string },
  message: string,
): string[] {
  if (documents.length === 0) return [];
  const noun = documents.length === 1 ? nouns.one : nouns.many;
  return [`${documents.length} ${noun} ${message}: ${documents.map((d) => d.number).join(", ")}`];
}

const INVOICE_NOUNS = { one: "Rechnung", many: "Rechnungen" };
const EXPENSE_NOUNS = { one: "Ausgabe", many: "Ausgaben" };

function flatRateWarnings(entries: FlatRateEntry[], amounts: Amounts): string[] {
  const warnings: string[] = [];
  if (isCapped(capFlatRates(entries))) {
    warnings.push("Homeoffice-Tagespauschale oder Jahrespauschale fürs Arbeitszimmer übersteigen 1.260 € – gezählt ist der Höchstbetrag.");
  }
  if (amounts.has(EUER_KZ.homeOfficeDay) && amounts.has(EUER_KZ.studyDeductible)) {
    warnings.push(
      "Tagespauschale und Arbeitszimmer im selben Jahr: Für Tage, für die das Arbeitszimmer abgezogen wird, gibt es keine Tagespauschale – Beträge prüfen.",
    );
  }
  if ((amounts.get(EUER_KZ.otherRestrictedNondeductible) ?? 0) < 0) {
    warnings.push("Die Gewerbesteuer-Erstattungen übersteigen die Zahlungen im Jahr, Kz 168 ist negativ – mit der Steuerberatung abstimmen.");
  }
  return warnings;
}

function reportWarnings(input: EuerInput): string[] {
  const { invoices, expenses, to } = input;
  return [
    ...warningAbout(
      invoices.filter((i) => i.currency !== null && i.currency !== "EUR" && i.eurTotalCent === null),
      INVOICE_NOUNS,
      "in Fremdwährung ohne EUR-Wert – Beträge prüfen",
    ),
    ...warningAbout(
      invoices.filter((i) => frozenEurGross(i) === 0),
      INVOICE_NOUNS,
      "in Fremdwährung mit EUR-Wert 0 – nicht berücksichtigt",
    ),
    ...warningAbout(
      expenses.filter((e) => e.currency !== "EUR"),
      EXPENSE_NOUNS,
      "in Fremdwährung ohne EUR-Kurs – Beträge prüfen",
    ),
    ...warningAbout(
      invoices.filter((i) => paidShare(i, to) > 1 + OVERPAYMENT_TOLERANCE),
      INVOICE_NOUNS,
      "mit Überzahlung – der überschüssige Betrag ist nicht enthalten",
    ),
  ];
}

function sumLines(amounts: Amounts, kind: EuerLineKind): number | null {
  const values = EUER_LINES.filter((line) => line.kind === kind).flatMap((line) => {
    const amount = amounts.get(line.kz);
    if (amount === undefined) return [];
    return [line.subtracts ? -amount : amount];
  });
  return values.length === 0 ? null : sumOf(values);
}

export type EuerInput = {
  year: number;
  /** Invoices with their payments up to the end of the year; only those paid in the year count. */
  invoices: EuerInvoice[];
  /** Expenses with a payment in the year, carrying their payments up to its end. */
  expenses: EuerExpense[];
  /** Vorgänge whose EÜR year is this one. */
  transactions: EuerTransaction[];
  /** Pauschalen and company car entries dated in the year. */
  flatRates: FlatRateEntry[];
  /** The whole Anlageverzeichnis; each asset contributes what falls into the year up to `to`. */
  assets: ReportAsset[];
  /** Unix seconds, inclusive; `to` before the year's end makes a report up to that day. */
  from: number;
  to: number;
  /** Decides the Einkunftsart. */
  legalForm: Settings["legalForm"];
};

/** Kz 120: land or a building left the business in the span by sale or withdrawal (demolition does not count). */
function realEstateDisposed(assets: ReportAsset[], from: number, to: number): boolean {
  return assets.some(
    (asset) =>
      isRealEstate(asset.group) &&
      asset.disposedOn !== null &&
      asset.disposedOn >= from &&
      asset.disposedOn <= to &&
      asset.disposalKind !== "scrapped",
  );
}

export function composeEuerReport(input: EuerInput): EuerReport {
  const amounts: Amounts = new Map();
  for (const invoice of input.invoices) addInvoiceIncome(amounts, invoice, input.from, input.to);
  for (const expense of input.expenses) addPaidExpense(amounts, expense, input.from, input.to);
  for (const transaction of input.transactions) addTransaction(amounts, transaction);
  addFlatRates(amounts, input.flatRates);
  addAssets(amounts, input.assets, input.year, input.to);
  const capWarnings = applyCarCostCap(amounts, input.assets, input.flatRates, input.year, input.to);

  const incomeSum = sumLines(amounts, "income");
  const expenseSum = sumLines(amounts, "expense");
  if (incomeSum !== null) amounts.set(EUER_KZ.incomeSum, incomeSum);
  if (expenseSum !== null) amounts.set(EUER_KZ.expenseSum, expenseSum);

  const formYear = formYearFor(input.year);
  const lineNumbers = EUER_LINE_NUMBERS[formYear.year];
  return {
    year: input.year,
    formYear: formYear.year,
    formYearExact: formYear.exact,
    general: euerGeneralRows(formYear.year, input.legalForm, realEstateDisposed(input.assets, input.from, input.to)),
    lines: EUER_LINES.map((def) => {
      const amountCent = amounts.get(def.kz) ?? null;
      const hint = def.hint ?? (amountCent === null ? undefined : def.note);
      return {
        kz: def.kz,
        line: lineNumbers[def.kz],
        label: def.label,
        kind: def.kind,
        amountCent,
        ...(hint ? { hint } : {}),
        ...(def.subtracts ? { subtracts: def.subtracts } : {}),
      };
    }),
    profit: euerProfitRows(formYear.year, incomeSum ?? 0, expenseSum ?? 0),
    aveur: aveurSections(input.assets, input.year),
    surplusCent: (incomeSum ?? 0) - (expenseSum ?? 0),
    warnings: [
      ...reportWarnings(input),
      ...flatRateWarnings(input.flatRates, amounts),
      ...capWarnings,
      ...assetWarnings(input),
    ],
  };
}

function centsToCsvAmount(cents: number): string {
  return (cents / CENTS_PER_EURO).toFixed(2).replace(".", ",");
}

function formRowToCsv(row: EuerFormRow): string {
  const value = row.text ?? (row.amountCent === null ? "" : centsToCsvAmount(row.amountCent));
  return `${row.line};${row.kz};${escapeCsvField(row.label)};${escapeCsvField(value)}`;
}

export function euerToCsv(report: EuerReport): string {
  // Excel-freundliches CSV: UTF-8-BOM, Semikolon, Komma als Dezimaltrenner.
  const lines = ["Zeile;Kz;Bezeichnung;Betrag (EUR)", ...report.general.map(formRowToCsv)];
  const lineToCsv = (row: EuerLine) => {
    const amount = row.amountCent === null ? "" : centsToCsvAmount(row.amountCent);
    return `${row.line};${row.kz};${escapeCsvField(row.label)};${amount}`;
  };
  // In the form, the profit comes between the expenses and the additional details (Kz 122, 123).
  const isAdditional = (row: EuerLine) => row.kind === "info";
  lines.push(
    ...report.lines.filter((row) => !isAdditional(row)).map(lineToCsv),
    ...report.profit.map(formRowToCsv),
    ...report.lines.filter(isAdditional).map(lineToCsv),
  );
  if (report.aveur.length > 0) {
    lines.push("", "Anlage AVEÜR", "Zeile;Kz;Bezeichnung;Betrag (EUR)");
    for (const section of report.aveur) {
      for (const row of section.rows) {
        const value = row.text ?? (row.amountCent === null ? "" : centsToCsvAmount(row.amountCent));
        lines.push(`${row.line};${row.kz};${escapeCsvField(`${section.title}: ${row.label}`)};${escapeCsvField(value)}`);
      }
    }
  }
  return UTF8_BOM + lines.join(CSV_LINE_BREAK) + CSV_LINE_BREAK;
}
