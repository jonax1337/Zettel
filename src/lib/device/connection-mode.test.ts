import { describe, expect, it } from "vitest";
import { serverDeveloperSwitch, setConnectionMode, setServerDeveloperSwitch, storedConnectionMode } from "./connection-mode";

function memoryStore() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  };
}

describe("connection mode", () => {
  it("is local, with the developer switch off, until both are chosen", () => {
    const store = memoryStore();

    expect(serverDeveloperSwitch(store)).toBe(false);
    expect(storedConnectionMode(store)).toBe("local");

    setConnectionMode("connected", store);
    expect(storedConnectionMode(store)).toBe("local");

    setServerDeveloperSwitch(true, store);
    expect(storedConnectionMode(store)).toBe("connected");
  });

  it("returns to local when the developer switch goes off", () => {
    const store = memoryStore();
    setServerDeveloperSwitch(true, store);
    setConnectionMode("connected", store);

    setServerDeveloperSwitch(false, store);

    expect(storedConnectionMode(store)).toBe("local");
    expect(store.items.size).toBe(0);
  });

  it("reads anything but the connected mode as local", () => {
    const store = memoryStore();
    setServerDeveloperSwitch(true, store);
    store.setItem("zettel.connection_mode", "remote");

    expect(storedConnectionMode(store)).toBe("local");

    setConnectionMode("connected", store);
    setConnectionMode("local", store);
    expect(storedConnectionMode(store)).toBe("local");
  });
});
