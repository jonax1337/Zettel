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
import { dataSetKey, listTenants, readSandboxFlag, type TenantEntry } from "$lib/device/data-set";
import { linkUsable } from "$lib/device/upload";
import type { PendingEricFiling, UnreadableEricFiling } from "./eric";

/**
 * Connected, a send waits for a usable link and fails with the reason without one (plan 5.9): what ELSTER
 * accepts is recorded on the server right after.
 */
export async function requireLinkForSending(): Promise<void> {
  if (isConnected()) await linkUsable();
}

const SANDBOX_KEY = "sandbox";
const TENANT_PREFIX = "tenant:";
const SERVER_PREFIX = "server:";
const DEFAULT_TENANT_ID = "default";

/**
 * The data set a send belongs to, named by what stays when it moves: a connected app's server, the sandbox, or a
 * tenant by its id (`dataSetKey` names a tenant by its database path, which changes when it is moved elsewhere).
 */
export async function sendDataSetKey(): Promise<string> {
  if (isConnected()) return dataSetKey();
  if (await readSandboxFlag()) return SANDBOX_KEY;
  const current = (await listTenants()).find((tenant) => tenant.current);
  return `${TENANT_PREFIX}${current?.id ?? DEFAULT_TENANT_ID}`;
}

/** How the dialog names the data set of a send: the tenant's label, the sandbox or the server's address. */
export function dataSetName(key: string, tenants: TenantEntry[]): string {
  if (key === SANDBOX_KEY) return "Sandbox";
  if (key.startsWith(SERVER_PREFIX)) return `Zettel Server ${key.slice(SERVER_PREFIX.length)}`;
  if (!key.startsWith(TENANT_PREFIX)) return key;
  const tenant = tenants.find((t) => t.id === key.slice(TENANT_PREFIX.length));
  return tenant ? `Datenbestand „${tenant.label}“` : "ein Datenbestand, den es auf diesem Rechner nicht mehr gibt";
}

/** Saves the protocol of a send where the user chooses; the path, or `null` when the dialog was closed. */
export function saveEricProtocol(pending: PendingEricFiling & { id: string }): Promise<string | null> {
  return device.call("eric_save_protocol", { id: pending.id });
}

/**
 * Forgets a send of another data set without recording it, after the user confirmed: its filing is then entered by
 * hand in the right data set.
 */
export function discardPendingEricFiling(pending: PendingEricFiling & { id: string }): Promise<void> {
  return device.call("eric_forget_filing", { id: pending.id });
}

/**
 * The accepted sends whose filing is not recorded yet: those of the open data set, those of another one (a tenant,
 * the sandbox, a server this app was paired with before), which are recorded only where they belong, and those Rust
 * cannot read.
 */
export async function pendingEricFilings(): Promise<{
  mine: PendingEricFiling[];
  elsewhere: PendingEricFiling[];
  unreadable: UnreadableEricFiling[];
}> {
  const [dataSet, { filings, unreadable }] = await Promise.all([sendDataSetKey(), device.call("eric_pending_filings")]);
  return {
    mine: filings.filter((filing) => filing.dataSet === dataSet),
    elsewhere: filings.filter((filing) => filing.dataSet !== dataSet),
    unreadable,
  };
}

const HELD = "Diese Abgabe vermerkt gerade ein anderes Fenster von Zettel. Versuche es gleich noch einmal.";

/**
 * Records the filing of one accepted send, then has Rust forget it. A kept send is claimed first, so two windows or
 * two Zettel on this computer never record it (and send its protocol) at once. Returns whether it recorded (false: it
 * was already).
 */
export async function recordPendingEricFiling(pending: PendingEricFiling): Promise<boolean> {
  const { id } = pending;
  if (id === null) return recordFiling(pending);
  const claim = await device.call("eric_claim_filing", { id });
  if (claim === "gone") return false;
  if (claim === "held") throw new Error(HELD);
  let recorded: boolean;
  try {
    recorded = await recordFiling(pending);
  } catch (error) {
    await device.call("eric_release_filing", { id }).catch(() => {});
    throw error;
  }
  try {
    await device.call("eric_forget_filing", { id });
  } catch (error) {
    // The filing is recorded: the next round finds its ticket recorded and forgets the send then.
    console.warn("[eric] a recorded send could not be forgotten", error);
    await device.call("eric_release_filing", { id }).catch(() => {});
  }
  return recorded;
}

async function recordFiling(pending: PendingEricFiling): Promise<boolean> {
  return recordEricFiling(pending.record, {
    transferTicket: pending.transferTicket,
    acceptedAt: pending.acceptedAt,
    protocolSource: await protocolSource(pending),
  });
}

/** Where the core finds the protocol: the kept file, or connected its copy on the server, sent anew on every try. */
async function protocolSource(pending: PendingEricFiling): Promise<string | null> {
  if (pending.protocolPath === null || pending.id === null) return null;
  if (!isConnected()) return pending.protocolPath;
  await linkUsable();
  return (await device.call("eric_upload_protocol", { id: pending.id })).path;
}

/**
 * How a round of recording ended: how many filings it recorded, the sends it could not record with the reason, the
 * sends of another data set, which it left alone, and the sends Rust could not read.
 */
export type PendingOutcome = {
  recorded: number;
  failed: { pending: PendingEricFiling; error: unknown }[];
  elsewhere: PendingEricFiling[];
  unreadable: UnreadableEricFiling[];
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
  const { mine, elsewhere, unreadable } = await pendingEricFilings();
  const outcome: PendingOutcome = { recorded: 0, failed: [], elsewhere, unreadable };
  for (const pending of mine) {
    try {
      if (await recordPendingEricFiling(pending)) outcome.recorded++;
    } catch (error) {
      outcome.failed.push({ pending, error });
    }
  }
  return outcome;
}
