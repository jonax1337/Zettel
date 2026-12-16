import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { MAX_CORE_BODY_BYTES } from "$lib/core/codec";
import { admit, adminAddress, isAdminPath } from "./admin-web/gate";
import { ADMIN_ROUTES } from "./admin-web/routes";
import { arrivalLimits, BACKUP_UPLOAD, continuations, finishSetupOrLog, isAdminAccess, isSetupAccess, refuseWhileImporting, tooManyAttempts, type ApiContext, type Call, type Route } from "./api-kit";
import { coreCalls } from "./core-calls";
import { updatingReply } from "./database";
import { coreFile } from "./core-files";
import { uploadDesktopFile } from "./desktop-upload";
import type { Device, Role } from "./devices";
import type { Log } from "./log";
import { customer, customers, invoices, overview, projects, timeEntries, timer } from "./mobile-read";
import { applyOp, isApplied, uploadReceipt } from "./mobile-write";
import { BUSY_MESSAGE, error, HttpError, isDatabaseBusy, type Reply, type ReplyFile } from "./reply";
import { MAX_BODY_BYTES, readJson } from "./request-body";
import { setupOpen, setupSessionRefused, SETUP_ROUTES } from "./setup-routes";
import { ADMIN_API_HEADERS } from "./web-headers";

export { MAX_BODY_BYTES };

/** Mobile API versions this server speaks (plan: "Mobile-API v1"). */
export const API_VERSIONS = [1] as const;
const DESKTOP: readonly Role[] = ["desktop"];
/** The Mobile API: for the phone, and a desktop app may read the same. */
const MOBILE: readonly Role[] = ["phone", "desktop"];

const companionMode = () =>
  error(409, "COMPANION_MODE", "Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht.");

/**
 * How long a request may take to arrive as a whole: Node's own default, which the server's `requestTimeout` no longer
 * applies (see `NODE_REQUEST_TIMEOUT_OFF` in `server.ts`). An accepted backup upload has no such limit.
 */
export const REQUEST_TIMEOUT_MS = 300_000;

async function pair({ req, ctx }: Call): Promise<Reply> {
  // Before the code is redeemed: the refusal must not use it up.
  refuseWhileImporting(ctx, "Danach lässt sich das Gerät koppeln; der Code bleibt gültig.");
  // Checked here as well: a valid token passes the limit in authenticate(), and must not open unlimited code guessing.
  const address = ctx.clientAddress(req);
  const wait = ctx.limiter.retryAfter(address, ctx.now());
  if (wait > 0) return tooManyAttempts(wait);
  const body = await readJson(req);
  const role = typeof body.code === "string" ? ctx.codes.redeem(body.code, ctx.now()) : null;
  if (!role) {
    ctx.limiter.fail(address, ctx.now());
    return error(401, "PAIRING_FAILED", "Der Code ist ungültig, abgelaufen oder schon verwendet.");
  }
  const { device, token } = ctx.devices.add({ name: body.deviceName, role, platform: body.platform }, ctx.now());
  ctx.log(`Gerät gekoppelt: ${device.name} (${device.role}, ${device.id})`);
  if (role === "desktop") finishSetupOrLog(ctx, "die erste Desktop-App ist gekoppelt");
  return { status: 201, body: { token, deviceId: device.id, role } };
}

