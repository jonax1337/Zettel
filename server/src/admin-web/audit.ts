import type { ApiContext } from "../api-kit";
import { eventLogLine, type NewAdminEvent } from "./events";

/**
 * Writes an event into the event log and its line into the server log. The action it records has happened by then, so a
 * failure to write is logged and goes no further (as `finishSetupOrLog`): the owner is not told that a login or a
 * restore failed which did not. Callers give the fields of the action only, never what was sent in the request.
 */
export function recordEvent(ctx: Pick<ApiContext, "admin" | "log" | "now">, entry: NewAdminEvent): void {
  try {
    ctx.log(eventLogLine(ctx.admin.events.record(entry, ctx.now())));
  } catch (e) {
    ctx.log(`Das Verwaltungsprotokoll ließ sich nicht schreiben: ${e instanceof Error ? e.message : String(e)}`);
  }
}
