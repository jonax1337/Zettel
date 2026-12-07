import { describe, expect, it } from "vitest";
import { setConnectionMode, storedConnectionMode, type ConnectionMode } from "$lib/device/connection-mode";
import {
  applyRestart,
  askRestart,
  canChooseConnected,
  canPair,
  canRestart,
  cancelRestart,
  infoFromWatch,
  openingState,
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

/** A store as a run in `runningMode` found it: the mode stored for the next start is the running one. */
function started(runningMode: ConnectionMode, paired = true) {
  const store = memoryStore();
  setConnectionMode(runningMode, store);
  return { store, state: { ...openingState(runningMode, store), paired } };
}

describe("openingState", () => {
  it("is local and unpaired on an install that never chose a mode", () => {
    const state = openingState("local", memoryStore());

    expect(state).toMatchObject({ runningMode: "local", chosenMode: "local", paired: false });
    expect(canChooseConnected(state)).toBe(false);
    expect(canRestart(state)).toBe(false);
  });

  it("offers the stored mode", () => {
    expect(started("connected").state.chosenMode).toBe("connected");
  });
});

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

    expect(cancelled.restartOpen).toBe(false);
    expect(canPair(cancelled)).toBe(false);
    expect(canRestart(cancelled)).toBe(true);
  });
});

describe("the restart", () => {
  it("stores the chosen mode for the next start", () => {
    const { store, state } = started("local");

    applyRestart({ ...state, chosenMode: "connected" }, store);
    expect(storedConnectionMode(store)).toBe("connected");

    applyRestart({ ...state, chosenMode: "local" }, store);
    expect(storedConnectionMode(store)).toBe("local");
  });

  it("is asked for by the restart button and keeps the chosen mode when cancelled", () => {
    const { state } = started("local");
    const asked = askRestart({ ...state, chosenMode: "connected" });

    expect(asked.restartOpen).toBe(true);
    expect(cancelRestart(asked)).toMatchObject({ restartOpen: false, chosenMode: "connected" });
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
