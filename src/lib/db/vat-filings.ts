import type { UstvaFiledValues } from "$lib/elster/ustva-xml";
import { elsterZeitraum, type VatPeriod } from "$lib/reports/vat-period";
import { execute, select } from "./client";

/** How the Voranmeldung reached the Finanzamt; `eric` is a send from Zettel, never chosen by hand. */
export type VatFilingChannel = "eric" | "elster_upload" | "elster_form" | "tax_advisor" | "other";

export type ManualVatFilingChannel = Exclude<VatFilingChannel, "eric">;

/** The ways a filing can be recorded by hand. */
export const MANUAL_VAT_FILING_CHANNEL_LABELS: Record<ManualVatFilingChannel, string> = {
  elster_upload: "Mein ELSTER, XML-Datei hochgeladen",
  elster_form: "Mein ELSTER, Formular ausgefüllt",
  tax_advisor: "über die Steuerberatung",
  other: "anders",
};

export const VAT_FILING_CHANNEL_LABELS: Record<VatFilingChannel, string> = {
  eric: "aus Zettel an ELSTER gesendet",
  ...MANUAL_VAT_FILING_CHANNEL_LABELS,
};

/** A filed Voranmeldung, as recorded; rows never change (`vat_filings` is append-only). */
export type VatFiling = UstvaFiledValues & {
  id: number;
  filedAt: number;
  channel: VatFilingChannel;
  isCorrection: boolean;
  transferTicket: string | null;
  /** Below the documents root, with forward slashes. */
  protocolPath: string | null;
  note: string | null;
  createdAt: number;
};

export type NewVatFiling = UstvaFiledValues & {
  period: VatPeriod;
  /** Whether the return said it corrects an earlier one, as sent (a send from Zettel); left out, every filing after the first of its period is one. */
  isCorrection?: boolean;
  filedAt: number;
  channel: VatFilingChannel;
  transferTicket: string | null;
  protocolPath: string | null;
  note: string | null;
};

type VatFilingRow = {
  id: number;
  filed_at: number;
  channel: VatFilingChannel;
  is_correction: number;
  payable_cent: number;
  kennzahlen: string;
  transfer_ticket: string | null;
  protocol_path: string | null;
  note: string | null;
  created_at: number;
};

function mapFiling(r: VatFilingRow): VatFiling {
  return {
    id: r.id,
    filedAt: r.filed_at,
    channel: r.channel,
    isCorrection: r.is_correction === 1,
    payableCent: r.payable_cent,
    kennzahlen: JSON.parse(r.kennzahlen) as Record<string, number>,
    transferTicket: r.transfer_ticket,
    protocolPath: r.protocol_path,
    note: r.note,
    createdAt: r.created_at,
  };
}

/**
 * The filings of a period in the order they were recorded; the last one is what the Finanzamt has
 * now. Recording order, not the entered date, decides: a filing dated back stays the newest.
 */
export async function listVatFilings(period: VatPeriod): Promise<VatFiling[]> {
  const rows = await select<VatFilingRow>(
    "SELECT * FROM vat_filings WHERE year = ? AND period = ? ORDER BY id ASC",
    [period.year, elsterZeitraum(period)],
  );
  return rows.map(mapFiling);
}

/** Identifies a period among the filings of several years. */
export function vatFilingKey(period: VatPeriod): string {
  return `${period.year}-${elsterZeitraum(period)}`;
}

/** The filing the Finanzamt has now for each period from `fromYear` on, by `vatFilingKey`. */
export async function latestVatFilingsSince(fromYear: number): Promise<Map<string, VatFiling>> {
  const rows = await select<VatFilingRow & { year: number; period: string }>(
    "SELECT * FROM vat_filings WHERE year >= ? ORDER BY id ASC",
    [fromYear],
  );
  // Recording order decides, as in listVatFilings: a later row replaces an earlier one.
  return new Map(rows.map((r) => [`${r.year}-${r.period}`, mapFiling(r)]));
}

function blankToNull(text: string | null): string | null {
  return text?.trim() ? text.trim() : null;
}

/**
 * Records a filing and returns its id, or `null` when a filing with its transfer ticket is recorded already: check and
 * insert are one statement, so two apps on one database (or two tries of a send) never record a ticket twice. A send
 * from Zettel records whether it was a correction as it was sent; otherwise every filing after the first of its period
 * is one. (Kennzahl 10).
 */
export async function recordVatFiling(filing: NewVatFiling): Promise<number | null> {
  const year = filing.period.year;
  const period = elsterZeitraum(filing.period);
  const ticket = blankToNull(filing.transferTicket);
  const { rowsAffected, lastInsertId } = await execute(
    `INSERT INTO vat_filings
       (year, period, filed_at, channel, is_correction, payable_cent, kennzahlen, transfer_ticket, protocol_path, note)
     SELECT ?, ?, ?, ?, COALESCE(?, EXISTS (SELECT 1 FROM vat_filings WHERE year = ? AND period = ?)), ?, ?, ?, ?, ?
     WHERE ? IS NULL OR NOT EXISTS (SELECT 1 FROM vat_filings WHERE transfer_ticket = ?)`,
    [
      year,
      period,
      filing.filedAt,
      filing.channel,
      filing.isCorrection === undefined ? null : Number(filing.isCorrection),
      year,
      period,
      filing.payableCent,
      JSON.stringify(filing.kennzahlen),
      ticket,
      filing.protocolPath,
      blankToNull(filing.note),
      ticket,
      ticket,
    ],
  );
  return rowsAffected === 0 ? null : lastInsertId!;
}
