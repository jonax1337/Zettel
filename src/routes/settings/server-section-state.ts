/**
 * What the settings page for the Zettel Server decides: when a restart applies the chosen mode,
 * what unpairing asks first and asks for while connected, and what a cancelled restart keeps. The component holds
 * the state and shows it; the mode of the next start is kept in Rust (`device/connection-mode.ts`).
 */
import type { ConnectionView } from "$lib/device/connection-state";
import type { ServerInfo } from "$lib/device/server-types";
import {
  setConnectionMode,
  type ConnectionMode,
} from "$lib/device/connection-mode";

export type ServerSectionState = {
  /** The mode this run started with; a change takes effect after a restart. */
  runningMode: ConnectionMode;
  paired: boolean;
  chosenMode: ConnectionMode;
  restartOpen: boolean;
  /** Unpairing is asked first: coming back needs a new pairing code from the server. */
  unpairOpen: boolean;
  /**
   * Unpaired during a connected run: the pages' data source is fixed to the server for this run,
   * so a new pairing could not take effect and waits for the restart.
   */
  pairingAfterRestart: boolean;
};

/**
 * What a connected run shows of the server: what the connection watch knows. Asking the server
 * itself on a page visit would count against its failed-attempt limit while this device is locked.
 */
export function infoFromWatch(view: ConnectionView): { info: ServerInfo | null; error: string | null } {
  if (view.state === "connected") return { info: view.info, error: null };
  return { info: null, error: view.state === "checking" ? null : view.message };
}

/**
 * Until the mode of the next start is read (`nextConnectionMode`), the running one stands for it.
 */
export function openingState(runningMode: ConnectionMode): ServerSectionState {
  return {
    runningMode,
    paired: false,
    chosenMode: runningMode,
    restartOpen: false,
    unpairOpen: false,
    pairingAfterRestart: false,
  };
}

/** Connected needs a pairing; local is always possible. */
export function canRestart(state: ServerSectionState): boolean {
  return (
    state.chosenMode !== state.runningMode && (state.chosenMode === "local" || state.paired)
  );
}

/** Connected is only a choice once there is a pairing to connect with. */
export function canChooseConnected(state: ServerSectionState): boolean {
  return state.paired;
}

export function canPair(state: ServerSectionState): boolean {
  return !state.paired && !state.pairingAfterRestart;
}

export function askRestart(state: ServerSectionState): ServerSectionState {
  return { ...state, restartOpen: true };
}

export function cancelRestart(state: ServerSectionState): ServerSectionState {
  return { ...state, restartOpen: false };
}

export function askUnpair(state: ServerSectionState): ServerSectionState {
  return { ...state, unpairOpen: true };
}

export function cancelUnpair(state: ServerSectionState): ServerSectionState {
  return { ...state, unpairOpen: false };
}

/**
 * After unpairing the next start is local (Rust stored that with the unpairing); while connected it still
 * needs the restart, asked once the question about unpairing is closed.
 */
export function unpaired(state: ServerSectionState): ServerSectionState {
  const connected = state.runningMode === "connected";
  return {
    ...state,
    paired: false,
    chosenMode: "local",
    unpairOpen: false,
    restartOpen: connected,
    pairingAfterRestart: connected,
  };
}

/** Stores the chosen mode, which the restart applies. */
export async function applyRestart(state: ServerSectionState): Promise<void> {
  await setConnectionMode(state.chosenMode);
}
