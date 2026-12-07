import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Rust's side of the mode (`connection_mode.rs`): the mode of the next start, connected only with a pairing. */
const rust = vi.hoisted(() => ({ next: "local", paired: true }));
const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: { mode: string }) => {
    if (command === "next_connection_mode") return rust.next;
    if (command === "set_connection_mode" && args) {
      if (args.mode === "connected" && !rust.paired) throw "Verbunden geht erst, wenn die App mit einem Zettel Server gekoppelt ist.";
      rust.next = args.mode;
      return undefined;
    }
    throw new Error(`unexpected command ${command}`);
  }),
);
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { carryOverStoredMode, runningConnectionMode, serverDeveloperSwitch, setServerDeveloperSwitch } from "./connection-mode";

function memoryStore(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

const SWITCH_ON = { "zettel.server_developer": "1" };
const STORED_CONNECTED = { "zettel.connection_mode": "connected" };

beforeEach(() => {
  Object.assign(rust, { next: "local", paired: true });
  invoke.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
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

describe("the developer switch", () => {
  it("is off until turned on", async () => {
    const store = memoryStore();
    expect(serverDeveloperSwitch(store)).toBe(false);

    await setServerDeveloperSwitch(true, store);

    expect(serverDeveloperSwitch(store)).toBe(true);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("chooses the local mode for the next start when it goes off", async () => {
    const store = memoryStore(SWITCH_ON);
    rust.next = "connected";

    await setServerDeveloperSwitch(false, store);

    expect(serverDeveloperSwitch(store)).toBe(false);
    expect(rust.next).toBe("local");
    expect(store.items.size).toBe(0);
  });
});

describe("carrying a mode the webview stored over to Rust", () => {
  it("hands connected over once and restarts into it", async () => {
    const store = memoryStore({ ...SWITCH_ON, ...STORED_CONNECTED });

    await expect(carryOverStoredMode(store)).resolves.toBe(true);

    expect(rust.next).toBe("connected");
    expect(store.getItem("zettel.connection_mode")).toBeNull();
    expect(serverDeveloperSwitch(store)).toBe(true);
  });

  it("does nothing on the next start", async () => {
    const store = memoryStore({ ...SWITCH_ON, ...STORED_CONNECTED });
    await carryOverStoredMode(store);
    invoke.mockClear();
    vi.stubGlobal("__ZETTEL_CONNECTION_MODE__", "connected");

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(invoke).not.toHaveBeenCalled();
  });

  it("needs no restart when the run is already in that mode", async () => {
    vi.stubGlobal("__ZETTEL_CONNECTION_MODE__", "connected");
    const store = memoryStore({ ...SWITCH_ON, ...STORED_CONNECTED });

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(rust.next).toBe("connected");
  });

  it("hands local over when the developer switch was off, as the webview read it", async () => {
    const store = memoryStore(STORED_CONNECTED);
    rust.next = "connected";

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(rust.next).toBe("local");
    expect(store.items.size).toBe(0);
  });

  it("drops a connected choice Rust refuses without a pairing, so it is not asked again", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    rust.paired = false;
    const store = memoryStore({ ...SWITCH_ON, ...STORED_CONNECTED });

    await expect(carryOverStoredMode(store)).resolves.toBe(false);

    expect(rust.next).toBe("local");
    expect(store.getItem("zettel.connection_mode")).toBeNull();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("asks Rust nothing when nothing was stored", async () => {
    await expect(carryOverStoredMode(memoryStore(SWITCH_ON))).resolves.toBe(false);

    expect(invoke).not.toHaveBeenCalled();
  });
});
