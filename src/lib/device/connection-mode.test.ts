import { describe, expect, it } from "vitest";
import { setConnectionMode, storedConnectionMode } from "./connection-mode";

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
