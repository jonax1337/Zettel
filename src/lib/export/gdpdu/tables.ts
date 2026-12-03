/**
 * The tables of the Datenüberlassung for one tax year: what each holds, which rows belong to the
 * year (the selection is also written into the description in `index.xml`) and how they refer to
 * each other. The rows come from `load.ts`; here they only become columns.
 */
import type { ReportAsset } from "$lib/assets/aveur";
import type { AssetYear } from "$lib/assets/depreciation";
import { ASSET_GROUP_LABELS, ASSET_METHOD_LABELS, DISPOSAL_KIND_LABELS } from "$lib/assets/rules";
import type { AuditAction } from "$lib/db/audit";
import type {
  CustomerSnapshot,
  ExpenseStatus,
  InvoicePaymentSource,
  InvoiceStatus,
  PaymentMethod,
  TaxType,
  TransactionKind,
  VendorSnapshot,
} from "$lib/db/schema";
import { parseSnapshot } from "$lib/db/snapshot-json";
import { PAYMENT_METHOD_LABELS, TAX_TYPE_LABELS, TRANSACTION_KIND_LABELS } from "$lib/transactions/rules";
import { parseExchangeRateScaled } from "$lib/utils/currency";
import { lineVatCent } from "$lib/utils/totals";
import type { AuditLogRow } from "./audit-log";
import {
  DATE,
  INTEGER,
  MONEY,
  TEXT,
  decimal,
  renderTable,
  type Cell,
  type Column,
  type ColumnType,
  type ForeignKey,
  type RenderedTable,
  type TableSpec,
} from "./standard";

export type AuditCustomer = {
  id: number;
  customer_number: string;
  name: string;
  contact_person: string | null;
  street: string;
  postal_code: string;
  city: string;
  country: string;
  vat_id: string | null;
  leitweg_id: string | null;
};

export type AuditVendor = {
  id: number;
  vendor_number: string;
  name: string;
  contact_person: string | null;
  street: string;
  postal_code: string;
  city: string;
  country: string;
  vat_id: string | null;
  bank_iban: string | null;
};

export type AuditInvoice = {
  id: number;
  number: string;
  customer_id: number;
  customer_snapshot: string;
  issue_date: number;
  delivery_date: number | null;
  due_date: number;
  status: InvoiceStatus;
  subtotal: number;
  vat_amount: number;
  total: number;
  is_kleinunternehmer: number;
  reverse_charge_type: string;
  supply_kind: string;
  is_credit_note: number;
  corrects_invoice_id: number | null;
  corrects_number: string | null;
  sent_at: number | null;
  currency: string;
  exchange_rate: string | null;
  eur_total_cent: number | null;
  service_period_start: number | null;
  service_period_end: number | null;
  skonto_percent: number | null;
  skonto_days: number | null;
};

export type AuditInvoiceItem = {
  invoice_id: number;
  position: number;
  description: string;
  long_description: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  line_period_start: number | null;
  line_period_end: number | null;
};

export type AuditInvoicePayment = {
  id: number;
  invoice_id: number;
  invoice_number: string;
  currency: string;
  paid_at: number;
  amount_cent: number;
  eur_amount_cent: number | null;
  source: InvoicePaymentSource;
  bank_transaction_id: string | null;
};

export type AuditExpense = {
  id: number;
  vendor_id: number;
  vendor_snapshot: string;
  number: string | null;
  internal_number: string;
  status: ExpenseStatus;
  issue_date: number;
  due_date: number | null;
  subtotal: number;
  vat_amount: number;
  total: number;
  currency: string;
  reverse_charge_type: string;
  supply_kind: string;
};

export type AuditExpenseItem = {
  expense_id: number;
  position: number;
  description: string;
  category: string | null;
  euer_kz: string | null;
  datev_account: string | null;
  quantity: number;
  unit: string;
  unit_price: number;
  vat_rate: number;
  line_total: number;
  /** Only set on a reverse-charge expense; the column holds a default on every other item. */
  reverse_charge_rate: number | null;
};

export type AuditExpensePayment = {
  id: number;
  expense_id: number;
  internal_number: string;
  paid_at: number;
  amount_cent: number;
  payment_method: PaymentMethod;
  bank_transaction_id: string | null;
};

export type AuditExpenseDiscount = {
  id: number;
  expense_id: number;
  internal_number: string;
  discounted_at: number;
  amount_cent: number;
};

