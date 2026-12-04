/**
 * DATEV-Format-Export für Zettel-Rechnungen.
 *
 * Format: DATEV-CSV-Format (DTVF/EXTF), Buchungsstapel (Format-Name 21).
 * Spezifikation: https://developer.datev.de/portal/de/dtvf/grundlagen
 *
 * Eine Rechnung wird in 1..n Buchungszeilen exportiert — eine Zeile pro
 * USt-Rate (bei gemischten Rechnungen also mehrere Zeilen). Soll = Debitor-
 * Sammelkonto, Haben = Erlöskonto passend zum Steuersatz / Sonderfall.
 *
 * Die Datei wird mit UTF-8-BOM ausgegeben; DATEV-Importer akzeptieren das seit
 * Format-Version 700 problemlos. Wer den klassischen cp1252-Strom braucht,
 * kann das beim Schreiben übersetzen.
 */
import type { Expense, ExpenseItem, FlatRate, FlatRateType, Invoice, InvoiceItem, TaxType, Transaction } from "$lib/db/schema";
import type { ReportAsset } from "$lib/assets/aveur";
import { assetReference } from "$lib/assets/rules";
import { privateUseVatBaseCent, privateUseVatCent, type CountedFlatRate } from "$lib/flat-rates/effects";
import { bookingsForAsset, SKR03_ASSETS, SKR04_ASSETS, type AssetAccountMap } from "./datev-assets";
import { FLAT_RATE_TYPE_LABELS, flatRateReference } from "$lib/flat-rates/rules";
import { allowsInputVat, splitByKz } from "$lib/reports/euer-deduction";
import { isIncoming, TRANSACTION_KIND_LABELS, transactionReference } from "$lib/transactions/rules";
import type { ReverseChargeRate } from "$lib/tax/reverse-charge";
import { lineVatCent } from "$lib/utils/totals";
import type { DiscountShare } from "$lib/tax/expense-discount";
import { CSV_LINE_BREAK, UTF8_BOM } from "$lib/utils/csv";

export { UTF8_BOM };

/** The account of a reverse-charge purchase per rate: DATEV keeps one account for 19 % and one for 7 %. */
type ReverseChargeAccounts = Record<ReverseChargeRate, number>;

export type DatevAccountMap = {
  /** Sammel-Debitor (Forderungen aus Lieferungen und Leistungen). */
  debitor: number;
  /** Erlöse 19 % USt. */
  revenue19: number;
  /** Erlöse 7 % USt. */
  revenue7: number;
  /** Steuerfreie Umsätze (§ 19 UStG / 0 %). */
  revenueExempt: number;
  /** Steuerfreie innergemeinschaftliche Lieferung (§ 4 Nr. 1b UStG). */
  revenueIntraEuGoods: number;
  /** Im anderen EU-Land steuerpflichtige sonstige Leistung (§ 13b UStG). */
  revenueIntraEuServices: number;
  /** Steuerfreie Ausfuhrlieferung (§ 4 Nr. 1a UStG). */
  revenueThirdCountryGoods: number;
  /** Im Drittland steuerbare sonstige Leistung. */
  revenueThirdCountryServices: number;
  /** Sammel-Kreditor (Verbindlichkeiten aus Lieferungen und Leistungen). */
  kreditor: number;
  /** Aufwand mit 19 % Vorsteuerabzug. */
  expense19: number;
  /** Aufwand mit 7 % Vorsteuerabzug. */
  expense7: number;
  /** Aufwand ohne Vorsteuerabzug (z. B. Kleinunternehmer-Lieferant). */
  expenseExempt: number;
  /**
   * § 13b: sonstige Leistung eines im anderen EU-Land ansässigen Unternehmers, mit und ohne Vorsteuerabzug,
   * je Steuersatz, den der Leistungsempfänger anwendet (19 % und 7 %).
   */
  expenseReverseChargeEu: ReverseChargeAccounts;
  expenseReverseChargeEuNoInputVat: ReverseChargeAccounts;
  /** § 13b: Leistung eines im Ausland (Drittland) ansässigen Unternehmers, mit und ohne Vorsteuerabzug, je Steuersatz. */
  expenseReverseChargeThirdCountry: ReverseChargeAccounts;
  expenseReverseChargeThirdCountryNoInputVat: ReverseChargeAccounts;
  /** Innergemeinschaftlicher Erwerb, mit und ohne Vorsteuerabzug, je Steuersatz. */
  expenseEuAcquisition: ReverseChargeAccounts;
  expenseEuAcquisitionNoInputVat: ReverseChargeAccounts;
  /** Nicht abzugsfähiger Teil der Bewirtung (30 %). */
  entertainmentNondeductible: number;
  /** Erhaltene Skonti mit 19 % und 7 % Vorsteuer, und ohne Vorsteuer (Kleinunternehmer, § 15 Abs. 1a UStG). */
  discountReceived19: number;
  discountReceived7: number;
  discountReceivedNoInputVat: number;
  /** Geldkonten der Vorgänge. */
  bank: number;
  cash: number;
  privateWithdrawal: number;
  privateDeposit: number;
  /** Einkommensteuer, Soli und Kirchensteuer des Einzelunternehmers. */
  privateTaxes: number;
  vatPrepayment: number;
  tradeTax: number;
  /** Pauschalen, booked against Privateinlagen: the costs were borne privately. */
  homeOfficeDay: number;
  study: number;
  meals: number;
  privateCarTrips: number;
  commuteAllowance: number;
  /** Firmenwagen: 0,03-%-Kürzung (nicht abziehbar) gegen das Habenkonto der Fahrten. */
  commuteNondeductible: number;
  commuteCredit: number;
  /** Private Kfz-Nutzung: 80 % mit 19 % USt, 20 % ohne. */
  privateCarUse19: number;
  privateCarUseNoVat: number;
  /** Private Nutzung anderer Anlagegüter: die Bemessungsgrundlage mit 19 % USt, der Rest des Werts ohne. */
  assetPrivateUse19: number;
  assetPrivateUseNoVat: number;
  /** Anlagevermögen: Bestandskonten, AfA und Abgänge. */
  assets: AssetAccountMap;
};

