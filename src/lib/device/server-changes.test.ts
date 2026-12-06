import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listen = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

import { deliverServerChanges, followServerChanges, onServerChanges, reloadOnServerChange } from "./server-changes";

describe("server changes", () => {
  const stops: (() => void)[] = [];
  beforeEach(() => vi.stubGlobal("window", new EventTarget()));
  afterEach(() => {
    for (const stop of stops.splice(0)) stop();
    vi.unstubAllGlobals();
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

  it("are followed by listening to Rust's event before asking it to watch the server", async () => {
    const handler = vi.fn();
    stops.push(onServerChanges(handler));
    let emit: (event: { payload: { topics: string[] } }) => void = () => {};
    listen.mockImplementation(async (_name: string, callback: typeof emit) => {
      emit = callback;
      expect(invoke).not.toHaveBeenCalled();
      return () => {};
    });

    await followServerChanges();
    emit({ payload: { topics: ["invoices"] } });

    expect(listen).toHaveBeenCalledWith("core-server-changes", expect.any(Function));
    expect(invoke).toHaveBeenCalledWith("watch_core_server");
    expect(handler).toHaveBeenCalledWith(new Set(["invoices"]));
  });

  it("ask Rust to watch again on return to the window, once they are followed", async () => {
    vi.resetModules();
    const fresh = await import("./server-changes");
    listen.mockResolvedValue(() => {});
    invoke.mockResolvedValue(undefined);

    await fresh.resumeServerChanges();
    window.dispatchEvent(new Event("focus"));
    expect(invoke).not.toHaveBeenCalled();

    await fresh.followServerChanges();
    window.dispatchEvent(new Event("focus"));
    await fresh.resumeServerChanges();

    expect(invoke).toHaveBeenCalledTimes(3);
    expect(invoke).toHaveBeenLastCalledWith("watch_core_server");
  });

  it("log a failed attempt to watch again instead of passing it on", async () => {
    vi.resetModules();
    const fresh = await import("./server-changes");
    listen.mockResolvedValue(() => {});
    invoke.mockRejectedValue(new Error("not paired"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(fresh.followServerChanges()).resolves.toBeUndefined();

    expect(logged).toHaveBeenCalledWith("Following the server's changes failed", expect.any(Error));
    logged.mockRestore();
  });
});
