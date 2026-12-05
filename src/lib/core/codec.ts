/**
 * What crosses the wire between the app and the Zettel Server: arguments and results of core calls,
 * encoded with `devalue` (spike S2). It keeps `undefined` (an argument left out arrives as `undefined`
 * and gets the function's default), `Map`, `Set`, `Date`, `BigInt` and the prototype-less rows of
 * `node:sqlite`; it refuses functions, class instances and Promises. Errors therefore travel as their
 * text: the core only throws `Error` with a German message, which `errorMessage()` shows as before.
 */
import { parse, stringify } from "devalue";

export const encode = (value: unknown): string => stringify(value);

export const decode = <T>(text: string): T => parse(text) as T;

/** A value as the other side sees it after encoding and decoding. */
export function roundTrip<T>(value: T): T {
  return decode<T>(encode(value));
}

/** The error the caller sees for a call that failed on the other side: only the text survives. */
export function errorAcrossTheWire(error: unknown): Error {
  return new Error(roundTrip(error instanceof Error ? error.message : String(error)));
}
