/**
 * What the settings section for the Zettel Server decides: when a restart applies the chosen mode,
 * what leaving the developer switch or unpairing while connected asks for, and what a cancelled
 * restart keeps. The component holds the state and shows it; the developer switch is kept in the same
 * store `device/connection-mode.ts` uses, the mode of the next start in Rust.
 */
import type { ConnectionView } from "$lib/device/connection-state";
import type { ServerInfo } from "$lib/device/server-types";
import {
  nextConnectionMode,
  serverDeveloperSwitch,
  setConnectionMode,
  setServerDeveloperSwitch,
  type ConnectionMode,
  type Store,
} from "$lib/device/connection-mode";

export type ServerSectionState = {
  /** The mode this run started with; a change takes effect after a restart. */
  runningMode: ConnectionMode;
  developer: boolean;
  paired: boolean;
  chosenMode: ConnectionMode;
  restartOpen: boolean;
  /** The developer switch went off during a connected run: the restart returns to the local data. */
  leaving: boolean;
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
 * Until the mode of the next start is read (`nextConnectionMode`), the running one stands for it. A
 * connected run shows the section with the switch off too: Rust started it connected, so leaving is a
 * choice here.
 */
export function openingState(
  runningMode: ConnectionMode,
  store: Store = localStorage,
): ServerSectionState {
  return {
    runningMode,
    developer: serverDeveloperSwitch(store) || runningMode === "connected",
    paired: false,
    chosenMode: runningMode,
    restartOpen: false,
    leaving: false,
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

/** The mode after the restart that the dialog asks for. */
export function restartTarget(state: ServerSectionState): ConnectionMode {
  return state.leaving ? "local" : state.chosenMode;
}

/** Switching off while connected waits for the restart; anything else takes effect at once. */
export async function switchDeveloper(
  state: ServerSectionState,
  on: boolean,
  store: Store = localStorage,
): Promise<ServerSectionState> {
  if (!on && state.runningMode === "connected") {
    return { ...state, developer: false, leaving: true, restartOpen: true };
  }
  await setServerDeveloperSwitch(on, store);
  return { ...state, developer: on, leaving: false, chosenMode: await nextConnectionMode() };
}

export function askRestart(state: ServerSectionState): ServerSectionState {
  return { ...state, restartOpen: true };
}

/** Cancelling the restart keeps the running state, so a switch that was going off stays on. */
export function cancelRestart(state: ServerSectionState): ServerSectionState {
  return { ...state, restartOpen: false, leaving: false, developer: state.developer || state.leaving };
}

/** After unpairing the next start is local; while connected it still needs the restart. */
export async function unpaired(state: ServerSectionState): Promise<ServerSectionState> {
  await setConnectionMode("local");
  const connected = state.runningMode === "connected";
  return {
    ...state,
    paired: false,
    chosenMode: "local",
    restartOpen: connected,
    pairingAfterRestart: connected,
  };
}

/** Stores what the restart applies: the switch off, or the chosen mode. */
export async function applyRestart(state: ServerSectionState, store: Store = localStorage): Promise<void> {
  if (state.leaving) await setServerDeveloperSwitch(false, store);
  else await setConnectionMode(state.chosenMode);
}
