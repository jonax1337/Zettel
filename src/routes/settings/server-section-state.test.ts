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

import type { ConnectionMode } from "$lib/device/connection-mode";
import {
  applyRestart,
  askRestart,
  askUnpair,
  canChooseConnected,
  canPair,
  canRestart,
  cancelRestart,
  cancelUnpair,
  infoFromWatch,
  openingState,
  unpaired,
  type ServerSectionState,
} from "./server-section-state";

/** A run in `runningMode` as it starts: Rust keeping the same mode for the next start. */
function started(runningMode: ConnectionMode, paired = true) {
  Object.assign(rust, { next: runningMode, paired });
  return { state: { ...openingState(runningMode), paired } };
}

/** The webview's storage, where a mode chosen before Rust kept it may still lie. */
const storage = new Map<string, string>();

beforeEach(() => {
  Object.assign(rust, { next: "local", paired: true });
  storage.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  });
});

describe("openingState", () => {
  it("is local and unpaired on an install that never chose a mode", () => {
    const state = openingState("local");

    expect(state).toMatchObject({ runningMode: "local", chosenMode: "local", paired: false });
    expect(canChooseConnected(state)).toBe(false);
    expect(canRestart(state)).toBe(false);
  });

  it("stands in the running mode for the next one until it is read", () => {
    expect(openingState("connected").chosenMode).toBe("connected");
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

describe("unpairing", () => {
  it("is asked first and keeps the pairing when cancelled", () => {
    const { state } = started("local");

    const asked = askUnpair(state);
    expect(asked.unpairOpen).toBe(true);

    expect(cancelUnpair(asked)).toEqual(state);
  });

  it("closes the question before it asks for the restart, so no two dialogs are open", () => {
    const { state } = started("connected");

    const next = unpaired(askUnpair(state));

    expect(next).toMatchObject({ unpairOpen: false, restartOpen: true });
    expect(unpaired(askUnpair(started("local").state))).toMatchObject({ unpairOpen: false, restartOpen: false });
  });

  it("shows the local mode Rust chose with the unpairing and needs no restart while the app runs locally", () => {
    const { state } = started("local");

    const next = unpaired({ ...state, chosenMode: "connected" });

    expect(next).toMatchObject({ paired: false, chosenMode: "local", restartOpen: false });
    expect(canPair(next)).toBe(true);
  });

  it("asks for a restart while connected", () => {
    const { state } = started("connected");

    const next = unpaired(state);

    expect(next).toMatchObject({ paired: false, chosenMode: "local", restartOpen: true });
  });

  it("offers no new pairing until the restart when it was cancelled", () => {
    const { state } = started("connected");

    const cancelled = cancelRestart(unpaired(state));

    expect(cancelled.restartOpen).toBe(false);
    expect(canPair(cancelled)).toBe(false);
    expect(canRestart(cancelled)).toBe(true);
  });
});

describe("the restart", () => {
  it("stores the chosen mode for the next start", async () => {
    const { state } = started("local");

    await applyRestart({ ...state, chosenMode: "connected" });
    expect(rust.next).toBe("connected");

    await applyRestart({ ...state, chosenMode: "local" });
    expect(rust.next).toBe("local");
  });

  it("supersedes a mode the webview stored before Rust kept it, so no later start carries that over", async () => {
    storage.set("zettel.connection_mode", "connected");

    await applyRestart({ ...started("local").state, chosenMode: "local" });

    expect(storage.size).toBe(0);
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
    const { state } = started("connected");

    expect(canChooseConnected(state)).toBe(true);
    expect(canChooseConnected(unpaired(state))).toBe(false);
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
