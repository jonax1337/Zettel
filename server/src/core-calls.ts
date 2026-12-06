/**
 * Core calls of a connected desktop app (plan 5.1): the app names a module of `CORE_MODULES`, one of
 * the exports it calls from outside the core (`core-table.ts`) and the arguments, and the server runs the call on its database, each in its own
 * transaction. Arguments and results are encoded as in the test run through the transport
 * (`core/codec.ts`).
 *
 * Unlike the Mobile API this is no stable interface: the core changes with every release, so app and
 * server must be the same version. A call the core rejects comes back as its (German) message, next to
 * the results of the other calls; anything else (a wrong request, another version) answers the whole
 * request with an error status, before any call runs.
 */
import { decode, encode, MAX_CORE_BODY_BYTES, MAX_CORE_CALLS, type CallResult } from "$lib/core/codec";
import type { CallQueue } from "$lib/db/driver-node";
import { badRequest } from "./api-values";
import type { ChangeFeed } from "./changes";
import { asRemoteCall } from "./core-host";
import { CORE_TABLE, type CoreFunction } from "./core-table";
import { BUSY_MESSAGE, error, HttpError, isDatabaseBusy, type Reply } from "./reply";

/** Calls that change the Eingang folder. It is no table, so the change feed hears of them here. */
export const INBOX_CHANGES: ReadonlySet<string> = new Set(["inbox.addToInbox", "inbox.removeInboxFile", "inbox.setAsideInboxFile"]);

type CoreCall = { module: string; name: string; fn: CoreFunction; args: never[] };

/**
 * Calls that take long and write nothing to the database (the validator's JVM takes 8 to 9 seconds, the
 * Jahresarchiv packs every file of a year): they run in `read`, so the write lock stays free for the desktop app
 * and the CLI on the same file instead of failing them with "database is locked" after five seconds. `read` runs
 * with `query_only`, so a call that starts to write fails instead of writing unprotected.
 */
export const READ_CALLS: ReadonlySet<string> = new Set([
  "validator.getValidatorStatus",
  "validator.validatePdf",
  "validator.validateXml",
  "reports/year-archive.writeYearArchive",
]);

const callKey = ({ module, name }: CoreCall) => `${module}.${name}`;

function decodedArgs(text: unknown, label: string): never[] {
  let args: unknown;
  try {
    args = typeof text === "string" ? decode(text) : undefined;
  } catch {
    args = undefined;
  }
  if (!Array.isArray(args)) throw badRequest(`Die Argumente von ${label} sind keine kodierte Liste.`);
  return args as never[];
}

function parsedCall(value: unknown): CoreCall {
  const { module, name, args } = (value ?? {}) as Record<string, unknown>;
  if (typeof module !== "string" || typeof name !== "string") throw badRequest("Jeder Aufruf braucht module und name.");
  const label = `${module}.${name}`;
  const fn = CORE_TABLE.get(module)?.get(name);
  if (!fn) throw badRequest(`Unbekannter Kern-Aufruf: ${label}`);
  return { module, name, fn, args: decodedArgs(args, label) };
}

/** Checks the whole request before any call runs, so a wrong one changes nothing. */
function parsedCalls(body: Record<string, unknown>, serverVersion: string): CoreCall[] {
  if (typeof body.version !== "string") throw badRequest("version fehlt.");
  if (body.version !== serverVersion) {
    throw new HttpError(
      error(409, "VERSION_MISMATCH", `Die Desktop-App (${body.version}) und der Server (${serverVersion}) haben verschiedene Versionen; verbunden brauchen beide dieselbe.`),
    );
  }
  if (!Array.isArray(body.calls) || body.calls.length === 0 || body.calls.length > MAX_CORE_CALLS) {
    throw badRequest(`calls muss eine Liste mit 1 bis ${MAX_CORE_CALLS} Aufrufen sein.`);
  }
  return body.calls.map(parsedCall);
}

/** Encoded inside the transaction: a result that cannot cross the wire takes its writes back with it. */
async function run(core: CallQueue, call: CoreCall): Promise<CallResult> {
  const { fn, args } = call;
  const runner = READ_CALLS.has(callKey(call)) ? core.read : core.write;
  try {
    return { ok: true, value: await runner(async () => encode(await fn(...args))) };
  } catch (e) {
    return { ok: false, message: isDatabaseBusy(e) ? BUSY_MESSAGE : e instanceof Error ? e.message : String(e) };
  }
}

/** Runs the calls one after another, in order; a call the core rejects does not stop the ones after it. */
export async function coreCalls(core: CallQueue, body: Record<string, unknown>, serverVersion: string, changes: ChangeFeed): Promise<Reply> {
  const calls = parsedCalls(body, serverVersion);
  const results: CallResult[] = [];
  for (const call of calls) {
    const result = await asRemoteCall(() => run(core, call));
    if (result.ok && INBOX_CHANGES.has(`${call.module}.${call.name}`)) changes.publish(["inbox"]);
    results.push(result);
  }
  return { status: 200, body: { results } };
}
