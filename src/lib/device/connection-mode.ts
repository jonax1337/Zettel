/**
 * Whether the app keeps its data itself or works on a paired Zettel Server (plan 5.3). The mode is
 * read once at start (`db/use-data-source.ts`), so a change takes effect after a restart.
 */
export type ConnectionMode = "local" | "connected";

const MODE_KEY = "zettel.connection_mode";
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
