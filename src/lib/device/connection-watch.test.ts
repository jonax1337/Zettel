import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionWatch } from "./connection-watch.svelte";
import type { ConnectionState, ServerInfo } from "./core-server";

const INFO: ServerInfo = { address: "https://zettel.example", name: "nas", version: "1.0.0", timeZone: null, deviceId: "d1" };
const CONNECTED: ConnectionState = { state: "connected", info: INFO };
const UNREACHABLE: ConnectionState = { state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." };
const LOCKED: ConnectionState = { state: "locked", message: "Diese Desktop-App ist am Zettel Server gesperrt." };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("ConnectionWatch", () => {
  it("asks nothing until it is started, and calls wait for the first answer", async () => {
    const probe = vi.fn().mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);
    const known = vi.fn();
    void watch.known().then(known);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).not.toHaveBeenCalled();
    expect(known).not.toHaveBeenCalled();
    expect(watch.view).toEqual({ state: "checking" });

    watch.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(known).toHaveBeenCalledWith(CONNECTED);
    expect(watch.view).toEqual(CONNECTED);
  });

  it("starts once however often it is told to", async () => {
    const probe = vi.fn().mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);

    watch.start();
    watch.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(probe).toHaveBeenCalledOnce();
  });

  it("asks a server out of reach again every few seconds until it answers", async () => {
    const probe = vi.fn().mockResolvedValueOnce(UNREACHABLE).mockResolvedValueOnce(UNREACHABLE).mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);

    watch.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(watch.view.state).toBe("unreachable");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(watch.view.state).toBe("unreachable");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(watch.view).toEqual(CONNECTED);
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it("checks a connected link now and then", async () => {
    const probe = vi.fn().mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);

    watch.start();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(probe).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);

    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("asks a server of another version every minute and picks up its update", async () => {
    const OTHER_VERSION: ConnectionState = { state: "versionMismatch", message: "Andere Version.", serverVersion: "1.1.0" };
    const probe = vi.fn().mockResolvedValueOnce(OTHER_VERSION).mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);

    watch.start();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(watch.view).toEqual(OTHER_VERSION);
    await vi.advanceTimersByTimeAsync(1);

    expect(watch.view).toEqual(CONNECTED);
  });

  it("stops asking by itself once the device is locked, since each question would be turned away", async () => {
    const probe = vi.fn().mockResolvedValue(LOCKED);
    const watch = new ConnectionWatch(probe);

    watch.start();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    watch.refreshIfPolling();
    await vi.advanceTimersByTimeAsync(0);

    expect(probe).toHaveBeenCalledOnce();
    expect(watch.view).toEqual(LOCKED);
  });

  it("asks a locked device again when the user retries, and picks up the unlock", async () => {
    const probe = vi.fn().mockResolvedValueOnce(LOCKED).mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);
    watch.start();
    await vi.advanceTimersByTimeAsync(0);

    await watch.refresh();

    expect(watch.view).toEqual(CONNECTED);
  });

  it("lets callers that arrive during a question share its answer", async () => {
    let answer!: (state: ConnectionState) => void;
    const probe = vi.fn().mockImplementation(() => new Promise<ConnectionState>((resolve) => (answer = resolve)));
    const watch = new ConnectionWatch(probe);
    watch.start();

    watch.requestFailed();
    watch.requestFailed();
    answer(CONNECTED);
    await vi.advanceTimersByTimeAsync(0);

    expect(probe).toHaveBeenCalledOnce();
  });

  it("restarts the wait when a question is asked in between", async () => {
    const probe = vi.fn().mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);
    watch.start();
    await vi.advanceTimersByTimeAsync(20_000);

    await watch.refresh();
    await vi.advanceTimersByTimeAsync(29_999);

    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("reads a command that fails itself as a refusal with its message", async () => {
    const watch = new ConnectionWatch(vi.fn().mockRejectedValue(new Error("IPC kaputt")));

    watch.start();
    await vi.advanceTimersByTimeAsync(0);

    expect(watch.view).toEqual({ state: "refused", message: "IPC kaputt" });
  });

  it("tells who waits for a usable link each time it becomes usable, and only then", async () => {
    const probe = vi.fn().mockResolvedValueOnce(UNREACHABLE).mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);
    const connected = vi.fn();
    watch.onConnected(connected);

    watch.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(connected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(connected).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(connected).toHaveBeenCalledOnce();

    watch.report(LOCKED);
    await watch.refresh();
    expect(connected).toHaveBeenCalledTimes(2);
  });

  it("tells a listener that comes when the link is usable at once", async () => {
    const watch = new ConnectionWatch(vi.fn().mockResolvedValue(CONNECTED));
    watch.start();
    await vi.advanceTimersByTimeAsync(0);
    const connected = vi.fn();

    watch.onConnected(connected);

    expect(connected).toHaveBeenCalledOnce();
  });

  it("shows a reported state at once and, for a locked device, stops asking", async () => {
    const probe = vi.fn().mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);
    watch.start();
    await vi.advanceTimersByTimeAsync(0);

    watch.report(LOCKED);
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(watch.view).toEqual(LOCKED);
    expect(probe).toHaveBeenCalledOnce();
  });

  it("keeps the state a listener reports as the link becomes usable", async () => {
    const probe = vi.fn().mockResolvedValue(CONNECTED);
    const watch = new ConnectionWatch(probe);
    watch.onConnected(() => watch.report(LOCKED));

    watch.start();
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(watch.view).toEqual(LOCKED);
    expect(probe).toHaveBeenCalledOnce();
  });
});
