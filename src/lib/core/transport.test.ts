import { afterEach, describe, expect, it, vi } from "vitest";
import { decode, encode, MAX_CORE_BODY_BYTES, MAX_CORE_CALLS, type CallResult, type WireCall } from "./codec";
import { connectable, LOCAL_ONLY_MESSAGE, localOnly, useCoreTransport, type CoreSend } from "./transport";

/** A server that answers every call with its decoded arguments, and the requests it got. */
function echoServer() {
  const requests: WireCall[][] = [];
  const send: CoreSend = async (calls) => {
    requests.push(calls);
    return calls.map((call): CallResult => ({ ok: true, value: encode(decode<unknown[]>(call.args)) }));
  };
  return { requests, send };
}

const local = vi.fn(async (...args: unknown[]) => ["lokal", ...args]);
const echo = connectable({ listCustomers: local }, "db/queries", "listCustomers");

afterEach(() => {
  useCoreTransport(null);
  local.mockClear();
});

describe("core calls", () => {
  it("run locally without a transport", async () => {
    expect(await echo("a")).toEqual(["lokal", "a"]);
  });

  it("go to the server once connected, with their arguments as the core gets them", async () => {
    const server = echoServer();
    useCoreTransport(server.send);

    expect(await echo(new Map([[1, "x"]]), undefined)).toEqual([new Map([[1, "x"]]), undefined]);
    expect(server.requests[0]).toEqual([{ module: "db/queries", name: "listCustomers", args: encode([new Map([[1, "x"]]), undefined]) }]);
    expect(local).not.toHaveBeenCalled();
  });

  it("made in one tick go out in one request, in order", async () => {
    const server = echoServer();
    useCoreTransport(server.send);

    expect(await Promise.all([echo(1), echo(2), echo(3)])).toEqual([[1], [2], [3]]);
    await echo(4);

    expect(server.requests.map((r) => r.map((c) => decode(c.args)))).toEqual([[[1], [2], [3]], [[4]]]);
  });

  it(`go out in requests of at most ${MAX_CORE_CALLS}`, async () => {
    const server = echoServer();
    useCoreTransport(server.send);

    await Promise.all(Array.from({ length: 2 * MAX_CORE_CALLS + 1 }, (_, i) => echo(i)));

    expect(server.requests.map((r) => r.length)).toEqual([MAX_CORE_CALLS, MAX_CORE_CALLS, 1]);
  });

  it("go out in requests below the server's body limit, a larger one alone", async () => {
    const server = echoServer();
    useCoreTransport(server.send);
    const third = "x".repeat(MAX_CORE_BODY_BYTES / 3);

    await Promise.all([echo(third), echo(third), echo(third), echo("x".repeat(MAX_CORE_BODY_BYTES)), echo(1)]);

    expect(server.requests.map((r) => r.length)).toEqual([2, 1, 1, 1]);
  });

  it("fail with the core's message, the others in the request still succeed", async () => {
    useCoreTransport(async (calls) => calls.map((_, i): CallResult => (i === 0 ? { ok: false, message: "Rechnung 999 nicht gefunden." } : { ok: true, value: encode(i) })));

    const [rejected, kept] = await Promise.allSettled([echo(), echo()]);

    expect(rejected).toEqual({ status: "rejected", reason: new Error("Rechnung 999 nicht gefunden.") });
    expect(kept).toEqual({ status: "fulfilled", value: 1 });
  });

  it("all fail when the request fails, also with a message that is no Error", async () => {
    useCoreTransport(async () => Promise.reject("Server nicht erreichbar."));

    const results = await Promise.allSettled([echo(), echo()]);

    expect(results).toEqual([0, 1].map(() => ({ status: "rejected", reason: new Error("Server nicht erreichbar.") })));
  });

  it("fail when the server answers a different number of calls", async () => {
    useCoreTransport(async () => []);

    await expect(echo()).rejects.toThrow("Der Server hat auf 1 Aufrufe 0 Antworten gegeben.");
  });

  it("with an argument that cannot cross the wire fail alone and are not sent", async () => {
    const server = echoServer();
    useCoreTransport(server.send);

    const [refused, sent] = await Promise.allSettled([echo(() => {}), echo(1)]);

    expect(refused.status).toBe("rejected");
    expect((refused as PromiseRejectedResult).reason.message).toMatch(/^db\/queries\.listCustomers lässt sich nicht an den Server schicken: /);
    expect(sent).toEqual({ status: "fulfilled", value: [1] });
    expect(server.requests.flat()).toHaveLength(1);
  });

  it("that need this device's database are refused once connected", async () => {
    const copy = localOnly({ writeDatabaseCopy: local }, "writeDatabaseCopy");
    expect(await copy("C:/Kopie.db")).toEqual(["lokal", "C:/Kopie.db"]);

    useCoreTransport(echoServer().send);

    await expect(copy("C:/Kopie.db")).rejects.toThrow(LOCAL_ONLY_MESSAGE);
  });
});
