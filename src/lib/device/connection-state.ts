/**
 * What a connected desktop app knows about its link to the Zettel Server (plan 5.9) and what it
 * does with it: while the link is not usable no core call leaves the app, and the app says why.
 * Core exports are not sorted into reads and writes, so every call waits, not only the writing ones;
 * a connected app without its server has no data to show anyway.
 */
import type { CoreSend } from "$lib/core/transport";
import type { ConnectionState } from "./server-types";

/** Before the first answer of the server. */
export type ConnectionView = ConnectionState | { state: "checking" };

/** What the guard needs of the watch that keeps the state. */
export type ConnectionStatus = {
  /** The state once the first probe is in; calls wait for it, so none goes out before it is known. */
  known(): Promise<ConnectionView>;
  /** A request failed as a whole: ask the server why. */
  requestFailed(): void;
};

/** Said first when a call stays home, so nobody takes it for a write that failed on the way. */
export const NOTHING_SENT = "Es wurde nichts an den Zettel Server gesendet.";

const PROBE_DELAY_MS: Partial<Record<ConnectionView["state"], number>> = { connected: 30_000, unreachable: 5_000, versionMismatch: 60_000 };

/** Why calls stay home, or null while they may go (connected, or not known yet). */
export function blockedReason(view: ConnectionView): string | null {
  return view.state === "connected" || view.state === "checking" ? null : `${NOTHING_SENT} ${view.message}`;
}

/**
 * When the state is asked again by itself. A locked or unknown device is turned away, and counted
 * against the address's failed attempts, each time it asks; those and a refusal wait for the user.
 * Another version is no failed attempt (the token is fine) and ends once the server or this app is
 * updated, which nobody tells the app, so it asks now and then.
 */
export function nextProbeDelay(view: ConnectionView): number | null {
  return PROBE_DELAY_MS[view.state] ?? null;
}

/**
 * The checks at start-up that read or write the data (the onboarding wizard, sealing invoices) wait
 * for a usable link when connected: through the guard they would only fail with "nothing sent".
 */
export function startupChecksMayRun(connected: boolean, view: ConnectionView): boolean {
  return !connected || view.state === "connected";
}

/**
 * Pages whose loads were turned away while calls stayed home do not recover by themselves, so they
 * start over once the link is usable again, unless a form holds input that would be lost.
 */
export function reloadsPagesAfter(wasBlocked: boolean, blocked: boolean, formsDirty: boolean): boolean {
  return wasBlocked && !blocked && !formsDirty;
}

/** Waits for the first answer of the server and throws the reason when the link is not usable: what is sent next must pass this. */
export async function requireUsableLink(status: ConnectionStatus): Promise<void> {
  const reason = blockedReason(await status.known());
  if (reason) throw new Error(reason);
}

/** The transport of a connected app, kept from sending while the link is not usable. */
export function guardCoreSend(send: CoreSend, status: ConnectionStatus): CoreSend {
  return async (calls) => {
    await requireUsableLink(status);
    try {
      return await send(calls);
    } catch (e) {
      status.requestFailed();
      throw e;
    }
  };
}
