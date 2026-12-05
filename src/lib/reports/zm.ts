/**
 * Zusammenfassende Meldung (§ 18a UStG): per Meldezeitraum the USt-IdNr. of every customer in another
 * EU state with the sum of the innergemeinschaftliche Lieferungen (L) and of the sonstige Leistungen
 * under § 3a Abs. 2 (S) that Zettel invoiced with reverse charge intra_eu. A filling aid for the form
 * in Mein ELSTER or the BZSt-Online-Portal, and the content of the ERiC submission (`zm-xml.ts`).
 *
 * The Meldezeitraum is the quarter. Once deliveries of goods pass 50 000 euros in a quarter, each
 * month is one for the four quarters after it, and in that quarter the months up to the one in
 * which they passed are reported together, the later ones singly (§ 18a Abs. 1). Sonstige
 * Leistungen then go into the report holding the quarter's last month (Abs. 2 Satz 2). The yearly
 * report (Abs. 9) and monthly services by choice (Abs. 3) are not offered.
 *
 * Every invoice counts in the period of its date, as in Kennzahl 41 and 21 of the UStVA, which the
 * BZSt compares with the ZM; a Storno counts negative in its own period (Abs. 7 with § 17). Invoices
 * whose delivery or service lies in another period are listed for checking, since Abs. 8 ties
 * services to the period they were performed in and goods to the month after the delivery at the
 * latest. Each line is cut to whole euros, as the UStVA cuts its Bemessungsgrundlagen (cutting rather
 * than rounding is an assumption); Kennzahl 41 and 21 cut only their total, so they can be up to a euro
 * per line higher.
 */
import { select } from "$lib/db/client";
import { formatDate, MONTHS_DE, toUnix } from "$lib/utils/date";
import { CSV_LINE_BREAK, UTF8_BOM } from "$lib/utils/csv";
import { convertGroupsToEur, truncateToWholeEuros, type InvoiceGroupRow } from "./ustva";

/** A span of months of one year; months count from 1. */
export type ZmPeriod = { year: number; firstMonth: number; lastMonth: number };

/** L: innergemeinschaftliche Lieferung, S: sonstige Leistung. Dreiecksgeschäfte (D) do not occur. */
export type ZmKind = "L" | "S";

export const ZM_KIND_LABELS: Record<ZmKind, string> = {
  L: "Innergemeinschaftliche Lieferung",
  S: "Sonstige Leistung",
};

export type ZmLine = {
  countryCode: string;
  /** The USt-IdNr. without its country code. */
  vatNumber: string;
  kind: ZmKind;
  /** Cents of whole euros; negative when credit notes outweigh the period's invoices. */
  amountCent: number;
};

/** An invoice of the period that cannot go into the ZM as it stands. */
export type ZmProblem = { invoiceId: number; invoiceNumber: string; message: string };

export type ZmReport = {
  period: ZmPeriod;
  lines: ZmLine[];
  /** Invoices left out of the lines, with the reason. */
  problems: ZmProblem[];
  /** Invoices counted by their date although the delivery or service lies in another period. */
  periodHints: ZmProblem[];
};

const MONTHS_PER_QUARTER = 3;
const QUARTERS_PER_YEAR = 4;
/** "mehr als 50 000 Euro" (§ 18a Abs. 1 Satz 2). */
const GOODS_LIMIT_CENT = 5_000_000;
/** Quarters before the current one whose goods decide whether a quarter is reported monthly. */
const LIMIT_LOOKBACK_QUARTERS = 4;

/** Country codes of the other member states as the ZM takes them; XI is Northern Ireland, goods only (§ 30 UStG). */
const EU_COUNTRY_CODES = new Set([
  "AT", "BE", "BG", "CY", "CZ", "DK", "EE", "EL", "ES", "FI", "FR", "HR", "HU", "IE",
  "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK", "XI",
]);
const NORTHERN_IRELAND = "XI";
/** The form takes 5 to 12 letters or digits after the country code. */
const VAT_NUMBER_PATTERN = /^([A-Z]{2})([A-Z0-9]{5,12})$/;

