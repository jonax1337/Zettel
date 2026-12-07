/**
 * Whether the app keeps its data itself or works on a paired Zettel Server (plan 5.3). Rust decides the
 * mode of a run at its start and builds the app for it, connected without any SQL for the webview
 * (`src-tauri/src/connection_mode.rs`); the webview reads that mode and chooses the one of the next
 * start. Until the connected mode is released (5.13) it sits behind a developer switch.
 */
import { device } from "./commands";

export type ConnectionMode = "local" | "connected";

const DEVELOPER_SWITCH_KEY = "zettel.server_developer";
/** Where the webview kept the mode before Rust did; read once, to carry the choice over. */
const STORED_MODE_KEY = "zettel.connection_mode";
const ON = "1";
const CONNECTED: ConnectionMode = "connected";

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

declare global {
  /** Set by Rust before the first script of the page runs. */
  var __ZETTEL_CONNECTION_MODE__: ConnectionMode | undefined;
}

/** The mode Rust started this run with; local outside the desktop app. */
export function runningConnectionMode(): ConnectionMode {
  return globalThis.__ZETTEL_CONNECTION_MODE__ === CONNECTED ? CONNECTED : "local";
}

/** The mode the next start uses. */
export function nextConnectionMode(): Promise<ConnectionMode> {
  return device.call("next_connection_mode");
}

/** Takes effect at the next start; Rust refuses connected without a pairing. */
export function setConnectionMode(mode: ConnectionMode): Promise<void> {
  return device.call("set_connection_mode", { mode });
}

export function serverDeveloperSwitch(store: Store = localStorage): boolean {
  return store.getItem(DEVELOPER_SWITCH_KEY) === ON;
}

/** Turning the switch off also chooses the local mode for the next start. */
export async function setServerDeveloperSwitch(on: boolean, store: Store = localStorage): Promise<void> {
  if (on) {
    store.setItem(DEVELOPER_SWITCH_KEY, ON);
  } else {
    await setConnectionMode("local");
    store.removeItem(DEVELOPER_SWITCH_KEY);
  }
}

/**
 * Hands a mode the webview stored itself before Rust kept it over to Rust, once: connected only with
 * the developer switch on, as it was read then. True when this run started in the other mode and has
 * to restart into it.
 */
export async function carryOverStoredMode(store: Store = localStorage): Promise<boolean> {
  const stored = store.getItem(STORED_MODE_KEY);
  if (stored === null) return false;
  const mode: ConnectionMode = serverDeveloperSwitch(store) && stored === CONNECTED ? CONNECTED : "local";
  try {
    await setConnectionMode(mode);
  } catch (e) {
    console.error(`The stored connection mode "${stored}" was not carried over`, e);
    store.removeItem(STORED_MODE_KEY);
    return false;
  }
  store.removeItem(STORED_MODE_KEY);
  return mode !== runningConnectionMode();
}
