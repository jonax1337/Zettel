import { describe, expect, it } from "vitest";
import { retireDeveloperSwitch, setConnectionMode, storedConnectionMode } from "./connection-mode";

function memoryStore(initial: Record<string, string> = {}) {
  const items = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

describe("connection mode", () => {
  it("is local until the connected mode is chosen", () => {
    const store = memoryStore();

    expect(storedConnectionMode(store)).toBe("local");

    setConnectionMode("connected", store);
    expect(storedConnectionMode(store)).toBe("connected");

    setConnectionMode("local", store);
    expect(storedConnectionMode(store)).toBe("local");
    expect(store.items.size).toBe(0);
  });

  it("reads anything but the connected mode as local", () => {
    const store = memoryStore({ "zettel.connection_mode": "remote" });

    expect(storedConnectionMode(store)).toBe("local");
  });
});

describe("retireDeveloperSwitch", () => {
  const SWITCH = "zettel.server_developer";
  const MODE = "zettel.connection_mode";

  it("keeps an install that had the switch on and chose connected connected", () => {
    const store = memoryStore({ [SWITCH]: "1", [MODE]: "connected" });

    retireDeveloperSwitch(store);

    expect(storedConnectionMode(store)).toBe("connected");
    expect(store.getItem(SWITCH)).toBeNull();
  });

  it("keeps an install that had the switch on and stayed local local", () => {
    const store = memoryStore({ [SWITCH]: "1" });

    retireDeveloperSwitch(store);

    expect(storedConnectionMode(store)).toBe("local");
    expect(store.getItem(SWITCH)).toBeNull();
  });

  it("changes nothing for an install without the switch, however often it runs", () => {
    const store = memoryStore();

    retireDeveloperSwitch(store);
    retireDeveloperSwitch(store);

    expect(storedConnectionMode(store)).toBe("local");
    expect(store.items.size).toBe(0);
  });
});
