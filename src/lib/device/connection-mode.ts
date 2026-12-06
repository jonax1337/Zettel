/**
 * Whether the app keeps its data itself or works on a paired Zettel Server (plan 5.3). Until the
 * connected mode is released (5.13) it sits behind a developer switch. The mode is read once at
 * start (`db/use-data-source.ts`), so a change takes effect after a restart.
 */
export type ConnectionMode = "local" | "connected";

const DEVELOPER_SWITCH_KEY = "zettel.server_developer";
const MODE_KEY = "zettel.connection_mode";
const ON = "1";
const CONNECTED: ConnectionMode = "connected";

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function serverDeveloperSwitch(store: Store = localStorage): boolean {
  return store.getItem(DEVELOPER_SWITCH_KEY) === ON;
}

/** Turning the switch off also returns to the local mode. */
export function setServerDeveloperSwitch(on: boolean, store: Store = localStorage): void {
  if (on) {
    store.setItem(DEVELOPER_SWITCH_KEY, ON);
  } else {
    store.removeItem(DEVELOPER_SWITCH_KEY);
    store.removeItem(MODE_KEY);
  }
}

/** The mode the next start uses; connected only while the developer switch is on. */
export function storedConnectionMode(store: Store = localStorage): ConnectionMode {
  return serverDeveloperSwitch(store) && store.getItem(MODE_KEY) === CONNECTED ? "connected" : "local";
}

export function setConnectionMode(mode: ConnectionMode, store: Store = localStorage): void {
  if (mode === CONNECTED) store.setItem(MODE_KEY, CONNECTED);
  else store.removeItem(MODE_KEY);
}