/** Splits a USt-IdNr. into country code and number; null unless it is one of another member state. */
export function parseEuVatId(raw: string): { countryCode: string; vatNumber: string } | null {
  const match = VAT_NUMBER_PATTERN.exec(raw.toUpperCase().replace(/[\s.\-/]/g, ""));
  if (!match) return null;
  // Greece issues EL numbers; GR is the ISO code people tend to type.
  const countryCode = match[1] === "GR" ? "EL" : match[1];
  return EU_COUNTRY_CODES.has(countryCode) ? { countryCode, vatNumber: match[2] } : null;
}

// --- Periods ---

function quarterOf(month: number): number {
  return Math.ceil(month / MONTHS_PER_QUARTER);
}

function lastMonthOfQuarter(quarter: number): number {
  return quarter * MONTHS_PER_QUARTER;
}

/** Net goods delivered with reverse charge intra_eu per month, in EUR cents; keys are `year * 100 + month`. */
export type GoodsByMonth = Map<number, number>;

const monthKey = (year: number, month: number) => year * 100 + month;

function goodsOfQuarter(goods: GoodsByMonth, year: number, quarter: number): number {
  let sum = 0;
  for (let month = lastMonthOfQuarter(quarter) - 2; month <= lastMonthOfQuarter(quarter); month++) {
    sum += goods.get(monthKey(year, month)) ?? 0;
  }
  return sum;
}

function passedLimitInLookback(goods: GoodsByMonth, year: number, quarter: number): boolean {
  for (let back = 1; back <= LIMIT_LOOKBACK_QUARTERS; back++) {
    const index = year * QUARTERS_PER_YEAR + quarter - 1 - back;
    const pastYear = Math.floor(index / QUARTERS_PER_YEAR);
    if (goodsOfQuarter(goods, pastYear, (index % QUARTERS_PER_YEAR) + 1) > GOODS_LIMIT_CENT) return true;
  }
  return false;
}

/** The month of the quarter in which its goods first pass the limit; null while they do not. */
function monthPassingLimit(goods: GoodsByMonth, year: number, quarter: number): number | null {
  let sum = 0;
  for (let month = lastMonthOfQuarter(quarter) - 2; month <= lastMonthOfQuarter(quarter); month++) {
    sum += goods.get(monthKey(year, month)) ?? 0;
    if (sum > GOODS_LIMIT_CENT) return month;
  }
  return null;
}

function periodsOfQuarter(goods: GoodsByMonth, year: number, quarter: number): ZmPeriod[] {
  const first = lastMonthOfQuarter(quarter) - 2;
  const last = lastMonthOfQuarter(quarter);
  const single = (month: number): ZmPeriod => ({ year, firstMonth: month, lastMonth: month });
  if (passedLimitInLookback(goods, year, quarter)) return [first, first + 1, last].map(single);
  const passedIn = monthPassingLimit(goods, year, quarter);
  if (passedIn === null) return [{ year, firstMonth: first, lastMonth: last }];
  const after = Array.from({ length: last - passedIn }, (_, i) => single(passedIn + 1 + i));
  return [{ year, firstMonth: first, lastMonth: passedIn }, ...after];
}

/** The Meldezeiträume of `year`; `goods` must cover the year and the one before. */
export function zmPeriodsOfYear(year: number, goods: GoodsByMonth): ZmPeriod[] {
  return [1, 2, 3, 4].flatMap((quarter) => periodsOfQuarter(goods, year, quarter));
}

export function sameZmPeriod(a: ZmPeriod, b: ZmPeriod): boolean {
  return a.year === b.year && a.firstMonth === b.firstMonth && a.lastMonth === b.lastMonth;
}

/** Identifies a period among those of several years. */
export function zmPeriodKey(period: ZmPeriod): string {
  return `${period.year}-${period.firstMonth}-${period.lastMonth}`;
}

/** Inclusive start and exclusive end in unix seconds. */
export function zmPeriodSpan(period: ZmPeriod): { start: number; end: number } {
  return {
    start: toUnix(new Date(period.year, period.firstMonth - 1, 1)),
    end: toUnix(new Date(period.year, period.lastMonth, 1)),
  };
}