export type AuditTransaction = {
  id: number;
  kind: TransactionKind;
  paid_at: number;
  amount_cent: number;
  vat_rate: number;
  vat_cent: number;
  category_name: string | null;
  tax_type: TaxType | null;
  period_year: number | null;
  period_quarter: number | null;
  books_in_prior_year: number;
  payment_method: PaymentMethod;
  counterparty: string | null;
  description: string;
  bank_transaction_id: string | null;
};

export type AuditAsset = { asset: ReportAsset; year: AssetYear };

export type AuditBankBooking = {
  id: number;
  booking_key: string;
  account_id: number | null;
  account_iban: string | null;
  account_name: string | null;
  booked_on: number;
  amount_cent: number;
  currency: string;
  party_name: string;
  party_iban: string | null;
  purpose: string;
  bank_reference: string;
  source: string;
};

export type AuditData = {
  year: number;
  customers: AuditCustomer[];
  vendors: AuditVendor[];
  invoices: AuditInvoice[];
  invoiceItems: AuditInvoiceItem[];
  invoicePayments: AuditInvoicePayment[];
  expenses: AuditExpense[];
  expenseItems: AuditExpenseItem[];
  expensePayments: AuditExpensePayment[];
  expenseDiscounts: AuditExpenseDiscount[];
  transactions: AuditTransaction[];
  assets: AuditAsset[];
  bankBookings: AuditBankBooking[];
  auditLog: AuditLogRow[];
};

// --- column helpers ---

type Getter<Row> = (row: Row) => Cell;

const key = <Row>(name: string, type: ColumnType, value: Getter<Row>, description?: string): Column<Row> => ({
  name,
  type,
  key: true,
  description,
  value,
});

const col = <Row>(name: string, type: ColumnType, value: Getter<Row>, description?: string): Column<Row> => ({
  name,
  type,
  description,
  value,
});

const yesNo = (flag: boolean | number): string => (flag === true || flag === 1 ? "ja" : "nein");

/** Quantities have at most four decimals; a percentage two. */
const scaled = (value: number, factor: number): number => Math.round(value * factor);
const QUANTITY = decimal(4);
const PERCENT = decimal(2);
const EXCHANGE_RATE = decimal(8);

function localTime(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
}

const INVOICE_STATUS_TEXT: Record<InvoiceStatus, string> = {
  draft: "Entwurf",
  sent: "Versendet",
  partial: "Teilbezahlt",
  paid: "Bezahlt",
  cancelled: "Storniert",
};

const EXPENSE_STATUS_TEXT: Record<ExpenseStatus, string> = {
  draft: "Entwurf",
  open: "Offen",
  partial: "Teilbezahlt",
  paid: "Bezahlt",
  cancelled: "Storniert",
};

const REVERSE_CHARGE_TEXT: Record<string, string> = {
  none: "keine",
  intra_eu: "innergemeinschaftlich",
  third_country: "Drittland",
};

const SUPPLY_KIND_TEXT: Record<string, string> = { goods: "Lieferung", services: "Sonstige Leistung" };

const PAYMENT_SOURCE_TEXT: Record<InvoicePaymentSource, string> = {
  manual: "manuell erfasst",
  camt053: "CAMT.053",
  mt940: "MT940",
  auto: "automatisch",
};

const BANK_SOURCE_TEXT: Record<string, string> = { camt053: "CAMT.053", mt940: "MT940" };

const AUDIT_ACTION_TEXT: Record<AuditAction, string> = {
  insert: "angelegt",
  update: "geändert",
  delete: "gelöscht",
  restore: "wiederhergestellt",
};

/** The enum value as written, when the label table does not know it (data from a newer version). */
const labelOf = (labels: Record<string, string>, value: string): string => labels[value] ?? value;

// --- tables ---

const CUSTOMER_TABLE = "Kunden";
const VENDOR_TABLE = "Lieferanten";
const INVOICE_TABLE = "Rechnungen";
const EXPENSE_TABLE = "Ausgaben";

const foreignKey = (column: string, references: string): ForeignKey => ({ columns: [column], references });

