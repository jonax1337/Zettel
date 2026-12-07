import type { PendingEricFiling } from "$lib/elster/eric";

/** What the send dialog's footer offers and whether it can close, from its state. */
export type SendDialogState = {
  busy: "validate" | "send" | "record" | "consent" | null;
  /** This dialog's send, accepted by ELSTER, while its filing is not recorded. */
  unrecorded: PendingEricFiling | null;
  /** Why sending waits for an earlier accepted send of this data set, if it does. */
  earlier: string | null;
  consented: boolean;
};

/**
 * What the footer offers: recording this dialog's send, recording an earlier one, the consent, or checking and
 * sending. Sending is offered only while no accepted send of this data set waits to be recorded: a send after it would
 * be filed as its correction, or the same return would reach ELSTER twice.
 */
export function sendDialogStep(state: SendDialogState): "record" | "earlier" | "consent" | "send" {
  if (state.unrecorded) return "record";
  if (state.earlier && state.consented) return "earlier";
  return state.consented ? "send" : "consent";
}

/**
 * Whether Escape, a click outside or the close button may close the dialog: not while something runs, and not while
 * it holds the only trace of an accepted send this computer could not keep (that one closes only by its button,
 * which says that nothing is recorded).
 */
export function closable(state: SendDialogState): boolean {
  return state.busy === null && (state.unrecorded === null || state.unrecorded.id !== null);
}
