import { errorAcrossTheWire, roundTrip } from "$lib/core/codec";

/** Marks a function as the wrapper of the test run "through the transport" (see `transport.ts`). */
export const SENT_ACROSS_THE_WIRE = Symbol.for("zettel.core.sentAcrossTheWire");

/**
 * A core call as the server will see it: the arguments are encoded and decoded before the real
 * function runs, and its result (or the text of its error) is encoded and decoded on the way back.
 */
export async function callAcrossTheWire<T>(real: (...args: never[]) => Promise<T>, args: unknown[]): Promise<T> {
  const sent = roundTrip(args) as never[];
  let result: T;
  try {
    result = await real(...sent);
  } catch (e) {
    throw errorAcrossTheWire(e);
  }
  return roundTrip(result);
}

export function sentAcrossTheWire<F extends (...args: never[]) => Promise<unknown>>(real: F): F {
  const wrapper = ((...args: unknown[]) => callAcrossTheWire(real, args)) as unknown as F;
  Object.defineProperty(wrapper, SENT_ACROSS_THE_WIRE, { value: true });
  return wrapper;
}
