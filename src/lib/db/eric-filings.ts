import { importFilingProtocol } from "$lib/documents";
import type { FilingProtocolForm } from "$lib/host";
import { recordAnnualFiling, type NewAnnualFiling } from "./annual-filings";
import { select } from "./client";
import { recordVatFiling, type NewVatFiling } from "./vat-filings";
import { recordZmFiling, type NewZmFiling } from "./zm-filings";

/** What only the send decides: ELSTER's receipt, and that it went through ERiC. */
type SentFields = "filedAt" | "channel" | "transferTicket" | "protocolPath" | "note";

/**
 * What a return sent from Zettel records, built from what the page showed when it was sent: the figures of a
 * Voranmeldung, of an Umsatzsteuererklärung or Anlage EÜR, or the lines of a ZM.
 */
export type EricFilingRecord =
  | { table: "vat"; filing: Omit<NewVatFiling, SentFields> & Sent }
  | { table: "annual"; filing: Omit<NewAnnualFiling, SentFields> & Sent & { kind: "vat_return" | "euer" } }
  | { table: "zm"; filing: Omit<NewZmFiling, SentFields> & Sent };

/** A send says whether it corrects an earlier filing (Kennzahl 10, Berichtigung); the record keeps what it said. */
type Sent = { isCorrection: boolean };

/** What ELSTER confirmed for a send; `protocolSource` is where the host finds ERiC's protocol PDF, if ERiC printed one. */
export type EricReceipt = { transferTicket: string; acceptedAt: number; protocolSource: string | null };

const TABLES = { vat: "vat_filings", annual: "annual_filings", zm: "zm_filings" } as const;

/**
 * Records a return ELSTER accepted from Zettel, with its protocol below the documents root, unless a filing with
 * its transfer ticket is recorded already (by an earlier try whose answer got lost, or by hand). Every filing after
 * the first of a period counts as a correction, so recording a send twice would file a correction nobody sent.
 * The check comes before the protocol is copied, so a repeated call copies nothing; the insert checks the ticket again
 * in the same statement, so two tries at once (two apps on one database) still record it once. A filing recorded by
 * hand without a protocol gets none either (rows never change), but the protocol is copied to the documents all the
 * same: the send is forgotten after this, and its protocol must not go with it. Returns whether it recorded.
 */
export async function recordEricFiling(record: EricFilingRecord, receipt: EricReceipt): Promise<boolean> {
  const { form, year } = protocolPlace(record);
  const recorded = await filingWithTicket(record.table, receipt.transferTicket);
  if (recorded) {
    if (recorded.protocol_path === null && receipt.protocolSource !== null) {
      await importFilingProtocol(receipt.protocolSource, form, year);
    }
    return false;
  }
  const sent = {
    filedAt: receipt.acceptedAt,
    channel: "eric" as const,
    transferTicket: receipt.transferTicket,
    protocolPath: receipt.protocolSource === null ? null : await importFilingProtocol(receipt.protocolSource, form, year),
    note: null,
  };
  const id =
    record.table === "vat"
      ? await recordVatFiling({ ...record.filing, ...sent })
      : record.table === "annual"
        ? await recordAnnualFiling({ ...record.filing, ...sent })
        : await recordZmFiling({ ...record.filing, ...sent });
  return id !== null;
}

/** The filing of `table` recorded with `transferTicket`, if any: checked before a protocol is copied for a new one. */
export async function filingWithTicket(
  table: EricFilingRecord["table"],
  transferTicket: string,
): Promise<{ protocol_path: string | null } | undefined> {
  const rows = await select<{ protocol_path: string | null }>(
    `SELECT protocol_path FROM ${TABLES[table]} WHERE transfer_ticket = ? LIMIT 1`,
    [transferTicket.trim()],
  );
  return rows[0];
}

function protocolPlace(record: EricFilingRecord): { form: FilingProtocolForm; year: number } {
  switch (record.table) {
    case "vat":
      return { form: "ustva", year: record.filing.period.year };
    case "annual":
      return { form: record.filing.kind === "vat_return" ? "ust" : "euer", year: record.filing.year };
    case "zm":
      return { form: "zm", year: record.filing.period.year };
  }
}
