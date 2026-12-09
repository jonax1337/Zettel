import { afterEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { deliverServerChanges, followServerChanges, onServerChanges, reloadOnServerChange } from "./server-changes";

describe("server changes", () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
    invoke.mockReset();
    listen.mockReset();
  });

  it("reload what shows a changed topic, and nothing else", () => {
    const inbox = vi.fn();
    const invoices = vi.fn();
    stops.push(reloadOnServerChange("inbox", inbox), reloadOnServerChange("invoices", invoices));

    deliverServerChanges(["inbox", "time"]);

    expect(inbox).toHaveBeenCalledTimes(1);
    expect(invoices).not.toHaveBeenCalled();
  });

  it("reach no handler after it stopped, and none for a report without topics", () => {
    const handler = vi.fn();
    const stop = onServerChanges(handler);
    deliverServerChanges([]);
    stop();
    deliverServerChanges(["customers"]);

    expect(handler).not.toHaveBeenCalled();
  });

  it("are followed once the link is usable, listening to Rust's events before asking it to watch", async () => {
    const handler = vi.fn();
    stops.push(onServerChanges(handler));
    const emitters = new Map<string, (event: { payload: unknown }) => void>();
    listen.mockImplementation(async (name: string, callback: (event: { payload: unknown }) => void) => {
      emitters.set(name, callback);
      return () => {};
    });
    invoke.mockResolvedValue(undefined);
    let connected = () => {};
    const link = { onConnected: vi.fn((listener: () => void) => ((connected = listener), () => {})), report: vi.fn() };

    await followServerChanges(link);
    expect(invoke).not.toHaveBeenCalled();
    connected();
    emitters.get("core-server-changes")!({ payload: { topics: ["invoices"] } });

    expect(invoke).toHaveBeenCalledWith("watch_core_server");
    expect(handler).toHaveBeenCalledWith(new Set(["invoices"]));
  });

  it("hand the reason a refused feed ended to the connection watch", async () => {
    const emitters = new Map<string, (event: { payload: unknown }) => void>();
    listen.mockImplementation(async (name: string, callback: (event: { payload: unknown }) => void) => {
      emitters.set(name, callback);
      return () => {};
    });
    const link = { onConnected: vi.fn(() => () => {}), report: vi.fn() };
    const locked = { state: "locked", message: "Diese Desktop-App ist am Zettel Server gesperrt." };

    await followServerChanges(link);
    emitters.get("core-server-state")!({ payload: locked });

    expect(link.report).toHaveBeenCalledWith(locked);
  });
});
