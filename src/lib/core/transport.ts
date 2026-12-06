/**
 * Core calls of the desktop app (plan 5.2). The build puts a wrapper in front of every core export the
 * app calls (`core/wrappers.ts`); the wrapper runs it here. Without a transport the call runs locally,
 * as always. With one (a connected app), it goes to the Zettel Server instead: calls made in the same
 * tick go out together, in the order they were made, and the server runs them one after another, each
 * in its own transaction.
 *
 * Nothing is retried. A call carries no id the server could recognise again, so after a lost answer
 * only the caller can tell whether repeating it is safe.
 */
import { decode, encode, MAX_CORE_CALLS, type CallResult, type WireCall } from "./codec";

/** Sends one request of calls and returns their results in the same order; throws when the request as a whole failed. */
export type CoreSend = (calls: WireCall[]) => Promise<CallResult[]>;

type CoreFunction = (...args: unknown[]) => Promise<unknown>;
/** A core module's namespace. Read at call time: in an import cycle the wrapper may run before the module has finished. */
type CoreModule = Record<string, CoreFunction>;
type Waiting = { call: WireCall; resolve: (value: unknown) => void; reject: (error: Error) => void };

let transport: CoreSend | null = null;
let waiting: Waiting[] = [];

/** Connects the core calls to a server; `null` runs them locally again. */
export function useCoreTransport(next: CoreSend | null): void {
  transport = next;
}

export const isConnected = (): boolean => transport !== null;

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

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
  for (let start = 0; start < batch.length; start += MAX_CORE_CALLS) {
    const chunk = batch.slice(start, start + MAX_CORE_CALLS);
    try {
      const results = await send(chunk.map((w) => w.call));
      if (results.length !== chunk.length) throw new Error(`Der Server hat auf ${chunk.length} Aufrufe ${results.length} Antworten gegeben.`);
      chunk.forEach((w, i) => settle(w, results[i]));
    } catch (e) {
      for (const w of chunk) w.reject(asError(e));
    }
  }
}

function callOnServer(send: CoreSend, module: string, name: string, args: unknown[]): Promise<unknown> {
  let call: WireCall;
  try {
    call = { module, name, args: encode(args) };
  } catch (e) {
    return Promise.reject(asError(e));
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
