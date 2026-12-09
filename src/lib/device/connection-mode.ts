/**
 * Whether the app keeps its data itself or works on a paired Zettel Server (plan 5.3). Rust decides the
 * mode of a run at its start and builds the app for it, connected without any SQL for the webview
 * (`src-tauri/src/connection_mode.rs`); the webview reads that mode and chooses the one of the next
 * start, which takes effect after a restart.
 */
import { device } from "./commands";
import { relaunchApp } from "./relaunch";

export type ConnectionMode = "local" | "connected";

/** Where the webview kept the mode before Rust did; read once, to carry the choice over. */
const STORED_MODE_KEY = "zettel.connection_mode";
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

/**
 * Takes effect at the next start; Rust refuses connected without a pairing. A mode the webview stored
 * before Rust kept it is older than this choice, so no later start carries it over.
 */
export async function setConnectionMode(mode: ConnectionMode, store: Store = localStorage): Promise<void> {
  await device.call("set_connection_mode", { mode });
  store.removeItem(STORED_MODE_KEY);
}

/**
 * Hands a mode the webview stored itself before Rust kept it over to Rust, once; Rust keeps a mode
 * chosen in this run instead (it is newer). True when this run started in the other mode and has to
 * restart into it.
 */
export async function carryOverStoredMode(store: Store = localStorage): Promise<boolean> {
  const stored = store.getItem(STORED_MODE_KEY);
  if (stored === null) return false;
  const mode: ConnectionMode = stored === CONNECTED ? CONNECTED : "local";
  let carried: boolean;
  try {
    carried = await device.call("carry_over_connection_mode", { mode });
  } catch (e) {
    console.error(`The stored connection mode "${stored}" was not carried over`, e);
    store.removeItem(STORED_MODE_KEY);
    return false;
  }
  store.removeItem(STORED_MODE_KEY);
  return carried && mode !== runningConnectionMode();
}

/**
 * How long the start waits for Rust to take the carried-over mode. Rust reads the key store for it, and a
 * locked one can wait for the user; the window stays hidden until the app is mounted.
 */
export const CARRY_OVER_WAIT_MS = 10_000;

/**
 * `waited`: the carry-over did not answer in time and this run started in its mode. A late answer still takes
 * the stored mode for the next start unless the user chose one first; until it answers, the stored mode stays.
 */
export type StartOutcome = "started" | "restarting" | "waited";

const WAITED = Symbol("waited");

/**
 * Runs `start` (mounting the app) unless this run first has to restart into the mode carried over: a
 * run in the other mode would do its start-up work (auto-backup, sealing, onboarding) on data the next
 * run does not use. When the restart fails, or the carry-over takes longer than `waitMs`, this run starts
 * after all.
 */
export async function startAfterCarryOver(
  start: () => void,
  store: Store = localStorage,
  waitMs = CARRY_OVER_WAIT_MS,
): Promise<StartOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = new Promise<typeof WAITED>((resolve) => {
    timer = setTimeout(() => resolve(WAITED), waitMs);
  });
  const carried = await Promise.race([carryOverStoredMode(store), waited]);
  clearTimeout(timer);
  if (carried === WAITED) {
    console.error(`The connection mode was not carried over within ${waitMs} ms; starting in the mode of this run`);
    start();
    return "waited";
  }
  if (carried) {
    try {
      await relaunchApp();
      return "restarting";
    } catch (e) {
      console.error("Restarting into the carried-over connection mode failed", e);
    }
  }
  start();
  return "started";
}
