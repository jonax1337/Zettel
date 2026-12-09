import type { ZmLine, ZmPeriod } from "$lib/reports/zm";
import { VAT_FILING_CHANNEL_LABELS, type ManualVatFilingChannel } from "./vat-filings";
import { execute, select } from "./client";

/** How the ZM reached the BZSt; `eric` is a send from Zettel, never chosen by hand. There is no file upload. */
export type ZmFilingChannel = "eric" | Exclude<ManualVatFilingChannel, "elster_upload"> | "bzst_portal";

export const MANUAL_ZM_FILING_CHANNEL_LABELS: Record<Exclude<ZmFilingChannel, "eric">, string> = {
  elster_form: "Mein ELSTER, Formular ausgefüllt",
  bzst_portal: "BZSt-Online-Portal",
  tax_advisor: "über die Steuerberatung",
  other: "anders",
};

export const ZM_FILING_CHANNEL_LABELS: Record<ZmFilingChannel, string> = {
  eric: VAT_FILING_CHANNEL_LABELS.eric,
  ...MANUAL_ZM_FILING_CHANNEL_LABELS,
};

/** A filed ZM, as recorded; rows never change (`zm_filings` is append-only). */
export type ZmFiling = {
  id: number;
  period: ZmPeriod;
  filedAt: number;
  channel: ZmFilingChannel;
  isCorrection: boolean;
  /** What the BZSt has for the period after this filing, also when the filing was a correction. */
  lines: ZmLine[];
  transferTicket: string | null;
  /** Below the documents root, with forward slashes. */
  protocolPath: string | null;
  note: string | null;
  createdAt: number;
};

export type NewZmFiling = Pick<ZmFiling, "period" | "filedAt" | "channel" | "lines" | "transferTicket" | "protocolPath" | "note"> & {
  /** Whether the return said it corrects an earlier one, as sent (a send from Zettel); left out, every filing after the first of its period is one. */
  isCorrection?: boolean;
};

type ZmFilingRow = {
  id: number;
  year: number;
  first_month: number;
  last_month: number;
  filed_at: number;
  channel: ZmFilingChannel;
  is_correction: number;
  lines: string;
  transfer_ticket: string | null;
  protocol_path: string | null;
  note: string | null;
  created_at: number;
};

function mapFiling(r: ZmFilingRow): ZmFiling {
  return {
    id: r.id,
    period: { year: r.year, firstMonth: r.first_month, lastMonth: r.last_month },
    filedAt: r.filed_at,
    channel: r.channel,
    isCorrection: r.is_correction === 1,
    lines: JSON.parse(r.lines) as ZmLine[],
    transferTicket: r.transfer_ticket,
    protocolPath: r.protocol_path,
    note: r.note,
    createdAt: r.created_at,
  };
}

/** The filings of a period in the order they were recorded; the last one is what the BZSt has now. */
export async function listZmFilings(period: ZmPeriod): Promise<ZmFiling[]> {
  const rows = await select<ZmFilingRow>(
    "SELECT * FROM zm_filings WHERE year = ? AND first_month = ? AND last_month = ? ORDER BY id ASC",
    [period.year, period.firstMonth, period.lastMonth],
  );
  return rows.map(mapFiling);
}

/** The filings of every period of `years`, in the order they were recorded. */
export async function listZmFilingsOfYears(years: number[]): Promise<ZmFiling[]> {
  if (years.length === 0) return [];
  const rows = await select<ZmFilingRow>(
    `SELECT * FROM zm_filings WHERE year IN (${years.map(() => "?").join(", ")}) ORDER BY id ASC`,
    years,
  );
  return rows.map(mapFiling);
}

function blankToNull(text: string | null): string | null {
  return text?.trim() ? text.trim() : null;
}

/**
 * Records a filing and returns its id, or `null` when a filing with its transfer ticket is recorded already: check and
 * insert are one statement, so two apps on one database (or two tries of a send) never record a ticket twice. A send
 * from Zettel records whether it was a correction as it was sent; otherwise every filing after the first of its period
 * is one.
 */
export async function recordZmFiling(filing: NewZmFiling): Promise<number | null> {
  const { year, firstMonth, lastMonth } = filing.period;
  const ticket = blankToNull(filing.transferTicket);
  const { rowsAffected, lastInsertId } = await execute(
    `INSERT INTO zm_filings
       (year, first_month, last_month, filed_at, channel, is_correction, lines, transfer_ticket, protocol_path, note)
     SELECT ?, ?, ?, ?, ?, COALESCE(?, EXISTS (
         SELECT 1 FROM zm_filings WHERE year = ? AND first_month = ? AND last_month = ?
       )), ?, ?, ?, ?
     WHERE ? IS NULL OR NOT EXISTS (SELECT 1 FROM zm_filings WHERE transfer_ticket = ?)`,
    [
      year,
      firstMonth,
      lastMonth,
      filing.filedAt,
      filing.channel,
      filing.isCorrection === undefined ? null : Number(filing.isCorrection),
      year,
      firstMonth,
      lastMonth,
      JSON.stringify(filing.lines),
      ticket,
      filing.protocolPath,
      blankToNull(filing.note),
      ticket,
      ticket,
    ],
  );
  return rowsAffected === 0 ? null : lastInsertId!;
}
