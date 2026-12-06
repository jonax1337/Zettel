import { describe, expect, it } from "vitest";
import {
  serverDeveloperSwitch,
  setConnectionMode,
  setServerDeveloperSwitch,
  storedConnectionMode,
  type ConnectionMode,
} from "$lib/device/connection-mode";
import {
  applyRestart,
  askRestart,
  canChooseConnected,
  canPair,
  canRestart,
  cancelRestart,
  infoFromWatch,
  openingState,
  restartTarget,
  switchDeveloper,
  unpaired,
  type ServerSectionState,
} from "./server-section-state";

function memoryStore() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

/** A store as a run in `runningMode` found it: the switch on, the mode stored for the next start. */
function started(runningMode: ConnectionMode, paired = true) {
  const store = memoryStore();
  setServerDeveloperSwitch(true, store);
  setConnectionMode(runningMode, store);
  return { store, state: { ...openingState(runningMode, store), paired } };
}

describe("canRestart", () => {
  const state = (patch: Partial<ServerSectionState>) => ({ ...started("local").state, ...patch });

  it("needs a mode other than the running one", () => {
    expect(canRestart(state({ chosenMode: "local" }))).toBe(false);
    expect(canRestart(state({ runningMode: "connected", chosenMode: "connected" }))).toBe(false);
  });

  it("allows local at any time", () => {
    expect(canRestart(state({ runningMode: "connected", chosenMode: "local", paired: false }))).toBe(true);
  });

  it("allows connected only once paired", () => {
    expect(canRestart(state({ chosenMode: "connected", paired: false }))).toBe(false);
    expect(canRestart(state({ chosenMode: "connected", paired: true }))).toBe(true);
  });
});

describe("the developer switch", () => {
  it("takes effect at once when the app runs locally", () => {
    const { store, state } = started("local");

    const next = switchDeveloper({ ...state, developer: false }, false, store);

    expect(next).toMatchObject({ developer: false, leaving: false, restartOpen: false });
    expect(serverDeveloperSwitch(store)).toBe(false);
  });

  it("asks for a restart instead of switching off while connected", () => {
    const { store, state } = started("connected");

    const next = switchDeveloper({ ...state, developer: false }, false, store);

    expect(next).toMatchObject({ leaving: true, restartOpen: true });
    expect(serverDeveloperSwitch(store)).toBe(true);
    expect(storedConnectionMode(store)).toBe("connected");
  });

  it("keeps the switch on when the restart is cancelled", () => {
    const { store, state } = started("connected");
    const asked = switchDeveloper({ ...state, developer: false }, false, store);

    const next = cancelRestart(asked);

    expect(next).toMatchObject({ developer: true, leaving: false, restartOpen: false });
  });

  it("forgets that it was going off when turned on again, so a later restart does not switch it off", () => {
    const { store, state } = started("connected");
    const asked = switchDeveloper({ ...state, developer: false }, false, store);
    const dismissed = { ...asked, restartOpen: false };

    const on = switchDeveloper({ ...dismissed, developer: true }, true, store);
    applyRestart({ ...on, chosenMode: "local" }, store);

    expect(on.leaving).toBe(false);
    expect(serverDeveloperSwitch(store)).toBe(true);
    expect(storedConnectionMode(store)).toBe("local");
  });

  it("offers the stored mode again when turned on", () => {
    const { store, state } = started("connected");
    const on = switchDeveloper({ ...state, developer: true, chosenMode: "local" }, true, store);

    expect(on.chosenMode).toBe("connected");
  });
});

describe("unpairing", () => {
  it("chooses the local mode and needs no restart while the app runs locally", () => {
    const { store, state } = started("local");
    setConnectionMode("connected", store);

    const next = unpaired({ ...state, chosenMode: "connected" }, store);

    expect(next).toMatchObject({ paired: false, chosenMode: "local", restartOpen: false });
    expect(canPair(next)).toBe(true);
    expect(storedConnectionMode(store)).toBe("local");
  });

  it("asks for a restart while connected", () => {
    const { store, state } = started("connected");

    const next = unpaired(state, store);

    expect(next).toMatchObject({ paired: false, chosenMode: "local", restartOpen: true });
    expect(storedConnectionMode(store)).toBe("local");
  });

  it("offers no new pairing until the restart when it was cancelled", () => {
    const { store, state } = started("connected");

    const cancelled = cancelRestart(unpaired(state, store));

    expect(cancelled.developer).toBe(true);
    expect(canPair(cancelled)).toBe(false);
    expect(canRestart(cancelled)).toBe(true);
  });
});

describe("the restart", () => {
  it("switches the developer switch off when it was going off", () => {
    const { store, state } = started("connected");
    const asked = switchDeveloper({ ...state, developer: false }, false, store);

    applyRestart(asked, store);

    expect(restartTarget(asked)).toBe("local");
    expect(serverDeveloperSwitch(store)).toBe(false);
    expect(storedConnectionMode(store)).toBe("local");
  });

  it("applies the chosen mode otherwise", () => {
    const { store, state } = started("local");

    applyRestart({ ...state, chosenMode: "connected" }, store);
    expect(storedConnectionMode(store)).toBe("connected");
    expect(restartTarget({ ...state, chosenMode: "connected" })).toBe("connected");

    applyRestart({ ...state, chosenMode: "local" }, store);
    expect(storedConnectionMode(store)).toBe("local");
    expect(serverDeveloperSwitch(store)).toBe(true);
  });

  it("is asked for by the restart button", () => {
    expect(askRestart(started("local").state).restartOpen).toBe(true);
  });
});

describe("canChooseConnected", () => {
  it("needs a pairing, also after unpairing during a connected run", () => {
    const { store, state } = started("connected");

    expect(canChooseConnected(state)).toBe(true);
    expect(canChooseConnected(unpaired(state, store))).toBe(false);
  });
});

describe("infoFromWatch", () => {
  const INFO = { address: "https://zettel.example", name: "nas", version: "1.0.0", timeZone: "Europe/Berlin", deviceId: "d1" };

  it("shows the server the watch knows, without asking it", () => {
    expect(infoFromWatch({ state: "connected", info: INFO })).toEqual({ info: INFO, error: null });
  });

  it.each(["locked", "unreachable", "unpaired", "refused"] as const)("shows no server and the reason while the link is %s, so the device lists stay unloaded", (state) => {
    expect(infoFromWatch({ state, message: "Grund" })).toEqual({ info: null, error: "Grund" });
  });

  it("shows neither before the first answer", () => {
    expect(infoFromWatch({ state: "checking" })).toEqual({ info: null, error: null });
  });
});
