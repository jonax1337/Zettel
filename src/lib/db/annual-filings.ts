import { VAT_FILING_CHANNEL_LABELS, type VatFilingChannel } from "./vat-filings";
import { execute, select } from "./client";

/**
 * The annual returns Zettel records filings for: the Anlage EÜR, the Umsatzsteuererklärung and the
 * Anmeldung of the Sondervorauszahlung under a Dauerfristverlängerung.
 */
export type AnnualReturnKind = "euer" | "vat_return" | "vat_special_prepayment";

/**
 * How the return reached the Finanzamt; Mein ELSTER takes no file upload for annual returns. `eric` is a send
 * from Zettel, never chosen by hand.
 */
export type AnnualFilingChannel = Exclude<VatFilingChannel, "elster_upload">;

export const ANNUAL_FILING_CHANNEL_LABELS: Record<AnnualFilingChannel, string> = {
  eric: VAT_FILING_CHANNEL_LABELS.eric,
  elster_form: VAT_FILING_CHANNEL_LABELS.elster_form,
  tax_advisor: VAT_FILING_CHANNEL_LABELS.tax_advisor,
  other: VAT_FILING_CHANNEL_LABELS.other,
};

/** The ways a filing can be recorded by hand. */
export const MANUAL_ANNUAL_FILING_CHANNEL_LABELS: Record<Exclude<AnnualFilingChannel, "eric">, string> = {
  elster_form: VAT_FILING_CHANNEL_LABELS.elster_form,
  tax_advisor: VAT_FILING_CHANNEL_LABELS.tax_advisor,
  other: VAT_FILING_CHANNEL_LABELS.other,
};

/** The figures a filing records: what the return showed when it was filed. */
export type AnnualFiledValues = {
  /**
   * The figure the return ends with: the taxable profit (Kz 219) for the EÜR, the remaining Umsatzsteuer (Kz 816)
   * for the Umsatzsteuererklärung, the amount (Kz 38) for a Sondervorauszahlung.
   */
  resultCent: number;
  /** Cents per Kennzahl. */
  kennzahlen: Record<string, number>;
};

/** A filed annual return, as recorded; rows never change (`annual_filings` is append-only). */
export type AnnualFiling = AnnualFiledValues & {
  id: number;
  kind: AnnualReturnKind;
  year: number;
  filedAt: number;
  channel: AnnualFilingChannel;
  isCorrection: boolean;
  transferTicket: string | null;
  /** Below the documents root, with forward slashes. */
  protocolPath: string | null;
  note: string | null;
  createdAt: number;
};

export type NewAnnualFiling = AnnualFiledValues & {
  kind: AnnualReturnKind;
  year: number;
  /** Whether the return said it corrects an earlier one, as sent (a send from Zettel); left out, every filing after the first of its period is one. */
  isCorrection?: boolean;
  filedAt: number;
  channel: AnnualFilingChannel;
  transferTicket: string | null;
  protocolPath: string | null;
  note: string | null;
};

type AnnualFilingRow = {
  id: number;
  kind: AnnualReturnKind;
  year: number;
  filed_at: number;
  channel: AnnualFilingChannel;
  is_correction: number;
  result_cent: number;
  kennzahlen: string;
  transfer_ticket: string | null;
  protocol_path: string | null;
  note: string | null;
  created_at: number;
};

function mapFiling(r: AnnualFilingRow): AnnualFiling {
  return {
    id: r.id,
    kind: r.kind,
    year: r.year,
    filedAt: r.filed_at,
    channel: r.channel,
    isCorrection: r.is_correction === 1,
    resultCent: r.result_cent,
    kennzahlen: JSON.parse(r.kennzahlen) as Record<string, number>,
    transferTicket: r.transfer_ticket,
    protocolPath: r.protocol_path,
    note: r.note,
    createdAt: r.created_at,
  };
}

/** The filings of a return in the order they were recorded; the last one is what the Finanzamt has now. */
export async function listAnnualFilings(kind: AnnualReturnKind, year: number): Promise<AnnualFiling[]> {
  const rows = await select<AnnualFilingRow>(
    "SELECT * FROM annual_filings WHERE kind = ? AND year = ? ORDER BY id ASC",
    [kind, year],
  );
  return rows.map(mapFiling);
}

/** The filing the Finanzamt has now for each year with one, by year. */
export async function latestAnnualFilings(kind: AnnualReturnKind): Promise<Map<number, AnnualFiling>> {
  const rows = await select<AnnualFilingRow>("SELECT * FROM annual_filings WHERE kind = ? ORDER BY id ASC", [kind]);
  // Recording order decides, as in listAnnualFilings: a later row replaces an earlier one.
  return new Map(rows.map((r) => [r.year, mapFiling(r)]));
}

function blankToNull(text: string | null): string | null {
  return text?.trim() ? text.trim() : null;
}

/**
 * Records a filing and returns its id, or `null` when a filing with its transfer ticket is recorded already: check and
 * insert are one statement, so two apps on one database (or two tries of a send) never record a ticket twice. A send
 * from Zettel records whether it was a correction as it was sent; otherwise every filing after the first of its year
 * is one.
 */
export async function recordAnnualFiling(filing: NewAnnualFiling): Promise<number | null> {
  const ticket = blankToNull(filing.transferTicket);
  const { rowsAffected, lastInsertId } = await execute(
    `INSERT INTO annual_filings
       (kind, year, filed_at, channel, is_correction, result_cent, kennzahlen, transfer_ticket, protocol_path, note)
     SELECT ?, ?, ?, ?, COALESCE(?, EXISTS (SELECT 1 FROM annual_filings WHERE kind = ? AND year = ?)), ?, ?, ?, ?, ?
     WHERE ? IS NULL OR NOT EXISTS (SELECT 1 FROM annual_filings WHERE transfer_ticket = ?)`,
    [
      filing.kind,
      filing.year,
      filing.filedAt,
      filing.channel,
      filing.isCorrection === undefined ? null : Number(filing.isCorrection),
      filing.kind,
      filing.year,
      filing.resultCent,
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