/** Start of the quarter a period lies in; a Meldezeitraum never spans two quarters. */
function quarterStartOf(period: ZmPeriod): number {
  return toUnix(new Date(period.year, lastMonthOfQuarter(quarterOf(period.lastMonth)) - MONTHS_PER_QUARTER, 1));
}

/** "Q1 2026", "März 2026" or "Januar bis Februar 2026". */
export function zmPeriodLabel(period: ZmPeriod): string {
  const { year, firstMonth, lastMonth } = period;
  if (firstMonth === lastMonth) return `${MONTHS_DE[firstMonth - 1]} ${year}`;
  if (firstMonth % MONTHS_PER_QUARTER === 1 && lastMonth === firstMonth + 2) return `Q${quarterOf(lastMonth)} ${year}`;
  return `${MONTHS_DE[firstMonth - 1]} bis ${MONTHS_DE[lastMonth - 1]} ${year}`;
}

// --- Invoices ---

type IntraEuGroupRow = InvoiceGroupRow & {
  number: string;
  issue_date: number;
  delivery_date: number | null;
  service_period_end: number | null;
  customer_snapshot: string;
};

/** One issued invoice with reverse charge intra_eu, its net in EUR cents and negative for a Storno. */
export type IntraEuInvoice = {
  id: number;
  number: string;
  issueDate: number;
  /** Delivery date or end of the service period; null when the invoice names neither. */
  performedAt: number | null;
  isCreditNote: boolean;
  kind: ZmKind;
  customerVatId: string | null;
  netCent: number;
};

function snapshotVatId(snapshotJson: string): string | null {
  try {
    const vatId = (JSON.parse(snapshotJson) as { vatId?: unknown }).vatId;
    return typeof vatId === "string" && vatId.trim() !== "" ? vatId.trim() : null;
  } catch {
    return null;
  }
}

/** Issued intra-EU invoices dated from `from` to `to` (inclusive), in EUR like the UStVA. */
export async function loadIntraEuInvoices(from: number, to: number): Promise<IntraEuInvoice[]> {
  const rows = await select<IntraEuGroupRow>(
    `SELECT
       i.id AS invoice_id, i.number AS number, i.issue_date AS issue_date, i.delivery_date AS delivery_date,
       i.service_period_end AS service_period_end, i.customer_snapshot AS customer_snapshot,
       ii.vat_rate AS vat_rate, i.is_credit_note AS is_credit_note, i.reverse_charge_type AS reverse_charge_type,
       i.supply_kind AS supply_kind, i.total AS total, i.currency AS currency, i.eur_total_cent AS eur_total_cent,
       SUM(ii.line_total) AS net
     FROM invoices i
     JOIN invoice_items ii ON ii.invoice_id = i.id
     WHERE i.status IN ('sent','partial','paid')
       AND i.reverse_charge_type = 'intra_eu'
       AND i.issue_date >= ? AND i.issue_date <= ?
     GROUP BY i.id, ii.vat_rate
     ORDER BY i.issue_date, i.id`,
    [from, to],
  );
  const byInvoice = new Map<number, IntraEuInvoice>();
  for (const row of convertGroupsToEur(rows)) {
    const net = row.is_credit_note === 1 ? -row.net : row.net;
    const known = byInvoice.get(row.invoice_id);
    if (known) {
      known.netCent += net;
      continue;
    }
    byInvoice.set(row.invoice_id, {
      id: row.invoice_id,
      number: row.number,
      issueDate: row.issue_date,
      performedAt: row.delivery_date ?? row.service_period_end,
      isCreditNote: row.is_credit_note === 1,
      kind: row.supply_kind === "goods" ? "L" : "S",
      customerVatId: snapshotVatId(row.customer_snapshot),
      netCent: net,
    });
  }
  return [...byInvoice.values()];
}

/** Goods per month of the invoices; for `zmPeriodsOfYear` they must cover its year and the one before. */
export function goodsByMonthOf(invoices: IntraEuInvoice[]): GoodsByMonth {
  const goods: GoodsByMonth = new Map();
  for (const invoice of invoices) {
    if (invoice.kind !== "L") continue;
    const date = new Date(invoice.issueDate * 1000);
    const key = monthKey(date.getFullYear(), date.getMonth() + 1);
    goods.set(key, (goods.get(key) ?? 0) + invoice.netCent);
  }
  return goods;
}

