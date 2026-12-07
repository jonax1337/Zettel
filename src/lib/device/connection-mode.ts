/**
 * Whether the app keeps its data itself or works on a paired Zettel Server (plan 5.3). The mode is
 * read once at start (`db/use-data-source.ts`), so a change takes effect after a restart.
 */
export type ConnectionMode = "local" | "connected";

const MODE_KEY = "zettel.connection_mode";
/** Until 5.13 the connected mode sat behind this developer switch. */
const RETIRED_DEVELOPER_SWITCH_KEY = "zettel.server_developer";
const CONNECTED: ConnectionMode = "connected";

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The mode the next start uses; local until a mode is chosen, which needs a pairing. */
export function storedConnectionMode(store: Store = localStorage): ConnectionMode {
  return store.getItem(MODE_KEY) === CONNECTED ? "connected" : "local";
}

export function setConnectionMode(mode: ConnectionMode, store: Store = localStorage): void {
  if (mode === CONNECTED) store.setItem(MODE_KEY, CONNECTED);
  else store.removeItem(MODE_KEY);
}

/**
 * Removes the key of the retired developer switch. The mode key alone decides now: whoever had the
 * switch on and chose connected stays connected, and every way of switching it off had cleared the
 * mode key already.
 */
export function retireDeveloperSwitch(store: Store = localStorage): void {
  store.removeItem(RETIRED_DEVELOPER_SWITCH_KEY);
}