function customerTable(): TableSpec<AuditCustomer> {
  return {
    file: "Kunden.csv",
    name: CUSTOMER_TABLE,
    description:
      "Stammdaten der Kunden, auf die sich die Rechnungen dieser Lieferung beziehen, im heutigen Stand. Die Rechnung trägt den Stand bei Ausstellung.",
    columns: [
      key("Kunden-ID", INTEGER, (r) => r.id),
      col("Kundennummer", TEXT, (r) => r.customer_number),
      col("Name", TEXT, (r) => r.name),
      col("Ansprechpartner", TEXT, (r) => r.contact_person),
      col("Straße", TEXT, (r) => r.street),
      col("PLZ", TEXT, (r) => r.postal_code),
      col("Ort", TEXT, (r) => r.city),
      col("Land", TEXT, (r) => r.country),
      col("USt-IdNr.", TEXT, (r) => r.vat_id),
      col("Leitweg-ID", TEXT, (r) => r.leitweg_id),
    ],
  };
}

function vendorTable(): TableSpec<AuditVendor> {
  return {
    file: "Lieferanten.csv",
    name: VENDOR_TABLE,
    description:
      "Stammdaten der Lieferanten, auf die sich die Ausgaben dieser Lieferung beziehen, im heutigen Stand. Die Ausgabe trägt den Stand bei Erfassung.",
    columns: [
      key("Lieferanten-ID", INTEGER, (r) => r.id),
      col("Lieferantennummer", TEXT, (r) => r.vendor_number),
      col("Name", TEXT, (r) => r.name),
      col("Ansprechpartner", TEXT, (r) => r.contact_person),
      col("Straße", TEXT, (r) => r.street),
      col("PLZ", TEXT, (r) => r.postal_code),
      col("Ort", TEXT, (r) => r.city),
      col("Land", TEXT, (r) => r.country),
      col("USt-IdNr.", TEXT, (r) => r.vat_id),
      col("IBAN", TEXT, (r) => r.bank_iban),
    ],
  };
}

function invoiceTable(year: number): TableSpec<AuditInvoice> {
  const snapshot = (r: AuditInvoice) => parseSnapshot<CustomerSnapshot>(r.customer_snapshot, `Kundensnapshot ${r.number}`);
  return {
    file: "Rechnungen.csv",
    name: INVOICE_TABLE,
    description: `Rechnungen und Stornorechnungen mit Nummer, die ${year} ausgestellt wurden oder auf die ${year} eine Zahlung einging, auch wieder geöffnete, keine Entwürfe ohne Nummer. Status: Stand beim Export. Beträge in Rechnungswährung, EUR-Betrag mit eingefrorenem Kurs.`,
    columns: [
      key("Rechnungs-ID", INTEGER, (r) => r.id),
      col("Kunden-ID", INTEGER, (r) => r.customer_id),
      col("Rechnungsnummer", TEXT, (r) => r.number),
      col("Art", TEXT, (r) => (r.is_credit_note === 1 ? "Stornorechnung" : "Rechnung")),
      col("Status", TEXT, (r) => INVOICE_STATUS_TEXT[r.status]),
      col("Rechnungsdatum", DATE, (r) => r.issue_date),
      col("Leistungsdatum", DATE, (r) => r.delivery_date),
      col("Leistungszeitraum von", DATE, (r) => r.service_period_start),
      col("Leistungszeitraum bis", DATE, (r) => r.service_period_end),
      col("Fälligkeitsdatum", DATE, (r) => r.due_date),
      col("Versendet am", DATE, (r) => r.sent_at),
      col("Korrigierte Rechnungs-ID", INTEGER, (r) => r.corrects_invoice_id, "Bei einer Stornorechnung die Rechnung, die sie korrigiert; sie kann aus einem anderen Jahr stammen und dann in dieser Lieferung fehlen."),
      col("Korrigierte Rechnungsnummer", TEXT, (r) => r.corrects_number),
      col("Kundennummer (Beleg)", TEXT, (r) => snapshot(r).customerNumber ?? ""),
      col("Kunde (Beleg)", TEXT, (r) => snapshot(r).name ?? ""),
      col("Straße (Beleg)", TEXT, (r) => snapshot(r).street ?? ""),
      col("PLZ (Beleg)", TEXT, (r) => snapshot(r).postalCode ?? ""),
      col("Ort (Beleg)", TEXT, (r) => snapshot(r).city ?? ""),
      col("Land (Beleg)", TEXT, (r) => snapshot(r).country ?? ""),
      col("USt-IdNr. (Beleg)", TEXT, (r) => snapshot(r).vatId ?? ""),
      col("Kleinunternehmer", TEXT, (r) => yesNo(r.is_kleinunternehmer), "Rechnung nach § 19 UStG ohne Umsatzsteuerausweis."),
      col("Steuerschuldumkehr", TEXT, (r) => labelOf(REVERSE_CHARGE_TEXT, r.reverse_charge_type)),
      col("Leistungsart", TEXT, (r) => labelOf(SUPPLY_KIND_TEXT, r.supply_kind)),
      col("Netto", MONEY, (r) => r.subtotal),
      col("Umsatzsteuer", MONEY, (r) => r.vat_amount),
      col("Brutto", MONEY, (r) => r.total),
      col("Währung", TEXT, (r) => r.currency),
      col("Wechselkurs", EXCHANGE_RATE, (r) => (r.exchange_rate ? parseExchangeRateScaled(r.exchange_rate) : null), "1 EUR = x Fremdwährung; leer bei EUR."),
      col("Brutto in EUR", MONEY, (r) => r.eur_total_cent ?? (r.currency === "EUR" ? r.total : null), "Bei EUR-Rechnungen der Bruttobetrag selbst, sonst der bei Ausstellung eingefrorene EUR-Wert."),
      col("Skonto Prozent", PERCENT, (r) => (r.skonto_percent === null ? null : scaled(r.skonto_percent, 100))),
      col("Skonto Tage", INTEGER, (r) => r.skonto_days),
    ],
    foreignKeys: [foreignKey("Kunden-ID", CUSTOMER_TABLE)],
  };
}

