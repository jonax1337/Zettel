import { tooManyAttempts, type ApiContext, type Call, type Route } from "../api-kit";
import { error, type Reply } from "../reply";
import { readJson } from "../request-body";
import { limiterKey } from "./address";
import { recordEvent, recordLoginFailure } from "./audit";
import { BusyError, checkPasswordPolicy } from "./password";
import { expiredSessionCookie, sessionCookie } from "./sessions";

const noContent = (cookie?: string): Reply => ({ status: 204, body: null, text: "", headers: cookie === undefined ? undefined : { "set-cookie": cookie } });

const passwordMissing = () =>
  error(409, "ADMIN_PASSWORD_MISSING", "Für diesen Server ist kein Passwort der Verwaltung gesetzt. Es setzt sich mit `zettel-server admin-password --data <Verzeichnis>` (im Container: `docker compose exec zettel zettel-server admin-password --data /data`).");

const badRequest = (message: string) => error(400, "BAD_REQUEST", message);

const wrongPassword = () => error(401, "LOGIN_FAILED", "Das Passwort stimmt nicht.");

/**
 * Judges a password of the administration: `null` when it is right, otherwise the refusal. The limit is checked and the
 * attempt reserved in one step with nothing awaited in between, so that parallel requests cannot all pass a check
 * before the first of them has failed: a hash that is still running counts as a failure until it is known to be none.
 * The reservation is given back for a right password and for a hash the server could not run (not the client's fault).
 * Every wrong password is one failure, whichever route asked: login, password change, restore (plan 3.5).
 */
export async function judgePassword(ctx: ApiContext, address: string, given: string): Promise<Reply | null> {
  const { limiter, password } = ctx.admin;
  const key = limiterKey(address);
  const wait = limiter.retryAfter(key, ctx.now());
  if (wait > 0) return tooManyAttempts(wait);
  limiter.fail(key, ctx.now());
  let right: boolean;
  try {
    right = await password.verify(given, ctx.now());
  } catch (e) {
    limiter.forgive(key);
    if (e instanceof BusyError) return error(503, "BUSY", e.message, { "retry-after": String(e.retryAfterSeconds) });
    throw e;
  }
  if (right) {
    limiter.forgive(key);
    return null;
  }
  recordLoginFailure(ctx, address);
  return wrongPassword();
}

const text = (body: Record<string, unknown>, field: string): string | null => (typeof body[field] === "string" ? (body[field] as string) : null);

function state({ ctx, admin }: Call): Reply {
  const { session } = admin!;
  return { status: 200, body: { passwordSet: ctx.admin.password.isSet, signedIn: session !== null, ...(session ? { csrf: session.csrf } : {}) } };
}

async function login({ ctx, req, admin }: Call): Promise<Reply> {
  const { address, carriedId } = admin!;
  const given = text(await readJson(req), "password");
  if (!ctx.admin.password.isSet) return passwordMissing();
  if (given === null) return badRequest("password muss Text sein.");
  const refused = await judgePassword(ctx, address, given);
  if (refused) return refused;
  const session = ctx.admin.sessions.signIn(address, ctx.now(), carriedId);
  recordEvent(ctx, { action: "login", address, via: "web" });
  return noContent(sessionCookie(session.id));
}

function logout({ ctx, admin }: Call): Reply {
  const { session, address } = admin!;
  ctx.admin.sessions.revoke(session!.id);
  recordEvent(ctx, { action: "logout", address, via: "web" });
  return noContent(expiredSessionCookie());
}

function revokeSessions({ ctx, admin }: Call): Reply {
  const count = ctx.admin.sessions.revokeAll();
  recordEvent(ctx, { action: "sessions-revoked", detail: { count }, address: admin!.address, via: "web" });
  return noContent(expiredSessionCookie());
}

/** Verify (a wrong one counts), store, end every other session, give this one a new id and token (plan 3.4, wiring note 6). */
async function changePassword({ ctx, req, admin }: Call): Promise<Reply> {
  const { address, session } = admin!;
  const body = await readJson(req);
  const current = text(body, "current");
  const next = text(body, "next");
  if (current === null || next === null) return badRequest("current und next müssen Text sein.");
  const problem = checkPasswordPolicy(next, ctx.setup.name);
  if (problem) return error(400, "PASSWORD_POLICY", problem);
  const refused = await judgePassword(ctx, address, current);
  if (refused) return refused;
  await ctx.admin.password.set(next, ctx.setup.name, ctx.now());
  ctx.admin.sessions.revokeOthers(session!.id);
  const rotated = ctx.admin.sessions.rotate(session!.id, ctx.now(), address);
  recordEvent(ctx, { action: "password-changed", address, via: "web" });
  return noContent(rotated ? sessionCookie(rotated.id) : expiredSessionCookie());
}

export const AUTH_ROUTES: Route[] = [
  { method: "GET", path: /^\/api\/admin\/state$/, access: "admin-entry", handle: state },
  { method: "POST", path: /^\/api\/admin\/login$/, access: "admin-entry", judgesPassword: true, handle: login },
  { method: "POST", path: /^\/api\/admin\/logout$/, access: "admin", handle: logout },
  { method: "POST", path: /^\/api\/admin\/sessions\/revoke$/, access: "admin", handle: revokeSessions },
  { method: "PUT", path: /^\/api\/admin\/password$/, access: "admin", judgesPassword: true, changesState: true, handle: changePassword },
];
