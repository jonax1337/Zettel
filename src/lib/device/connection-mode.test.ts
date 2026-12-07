import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Rust's side of the mode (`connection_mode.rs`, `core_server.rs`): the mode of the next start, connected only
 * with a pairing, and whether this run chose one, which a carried-over mode does not replace.
 */
const rust = vi.hoisted(() => ({ next: "local", paired: true, chosen: false, keyStore: null as Promise<void> | null }));
const invoke = vi.hoisted(() => {
  async function allowed(mode: string) {
    if (mode !== "connected") return;
    // A key store that waits (locked, asking for a password) holds a connected choice until it answers.
    if (rust.keyStore) await rust.keyStore;
    if (!rust.paired) throw "Verbunden geht erst, wenn die App mit einem Zettel Server gekoppelt ist.";
  }
  return vi.fn(async (command: string, args?: { mode: string }) => {
    if (command === "next_connection_mode") return rust.next;
    if (command === "set_connection_mode" && args) {
      await allowed(args.mode);
      Object.assign(rust, { next: args.mode, chosen: true });
      return undefined;
    }
    if (command === "carry_over_connection_mode" && args) {
      await allowed(args.mode);
      if (rust.chosen) return false;
      Object.assign(rust, { next: args.mode, chosen: true });
      return true;
    }
    throw new Error(`unexpected command ${command}`);
  });
});
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const relaunchApp = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("./relaunch", () => ({ relaunchApp }));

import {
  CARRY_OVER_WAIT_MS,
  carryOverStoredMode,
  runningConnectionMode,
  setConnectionMode,
  startAfterCarryOver,
} from "./connection-mode";

function memoryStore(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

const STORED_CONNECTED = { "zettel.connection_mode": "connected" };

beforeEach(() => {
  Object.assign(rust, { next: "local", paired: true, chosen: false, keyStore: null });
  invoke.mockClear();
  relaunchApp.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the running mode", () => {
  it("is the one Rust published before the first script", () => {
    vi.stubGlobal("__ZETTEL_CONNECTION_MODE__", "connected");

    expect(runningConnectionMode()).toBe("connected");
  });

  it("is local without one, as outside the desktop app, and for anything but connected", () => {
    expect(runningConnectionMode()).toBe("local");

    vi.stubGlobal("__ZETTEL_CONNECTION_MODE__", "remote");
    expect(runningConnectionMode()).toBe("local");
  });
});

describe("carrying a mode the webview stored over to Rust", () => {
  it("hands connected over once and restarts into it", async () => {
    const store = memoryStore(STORED_CONNECTED);

    await expect(carryOverStoredMode(store)).resolves.toBe(true);

    expect(rust.next).toBe("connected");
    expect(store.items.size).toBe(0);
  });

  it("does nothing on the next start", async () => {
    const store = memoryStore(STORED_CONNECTED);
    await carryOverStoredMode(store);
    invoke.mockClear();
    vi.stubGlobal("__ZETTEL_CONNECTION_MODE__", "connected");

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(invoke).not.toHaveBeenCalled();
  });

  it("needs no restart when the run is already in that mode", async () => {
    vi.stubGlobal("__ZETTEL_CONNECTION_MODE__", "connected");

    await expect(carryOverStoredMode(memoryStore(STORED_CONNECTED))).resolves.toBe(false);

    expect(rust.next).toBe("connected");
  });

  it("hands anything but connected over as local", async () => {
    const store = memoryStore({ "zettel.connection_mode": "remote" });
    rust.next = "connected";

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(rust.next).toBe("local");
    expect(store.items.size).toBe(0);
  });

  it("drops a connected choice Rust refuses without a pairing, so it is not asked again", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    rust.paired = false;
    const store = memoryStore(STORED_CONNECTED);

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(rust.next).toBe("local");
    expect(store.items.size).toBe(0);
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("does not replace a mode chosen in this run", async () => {
    await setConnectionMode("local", memoryStore());
    const store = memoryStore(STORED_CONNECTED);

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(rust.next).toBe("local");
    expect(store.items.size).toBe(0);
  });

  it("asks Rust nothing when nothing was stored", async () => {
    await expect(carryOverStoredMode(memoryStore({ "zettel.server_developer": "1" }))).resolves.toBe(false);

    expect(invoke).not.toHaveBeenCalled();
  });
});

describe("starting the app", () => {
  it("restarts into the carried-over mode instead of starting this run", async () => {
    const start = vi.fn();

    await startAfterCarryOver(start, memoryStore(STORED_CONNECTED));

    expect(relaunchApp).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });

  it("starts this run when it already is in the chosen mode", async () => {
    const start = vi.fn();

    await startAfterCarryOver(start, memoryStore());

    expect(start).toHaveBeenCalledOnce();
    expect(relaunchApp).not.toHaveBeenCalled();
  });

  it("starts this run in its mode when the key store does not answer in time, and keeps the choice", async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let answer = () => {};
    rust.keyStore = new Promise((resolve) => (answer = resolve));
    const store = memoryStore(STORED_CONNECTED);
    const start = vi.fn();

    const outcome = startAfterCarryOver(start, store, CARRY_OVER_WAIT_MS);
    await vi.advanceTimersByTimeAsync(CARRY_OVER_WAIT_MS - 1);
    expect(start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    await expect(outcome).resolves.toBe("waited");
    expect(start).toHaveBeenCalledOnce();
    expect(store.items.get("zettel.connection_mode")).toBe("connected");
    expect(rust.next).toBe("local");

    // A key store that answers late still takes the choice for the next start, but this run does not restart.
    answer();
    await vi.runAllTimersAsync();
    expect(rust.next).toBe("connected");
    expect(relaunchApp).not.toHaveBeenCalled();
    expect(start).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("keeps a mode the user chose while the key store waited, and forgets the stored one", async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let answer = () => {};
    rust.keyStore = new Promise((resolve) => (answer = resolve));
    const store = memoryStore(STORED_CONNECTED);
    const outcome = startAfterCarryOver(vi.fn(), store, CARRY_OVER_WAIT_MS);
    await vi.advanceTimersByTimeAsync(CARRY_OVER_WAIT_MS);
    await expect(outcome).resolves.toBe("waited");

    await setConnectionMode("local", store);
    expect(store.items.size).toBe(0);
    answer();
    await vi.runAllTimersAsync();

    expect(rust.next).toBe("local");
    expect(relaunchApp).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it("reports how it started", async () => {
    await expect(startAfterCarryOver(vi.fn(), memoryStore())).resolves.toBe("started");
    await expect(startAfterCarryOver(vi.fn(), memoryStore(STORED_CONNECTED))).resolves.toBe("restarting");
  });

  it("starts this run after all when the restart fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    relaunchApp.mockRejectedValueOnce(new Error("kein Neustart"));
    const start = vi.fn();

    await startAfterCarryOver(start, memoryStore(STORED_CONNECTED));

    expect(start).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });
});