export type InvoiceRate = { invoice_id: number; currency: string; vat_rate: number; net: number; tax: number };

/** Net and tax per invoice and rate, summed from the positions with the tax rounded per position like on the document. */
export function invoiceRates(invoices: readonly AuditInvoice[], items: readonly AuditInvoiceItem[]): InvoiceRate[] {
  const taxFree = new Set(
    invoices.filter((i) => i.is_kleinunternehmer === 1 || i.reverse_charge_type !== "none").map((i) => i.id),
  );
  // A credit note keeps its positions positive and negates its totals, so the rates follow the totals.
  const currencies = new Map(invoices.map((i) => [i.id, i.currency]));
  const creditNotes = new Set(invoices.filter((i) => i.is_credit_note === 1).map((i) => i.id));
  const rates = new Map<string, InvoiceRate>();
  for (const item of items) {
    const mapKey = `${item.invoice_id}/${item.vat_rate}`;
    const rate = rates.get(mapKey) ?? { invoice_id: item.invoice_id, currency: currencies.get(item.invoice_id) ?? "", vat_rate: item.vat_rate, net: 0, tax: 0 };
    const sign = creditNotes.has(item.invoice_id) ? -1 : 1;
    rate.net += sign * item.line_total;
    rate.tax += taxFree.has(item.invoice_id) ? 0 : sign * lineVatCent(item.line_total, item.vat_rate);
    rates.set(mapKey, rate);
  }
  return [...rates.values()].sort((a, b) => a.invoice_id - b.invoice_id || a.vat_rate - b.vat_rate);
}

function invoiceRateTable(): TableSpec<InvoiceRate> {
  return {
    file: "Rechnungssteuersaetze.csv",
    name: "Rechnungssteuersätze",
    description:
      "Netto, Umsatzsteuer und Brutto je Steuersatz zu den Rechnungen, in der Rechnungswährung. Aus den Positionen gerechnet, die Steuer je Position gerundet wie auf dem Beleg; bei Kleinunternehmer und Steuerschuldumkehr 0.",
    columns: [
      key("Rechnungs-ID", INTEGER, (r) => r.invoice_id),
      key("Steuersatz", INTEGER, (r) => r.vat_rate, "Prozent"),
      col("Währung", TEXT, (r) => r.currency),
      col("Netto", MONEY, (r) => r.net),
      col("Umsatzsteuer", MONEY, (r) => r.tax),
      col("Brutto", MONEY, (r) => r.net + r.tax),
    ],
    foreignKeys: [foreignKey("Rechnungs-ID", INVOICE_TABLE)],
  };
}

