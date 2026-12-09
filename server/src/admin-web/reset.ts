import type { ApiContext } from "../api-kit";
import { recordEvent } from "./audit";
import { generateResetPassword } from "./password";

/**
 * Sets a new random password for the administration and returns it, once (plan 3.9, wiring note 6): the password is
 * stored first, so that nothing is ended when that fails; then every session goes and the failures of every address are
 * forgotten, the way out of a lock. The event names no password.
 */
export async function resetAdminPassword(ctx: ApiContext, address: string): Promise<string> {
  const password = generateResetPassword();
  await ctx.admin.password.set(password, ctx.setup.name, ctx.now());
  ctx.admin.sessions.revokeAll();
  ctx.admin.limiter.clear();
  recordEvent(ctx, { action: "password-reset", address, via: "cli" });
  return password;
}
