import { describe, expect, it, vi } from "vitest";
import type { CallResult, WireCall } from "$lib/core/codec";
import { blockedReason, guardCoreSend, nextProbeDelay, NOTHING_SENT, reloadsPagesAfter, startupChecksMayRun, type ConnectionView } from "./connection-state";
import type { ServerInfo } from "./core-server";

const INFO: ServerInfo = { address: "https://zettel.example", name: "nas", version: "1.0.0", timeZone: "Europe/Berlin", deviceId: "d1" };
const CONNECTED: ConnectionView = { state: "connected", info: INFO };
const CALLS: WireCall[] = [{ module: "db/queries", name: "createCustomer", args: "[]" }];
const RESULTS: CallResult[] = [{ ok: true, value: "1" }];

const PROBLEMS = [
  { state: "unreachable", message: "Der Zettel Server ist nicht erreichbar." },
  { state: "locked", message: "Diese Desktop-App ist am Zettel Server gesperrt." },
  { state: "unpaired", message: "Der Zettel Server kennt diese Desktop-App nicht mehr. Bitte neu koppeln." },
  { state: "refused", message: "Zu viele Fehlversuche. Später erneut versuchen." },
  { state: "versionMismatch", message: "Der Zettel Server hat Version 1.1.0, diese Desktop-App Version 1.0.0.", serverVersion: "1.1.0" },
] as const satisfies readonly ConnectionView[];

function statusOf(view: ConnectionView) {
  return { known: () => Promise.resolve(view), requestFailed: vi.fn<() => void>() };
}

describe("blockedReason", () => {
  it.each(PROBLEMS)("says why calls stay home when the link is $state", (problem) => {
    expect(blockedReason(problem)).toBe(`${NOTHING_SENT} ${problem.message}`);
  });

  it("lets calls go while connected and while the first answer is still out", () => {
    expect(blockedReason(CONNECTED)).toBeNull();
    expect(blockedReason({ state: "checking" })).toBeNull();
  });
});

describe("nextProbeDelay", () => {
  it("asks a server out of reach again soon and a connected one now and then", () => {
    expect(nextProbeDelay({ state: "unreachable", message: "" })).toBe(5_000);
    expect(nextProbeDelay(CONNECTED)).toBe(30_000);
  });

  it("asks a server of another version every minute: the token is fine and an update ends the mismatch", () => {
    expect(nextProbeDelay({ state: "versionMismatch", message: "", serverVersion: "1.1.0" })).toBe(60_000);
  });

  it.each(["locked", "unpaired", "refused", "checking"] as const)("leaves %s to the user: asking again would only be turned away", (state) => {
    const view = state === "checking" ? { state } : { state, message: "" };
    expect(nextProbeDelay(view)).toBeNull();
  });
});

describe("startupChecksMayRun", () => {
  it("runs at once on this computer's own data", () => {
    expect(startupChecksMayRun(false, { state: "checking" })).toBe(true);
  });

  it("waits for a usable link when connected, and runs when it turns up", () => {
    expect(startupChecksMayRun(true, { state: "checking" })).toBe(false);
    for (const problem of PROBLEMS) expect(startupChecksMayRun(true, problem)).toBe(false);
    expect(startupChecksMayRun(true, CONNECTED)).toBe(true);
  });
});

describe("reloadsPagesAfter", () => {
  it("starts the pages over once the link is back, so loads that were turned away run again", () => {
    expect(reloadsPagesAfter(true, false, false)).toBe(true);
  });

  it("keeps the pages while a form holds unsaved input", () => {
    expect(reloadsPagesAfter(true, false, true)).toBe(false);
  });

  it("leaves the pages alone while the link stays blocked or was never blocked", () => {
    expect(reloadsPagesAfter(true, true, false)).toBe(false);
    expect(reloadsPagesAfter(false, false, false)).toBe(false);
    expect(reloadsPagesAfter(false, true, false)).toBe(false);
  });
});

describe("guardCoreSend", () => {
  it.each(PROBLEMS)("sends nothing when the link is $state and the error names the reason", async (problem) => {
    const send = vi.fn();

    await expect(guardCoreSend(send, statusOf(problem))(CALLS)).rejects.toThrow(`${NOTHING_SENT} ${problem.message}`);

    expect(send).not.toHaveBeenCalled();
  });

  it("does not ask the server why when it stayed home itself", async () => {
    const status = statusOf(PROBLEMS[0]);

    await guardCoreSend(vi.fn(), status)(CALLS).catch(() => undefined);

    expect(status.requestFailed).not.toHaveBeenCalled();
  });

  it("passes the calls on while connected", async () => {
    const send = vi.fn().mockResolvedValue(RESULTS);

    await expect(guardCoreSend(send, statusOf(CONNECTED))(CALLS)).resolves.toBe(RESULTS);

    expect(send).toHaveBeenCalledWith(CALLS);
  });

  it("waits for the first answer before anything goes out", async () => {
    let answer!: (view: ConnectionView) => void;
    const known = new Promise<ConnectionView>((resolve) => (answer = resolve));
    const send = vi.fn().mockResolvedValue(RESULTS);

    const pending = guardCoreSend(send, { known: () => known, requestFailed: vi.fn() })(CALLS);
    await Promise.resolve();
    expect(send).not.toHaveBeenCalled();
    answer(CONNECTED);

    await expect(pending).resolves.toBe(RESULTS);
    expect(send).toHaveBeenCalledOnce();
  });

  it("keeps a call back that waited for a first answer which turned out to be a problem", async () => {
    let answer!: (view: ConnectionView) => void;
    const known = new Promise<ConnectionView>((resolve) => (answer = resolve));
    const send = vi.fn();

    const pending = guardCoreSend(send, { known: () => known, requestFailed: vi.fn() })(CALLS);
    answer(PROBLEMS[1]);

    await expect(pending).rejects.toThrow("gesperrt");
    expect(send).not.toHaveBeenCalled();
  });

  it("asks the server why a request failed as a whole, and passes the error on", async () => {
    const status = statusOf(CONNECTED);
    const send = vi.fn().mockRejectedValue(new Error("Der Zettel Server ist nicht erreichbar."));

    await expect(guardCoreSend(send, status)(CALLS)).rejects.toThrow("nicht erreichbar");

    expect(status.requestFailed).toHaveBeenCalledOnce();
  });
});