/** Zettel exports four-digit Sachkonten; accounts entered at a category must have this length. */
export const DATEV_ACCOUNT_LENGTH = 4;

export const SKR03: DatevAccountMap = {
  debitor: 10000,
  revenue19: 8400,
  revenue7: 8300,
  revenueExempt: 8200,
  revenueIntraEuGoods: 8125,
  revenueIntraEuServices: 8336,
  revenueThirdCountryGoods: 8120,
  revenueThirdCountryServices: 8338,
  kreditor: 70000,
  expense19: 3400,
  expense7: 3300,
  expenseExempt: 3200,
  expenseReverseChargeEu: { 19: 3123, 7: 3113 },
  expenseReverseChargeEuNoInputVat: { 19: 3143, 7: 3133 },
  expenseReverseChargeThirdCountry: { 19: 3125, 7: 3115 },
  expenseReverseChargeThirdCountryNoInputVat: { 19: 3145, 7: 3135 },
  expenseEuAcquisition: { 19: 3425, 7: 3420 },
  expenseEuAcquisitionNoInputVat: { 19: 3435, 7: 3430 },
  entertainmentNondeductible: 4654,
  discountReceived19: 3736,
  discountReceived7: 3731,
  discountReceivedNoInputVat: 3730,
  bank: 1200,
  cash: 1000,
  privateWithdrawal: 1800,
  privateDeposit: 1890,
  privateTaxes: 1810,
  vatPrepayment: 1780,
  tradeTax: 4320,
  homeOfficeDay: 4287,
  study: 4288,
  meals: 4674,
  privateCarTrips: 4590,
  commuteAllowance: 4678,
  commuteNondeductible: 4679,
  commuteCredit: 4680,
  privateCarUse19: 8921,
  privateCarUseNoVat: 8924,
  assetPrivateUse19: 8920,
  assetPrivateUseNoVat: 8906,
  assets: SKR03_ASSETS,
};

export const SKR04: DatevAccountMap = {
  debitor: 12000,
  revenue19: 4400,
  revenue7: 4300,
  revenueExempt: 4200,
  revenueIntraEuGoods: 4125,
  revenueIntraEuServices: 4336,
  revenueThirdCountryGoods: 4120,
  revenueThirdCountryServices: 4338,
  kreditor: 73000,
  expense19: 5400,
  expense7: 5300,
  expenseExempt: 5200,
  expenseReverseChargeEu: { 19: 5923, 7: 5913 },
  expenseReverseChargeEuNoInputVat: { 19: 5943, 7: 5933 },
  expenseReverseChargeThirdCountry: { 19: 5925, 7: 5915 },
  expenseReverseChargeThirdCountryNoInputVat: { 19: 5945, 7: 5935 },
  expenseEuAcquisition: { 19: 5425, 7: 5420 },
  expenseEuAcquisitionNoInputVat: { 19: 5435, 7: 5430 },
  entertainmentNondeductible: 6644,
  discountReceived19: 5736,
  discountReceived7: 5731,
  discountReceivedNoInputVat: 5730,
  bank: 1800,
  cash: 1600,
  privateWithdrawal: 2100,
  privateDeposit: 2180,
  privateTaxes: 2150,
  vatPrepayment: 3820,
  tradeTax: 7610,
  homeOfficeDay: 6347,
  study: 6348,
  meals: 6674,
  privateCarTrips: 6590,
  commuteAllowance: 6688,
  commuteNondeductible: 6689,
  commuteCredit: 6690,
  privateCarUse19: 4645,
  privateCarUseNoVat: 4639,
  assetPrivateUse19: 4640,
  assetPrivateUseNoVat: 4637,
  assets: SKR04_ASSETS,
};

