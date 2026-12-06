/**
 * Core calls of the desktop app (plan 5.2). The build puts a wrapper in front of every core export the
 * app calls (`core/wrappers.ts`); the wrapper runs it here. Without a transport the call runs locally,
 * as always. With one (a connected app), it goes to the Zettel Server instead: the calls of one tick go
 * out together, in the order they were made, and the server runs them one after another, each in its
 * own transaction. Calls of different ticks may overlap, as local calls do.
 *
 * Nothing is retried. A call carries no id the server could recognise again, so after a lost answer
 * only the caller can tell whether repeating it is safe.
 */
import { decode, encode, MAX_CORE_BODY_BYTES, MAX_CORE_CALLS, type CallResult, type WireCall } from "./codec";

/**
 * Sends one request of calls and returns their results in the same order, or throws when the request
 * as a whole failed. It has to settle: the Rust command behind it gives up after a timeout.
 */
export type CoreSend = (calls: WireCall[]) => Promise<CallResult[]>;

type CoreFunction = (...args: unknown[]) => Promise<unknown>;
/** A core module's namespace, read at call time: in an import cycle a wrapper may run before its module has finished. */
type CoreModule = Record<string, CoreFunction>;
type Waiting = { call: WireCall; resolve: (value: unknown) => void; reject: (error: Error) => void };

/** Room for the envelope of a request (version, names, JSON quoting) below the server's limit. */
const ENVELOPE_BYTES = 64 * 1024;

let transport: CoreSend | null = null;
let waiting: Waiting[] = [];

/** Connects the core calls to a server; `null` runs them locally again. */
export function useCoreTransport(next: CoreSend | null): void {
  transport = next;
}

export const isConnected = (): boolean => transport !== null;

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

/** The waiting calls in requests of at most `MAX_CORE_CALLS` calls and about `MAX_CORE_BODY_BYTES`; a larger call goes alone. */
function requests(batch: Waiting[]): Waiting[][] {
  const result: Waiting[][] = [];
  let current: Waiting[] = [];
  let bytes = 0;
  for (const w of batch) {
    const size = w.call.args.length + w.call.module.length + w.call.name.length;
    if (current.length === MAX_CORE_CALLS || (current.length > 0 && bytes + size > MAX_CORE_BODY_BYTES - ENVELOPE_BYTES)) {
      result.push(current);
      current = [];
      bytes = 0;
    }
    current.push(w);
    bytes += size;
  }
  if (current.length > 0) result.push(current);
  return result;
}

function settle({ resolve, reject }: Waiting, result: CallResult): void {
  if (!result.ok) return reject(new Error(result.message));
  try {
    resolve(decode(result.value));
  } catch (e) {
    reject(asError(e));
  }
}

async function sendWaiting(send: CoreSend): Promise<void> {
  const batch = waiting;
  waiting = [];
  for (const request of requests(batch)) {
    try {
      const results = await send(request.map((w) => w.call));
      if (results.length !== request.length) throw new Error(`Der Server hat auf ${request.length} Aufrufe ${results.length} Antworten gegeben.`);
      request.forEach((w, i) => settle(w, results[i]));
    } catch (e) {
      for (const w of request) w.reject(asError(e));
    }
  }
}

function callOnServer(send: CoreSend, module: string, name: string, args: unknown[]): Promise<unknown> {
  let call: WireCall;
  try {
    call = { module, name, args: encode(args) };
  } catch (e) {
    return Promise.reject(new Error(`${module}.${name} lässt sich nicht an den Server schicken: ${asError(e).message}`));
  }
  return new Promise((resolve, reject) => {
    if (waiting.length === 0) queueMicrotask(() => void sendWaiting(send));
    waiting.push({ call, resolve, reject });
  });
}

/** The export `name` of the core module `module` (namespace `real`) as the app calls it: locally, or on the server once connected. */
export function connectable(real: CoreModule, module: string, name: string): CoreFunction {
  return (...args) => (transport ? callOnServer(transport, module, name, args) : real[name](...args));
}

export const LOCAL_ONLY_MESSAGE = "Das geht nur mit der Datenbank auf diesem Gerät, nicht mit dem Zettel Server.";

/** An export of `LOCAL_ONLY_EXPORTS`: it needs the database on this device, so a connected app refuses it. */
export function localOnly(real: CoreModule, name: string): CoreFunction {
  return (...args) => (transport ? Promise.reject(new Error(LOCAL_ONLY_MESSAGE)) : real[name](...args));
}