function invoiceItemTable(): TableSpec<AuditInvoiceItem> {
  return {
    file: "Rechnungspositionen.csv",
    name: "Rechnungspositionen",
    description:
      "Positionen der Rechnungen dieser Lieferung, wie auf dem Beleg. Einzelpreis und Nettobetrag netto in der Rechnungswährung. Bei Stornorechnungen sind sie positiv, nur die Summen in Rechnungen sind negativ.",
    columns: [
      key("Rechnungs-ID", INTEGER, (r) => r.invoice_id),
      key("Position", INTEGER, (r) => r.position),
      col("Beschreibung", TEXT, (r) => r.description),
      col("Langbeschreibung", TEXT, (r) => r.long_description),
      col("Menge", QUANTITY, (r) => scaled(r.quantity, 10_000)),
      col("Einheit", TEXT, (r) => r.unit),
      col("Einzelpreis", MONEY, (r) => r.unit_price),
      col("Steuersatz", INTEGER, (r) => r.vat_rate, "Prozent"),
      col("Nettobetrag", MONEY, (r) => r.line_total),
      col("Leistungszeitraum von", DATE, (r) => r.line_period_start),
      col("Leistungszeitraum bis", DATE, (r) => r.line_period_end),
    ],
    foreignKeys: [foreignKey("Rechnungs-ID", INVOICE_TABLE)],
  };
}

function invoicePaymentTable(year: number): TableSpec<AuditInvoicePayment> {
  return {
    file: "Zahlungseingaenge.csv",
    name: "Zahlungseingänge",
    description: `Zahlungen auf Rechnungen mit Zahlungsdatum ${year}, auch auf Rechnungen anderer Jahre. Betrag in der Rechnungswährung und in EUR. Der Bankumsatz-Schlüssel nennt den Buchungsschlüssel in den Bankumsätzen.`,
    columns: [
      key("Zahlungs-ID", INTEGER, (r) => r.id),
      col("Rechnungs-ID", INTEGER, (r) => r.invoice_id),
      col("Rechnungsnummer", TEXT, (r) => r.invoice_number),
      col("Zahlungsdatum", DATE, (r) => r.paid_at),
      col("Betrag", MONEY, (r) => r.amount_cent),
      col("Währung", TEXT, (r) => r.currency),
      col("Betrag in EUR", MONEY, (r) => r.eur_amount_cent ?? (r.currency === "EUR" ? r.amount_cent : null), "Bei Zahlungen in EUR der Betrag selbst, sonst der erfasste EUR-Wert; leer, wenn keiner erfasst ist."),
      col("Erfasst durch", TEXT, (r) => labelOf(PAYMENT_SOURCE_TEXT, r.source)),
      col("Bankumsatz-Schlüssel", TEXT, (r) => r.bank_transaction_id),
    ],
    foreignKeys: [foreignKey("Rechnungs-ID", INVOICE_TABLE)],
  };
}

function expenseTable(year: number): TableSpec<AuditExpense> {
  const snapshot = (r: AuditExpense) => parseSnapshot<VendorSnapshot>(r.vendor_snapshot, `Lieferantensnapshot ${r.internal_number}`);
  return {
    file: "Ausgaben.csv",
    name: EXPENSE_TABLE,
    description: `Eingangsrechnungen (ohne Entwürfe), die ${year} datiert sind oder auf die ${year} gezahlt oder Skonto gebucht wurde. Stornierte sind enthalten. Status zum Zeitpunkt des Exports. Beträge in der Belegwährung. Zahlungen: Ausgabenzahlungen.`,
    columns: [
      key("Ausgaben-ID", INTEGER, (r) => r.id),
      col("Lieferanten-ID", INTEGER, (r) => r.vendor_id),
      col("Interne Nummer", TEXT, (r) => r.internal_number),
      col("Belegnummer", TEXT, (r) => r.number, "Nummer auf der Rechnung des Lieferanten."),
      col("Status", TEXT, (r) => EXPENSE_STATUS_TEXT[r.status]),
      col("Belegdatum", DATE, (r) => r.issue_date),
      col("Fälligkeitsdatum", DATE, (r) => r.due_date),
      col("Lieferantennummer (Beleg)", TEXT, (r) => snapshot(r).vendorNumber ?? ""),
      col("Lieferant (Beleg)", TEXT, (r) => snapshot(r).name ?? ""),
      col("Straße (Beleg)", TEXT, (r) => snapshot(r).street ?? ""),
      col("PLZ (Beleg)", TEXT, (r) => snapshot(r).postalCode ?? ""),
      col("Ort (Beleg)", TEXT, (r) => snapshot(r).city ?? ""),
      col("Land (Beleg)", TEXT, (r) => snapshot(r).country ?? ""),
      col("USt-IdNr. (Beleg)", TEXT, (r) => snapshot(r).vatId ?? ""),
      col("Steuerschuldumkehr", TEXT, (r) => labelOf(REVERSE_CHARGE_TEXT, r.reverse_charge_type)),
      col("Leistungsart", TEXT, (r) => labelOf(SUPPLY_KIND_TEXT, r.supply_kind)),
      col("Netto", MONEY, (r) => r.subtotal),
      col("Umsatzsteuer", MONEY, (r) => r.vat_amount),
      col("Brutto", MONEY, (r) => r.total),
      col("Währung", TEXT, (r) => r.currency),
    ],
    foreignKeys: [foreignKey("Lieferanten-ID", VENDOR_TABLE)],
  };
}