/** Issued intra-EU invoices of the years from `firstYear` to `lastYear` and the year before, which the periods need. */
export async function loadIntraEuInvoicesForYears(firstYear: number, lastYear: number): Promise<IntraEuInvoice[]> {
  return await loadIntraEuInvoices(toUnix(new Date(firstYear - 1, 0, 1)), toUnix(new Date(lastYear + 1, 0, 1)) - 1);
}

// --- Report ---

function problemOf(invoice: IntraEuInvoice): string | null {
  if (invoice.customerVatId === null) return "Die Rechnung nennt keine USt-IdNr. des Kunden.";
  const parsed = parseEuVatId(invoice.customerVatId);
  if (!parsed) return `„${invoice.customerVatId}“ ist keine USt-IdNr. eines anderen EU-Staats.`;
  if (parsed.countryCode === NORTHERN_IRELAND && invoice.kind === "S") {
    return "Eine nordirische USt-IdNr. (XI) gilt nur für Warenlieferungen; Dienstleistungen nach Nordirland sind Umsätze ins Drittland.";
  }
  return null;
}

/** Quarter of a date as "Q2 2026". */
function quarterLabel(unix: number): string {
  const date = new Date(unix * 1000);
  return `Q${quarterOf(date.getMonth() + 1)} ${date.getFullYear()}`;
}

function endOfMonthAfter(unix: number): number {
  const date = new Date(unix * 1000);
  return toUnix(new Date(date.getFullYear(), date.getMonth() + 2, 1)) - 1;
}

/**
 * The date § 18a Abs. 8 UStG reports an invoice by: a service by when it was performed, a delivery by
 * its invoice but no later than the month after it. A Storno and an invoice without a delivery date
 * or service period go by their own date.
 */
function lawfulDate(invoice: IntraEuInvoice): number {
  if (invoice.isCreditNote || invoice.performedAt === null) return invoice.issueDate;
  return invoice.kind === "S" ? invoice.performedAt : Math.min(invoice.issueDate, endOfMonthAfter(invoice.performedAt));
}

/** Why an invoice counted here belongs elsewhere, or why one counted elsewhere belongs here. */
function periodHintOf(invoice: IntraEuInvoice, counted: boolean): string {
  const issued = formatDate(invoice.issueDate);
  const performed = invoice.performedAt === null ? "" : formatDate(invoice.performedAt);
  if (invoice.kind === "S") {
    return counted
      ? `zählt hier nach dem Rechnungsdatum vom ${issued} wie in der UStVA. Die Leistung war in ${quarterLabel(lawfulDate(invoice))}; nach § 18a Abs. 8 UStG gehört sie in deren Meldezeitraum.`
      : `gehört nach § 18a Abs. 8 UStG in diesen Meldezeitraum (Leistung am ${performed}), zählt aber wie in der UStVA nach dem Rechnungsdatum vom ${issued}.`;
  }
  return counted
    ? `zählt hier nach dem Rechnungsdatum vom ${issued} wie in der UStVA. Nach § 18a Abs. 8 UStG gehört die Lieferung vom ${performed} spätestens in den Meldezeitraum des Folgemonats.`
    : `gehört nach § 18a Abs. 8 UStG spätestens in diesen Meldezeitraum (Lieferung am ${performed}), zählt aber wie in der UStVA nach dem Rechnungsdatum vom ${issued}.`;
}

function compareLines(a: ZmLine, b: ZmLine): number {
  return a.countryCode.localeCompare(b.countryCode) || a.vatNumber.localeCompare(b.vatNumber) || a.kind.localeCompare(b.kind);
}

const lineKey = (line: Pick<ZmLine, "countryCode" | "vatNumber" | "kind">) => `${line.countryCode}${line.vatNumber}|${line.kind}`;

