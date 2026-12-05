// Spike S2: the wire format. devalue keeps undefined, Map, Set, Date, BigInt; it refuses
// functions and class instances (an Error included), which is what we want on the wire.
import { parse, stringify } from "devalue";

export type RpcCall = { id: number; fn: string; args: unknown[] };
export type RpcRequest = { v: string; calls: RpcCall[] };
export type RpcResult = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: { message: string } };

export const encode = (value: unknown): string => stringify(value);
export const decode = <T>(text: string): T => parse(text) as T;

/** What crosses the wire and comes back, as the test run "through the transport" sees it. */
export function roundTrip<T>(value: T): T {
  return decode<T>(encode(value));
}
