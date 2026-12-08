import type { IncomingMessage } from "node:http";
import { tooManyAttempts, type ApiContext, type Route } from "../api-kit";
import { error, type Reply } from "../reply";
import { limiterKey, mayAdministerFrom } from "./address";
import type { AdminRequest } from "./context";
import { checkAdminRequest, isUnsafeMethod, type BodyKind, type CsrfFailure } from "./csrf";
import { sessionIdFromCookie } from "./sessions";

/** The page and everything under `/api/admin/`: where the address restriction and the checks of plan 3.4 apply, whatever the route or method. */
const ADMIN_PATH = /^\/(?:admin|api\/admin)(?:\/|$)/;
export const isAdminPath = (path: string) => ADMIN_PATH.test(path);

const NOT_FROM_HERE = error(
  403,
  "ADMIN_NOT_FROM_HERE",
  "Die Verwaltung ist von dieser Adresse aus nicht erreichbar: Sie öffnet sich nur aus dem eigenen Netz. Hinter einem Proxy muss er X-Forwarded-For setzen. Mit `zettel-server serve --admin-from-anywhere` fällt die Beschränkung weg.",
);

/**
 * The address the administration is asked from, or the 403 that turns it away (plan 3.7). Behind a proxy that names no
 * client the address is unknown, and an unknown address is refused: the proxy's own address would pass every client
 * as a local one. `--admin-from-anywhere` lifts the restriction, and then the connection's address stands in.
 */
export function adminAddress(ctx: ApiContext, req: IncomingMessage): { address: string } | { reply: Reply } {
  const { admin } = ctx;
  const address = admin.address(req) ?? (admin.fromAnywhere ? ctx.clientAddress(req) : null);
  return address !== null && mayAdministerFrom(address, admin.fromAnywhere) ? { address } : { reply: NOT_FROM_HERE };
}

const REFUSALS: Record<CsrfFailure, () => Reply> = {
  "csrf-missing": () => error(403, "CSRF_REJECTED", "Die Anfrage kommt nicht von der Seite der Verwaltung (Schutzkopf fehlt). Die Seite neu laden."),
  "csrf-wrong": () => error(403, "CSRF_REJECTED", "Die Anfrage kommt nicht von der Seite der Verwaltung (Schutzkopf falsch). Die Seite neu laden."),
  origin: () => error(403, "ORIGIN_REJECTED", "Die Anfrage kommt von einer anderen Adresse als der des Servers."),
  "fetch-site": () => error(403, "CROSS_SITE", "Die Anfrage kommt von einer anderen Webseite."),
  "content-type": () => error(415, "UNSUPPORTED_MEDIA_TYPE", "Der Inhalt der Anfrage hat nicht die erwartete Art."),
};

const sessionRequired = () => error(401, "SESSION_REQUIRED", "Anmeldung nötig oder die Sitzung ist abgelaufen.");

const bodyOf = (route: Route, method: string): BodyKind => route.body ?? (isUnsafeMethod(method) && method !== "DELETE" ? "json" : "none");

/**
 * Lets a request into an administration route or turns it away, in the order of the wiring notes: the address was
 * checked before the route was looked for; then the failures of the address (routes that judge a password only: a login
 * screen has to be reachable to say how long to wait), the session, and the CSRF, origin, fetch-metadata and content-type
 * checks, with the token of the session found here and never one the request names. Reading the body comes after.
 */
export function admit(ctx: ApiContext, route: Route, req: IncomingMessage, address: string): { admin: AdminRequest } | { reply: Reply } {
  const { admin } = ctx;
  if (route.judgesPassword) {
    const wait = admin.limiter.retryAfter(limiterKey(address), ctx.now());
    if (wait > 0) return { reply: tooManyAttempts(wait) };
  }
  const carriedId = sessionIdFromCookie(req.headers.cookie);
  const found = admin.sessions.lookup(carriedId, ctx.now(), address);
  const session = found && carriedId !== null ? { id: carriedId, csrf: found.csrf, address: found.address } : null;
  if (route.access === "admin" && session === null) return { reply: sessionRequired() };
  const csrf = route.access === "admin" && session ? ({ kind: "session", token: session.csrf } as const) : ({ kind: "login" } as const);
  const refused = checkAdminRequest({ method: req.method ?? "GET", headers: req.headers }, { origin: admin.origin, csrf, body: bodyOf(route, req.method ?? "GET") });
  if (refused) return { reply: REFUSALS[refused]() };
  return { admin: { address, carriedId, session } };
}