function expenseItemTable(): TableSpec<AuditExpenseItem> {
  return {
    file: "Ausgabenpositionen.csv",
    name: "Ausgabenpositionen",
    description: "Positionen der Ausgaben dieser Lieferung mit Kategorie und EÜR-Zuordnung. Einzelpreis und Nettobetrag netto in der Belegwährung.",
    columns: [
      key("Ausgaben-ID", INTEGER, (r) => r.expense_id),
      key("Position", INTEGER, (r) => r.position),
      col("Beschreibung", TEXT, (r) => r.description),
      col("Kategorie", TEXT, (r) => r.category),
      col("EÜR-Zuordnung", TEXT, (r) => r.euer_kz ?? "183", "Kennzahl der Anlage EÜR (183: übrige Betriebsausgaben) oder AV für ein Anlagegut, das über die AfA zählt."),
      col("Konto DATEV", TEXT, (r) => r.datev_account),
      col("Menge", QUANTITY, (r) => scaled(r.quantity, 10_000)),
      col("Einheit", TEXT, (r) => r.unit),
      col("Einzelpreis", MONEY, (r) => r.unit_price),
      col("Steuersatz", INTEGER, (r) => r.vat_rate, "Prozent"),
      col("Steuersatz Reverse Charge", INTEGER, (r) => r.reverse_charge_rate, "Prozent, den der Leistungsempfänger schuldet; nur bei Ausgaben mit Steuerschuldumkehr oder innergemeinschaftlichem Erwerb, sonst leer."),
      col("Nettobetrag", MONEY, (r) => r.line_total),
    ],
    foreignKeys: [foreignKey("Ausgaben-ID", EXPENSE_TABLE)],
  };
}

function expensePaymentTable(year: number): TableSpec<AuditExpensePayment> {
  return {
    file: "Ausgabenzahlungen.csv",
    name: "Ausgabenzahlungen",
    description: `Zahlungen auf Ausgaben mit Zahlungsdatum ${year}, auch auf Ausgaben anderer Jahre. Der Betrag trägt das Vorzeichen der Ausgabe. Der Bankumsatz-Schlüssel nennt den Buchungsschlüssel in den Bankumsätzen.`,
    columns: [
      key("Zahlungs-ID", INTEGER, (r) => r.id),
      col("Ausgaben-ID", INTEGER, (r) => r.expense_id),
      col("Interne Nummer", TEXT, (r) => r.internal_number),
      col("Zahlungsdatum", DATE, (r) => r.paid_at),
      col("Betrag", MONEY, (r) => r.amount_cent),
      col("Zahlungsart", TEXT, (r) => labelOf(PAYMENT_METHOD_LABELS, r.payment_method)),
      col("Bankumsatz-Schlüssel", TEXT, (r) => r.bank_transaction_id),
    ],
    foreignKeys: [foreignKey("Ausgaben-ID", EXPENSE_TABLE)],
  };
}