const ROUTES: Route[] = [
  {
    method: "GET",
    path: /^\/api\/v1\/meta$/,
    access: "public",
    // Without a token only the versions; with one also name, version, time zone and the device's role and id.
    // A desktop app reads this to learn whether its link works; in companion mode it never does, so it hears why.
    handle: ({ device, ctx }) =>
      ctx.companion && device?.role === "desktop"
        ? companionMode()
        : {
            status: 200,
            body: device
              ? { apiVersions: API_VERSIONS, ...ctx.server, name: ctx.setup.name, role: device.role, deviceId: device.id }
              : { apiVersions: API_VERSIONS },
          },
  },
  { method: "POST", path: /^\/api\/v1\/pair$/, access: "public", handle: pair },
  {
    method: "POST",
    path: /^\/api\/core\/calls$/,
    access: DESKTOP,
    handle: async ({ ctx, req }) =>
      ctx.companion ? companionMode() : coreCalls(ctx.core, await readJson(req, MAX_CORE_BODY_BYTES), ctx.server.version, ctx.changes),
  },
  {
    // POST, so that the path of a document is not part of the URL the server logs.
    method: "POST",
    path: /^\/api\/core\/files$/,
    access: DESKTOP,
    handle: async ({ ctx, req }) => (ctx.companion ? companionMode() : coreFile(await readJson(req))),
  },
  {
    method: "GET",
    path: /^\/api\/core\/events$/,
    access: DESKTOP,
    handle: ({ ctx, req, device, query }) => (ctx.companion ? companionMode() : pollChanges(ctx, req, device!, query.get("after"))),
  },
  {
    method: "POST",
    path: /^\/api\/desktop\/uploads$/,
    access: DESKTOP,
    handle: ({ ctx, req, query }) =>
      ctx.companion
        ? error(409, "COMPANION_MODE", "Im Begleitbetrieb arbeitet die Desktop-App direkt mit ihren Dateien; verbinden kann sie sich nicht.")
        : uploadDesktopFile(ctx.desktopUploads, req, query),
  },
  { method: "GET", path: /^\/api\/v1\/overview$/, access: MOBILE, handle: ({ ctx }) => overview(ctx.core) },
  { method: "GET", path: /^\/api\/v1\/projects$/, access: MOBILE, handle: ({ ctx }) => projects(ctx.core) },
  { method: "GET", path: /^\/api\/v1\/customers$/, access: MOBILE, handle: ({ ctx }) => customers(ctx.core) },
  { method: "GET", path: /^\/api\/v1\/customers\/(\d+)$/, access: MOBILE, handle: ({ ctx, params: [id] }) => customer(ctx.core, Number(id)) },
  { method: "GET", path: /^\/api\/v1\/invoices$/, access: MOBILE, handle: ({ ctx, query }) => invoices(ctx.core, query) },
  { method: "GET", path: /^\/api\/v1\/time-entries$/, access: MOBILE, handle: ({ ctx, query }) => timeEntries(ctx.core, query) },
  { method: "GET", path: /^\/api\/v1\/timer$/, access: MOBILE, handle: ({ ctx }) => timer(ctx.core) },
  { method: "POST", path: /^\/api\/v1\/ops$/, access: MOBILE, handle: async ({ ctx, req, device }) => applyOp(ctx.core, device!, await readJson(req)) },
  {
    method: "POST",
    path: /^\/api\/v1\/receipts$/,
    access: MOBILE,
    handle: async ({ ctx, req, device, query }) => {
      const reply = await uploadReceipt(ctx.core, ctx.uploads, device!, req, query);
      // The Eingang folder is no table: the feed hears of a new receipt here.
      if (isApplied(reply)) ctx.changes.publish(["inbox"]);
      return reply;
    },
  },
  ...SETUP_ROUTES,
  ...ADMIN_ROUTES,
];

/**
 * Long polling: the answer waits until something changed after the cursor `after`, at most changeHoldMs.
 * A client that gives up (the app quits, a proxy times out) ends the wait with its connection.
 */
async function pollChanges(ctx: ApiContext, req: IncomingMessage, device: Device, after: string | null): Promise<Reply> {
  const gone = new AbortController();
  const onClose = () => gone.abort();
  req.socket.once("close", onClose);
  try {
    const changes = await ctx.changes.next(after, ctx.changeHoldMs, { device: device.id, gone: gone.signal });
    // The token was checked when the poll came in; a lock while it waited counts as well, and so does an update that began.
    if (ctx.maintenance.active) return updatingReply();
    return device.locked ? deviceLocked() : { status: 200, body: changes };
  } finally {
    req.socket.off("close", onClose);
  }
}

/** Who may call what, for the test that keeps the phone inside the Mobile API. */
export const routeAccess = () =>
  ROUTES.map(({ method, path, access, staysOpenInMaintenance, changesState }) => ({
    method,
    path: path.source,
    access,
    staysOpenInMaintenance: staysOpenInMaintenance === true,
    changesState: changesState === true,
  }));

const deviceLocked = () => error(401, "DEVICE_LOCKED", "Dieses Gerät ist gesperrt.");

/** The bearer token of the request: none, or the device it belongs to (undefined for an unknown one). */
function presentedToken(ctx: ApiContext, req: IncomingMessage): { presented: false } | { presented: true; device: Device | undefined } {
  const header = req.headers.authorization;
  if (header === undefined) return { presented: false };
  const token = /^Bearer ([\w-]+)$/.exec(header)?.[1];
  return { presented: true, device: token === undefined ? undefined : ctx.devices.byToken(token) };
}

/**
 * The calling device, or the reply that turns the request away. A valid token passes the failure
 * limit: the limit guards the eight-character codes and guessed tokens, and must not lock out paired
 * devices that share an address with whoever failed (one proxy, one home network).
 */
