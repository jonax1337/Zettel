import type { IncomingHttpHeaders } from "node:http";
import { digestOf, matchesDigest } from "../constant-time";

/** Header every unsafe request to `/api/admin/` carries (plan 3.4). */
export const CSRF_HEADER = "x-zettel-admin-csrf";
/** The value of the header at login, when there is no session token yet; a custom header alone forces a CORS preflight the server never grants. */
export const LOGIN_CSRF_VALUE = "1";

/** What these checks read of a request. */
export type CsrfRequest = { method: string; headers: IncomingHttpHeaders };

/**
 * The origin a browser sends from the server's own page: `https://<Host>` when the server terminates TLS, the
 * origin of `--public-url` behind a proxy (there Host is whatever the proxy forwards and is not trusted).
 */
export type OriginPolicy = { kind: "tls" } | { kind: "proxy"; publicOrigin: string };
/** Which token the header has to carry: the fixed value for login, the session's token afterwards. */
export type CsrfExpectation = { kind: "login" } | { kind: "session"; token: string };
/** The body a route reads: JSON, the zip of a backup upload, or none. */
export type BodyKind = "json" | "zip" | "none";

export type CsrfFailure = "csrf-missing" | "csrf-wrong" | "origin" | "fetch-site" | "content-type";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const BODY_TYPES = { json: "application/json", zip: "application/zip" } as const;

export const isUnsafeMethod = (method: string) => !SAFE_METHODS.has(method.toUpperCase());

const single = (value: string | string[] | undefined): string | undefined => (typeof value === "string" ? value : undefined);

export function checkCsrfHeader(headers: IncomingHttpHeaders, expected: CsrfExpectation): CsrfFailure | null {
  const given = single(headers[CSRF_HEADER]);
  if (given === undefined || given === "") return "csrf-missing";
  const matches = expected.kind === "login" ? given === LOGIN_CSRF_VALUE : matchesDigest(given, digestOf(expected.token));
  return matches ? null : "csrf-wrong";
}

/** An `Origin` header, when there is one, has to be this server's own; `null` (a sandboxed or redirected page) is not. */
export function checkOrigin(headers: IncomingHttpHeaders, policy: OriginPolicy): CsrfFailure | null {
  if (headers.origin === undefined) return null;
  const host = single(headers.host);
  const own = policy.kind === "proxy" ? policy.publicOrigin : host ? `https://${host}` : null;
  return own !== null && headers.origin === own ? null : "origin";
}

/** `Sec-Fetch-Site`, when a browser sends it, has to say the page came from the same origin or from the user (typed address, bookmark). */
export function checkFetchSite(headers: IncomingHttpHeaders): CsrfFailure | null {
  const site = headers["sec-fetch-site"];
  if (site === undefined) return null;
  return site === "same-origin" || site === "none" ? null : "fetch-site";
}

export function checkContentType(headers: IncomingHttpHeaders, body: BodyKind): CsrfFailure | null {
  if (body === "none") return null;
  const type = single(headers["content-type"])?.trim().toLowerCase();
  const wanted = BODY_TYPES[body];
  return type === wanted || type?.startsWith(`${wanted};`) ? null : "content-type";
}

/**
 * All checks of plan 3.4 for one request to `/api/admin/`; null when it may go on. A request that a browser marks as
 * from another site is refused whatever its method. The other checks are for unsafe methods: safe ones change
 * nothing, and the strict cookie is not sent cross-site anyway.
 */
export function checkAdminRequest(
  req: CsrfRequest,
  { origin, csrf, body }: { origin: OriginPolicy; csrf: CsrfExpectation; body: BodyKind },
): CsrfFailure | null {
  const crossSite = checkFetchSite(req.headers);
  if (crossSite || !isUnsafeMethod(req.method)) return crossSite;
  return checkCsrfHeader(req.headers, csrf) ?? checkOrigin(req.headers, origin) ?? checkContentType(req.headers, body);
}
