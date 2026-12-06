/**
 * Records the sends ELSTER accepted (plan 5.12). The filing is a core call, which a connected app makes on the
 * Zettel Server, and the link can be gone right after ELSTER accepted a return; so Rust keeps every accepted send
 * on this computer before the dialog hears of it (`src-tauri/src/eric/pending.rs`), and this module records it
 * where the data lives: in the dialog right after the send, at every start, and whenever the link to the server
 * is usable again. `recordEricFiling` records a transfer ticket once, so a try whose answer got lost can be
 * repeated. Only after that does Rust forget the send.
 *
 * ERiC's protocol goes to the documents folder of the data set: locally the core copies the kept file, connected
 * Rust sends it to the server first (`eric_upload_protocol`, by the send's id; the webview names no file).
 */
import { isConnected } from "$lib/core/transport";
import { recordEricFiling } from "$lib/db/eric-filings";
import { device } from "$lib/device/commands";
import { dataSetKey } from "$lib/device/data-set";
import { linkUsable } from "$lib/device/upload";
import type { PendingEricFiling } from "./eric";

/**
 * Connected, a send waits for a usable link and fails with the reason without one (plan 5.9): what ELSTER
 * accepts is recorded on the server right after.
 */
export async function requireLinkForSending(): Promise<void> {
  if (isConnected()) await linkUsable();
}

/**
 * The accepted sends whose filing is not recorded yet: those of the open data set, and those of another one (a
 * tenant, the sandbox, a server this app was paired with before), which are recorded only where they belong.
 */
export async function pendingEricFilings(): Promise<{ mine: PendingEricFiling[]; elsewhere: PendingEricFiling[] }> {
  const [dataSet, pending] = await Promise.all([dataSetKey(), device.call("eric_pending_filings")]);
  return {
    mine: pending.filter((filing) => filing.dataSet === dataSet),
    elsewhere: pending.filter((filing) => filing.dataSet !== dataSet),
  };
}

/** Records the filing of one accepted send, then has Rust forget it. Returns whether it recorded (false: it was already). */
export async function recordPendingEricFiling(pending: PendingEricFiling): Promise<boolean> {
  const recorded = await recordEricFiling(pending.record, {
    transferTicket: pending.transferTicket,
    acceptedAt: pending.acceptedAt,
    protocolSource: await protocolSource(pending),
  });
  if (pending.id !== null) await device.call("eric_forget_filing", { id: pending.id });
  return recorded;
}

/** Where the core finds the protocol: the kept file, or connected its copy on the server, sent anew on every try. */
async function protocolSource(pending: PendingEricFiling): Promise<string | null> {
  if (pending.protocolPath === null || pending.id === null) return null;
  if (!isConnected()) return pending.protocolPath;
  await linkUsable();
  return (await device.call("eric_upload_protocol", { id: pending.id })).path;
}

/**
 * How a round of recording ended: how many filings it recorded, the sends it could not record with the reason, and
 * the sends of another data set, which it left alone.
 */
export type PendingOutcome = {
  recorded: number;
  failed: { pending: PendingEricFiling; error: unknown }[];
  elsewhere: PendingEricFiling[];
};

let running: Promise<PendingOutcome> | null = null;

/**
 * Records every accepted send of the open data set that is still pending, one after the other. A second call while
 * a round runs gets that round, so two triggers never send the same protocol twice.
 */
export function recordPendingEricFilings(): Promise<PendingOutcome> {
  running ??= recordAll().finally(() => (running = null));
  return running;
}

async function recordAll(): Promise<PendingOutcome> {
  const { mine, elsewhere } = await pendingEricFilings();
  const outcome: PendingOutcome = { recorded: 0, failed: [], elsewhere };
  for (const pending of mine) {
    try {
      if (await recordPendingEricFiling(pending)) outcome.recorded++;
    } catch (error) {
      outcome.failed.push({ pending, error });
    }
  }
  return outcome;
}