function expenseDiscountTable(year: number): TableSpec<AuditExpenseDiscount> {
  return {
    file: "Skonti.csv",
    name: "Skonti",
    description: `Skonto, das Lieferanten ${year} auf Ausgaben gewährten. Es schließt den offenen Rest einer teilbezahlten Ausgabe und ist keine Zahlung. Betrag brutto.`,
    columns: [
      key("Skonto-ID", INTEGER, (r) => r.id),
      col("Ausgaben-ID", INTEGER, (r) => r.expense_id),
      col("Interne Nummer", TEXT, (r) => r.internal_number),
      col("Skontodatum", DATE, (r) => r.discounted_at),
      col("Betrag", MONEY, (r) => r.amount_cent),
    ],
    foreignKeys: [foreignKey("Ausgaben-ID", EXPENSE_TABLE)],
  };
}

function transactionTable(year: number): TableSpec<AuditTransaction> {
  return {
    file: "Vorgaenge.csv",
    name: "Vorgänge",
    description: `Zahlungen ohne Rechnung (sonstige Einnahmen und Ausgaben, Privatentnahmen und -einlagen, Steuerzahlungen), die in der Anlage EÜR ${year} zählen: ${year} gezahlt oder bis zum 10.01.${year + 1} für ${year} gebucht (§ 11 EStG). Beträge brutto.`,
    columns: [
      key("Vorgangs-ID", INTEGER, (r) => r.id),
      col("Art", TEXT, (r) => labelOf(TRANSACTION_KIND_LABELS, r.kind)),
      col("Zahlungsdatum", DATE, (r) => r.paid_at),
      col("Zählt im Vorjahr", TEXT, (r) => yesNo(r.books_in_prior_year), "Zahlung in den ersten zehn Tagen des Folgejahres, die für das Vorjahr zählt."),
      col("Betrag", MONEY, (r) => r.amount_cent),
      col("Steuersatz", INTEGER, (r) => r.vat_rate, "Prozent"),
      col("Umsatzsteuer", MONEY, (r) => r.vat_cent),
      col("Kategorie", TEXT, (r) => r.category_name),
      col("Steuerart", TEXT, (r) => (r.tax_type === null ? "" : labelOf(TAX_TYPE_LABELS, r.tax_type))),
      col("Steuerzeitraum Jahr", INTEGER, (r) => r.period_year),
      col("Steuerzeitraum Quartal", INTEGER, (r) => r.period_quarter),
      col("Zahlungsart", TEXT, (r) => labelOf(PAYMENT_METHOD_LABELS, r.payment_method)),
      col("Gegenpartei", TEXT, (r) => r.counterparty),
      col("Beschreibung", TEXT, (r) => r.description),
      col("Bankumsatz-Schlüssel", TEXT, (r) => r.bank_transaction_id),
    ],
  };
}

function assetTable(year: number): TableSpec<AuditAsset> {
  return {
    file: "Anlagen.csv",
    name: "Anlagen",
    description: `Anlageverzeichnis: Wirtschaftsgüter, die ${year} im Bestand waren oder zu- oder abgingen, mit Abschreibung und Buchwerten des Jahres ${year} (wie in der Anlage AVEÜR).`,
    columns: [
      key("Anlagen-ID", INTEGER, (r) => r.asset.id),
      col("Bezeichnung", TEXT, (r) => r.asset.name),
      col("Gruppe", TEXT, (r) => labelOf(ASSET_GROUP_LABELS, r.asset.group)),
      col("AfA-Methode", TEXT, (r) => labelOf(ASSET_METHOD_LABELS, r.asset.method)),
      col("Anschaffungsdatum", DATE, (r) => r.asset.acquiredOn),
      col("Einlage", TEXT, (r) => yesNo(r.asset.contributed), "Einlage aus dem Privatvermögen statt Anschaffung."),
      col("Anschaffungskosten", MONEY, (r) => r.asset.costCent, "Anschaffungs- oder Herstellungskosten bzw. Einlagewert."),
      col("Darin nicht abziehbare USt", MONEY, (r) => r.asset.includedVatCent),
      col("Nutzungsdauer Jahre", INTEGER, (r) => r.asset.usefulLifeYears),
      col("Abgangsdatum", DATE, (r) => r.asset.disposedOn),
      col("Abgangsart", TEXT, (r) => (r.asset.disposalKind === null ? "" : labelOf(DISPOSAL_KIND_LABELS, r.asset.disposalKind))),
      col("Verkaufserlös", MONEY, (r) => r.asset.disposalProceedsCent, "Netto, bei einer Entnahme der Teilwert."),
      col("Buchwert Jahresanfang", MONEY, (r) => r.year.startBookCent),
      col("Zugang", MONEY, (r) => r.year.additionCent),
      col("Sonderabschreibung", MONEY, (r) => r.year.specialCent),
      col("AfA", MONEY, (r) => r.year.afaCent),
      col("Abgang Restbuchwert", MONEY, (r) => r.year.disposalCent),
      col("Buchwert Jahresende", MONEY, (r) => r.year.endBookCent),
    ],
  };
}