export type Skr = "SKR03" | "SKR04";

export const ACCOUNT_MAPS: Record<Skr, DatevAccountMap> = {
  SKR03,
  SKR04,
};

export type DatevExportOpts = {
  /** 7-stellige DATEV-Beraternummer (Default 1001 als Platzhalter). */
  beraternr: number;
  /** Mandantennummer beim Steuerberater (Default 1). */
  mandantennr: number;
  /** Beginn des Wirtschaftsjahres (in der Regel 1.1.). */
  wjBeginn: Date;
  /** Erste erfasste Buchung des Stapels. */
  dateFrom: Date;
  /** Letzte erfasste Buchung des Stapels. */
  dateTo: Date;
  /** Sachkontenlänge (4 für SKR03/SKR04 Standard). */
  sachkontenlaenge: 4 | 5 | 6 | 7 | 8;
  /** Freitext-Bezeichnung des Stapels (max. 30 Zeichen). */
  bezeichnung: string;
  /** Kontenrahmen-Mapping. */
  accounts: DatevAccountMap;
};

export type DatevInvoiceInput = {
  invoice: Invoice;
  items: InvoiceItem[];
  customerName: string;
  customerVatId: string | null;
};

/** A position with the Kennzahl of its category, which decides about splits and input VAT. */
type DatevExpenseItem = ExpenseItem & { euerKz?: string | null };

type DatevExpenseInput = {
  expense: Expense;
  items: DatevExpenseItem[];
  vendorName: string;
  vendorVatId: string | null;
  /** Status at the expense's date: without input VAT deduction its positions go to the account without Vorsteuer. */
  isKleinunternehmer: boolean;
};

// ----- Helpers -----

const MAX_BOOKING_TEXT_LENGTH = 60;
const MAX_BATCH_LABEL_LENGTH = 30;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function fmtDdmm(d: Date): string {
  return `${pad2(d.getDate())}${pad2(d.getMonth() + 1)}`;
}

function fmtYyyymmdd(d: Date): string {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}`;
}

function fmtHeaderTimestamp(d: Date): string {
  // YYYYMMDDhhmmssfff
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return `${fmtYyyymmdd(d)}${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}${ms}`;
}

function centsToDatev(cents: number): string {
  // DATEV erwartet positive Beträge mit Komma als Dezimaltrenner.
  const abs = Math.abs(cents);
  const euros = Math.floor(abs / 100);
  const rest = abs % 100;
  return `${euros},${pad2(rest)}`;
}

function quote(s: string): string {
  // CSV-Quoting: doppelte Anführungszeichen escapen, dann in Anführungszeichen.
  return `"${s.replace(/"/g, '""')}"`;
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : s.slice(0, max);
}

