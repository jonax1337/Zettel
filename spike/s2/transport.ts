// Spike S2: what every generated wrapper calls. Local: the real function, unchanged.
// Remote (switch): POST /rpc, one call per request in the spike (bundling comes in 5a).
// Test mode: args and result go through encode/decode around the real function.
import { decode, encode, roundTrip, type RpcRequest, type RpcResult } from "./codec";

export type TransportMode = "local" | "remote" | "roundtrip";

declare const __CORE_FINGERPRINT__: string;

export function transportMode(): TransportMode {
  const g = globalThis as { __ZETTEL_TRANSPORT__?: TransportMode; localStorage?: Storage };
  return g.__ZETTEL_TRANSPORT__ ?? (g.localStorage?.getItem("zettel.spike.transport") as TransportMode) ?? "local";
}

let nextId = 1;

export async function coreCall(fn: string, real: (...a: never[]) => unknown, args: unknown[]): Promise<unknown> {
  const mode = transportMode();
  if (mode === "local") return real(...(args as never[]));
  if (mode === "roundtrip") {
    const sent = roundTrip(args);
    try {
      return roundTrip(await real(...(sent as never[])));
    } catch (e) {
      throw new Error(roundTrip(e instanceof Error ? e.message : String(e)));
    }
  }
  const body: RpcRequest = { v: __CORE_FINGERPRINT__, calls: [{ id: nextId++, fn, args }] };
  const response = await fetch("/rpc", { method: "POST", body: encode(body) });
  if (response.status === 409) throw new Error("Server und App haben verschiedene Versionen.");
  if (!response.ok) throw new Error(`Server antwortet ${response.status}`);
  const { results } = decode<{ results: RpcResult[] }>(await response.text());
  const [result] = results;
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