function authenticate(ctx: ApiContext, req: IncomingMessage): { device: Device | null } | { reply: Reply } {
  const token = presentedToken(ctx, req);
  if (token.presented && token.device && !token.device.locked) return { device: token.device };
  const address = ctx.clientAddress(req);
  const wait = ctx.limiter.retryAfter(address, ctx.now());
  if (wait > 0) return { reply: tooManyAttempts(wait) };
  if (!token.presented) return { device: null };
  ctx.limiter.fail(address, ctx.now());
  return {
    reply: token.device
      ? deviceLocked()
      : error(401, "UNAUTHORIZED", "Das Token ist ungültig.", { "www-authenticate": "Bearer" }),
  };
}

/** Until the first request knows its way, the setup of this server has no password: see `Route.beforePassword`. */
const passwordMissing = () => error(409, "ADMIN_PASSWORD_MISSING", "Zuerst das Passwort der Verwaltung festlegen: ohne es geht in der Einrichtung nichts weiter.");

async function dispatch(ctx: ApiContext, req: IncomingMessage, method: string, url: URL): Promise<Reply> {
  const path = url.pathname;
  // The administration is looked at before any route is looked for: from an address it may not be reached from, even a path
  // that does not exist and a wrong method answer the same 403 (plan 3.7).
  let askedFrom: string | null = null;
  if (isAdminPath(path)) {
    const at = adminAddress(ctx, req);
    if ("reply" in at) return at.reply;
    askedFrom = at.address;
  }
  // A closed setup has no routes: not even a wrong method on one of them is answered differently from any other path.
  const onPath = ROUTES.filter((route) => route.path.test(path) && (!isSetupAccess(route.access) || setupOpen(ctx)));
  if (onPath.length === 0) return error(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
  const route = onPath.find((r) => r.method === method);
  if (!route) {
    const allowed = onPath.map((r) => r.method).join(", ");
    return error(405, "METHOD_NOT_ALLOWED", `Erlaubt ist ${allowed}.`, { allow: allowed });
  }
  const params = route.path.exec(path)!.slice(1);
  if (isSetupAccess(route.access)) {
    const refused = route.access === "setup" ? (setupSessionRefused(ctx, req) ?? (route.beforePassword || ctx.admin.password.isSet ? null : passwordMissing())) : null;
    return refused ?? route.handle({ req, params, query: url.searchParams, device: null, admin: null, ctx });
  }
  if (isAdminAccess(route.access)) {
    // A route of the administration on a path outside it was never checked for its address: refused, not guessed at.
    if (askedFrom === null) throw new Error(`Die Verwaltungsroute ${route.path.source} liegt nicht unter /admin oder /api/admin.`);
    const admitted = admit(ctx, route, req, askedFrom);
    if ("reply" in admitted) return admitted.reply;
    if (route.changesState && ctx.maintenance.active) return updatingReply();
    return route.handle({ req, params, query: url.searchParams, device: null, admin: admitted.admin, ctx });
  }
  // Every route a device may use, the public ones included (a pairing writes state/ after the update's snapshot), whoever asks.
  if (ctx.maintenance.active && !route.staysOpenInMaintenance) return updatingReply();
  const auth = authenticate(ctx, req);
  if ("reply" in auth) return auth.reply;
  const { device } = auth;
  if (route.access !== "public") {
    if (!device) return error(401, "UNAUTHORIZED", "Dafür braucht es ein gekoppeltes Gerät.", { "www-authenticate": "Bearer" });
    if (!route.access.includes(device.role)) return error(403, "FORBIDDEN", "Das darf ein Gerät dieser Rolle nicht.");
  }
  if (device) ctx.devices.seen(device, ctx.now());
  // Counted until it has answered: the update waits for these (an upload is no core call and is not held by the queue).
  return ctx.maintenance.track(() => route.handle({ req, params, query: url.searchParams, device, admin: null, ctx }));
}

/** The request target as URL, or null when it is none (`//`, `http://[`). */
function requestUrl(target: string | undefined): URL | null {
  try {
    return new URL(target ?? "/", "http://localhost");
  } catch {
    return null;
  }
}

export const requestPath = (target: string | undefined): string | null => requestUrl(target)?.pathname ?? null;

export function send(res: ServerResponse, reply: Reply, fileIdleMs = FILE_IDLE_TIMEOUT_MS): void {
  const { file } = reply;
  res.writeHead(reply.status, {
    // A 204 has no body, so it names no type for one: a client that reads the type would parse an empty text.
    ...(reply.status === 204 ? {} : { "content-type": "application/json; charset=utf-8" }),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...(file ? { "content-length": String(file.size) } : reply.bytes ? { "content-length": String(reply.bytes.length) } : {}),
    ...reply.headers,
  });
  if (file) sendFile(res, file, fileIdleMs);
  else res.end(reply.bytes ?? reply.text ?? JSON.stringify(reply.body));
}

/** A file transfer that moves no byte for this long is cut: a client that stopped reading must not hold the handle for good. */
const FILE_IDLE_TIMEOUT_MS = 60_000;

/**
 * Streams exactly the bytes the handle reported. A file that changes meanwhile never grows the response,
 * and one that shrinks breaks the connection instead of ending a response that promised more: the app
 * must see a failed download, not a short file.
 */
function sendFile(res: ServerResponse, { handle, size, afterSent }: ReplyFile, idleMs: number): void {
  const finished = () => void afterSent?.().catch(() => {});
  const sent = () =>
    res.end(() => {
      res.setTimeout(0);
      finished();
    });
  res.setTimeout(idleMs, () => {
    res.destroy();
    finished();
  });
  if (size === 0) {
    void handle.close().then(sent, () => res.destroy());
    return;
  }
  const stream = handle.createReadStream({ start: 0, end: size - 1 });
  // `end: false`: the response is ended only once the byte count is known to be right.
  pipeline(stream, res, { end: false }).then(
    () => (stream.bytesRead === size ? sent() : res.destroy()),
    () => res.destroy(),
  );
}

const BUSY_RETRY_SECONDS = 2;

/** Turns an exception into its reply: an HttpError as decided, anything else as 500 (logged). */
export function replyForError(e: unknown, log: Log, what: string): Reply {
  if (e instanceof HttpError) return e.reply;
  if (isDatabaseBusy(e)) {
    return error(503, "BUSY", BUSY_MESSAGE, { "retry-after": String(BUSY_RETRY_SECONDS) });
  }
  log(`Fehler bei ${what}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  return error(500, "INTERNAL", "Interner Fehler des Servers.");
}

/**
 * Cuts a request whose body has not arrived whole after `ms`, as Node's `requestTimeout` would, which is off for the
 * whole server (see `REQUEST_TIMEOUT_MS`). It starts for every request, whatever its route or credentials, and ends
 * with the request (complete or broken off), not with the reply: a refused request whose body goes on streaming is cut too.
 */
function limitArrival(req: IncomingMessage, ms: number): void {
  const timer = setTimeout(() => {
    if (!req.complete) req.destroy();
  }, ms);
  timer.unref();
  const release = () => clearTimeout(timer);
  req.once("close", release);
  arrivalLimits.set(req, release);
}

/** The device API: answers each request as JSON and logs method, path, status and duration (never query, body or token). */
export function createApi(ctx: ApiContext): Api {
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const started = performance.now();
    const method = req.method ?? "GET";
    const url = requestUrl(req.url);
    const path = url?.pathname ?? null;
    limitArrival(req, ctx.requestTimeoutMs);
    let reply: Reply;
    try {
      reply = url === null ? error(400, "BAD_REQUEST", "Ungültiges Anfrageziel.") : await dispatch(ctx, req, method, url);
    } catch (e) {
      reply = replyForError(e, ctx.log, `${method} ${path}`);
    }
    // One place for every answer of the administration, errors and refusals included (wiring note 8): under what a route sets itself.
    if (path !== null && isAdminPath(path)) reply = { ...reply, headers: { ...ADMIN_API_HEADERS, ...reply.headers } };
    // A reply before the body is in (a refusal from the headers) ends the connection: the rest is not worth reading.
    send(res, req.complete ? reply : { ...reply, headers: { ...reply.headers, connection: "close" } });
    ctx.log(`${method} ${path ?? "(ungültiges Ziel)"} ${reply.status} ${Math.round(performance.now() - started)} ms`);
  };
  /**
   * `Expect: 100-continue`: without this Node sends the 100 before any handler runs, and the client sends the body of a
   * request that is refused from its headers. The backup upload gets its 100 when it is accepted; any other route at once.
   */
  const checkContinue = (req: IncomingMessage, res: ServerResponse) => {
    const path = requestPath(req.url);
    if (path !== null && BACKUP_UPLOAD.test(path)) continuations.set(req, () => res.writeContinue());
    else res.writeContinue();
    void handle(req, res);
  };
  return Object.assign(handle, { checkContinue });
}

/** The request handler of the device API and the one for a request that waits for its 100 Continue. */
export type Api = ((req: IncomingMessage, res: ServerResponse) => void) & { checkContinue: (req: IncomingMessage, res: ServerResponse) => void };