/** Line VAT, rounded per line like the invoice totals. */
function lineVat(item: { lineTotal: number; vatRate: number }): number {
  return lineVatCent(item.lineTotal, item.vatRate);
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

// ----- Booking-row construction -----

type SollHaben = "S" | "H";

type Booking = {
  /** Signed gross; a negative amount (e.g. a discount line on its own VAT rate) reverses the direction. */
  amountCents: number;
  debit: number;
  credit: number;
  /** Direction of a positive amount: "S" = standard, "H" for credit notes / cancelled expenses. */
  sollHaben: SollHaben;
  belegdatum: Date;
  belegfeld1: string;
  buchungstext: string;
  euVatId: string | null;
};

type RateGroup = { rate: number; gross: number };

function reverseChargeRevenueAccount(
  invoice: Pick<Invoice, "reverseChargeType" | "supplyKind">,
  accounts: DatevAccountMap,
): number {
  const isGoods = invoice.supplyKind === "goods";
  if (invoice.reverseChargeType === "third_country") {
    return isGoods ? accounts.revenueThirdCountryGoods : accounts.revenueThirdCountryServices;
  }
  return isGoods ? accounts.revenueIntraEuGoods : accounts.revenueIntraEuServices;
}

function revenueAccountFor(vatRate: number, invoice: Invoice, accounts: DatevAccountMap): number {
  if (invoice.isReverseCharge) return reverseChargeRevenueAccount(invoice, accounts);
  if (invoice.isKleinunternehmer) return accounts.revenueExempt;
  if (vatRate === 19) return accounts.revenue19;
  if (vatRate === 7) return accounts.revenue7;
  return accounts.revenueExempt;
}

/** Gross amount (incl. VAT) per effective VAT rate, ascending by rate. KU/RC invoices book everything at rate 0. */
function grossByEffectiveRate(items: InvoiceItem[], vatExempt: boolean): RateGroup[] {
  const grossByRate = new Map<number, number>();
  for (const item of items) {
    const rate = vatExempt ? 0 : item.vatRate;
    const vat = vatExempt ? 0 : lineVat(item);
    grossByRate.set(rate, (grossByRate.get(rate) ?? 0) + item.lineTotal + vat);
  }
  return [...grossByRate]
    .map(([rate, gross]) => ({ rate, gross }))
    .sort((a, b) => a.rate - b.rate);
}

/**
 * Scales each group's gross to its share of the invoice's authoritative EUR
 * total. The rounding residual goes to the group with the largest absolute
 * gross (first one on ties) so the bookings sum exactly to `eurTotal`.
 */
function apportionEurTotal(groups: RateGroup[], eurTotal: number): RateGroup[] {
  const originalTotal = sum(groups.map((g) => g.gross));
  if (originalTotal === 0) return groups;

  const shares = groups.map((g) => ({
    rate: g.rate,
    gross: Math.round((g.gross / originalTotal) * eurTotal),
  }));
  const residual = eurTotal - sum(shares.map((g) => g.gross));

  let largest = 0;
  groups.forEach((g, i) => {
    if (Math.abs(g.gross) > Math.abs(groups[largest].gross)) largest = i;
  });
  shares[largest].gross += residual;
  return shares;
}

/**
 * One booking row per effective VAT rate, with gross amounts (including VAT)
 * so the importer doesn't need to re-calculate. Non-EUR invoices are booked
 * in EUR via `invoice.eurTotalCent`.
 */
function bookingsForInvoice(input: DatevInvoiceInput, accounts: DatevAccountMap): Booking[] {
  const { invoice, items, customerName, customerVatId } = input;
  const isKu = invoice.isKleinunternehmer;
  const isRc = invoice.isReverseCharge;
  const isCreditNote = invoice.isCreditNote;

  let groups = grossByEffectiveRate(items, isKu || isRc);
  const isForeignCurrency =
    !!invoice.currency && invoice.currency !== "EUR" && invoice.eurTotalCent != null;
  if (isForeignCurrency) {
    // Credit-note items are stored positive while eurTotalCent is negative; the direction comes from sollHaben.
    groups = apportionEurTotal(groups, Math.abs(invoice.eurTotalCent!));
  }

  const belegdatum = new Date(invoice.issueDate * 1000);
  return groups.map(({ rate, gross }) => ({
    amountCents: gross,
    debit: accounts.debitor,
    credit: revenueAccountFor(rate, invoice, accounts),
    sollHaben: isCreditNote ? "H" : "S",
    belegdatum,
    belegfeld1: invoice.number,
    buchungstext: truncate(
      `${isCreditNote ? "Storno" : "Rechnung"} ${customerName}`,
      MAX_BOOKING_TEXT_LENGTH,
    ),
    euVatId: isRc ? customerVatId : null,
  }));
}

/**
 * The account of a reverse-charge position: by the kind of purchase and the rate the recipient owes, and without
 * Vorsteuer when its date falls in the time as Kleinunternehmer, who owes the tax but cannot deduct it.
 */
function reverseChargeExpenseAccount(
  input: DatevExpenseInput,
  rate: ReverseChargeRate,
  accounts: DatevAccountMap,
): number {
  const { reverseChargeType, supplyKind } = input.expense;
  const noInputVat = input.isKleinunternehmer;
  if (reverseChargeType === "third_country") {
    return (noInputVat ? accounts.expenseReverseChargeThirdCountryNoInputVat : accounts.expenseReverseChargeThirdCountry)[rate];
  }
  if (supplyKind === "goods") return (noInputVat ? accounts.expenseEuAcquisitionNoInputVat : accounts.expenseEuAcquisition)[rate];
  return (noInputVat ? accounts.expenseReverseChargeEuNoInputVat : accounts.expenseReverseChargeEu)[rate];
}

function expenseAccountFor(item: DatevExpenseItem, input: DatevExpenseInput, accounts: DatevAccountMap): number {
  if (input.expense.isReverseCharge) return reverseChargeExpenseAccount(input, item.reverseChargeRate, accounts);
  if (input.isKleinunternehmer) return accounts.expenseExempt;
  if (item.vatRate === 19) return accounts.expense19;
  if (item.vatRate === 7) return accounts.expense7;
  return accounts.expenseExempt;
}

type ExpenseGroup = { key: string; account: number; gross: number };

/**
 * The account a position books on without an explicit one: a position that loses its input VAT
 * (§ 15 Abs. 1a UStG) must not land on an account with automatic Vorsteuer.
 */
function defaultExpenseAccount(item: DatevExpenseItem, input: DatevExpenseInput, accounts: DatevAccountMap): number {
  if (item.euerKz && !allowsInputVat(item.euerKz) && !input.expense.isReverseCharge) return accounts.expenseExempt;
  return expenseAccountFor(item, input, accounts);
}

/**
 * Gross amount per (account, effective rate). An explicit
 * `expense_items.datev_account` overrides the default account of the position.
 * Bewirtung splits: the non-deductible 30 % go to their own account.
 */
function grossByAccountAndRate(input: DatevExpenseInput, accounts: DatevAccountMap): ExpenseGroup[] {
  const isReverseCharge = input.expense.isReverseCharge;
  const groups = new Map<string, ExpenseGroup>();
  const addTo = (account: number, rate: number, gross: number) => {
    const key = `${account}|${rate}`;
    const group = groups.get(key) ?? { key, account, gross: 0 };
    group.gross += gross;
    groups.set(key, group);
  };
  for (const item of input.items) {
    const account = Number.parseInt(item.datevAccount ?? "", 10) || defaultExpenseAccount(item, input, accounts);
    const rate = isReverseCharge ? 0 : item.vatRate;
    const gross = item.lineTotal + (isReverseCharge ? 0 : lineVat(item));
    const [deductible, nondeductible] = item.euerKz ? splitByKz(item.euerKz, gross) : [{ cents: gross }];
    addTo(account, rate, deductible.cents);
    if (nondeductible) addTo(accounts.entertainmentNondeductible, rate, nondeductible.cents);
  }
  return [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/**
 * Eingangsrechnung → Buchungen. Soll = Aufwandskonto (passend zum USt-Satz),
 * Haben = Sammel-Kreditor. Stornierte Eingangsrechnungen drehen Soll/Haben.
 */
function bookingsForExpense(input: DatevExpenseInput, accounts: DatevAccountMap): Booking[] {
  const { expense, vendorName, vendorVatId } = input;
  const isRc = expense.isReverseCharge;
  const isCancelled = expense.status === "cancelled";

  const belegdatum = new Date(expense.issueDate * 1000);
  const label = isCancelled ? "Storno" : "Eingangsrechnung";
  const vendorReference = expense.number ? ` (${expense.number})` : "";
  return grossByAccountAndRate(input, accounts).map(({ account, gross }) => ({
    amountCents: gross,
    debit: account,
    credit: accounts.kreditor,
    sollHaben: isCancelled ? "H" : "S",
    belegdatum,
    belegfeld1: expense.internalNumber,
    buchungstext: truncate(`${label} ${vendorName}${vendorReference}`, MAX_BOOKING_TEXT_LENGTH),
    euVatId: isRc ? vendorVatId : null,
  }));
}

/** A Skonto on an expense, split over the VAT rates of the expense. */
export type DatevExpenseDiscountInput = {
  discountedAt: number;
  expenseInternalNumber: string;
  vendorName: string;
  shares: DiscountShare[];
};

function discountAccountFor(vatRate: number, accounts: DatevAccountMap): number {
  if (vatRate === 19) return accounts.discountReceived19;
  if (vatRate === 7) return accounts.discountReceived7;
  return accounts.discountReceivedNoInputVat;
}

/**
 * Skonto → one booking per VAT rate on the day of the discount: Soll = Sammel-Kreditor, Haben =
 * Erhaltene Skonti, gross. The account's automatic Vorsteuer takes back the deducted tax; it closes
 * the rest the expense booked on the Kreditor.
 */
function bookingsForExpenseDiscount(input: DatevExpenseDiscountInput, accounts: DatevAccountMap): Booking[] {
  return input.shares.map((share) => ({
    amountCents: share.grossCent,
    debit: accounts.kreditor,
    credit: discountAccountFor(share.vatRate, accounts),
    sollHaben: "S",
    belegdatum: new Date(input.discountedAt * 1000),
    belegfeld1: input.expenseInternalNumber,
    buchungstext: truncate(`Skonto ${input.vendorName}`, MAX_BOOKING_TEXT_LENGTH),
    euVatId: null,
  }));
}

export type DatevTransactionInput = {
  transaction: Transaction;
  /** The category's account for the chosen SKR, as resolved for expense items; null for the default account. */
  categoryAccount: string | null;
  /** The Kennzahl of the expense's category; Bewirtung splits, gifts above the limit lose the input VAT. */
  categoryKz?: string | null;
  /** Status on the payment day: income carries no VAT, an expense goes to the account without input VAT. */
  isKleinunternehmer: boolean;
};

function taxAccountFor(taxType: TaxType, accounts: DatevAccountMap): number {
  if (taxType === "vat") return accounts.vatPrepayment;
  if (taxType === "income_tax") return accounts.privateTaxes;
  return accounts.tradeTax;
}

/** The account the Vorgang books against the bank or cash account, and whether money comes in. */
function counterAccountFor(input: DatevTransactionInput, accounts: DatevAccountMap): number {
  const { transaction: t, isKleinunternehmer } = input;
  switch (t.kind) {
    case "income":
      if (isKleinunternehmer) return accounts.revenueExempt;
      if (t.vatRate === 19) return accounts.revenue19;
      if (t.vatRate === 7) return accounts.revenue7;
      return accounts.revenueExempt;
    case "expense": {
      const explicit = Number.parseInt(input.categoryAccount ?? "", 10);
      if (explicit) return explicit;
      if (isKleinunternehmer || (input.categoryKz && !allowsInputVat(input.categoryKz))) return accounts.expenseExempt;
      if (t.vatRate === 19) return accounts.expense19;
      if (t.vatRate === 7) return accounts.expense7;
      return accounts.expenseExempt;
    }
    case "private_withdrawal":
      return accounts.privateWithdrawal;
    case "private_deposit":
      return accounts.privateDeposit;
    case "tax_payment":
    case "tax_refund":
      return taxAccountFor(t.taxType ?? "vat", accounts);
  }
}

/**
 * Vorgang → one booking on the bank or cash account, two for Bewirtung (the non-deductible
 * 30 % on their own account). Money going out: Soll = counter account, Haben = Bank/Kasse;
 * money coming in the other way round. Amounts are gross, like the invoices.
 */
function bookingsForTransaction(input: DatevTransactionInput, accounts: DatevAccountMap): Booking[] {
  const t = input.transaction;
  const money = t.paymentMethod === "cash" ? accounts.cash : accounts.bank;
  const counter = counterAccountFor(input, accounts);
  const incoming = isIncoming(t.kind);
  const booking = (amountCents: number, account: number): Booking => ({
    amountCents,
    debit: incoming ? money : account,
    credit: incoming ? account : money,
    sollHaben: "S",
    belegdatum: new Date(t.paidAt * 1000),
    belegfeld1: transactionReference(t.id),
    buchungstext: truncate(`${TRANSACTION_KIND_LABELS[t.kind]} ${t.description}`, MAX_BOOKING_TEXT_LENGTH),
    euVatId: null,
  });
  if (t.kind !== "expense" || !input.categoryKz) return [booking(t.amountCent, counter)];
  const [deductible, nondeductible] = splitByKz(input.categoryKz, t.amountCent);
  return [
    booking(deductible.cents, counter),
    ...(nondeductible ? [booking(nondeductible.cents, accounts.entertainmentNondeductible)] : []),
  ];
}

/** A Pauschale or company car entry within the year's Höchstbeträge, with its description. */
export type DatevFlatRateInput = CountedFlatRate & Pick<FlatRate, "description">;

type ExpenseFlatRateType = Exclude<FlatRateType, "company_car_private_use" | "company_car_commute" | "asset_private_use">;

function flatRateExpenseAccount(type: ExpenseFlatRateType, accounts: DatevAccountMap): number {
  switch (type) {
    case "home_office_day":
      return accounts.homeOfficeDay;
    case "study_annual":
      return accounts.study;
    case "meals_partial":
    case "meals_full":
      return accounts.meals;
    case "private_car_trips":
      return accounts.privateCarTrips;
    case "commute":
      return accounts.commuteAllowance;
  }
}

/**
 * Pauschale → expense account an Privateinlagen. Private use of the company car →
 * Privatentnahmen an the revenue accounts (80 % with VAT, 20 % without, all without VAT for a
 * Kleinunternehmer). Private use of another asset likewise on its own accounts, with the saved VAT
 * base; a base above the value takes the difference back on the account without VAT. Trips with the company car → the 0,03 % reduction minus the
 * Entfernungspauschale on the non-deductible account, against the credit account of the trips.
 */
function bookingsForFlatRate(entry: DatevFlatRateInput, accounts: DatevAccountMap): Booking[] {
  const booking = (amountCents: number, debit: number, credit: number): Booking => ({
    amountCents,
    debit,
    credit,
    sollHaben: "S",
    belegdatum: new Date(entry.entryDate * 1000),
    belegfeld1: flatRateReference(entry.id),
    buchungstext: truncate(
      [FLAT_RATE_TYPE_LABELS[entry.type], entry.description].filter(Boolean).join(" "),
      MAX_BOOKING_TEXT_LENGTH,
    ),
    euVatId: null,
  });
  if (entry.type === "company_car_private_use" || entry.type === "asset_private_use") {
    const [taxedAccount, untaxedAccount] =
      entry.type === "company_car_private_use"
        ? [accounts.privateCarUse19, accounts.privateCarUseNoVat]
        : [accounts.assetPrivateUse19, accounts.assetPrivateUseNoVat];
    const base = privateUseVatBaseCent(entry);
    const bookings = entry.amountCent === base ? [] : [booking(entry.amountCent - base, accounts.privateWithdrawal, untaxedAccount)];
    if (base > 0) bookings.unshift(booking(base + privateUseVatCent(entry), accounts.privateWithdrawal, taxedAccount));
    return bookings;
  }
  if (entry.type === "company_car_commute") {
    const nondeductible = entry.amountCent - (entry.allowanceCent ?? 0);
    return nondeductible === 0 ? [] : [booking(nondeductible, accounts.commuteNondeductible, accounts.commuteCredit)];
  }
  if (entry.countedCent === 0) return [];
  return [booking(entry.countedCent, flatRateExpenseAccount(entry.type, accounts), accounts.privateDeposit)];
}

/** Contributions, AfA and disposals of an asset within the export range. */
function bookingsForAssetInRange(asset: ReportAsset, opts: DatevExportOpts): Booking[] {
  const from = Math.floor(opts.dateFrom.getTime() / 1000);
  const to = Math.floor(opts.dateTo.getTime() / 1000);
  const { accounts } = opts;
  return bookingsForAsset(asset, from, to, {
    assets: accounts.assets,
    bank: accounts.bank,
    privateWithdrawal: accounts.privateWithdrawal,
    privateDeposit: accounts.privateDeposit,
  }).map((b) => ({
    amountCents: b.amountCents,
    debit: b.debit,
    credit: b.credit,
    sollHaben: "S",
    belegdatum: new Date(b.date * 1000),
    belegfeld1: assetReference(asset.id),
    buchungstext: truncate(b.text, MAX_BOOKING_TEXT_LENGTH),
    euVatId: null,
  }));
}

// ----- CSV assembly -----

/** DATEV-Spalten in der Reihenfolge laut Spec 7.00 (Auszug, nur Pflicht + EU). */
const COLUMN_HEADERS = [
  "Umsatz (ohne Soll-/Haben-Kz)",
  "Soll-/Haben-Kennzeichen",
  "WKZ Umsatz",
  "Kurs",
  "Basis-Umsatz",
  "WKZ Basis-Umsatz",
  "Konto",
  "Gegenkonto (ohne BU-Schlüssel)",
  "BU-Schlüssel",
  "Belegdatum",
  "Belegfeld 1",
  "Belegfeld 2",
  "Skonto",
  "Buchungstext",
  "Postensperre",
  "Diverse Adressnummer",
  "Geschäftspartnerbank",
  "Sachverhalt",
  "Zinssperre",
  "Beleglink",
  "Beleginfo - Art 1",
  "Beleginfo - Inhalt 1",
  "Beleginfo - Art 2",
  "Beleginfo - Inhalt 2",
  "Beleginfo - Art 3",
  "Beleginfo - Inhalt 3",
  "Beleginfo - Art 4",
  "Beleginfo - Inhalt 4",
  "Beleginfo - Art 5",
  "Beleginfo - Inhalt 5",
  "Beleginfo - Art 6",
  "Beleginfo - Inhalt 6",
  "Beleginfo - Art 7",
  "Beleginfo - Inhalt 7",
  "Beleginfo - Art 8",
  "Beleginfo - Inhalt 8",
  "KOST1 - Kostenstelle",
  "KOST2 - Kostenstelle",
  "Kost-Menge",
  "EU-Land u. UStID (Bestimmung)",
  "EU-Steuersatz (Bestimmung)",
  "Abw. Versteuerungsart",
  "Sachverhalt L+L",
  "Funktionsergänzung L+L",
  "BU 49 Hauptfunktiontyp",
  "BU 49 Hauptfunktionsnummer",
  "BU 49 Funktionsergänzung",
  "Zusatzinformation - Art 1",
  "Zusatzinformation - Inhalt 1",
];

function columnIndex(header: string): number {
  return COLUMN_HEADERS.indexOf(header);
}

const COLUMN = {
  amount: columnIndex("Umsatz (ohne Soll-/Haben-Kz)"),
  sollHaben: columnIndex("Soll-/Haben-Kennzeichen"),
  currency: columnIndex("WKZ Umsatz"),
  account: columnIndex("Konto"),
  contraAccount: columnIndex("Gegenkonto (ohne BU-Schlüssel)"),
  belegdatum: columnIndex("Belegdatum"),
  belegfeld1: columnIndex("Belegfeld 1"),
  buchungstext: columnIndex("Buchungstext"),
  euVatId: columnIndex("EU-Land u. UStID (Bestimmung)"),
};

const HEADER_FORMAT_VERSION = 700;
const HEADER_DATA_CATEGORY_BOOKING_BATCH = 21;
const HEADER_BOOKING_BATCH_VERSION = 9;
const BOOKING_TYPE_FINANCIAL_ACCOUNTING = 1;
const NOT_COMMITTED = 0;

function buildHeaderLine(opts: DatevExportOpts, now: Date): string {
  // DATEV-Header für Format 700, Buchungsstapel (21).
  // Spec: https://developer.datev.de/datev/platform/en/dtvf/formate/header
  const fields: Array<string | number> = [
    quote("EXTF"),
    HEADER_FORMAT_VERSION,
    HEADER_DATA_CATEGORY_BOOKING_BATCH,
    quote("Buchungsstapel"),
    HEADER_BOOKING_BATCH_VERSION,
    fmtHeaderTimestamp(now),
    "", // imported on (leer = Stapel ist neu)
    quote("Zettel"),
    quote(""), // Importeur-Kennzeichen
    quote(""),
    opts.beraternr,
    opts.mandantennr,
    fmtYyyymmdd(opts.wjBeginn),
    opts.sachkontenlaenge,
    fmtYyyymmdd(opts.dateFrom),
    fmtYyyymmdd(opts.dateTo),
    quote(truncate(opts.bezeichnung, MAX_BATCH_LABEL_LENGTH)),
    quote(""), // Diktatkürzel
    BOOKING_TYPE_FINANCIAL_ACCOUNTING,
    0, // Rechnungslegungszweck
    NOT_COMMITTED, // Festschreibung
    quote("EUR"),
    "", "", "", "",
    "", "",
  ];
  return fields.join(";");
}

/** DATEV amounts carry no sign, so a negative booking is expressed by flipping Soll/Haben. */
function effectiveSollHaben(b: Booking): SollHaben {
  if (b.amountCents >= 0) return b.sollHaben;
  return b.sollHaben === "S" ? "H" : "S";
}

function rowFor(b: Booking): string {
  const fields: string[] = new Array(COLUMN_HEADERS.length).fill("");
  fields[COLUMN.amount] = centsToDatev(b.amountCents);
  fields[COLUMN.sollHaben] = quote(effectiveSollHaben(b));
  fields[COLUMN.currency] = quote("EUR");
  fields[COLUMN.account] = String(b.debit);
  fields[COLUMN.contraAccount] = String(b.credit);
  fields[COLUMN.belegdatum] = fmtDdmm(b.belegdatum);
  fields[COLUMN.belegfeld1] = quote(b.belegfeld1);
  fields[COLUMN.buchungstext] = quote(b.buchungstext);
  if (b.euVatId) fields[COLUMN.euVatId] = quote(b.euVatId);
  return fields.join(";");
}

export type DatevBatchInput = {
  invoices?: DatevInvoiceInput[];
  expenses?: DatevExpenseInput[];
  /** Skonti on expenses, by the day of the discount. */
  expenseDiscounts?: DatevExpenseDiscountInput[];
  transactions?: DatevTransactionInput[];
  flatRates?: DatevFlatRateInput[];
  /** The Anlageverzeichnis; each asset adds what falls into the export range. */
  assets?: ReportAsset[];
};

/**
 * Belegdatum is exported as DDMM without a year; DATEV resolves it against the
 * Wirtschaftsjahr, so one batch must stay inside a single Wirtschaftsjahr.
 */
export function datevRangeError(
  opts: Pick<DatevExportOpts, "wjBeginn" | "dateFrom" | "dateTo">,
): string | null {
  const wjEnd = new Date(opts.wjBeginn);
  wjEnd.setFullYear(wjEnd.getFullYear() + 1);
  if (opts.dateFrom >= opts.wjBeginn && opts.dateTo < wjEnd) return null;
  return "Der Zeitraum umfasst mehr als ein Wirtschaftsjahr. Das DATEV-Belegdatum enthält kein Jahr — bitte jedes Jahr einzeln exportieren.";
}

export function buildDatevCsv(
  inputs: DatevInvoiceInput[] | DatevBatchInput,
  opts: DatevExportOpts,
  now: Date = new Date(),
): string {
  const rangeError = datevRangeError(opts);
  if (rangeError) throw new Error(rangeError);
  const batch: DatevBatchInput = Array.isArray(inputs) ? { invoices: inputs } : inputs;
  const headerLine = buildHeaderLine(opts, now);
  const columnLine = COLUMN_HEADERS.map(quote).join(";");
  const bookings = [
    ...(batch.invoices ?? []).flatMap((input) => bookingsForInvoice(input, opts.accounts)),
    ...(batch.expenses ?? []).flatMap((input) => bookingsForExpense(input, opts.accounts)),
    ...(batch.expenseDiscounts ?? []).flatMap((input) => bookingsForExpenseDiscount(input, opts.accounts)),
    ...(batch.transactions ?? []).flatMap((input) => bookingsForTransaction(input, opts.accounts)),
    ...(batch.flatRates ?? []).flatMap((entry) => bookingsForFlatRate(entry, opts.accounts)),
    ...(batch.assets ?? []).flatMap((asset) => bookingsForAssetInRange(asset, opts)),
  ];
  const lines = [headerLine, columnLine, ...bookings.map(rowFor)];
  // DATEV erwartet CRLF.
  return UTF8_BOM + lines.join(CSV_LINE_BREAK) + CSV_LINE_BREAK;
}

export function defaultDatevFilename(now: Date = new Date()): string {
  // EXTF_Buchungsstapel_YYYYMMDD_hhmm.csv — gängiges Pattern für DATEV-Importe.
  return `EXTF_Buchungsstapel_${fmtYyyymmdd(now)}_${pad2(now.getHours())}${pad2(now.getMinutes())}.csv`;
}