function bankBookingTable(year: number): TableSpec<AuditBankBooking> {
  return {
    file: "Bankumsaetze.csv",
    name: "Bankumsätze",
    description: `Eingelesene Kontoumsätze (CAMT.053 und MT940) mit Buchungsdatum ${year}, ohne die als kein Betriebsvorgang markierten. Betrag mit Vorzeichen: positiv ist Geldeingang. Der Buchungsschlüssel verbindet sie mit Zahlungen und Vorgängen.`,
    columns: [
      key("Bankumsatz-ID", INTEGER, (r) => r.id),
      col("Buchungsschlüssel", TEXT, (r) => r.booking_key),
      col("Konto IBAN", TEXT, (r) => r.account_iban),
      col("Kontoname", TEXT, (r) => r.account_name),
      col("Buchungsdatum", DATE, (r) => r.booked_on),
      col("Betrag", MONEY, (r) => r.amount_cent),
      col("Währung", TEXT, (r) => r.currency),
      col("Name Gegenpartei", TEXT, (r) => r.party_name),
      col("IBAN Gegenpartei", TEXT, (r) => r.party_iban),
      col("Verwendungszweck", TEXT, (r) => r.purpose),
      col("Bankreferenz", TEXT, (r) => r.bank_reference),
      col("Quelle", TEXT, (r) => labelOf(BANK_SOURCE_TEXT, r.source)),
    ],
  };
}

function auditLogTable(year: number): TableSpec<AuditLogRow> {
  return {
    file: "Aenderungsprotokoll.csv",
    validUntilExport: true,
    name: "Änderungsprotokoll",
    description: `Änderungsprotokoll (GoBD): ab 1.1.${year} bis zum Export zu gelieferten Zeilen und Teil-Wiederherstellungen; aus dem Jahr auch zu gelöschten Belegen, Vorgängen, Anlagen, Bankumsätzen und -konten. Ohne E-Mail, Telefon, Notiz, Pfad. JSON, " und ; ersetzt.`,
    columns: [
      key("Protokoll-ID", INTEGER, (r) => r.id),
      col("Datum", DATE, (r) => r.changed_at),
      col("Uhrzeit", TEXT, (r) => localTime(r.changed_at)),
      col("Tabelle", TEXT, (r) => r.table_name, "Technischer Name der geänderten Tabelle, etwa invoices."),
      col("Datensatz-ID", INTEGER, (r) => r.row_id),
      col("Beleg-ID", INTEGER, (r) => r.parent_id, "Bei Positionen, Zahlungen und Skonti die Rechnung oder Ausgabe, zu der die Zeile gehört."),
      col("Aktion", TEXT, (r) => labelOf(AUDIT_ACTION_TEXT, r.action)),
      col("Alte Werte", TEXT, (r) => r.old_values),
      col("Neue Werte", TEXT, (r) => r.new_values),
    ],
  };
}

/** Masters first, then the documents with their children, then payments, bank and log. */
export function auditTables(data: AuditData): RenderedTable[] {
  const { year } = data;
  return [
    renderTable(customerTable(), data.customers),
    renderTable(vendorTable(), data.vendors),
    renderTable(invoiceTable(year), data.invoices),
    renderTable(invoiceRateTable(), invoiceRates(data.invoices, data.invoiceItems)),
    renderTable(invoiceItemTable(), data.invoiceItems),
    renderTable(invoicePaymentTable(year), data.invoicePayments),
    renderTable(expenseTable(year), data.expenses),
    renderTable(expenseItemTable(), data.expenseItems),
    renderTable(expensePaymentTable(year), data.expensePayments),
    renderTable(expenseDiscountTable(year), data.expenseDiscounts),
    renderTable(transactionTable(year), data.transactions),
    renderTable(assetTable(year), data.assets),
    renderTable(bankBookingTable(year), data.bankBookings),
    renderTable(auditLogTable(year), data.auditLog),
  ];
}
