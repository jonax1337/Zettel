/**
 * What the settings page for the Zettel Server decides: when a restart applies the chosen mode,
 * what unpairing while connected asks for, and what a cancelled restart keeps. The component holds
 * the state and shows it; storage goes through the same store `device/connection-mode.ts` uses.
 */
import type { ConnectionView } from "$lib/device/connection-state";
import type { ServerInfo } from "$lib/device/server-types";
import {
  setConnectionMode,
  storedConnectionMode,
  type ConnectionMode,
  type Store,
} from "$lib/device/connection-mode";

export type ServerSectionState = {
  /** The mode this run started with; a change takes effect after a restart. */
  runningMode: ConnectionMode;
  paired: boolean;
  chosenMode: ConnectionMode;
  restartOpen: boolean;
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

export function openingState(
  runningMode: ConnectionMode,
  store: Store = localStorage,
): ServerSectionState {
  return {
    runningMode,
    paired: false,
    chosenMode: storedConnectionMode(store),
    restartOpen: false,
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

/** After unpairing the next start is local; while connected it still needs the restart. */
export function unpaired(state: ServerSectionState, store: Store = localStorage): ServerSectionState {
  setConnectionMode("local", store);
  const connected = state.runningMode === "connected";
  return {
    ...state,
    paired: false,
    chosenMode: "local",
    restartOpen: connected,
    pairingAfterRestart: connected,
  };
}

/** Stores the chosen mode, which the restart applies. */
export function applyRestart(state: ServerSectionState, store: Store = localStorage): void {
  setConnectionMode(state.chosenMode, store);
}
