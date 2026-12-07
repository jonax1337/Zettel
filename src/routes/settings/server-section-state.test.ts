import { beforeEach, describe, expect, it, vi } from "vitest";

/** Rust's side of the mode (`connection_mode.rs`): the mode of the next start, connected only with a pairing. */
const rust = vi.hoisted(() => ({ next: "local", paired: true }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: { mode: string }) => {
    if (command === "next_connection_mode") return rust.next;
    if (command === "set_connection_mode" && args) {
      if (args.mode === "connected" && !rust.paired) throw "Verbunden geht erst, wenn die App mit einem Zettel Server gekoppelt ist.";
      rust.next = args.mode;
      return undefined;
    }
    throw new Error(`unexpected command ${command}`);
  },
}));

import { serverDeveloperSwitch, type ConnectionMode } from "$lib/device/connection-mode";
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

/** A run in `runningMode` as it starts: the switch on, Rust keeping the same mode for the next start. */
function started(runningMode: ConnectionMode, paired = true) {
  const store = memoryStore();
  store.setItem("zettel.server_developer", "1");
  Object.assign(rust, { next: runningMode, paired });
  return { store, state: { ...openingState(runningMode, store), paired } };
}

beforeEach(() => Object.assign(rust, { next: "local", paired: true }));

describe("openingState", () => {
  it("stands in the running mode for the next one until it is read", async () => {
    expect(openingState("local", memoryStore())).toMatchObject({ chosenMode: "local", developer: false });
  });

  it("shows the section of a connected run even with the switch off, so leaving stays a choice", async () => {
    expect(openingState("connected", memoryStore())).toMatchObject({ chosenMode: "connected", developer: true });
  });
});

describe("canRestart", () => {
  const state = (patch: Partial<ServerSectionState>) => ({ ...started("local").state, ...patch });

  it("needs a mode other than the running one", async () => {
    expect(canRestart(state({ chosenMode: "local" }))).toBe(false);
    expect(canRestart(state({ runningMode: "connected", chosenMode: "connected" }))).toBe(false);
  });

  it("allows local at any time", async () => {
    expect(canRestart(state({ runningMode: "connected", chosenMode: "local", paired: false }))).toBe(true);
  });

  it("allows connected only once paired", async () => {
    expect(canRestart(state({ chosenMode: "connected", paired: false }))).toBe(false);
    expect(canRestart(state({ chosenMode: "connected", paired: true }))).toBe(true);
  });
});

describe("the developer switch", () => {
  it("takes effect at once when the app runs locally", async () => {
    const { store, state } = started("local");

    const next = await switchDeveloper({ ...state, developer: false }, false, store);

    expect(next).toMatchObject({ developer: false, leaving: false, restartOpen: false });
    expect(serverDeveloperSwitch(store)).toBe(false);
  });

  it("asks for a restart instead of switching off while connected", async () => {
    const { store, state } = started("connected");

    const next = await switchDeveloper({ ...state, developer: false }, false, store);

    expect(next).toMatchObject({ leaving: true, restartOpen: true });
    expect(serverDeveloperSwitch(store)).toBe(true);
    expect(rust.next).toBe("connected");
  });

  it("keeps the switch on when the restart is cancelled", async () => {
    const { store, state } = started("connected");
    const asked = await switchDeveloper({ ...state, developer: false }, false, store);

    const next = cancelRestart(asked);

    expect(next).toMatchObject({ developer: true, leaving: false, restartOpen: false });
  });

  it("forgets that it was going off when turned on again, so a later restart does not switch it off", async () => {
    const { store, state } = started("connected");
    const asked = await switchDeveloper({ ...state, developer: false }, false, store);
    const dismissed = { ...asked, restartOpen: false };

    const on = await switchDeveloper({ ...dismissed, developer: true }, true, store);
    await applyRestart({ ...on, chosenMode: "local" }, store);

    expect(on.leaving).toBe(false);
    expect(serverDeveloperSwitch(store)).toBe(true);
    expect(rust.next).toBe("local");
  });

  it("offers the stored mode again when turned on", async () => {
    const { store, state } = started("connected");
    const on = await switchDeveloper({ ...state, developer: true, chosenMode: "local" }, true, store);

    expect(on.chosenMode).toBe("connected");
  });
});

describe("unpairing", () => {
  it("chooses the local mode and needs no restart while the app runs locally", async () => {
    const { state } = started("local");
    rust.next = "connected";

    const next = await unpaired({ ...state, chosenMode: "connected" });

    expect(next).toMatchObject({ paired: false, chosenMode: "local", restartOpen: false });
    expect(canPair(next)).toBe(true);
    expect(rust.next).toBe("local");
  });

  it("asks for a restart while connected", async () => {
    const { state } = started("connected");

    const next = await unpaired(state);

    expect(next).toMatchObject({ paired: false, chosenMode: "local", restartOpen: true });
    expect(rust.next).toBe("local");
  });

  it("offers no new pairing until the restart when it was cancelled", async () => {
    const { state } = started("connected");

    const cancelled = cancelRestart(await unpaired(state));

    expect(cancelled.developer).toBe(true);
    expect(canPair(cancelled)).toBe(false);
    expect(canRestart(cancelled)).toBe(true);
  });
});

describe("the restart", () => {
  it("switches the developer switch off when it was going off", async () => {
    const { store, state } = started("connected");
    const asked = await switchDeveloper({ ...state, developer: false }, false, store);

    await applyRestart(asked, store);

    expect(restartTarget(asked)).toBe("local");
    expect(serverDeveloperSwitch(store)).toBe(false);
    expect(rust.next).toBe("local");
  });

  it("applies the chosen mode otherwise", async () => {
    const { store, state } = started("local");

    await applyRestart({ ...state, chosenMode: "connected" }, store);
    expect(rust.next).toBe("connected");
    expect(restartTarget({ ...state, chosenMode: "connected" })).toBe("connected");

    await applyRestart({ ...state, chosenMode: "local" }, store);
    expect(rust.next).toBe("local");
    expect(serverDeveloperSwitch(store)).toBe(true);
  });

  it("is asked for by the restart button", async () => {
    expect(askRestart(started("local").state).restartOpen).toBe(true);
  });
});

describe("canChooseConnected", () => {
  it("needs a pairing, also after unpairing during a connected run", async () => {
    const { state } = started("connected");

    expect(canChooseConnected(state)).toBe(true);
    expect(canChooseConnected(await unpaired(state))).toBe(false);
  });
});

describe("infoFromWatch", () => {
  const INFO = { address: "https://zettel.example", name: "nas", version: "1.0.0", timeZone: "Europe/Berlin", deviceId: "d1" };

  it("shows the server the watch knows, without asking it", async () => {
    expect(infoFromWatch({ state: "connected", info: INFO })).toEqual({ info: INFO, error: null });
  });

  it.each(["locked", "unreachable", "unpaired", "refused"] as const)("shows no server and the reason while the link is %s, so the device lists stay unloaded", (state) => {
    expect(infoFromWatch({ state, message: "Grund" })).toEqual({ info: null, error: "Grund" });
  });

  it("shows neither before the first answer", async () => {
    expect(infoFromWatch({ state: "checking" })).toEqual({ info: null, error: null });
  });
});
