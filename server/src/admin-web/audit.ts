import type { ApiContext } from "../api-kit";
import { type AdminEvent, eventLogLine, type NewAdminEvent } from "./events";

type Context = Pick<ApiContext, "admin" | "log" | "now">;

/**
 * Writes an event into the event log and its line into the server log. The action it records has happened by then, so a
 * failure to write is logged and goes no further (as `finishSetupOrLog`): the owner is not told that a login or a
 * restore failed which did not. Callers give the fields of the action only, never what was sent in the request.
 */
function writeEvent(ctx: Context, write: () => AdminEvent): void {
  try {
    ctx.log(eventLogLine(write()));
  } catch (e) {
    ctx.log(`Das Verwaltungsprotokoll ließ sich nicht schreiben: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export const recordEvent = (ctx: Context, entry: NewAdminEvent): void => writeEvent(ctx, () => ctx.admin.events.record(entry, ctx.now()));

/** A wrong password of the administration: counted in the entry of its address and window, not an entry of its own. */
export const recordLoginFailure = (ctx: Context, address: string): void =>
  writeEvent(ctx, () => ctx.admin.events.recordLoginFailure({ address, via: "web" }, ctx.now()));