/** Sums the invoices into one line per USt-IdNr. and kind; lines that net to 0 € drop out. */
export function zmLinesOf(invoices: IntraEuInvoice[]): ZmLine[] {
  const sums = new Map<string, ZmLine>();
  for (const invoice of invoices) {
    const parsed = parseEuVatId(invoice.customerVatId ?? "");
    if (!parsed) continue;
    const line = { ...parsed, kind: invoice.kind, amountCent: 0 };
    const known = sums.get(lineKey(line)) ?? line;
    known.amountCent += invoice.netCent;
    sums.set(lineKey(line), known);
  }
  return [...sums.values()]
    .map((line) => ({ ...line, amountCent: truncateToWholeEuros(line.amountCent) }))
    .filter((line) => line.amountCent !== 0)
    .sort(compareLines);
}

/**
 * Builds the report from the invoices dated in the period, services only when it holds the quarter's
 * last month. The hints name invoices counted here that § 18a Abs. 8 places elsewhere, and those
 * counted elsewhere that it places here; for the latter `invoices` must reach past the period.
 */
export function buildZmReport(period: ZmPeriod, invoices: IntraEuInvoice[]): ZmReport {
  const { start, end } = zmPeriodSpan(period);
  const holdsServices = period.lastMonth % MONTHS_PER_QUARTER === 0;
  const quarterStart = quarterStartOf(period);
  const reportsAt = (invoice: IntraEuInvoice, date: number) =>
    invoice.kind === "L" ? date >= start && date < end : holdsServices && date >= quarterStart && date < end;

  const problems: ZmProblem[] = [];
  const periodHints: ZmProblem[] = [];
  const reportable: IntraEuInvoice[] = [];
  for (const invoice of invoices) {
    const counted = reportsAt(invoice, invoice.issueDate);
    const ref = { invoiceId: invoice.id, invoiceNumber: invoice.number };
    if (counted !== reportsAt(invoice, lawfulDate(invoice))) {
      periodHints.push({ ...ref, message: periodHintOf(invoice, counted) });
    }
    if (!counted) continue;
    const problem = problemOf(invoice);
    if (problem) problems.push({ ...ref, message: problem });
    else reportable.push(invoice);
  }
  return { period, lines: zmLinesOf(reportable), problems, periodHints };
}

/** The report of one Meldezeitraum. */
export async function loadZmReport(period: ZmPeriod): Promise<ZmReport> {
  const reach = toUnix(new Date(period.year, period.lastMonth + MONTHS_PER_QUARTER, 1)) - 1;
  return buildZmReport(period, await loadIntraEuInvoices(quarterStartOf(period), reach));
}

// --- Filing ---

export function sameZmLines(a: ZmLine[], b: ZmLine[]): boolean {
  if (a.length !== b.length) return false;
  const amounts = new Map(a.map((line) => [lineKey(line), line.amountCent]));
  return b.every((line) => amounts.get(lineKey(line)) === line.amountCent);
}

/**
 * The lines of a berichtigte ZM: each line whose sum changed or is new, with its full sum, and a
 * line with 0 for each one filed that no longer exists. Unchanged lines are not repeated.
 */
export function zmCorrectionLines(filed: ZmLine[], current: ZmLine[]): ZmLine[] {
  const filedAmounts = new Map(filed.map((line) => [lineKey(line), line.amountCent]));
  const currentKeys = new Set(current.map(lineKey));
  const changed = current.filter((line) => filedAmounts.get(lineKey(line)) !== line.amountCent);
  const withdrawn = filed.filter((line) => !currentKeys.has(lineKey(line))).map((line) => ({ ...line, amountCent: 0 }));
  return [...changed, ...withdrawn].sort(compareLines);
}

const CENTS_PER_EURO = 100;

export function zmToCsv(report: ZmReport): string {
  // Excel-freundliches CSV wie die übrigen Auswertungen; keine Importdatei für das BZSt-Online-Portal.
  const rows = ["Länderkennzeichen;USt-IdNr.;Summe (Euro);Art der Leistung"];
  for (const line of report.lines) {
    rows.push(
      [line.countryCode, line.vatNumber, String(line.amountCent / CENTS_PER_EURO), ZM_KIND_LABELS[line.kind]].join(";"),
    );
  }
  return UTF8_BOM + rows.join(CSV_LINE_BREAK) + CSV_LINE_BREAK;
}
