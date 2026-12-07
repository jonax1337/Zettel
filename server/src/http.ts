import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { MAX_CORE_BODY_BYTES } from "$lib/core/codec";
import type { CallQueue } from "$lib/db/driver-node";
import type { FailureLimiter } from "./attempts";
import type { ChangeFeed } from "./changes";
import { coreCalls } from "./core-calls";
import { coreFile } from "./core-files";
import { uploadDesktopFile, type DesktopUploads } from "./desktop-upload";
import { isRole, type Device, type DeviceStore, type Role } from "./devices";
import type { Log } from "./log";
import { customer, customers, invoices, overview, projects, timeEntries, timer } from "./mobile-read";
import { applyOp, isApplied, uploadReceipt, type ReceiptUploads } from "./mobile-write";
import { displayCode, type PairingCodes } from "./pairing";
import { BUSY_MESSAGE, error, HttpError, isDatabaseBusy, type Reply, type ReplyFile } from "./reply";
import type { SetupStore } from "./setup";

/** Mobile API versions this server speaks (plan: "Mobile-API v1"). */
export const API_VERSIONS = [1] as const;
/**
 * Largest JSON body the server reads; uploads get their own limit (3.5). An operation with a
 * description of 2000 characters takes up to 12 000 bytes as JSON (\u escapes take six).
 */
export const MAX_BODY_BYTES = 16 * 1024;

export type ApiContext = {
  /** The core's database calls, one transaction each. */
  core: CallQueue;
  uploads: ReceiptUploads;
  /** Files of a connected desktop app (plan 5.7). */
  desktopUploads: DesktopUploads;
  devices: DeviceStore;
  /** Name, address and state of the setup (plan 6.1). */
  setup: SetupStore;
  codes: PairingCodes;
  limiter: FailureLimiter;
  now: () => number;
  log: Log;
  /** What meta tells a paired device besides the name of the setup; the core computes day boundaries in this time zone. */
  server: { version: string; timeZone: string };
  /**
   * What goes into a pairing link: the address devices use (it can change while the server runs), the `--public-url`
   * that wins over a stored address (null without one) and the certificate's fingerprint (null behind a proxy).
   */
  pairing: { address: () => string; publicUrl: string | null; fingerprint: string | null };
  /** The address failed attempts are counted against. */
  clientAddress: (req: IncomingMessage) => string;
  /** Companion mode (plan 3.6): the desktop app on this machine works on the database itself, so none connects. */
  companion: boolean;
  /** What changed, for the connected desktop apps (plan 5.10). */
  changes: ChangeFeed;
  /** How long a poll for changes waits when nothing changed. */
  changeHoldMs: number;
  /** Asks the process to end like SIGTERM does (the admin API's `POST /api/stop`). */
  stop: () => void;
};

/** "public" needs no token; otherwise the roles that may call. A route lists its roles or nobody may. */
type Access = "public" | readonly Role[];
type Call = { req: IncomingMessage; params: string[]; query: URLSearchParams; device: Device | null; ctx: ApiContext };
type Route = { method: string; path: RegExp; access: Access; handle: (call: Call) => Reply | Promise<Reply> };

const DESKTOP: readonly Role[] = ["desktop"];
/** The Mobile API: for the phone, and a desktop app may read the same. */
const MOBILE: readonly Role[] = ["phone", "desktop"];

const companionMode = () =>
  error(409, "COMPANION_MODE", "Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht.");

const tooManyAttempts = (wait: number) =>
  error(429, "TOO_MANY_ATTEMPTS", "Zu viele Fehlversuche. Später erneut versuchen.", { "retry-after": String(wait) });

/** A new pairing code with everything the terminal, the admin page and a desktop app show for it. */
export function issueCode(ctx: ApiContext, role: Role) {
  const { code, expiresAt } = ctx.codes.issue(role, ctx.now());
  const address = ctx.pairing.address();
  const { fingerprint } = ctx.pairing;
  const link = `zettel://pair?u=${encodeURIComponent(address)}&c=${code}${fingerprint ? `&f=${fingerprint}` : ""}`;
  return { code: displayCode(code), role, expiresAt: new Date(expiresAt).toISOString(), address, fingerprint, link };
}

/** Ends the setup, once; `reason` goes into the log. */
export function finishSetup(ctx: ApiContext, reason: string): void {
  if (ctx.setup.finish()) ctx.log(`Einrichtung abgeschlossen: ${reason}.`);
}

export function setDeviceLocked(ctx: ApiContext, id: string, locked: boolean): Reply {
  const device = ctx.devices.setLocked(id, locked);
  if (!device) return error(404, "DEVICE_NOT_FOUND", "Dieses Gerät gibt es nicht.");
  ctx.log(`Gerät ${locked ? "gesperrt" : "entsperrt"}: ${device.name} (${device.id})`);
  return { status: 200, body: { device } };
}

/**
 * The body, at most `limit` bytes. Past the limit it stops reading (pauses, so that the 413 still
 * goes out; `connection: close` then ends the connection) instead of destroying the request.
 */
function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const tooLarge = () => new HttpError(error(413, "PAYLOAD_TOO_LARGE", "Die Anfrage ist zu groß.", { connection: "close" }));
  if (Number(req.headers["content-length"] ?? 0) > limit) {
    req.pause();
    return Promise.reject(tooLarge());
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= limit) {
        chunks.push(chunk);
        return;
      }
      req.off("data", onData);
      req.pause();
      reject(tooLarge());
    };
    req.on("data", onData);
    req.once("end", () => resolve(Buffer.concat(chunks)));
    req.once("error", reject);
  });
}

/** Reads a JSON object of at most `limit` bytes. */
export async function readJson(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) {
    throw new HttpError(error(415, "UNSUPPORTED_MEDIA_TYPE", "Erwartet wird JSON."));
  }
  const body = await readBody(req, limit);
  let value: unknown;
  try {
    value = JSON.parse(body.toString("utf8"));
  } catch {
    value = null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(error(400, "BAD_REQUEST", "Erwartet wird ein JSON-Objekt."));
  }
  return value as Record<string, unknown>;
}

async function pair({ req, ctx }: Call): Promise<Reply> {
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
  if (role === "desktop") {
    // The device is added and the code used: a failed write must not turn this pairing into a 500 the app would retry in vain.
    try {
      finishSetup(ctx, "die erste Desktop-App ist gekoppelt");
    } catch (e) {
      ctx.log(`Die Einrichtung ließ sich nicht abschließen: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { status: 201, body: { token, deviceId: device.id, role } };
}

async function newCode({ req, ctx }: Call): Promise<Reply> {
  const { role } = await readJson(req);
  if (!isRole(role)) return error(400, "BAD_REQUEST", 'Die Rolle muss "desktop" oder "phone" sein.');
  return { status: 201, body: issueCode(ctx, role) };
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
  { method: "GET", path: /^\/api\/v1\/devices$/, access: DESKTOP, handle: ({ ctx }) => ({ status: 200, body: { devices: ctx.devices.list() } }) },
  {
    method: "POST",
    path: /^\/api\/v1\/devices\/([\w-]+)\/(lock|unlock)$/,
    access: DESKTOP,
    handle: ({ ctx, device, params: [id, action] }) =>
      // Locked out of its own settings, a desktop app could not undo it; the admin page still can.
      device!.id === id && action === "lock"
        ? error(409, "OWN_DEVICE", "Das eigene Gerät lässt sich nicht sperren.")
        : setDeviceLocked(ctx, id, action === "lock"),
  },
  { method: "POST", path: /^\/api\/v1\/pairing-codes$/, access: DESKTOP, handle: newCode },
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
    // The token was checked when the poll came in; a lock while it waited counts as well.
    return device.locked ? deviceLocked() : { status: 200, body: changes };
  } finally {
    req.socket.off("close", onClose);
  }
}

/** Who may call what, for the test that keeps the phone inside the Mobile API. */
export const routeAccess = () => ROUTES.map(({ method, path, access }) => ({ method, path: path.source, access }));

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

async function dispatch(ctx: ApiContext, req: IncomingMessage, method: string, url: URL): Promise<Reply> {
  const path = url.pathname;
  const onPath = ROUTES.filter((route) => route.path.test(path));
  if (onPath.length === 0) return error(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
  const route = onPath.find((r) => r.method === method);
  if (!route) {
    const allowed = onPath.map((r) => r.method).join(", ");
    return error(405, "METHOD_NOT_ALLOWED", `Erlaubt ist ${allowed}.`, { allow: allowed });
  }
  const auth = authenticate(ctx, req);
  if ("reply" in auth) return auth.reply;
  const { device } = auth;
  if (route.access !== "public") {
    if (!device) return error(401, "UNAUTHORIZED", "Dafür braucht es ein gekoppeltes Gerät.", { "www-authenticate": "Bearer" });
    if (!route.access.includes(device.role)) return error(403, "FORBIDDEN", "Das darf ein Gerät dieser Rolle nicht.");
  }
  if (device) ctx.devices.seen(device, ctx.now());
  return route.handle({ req, params: route.path.exec(path)!.slice(1), query: url.searchParams, device, ctx });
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
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...(file ? { "content-length": String(file.size) } : {}),
    ...reply.headers,
  });
  if (file) sendFile(res, file, fileIdleMs);
  else res.end(JSON.stringify(reply.body));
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

/** The device API: answers each request as JSON and logs method, path, status and duration (never query, body or token). */
export function createApi(ctx: ApiContext): (req: IncomingMessage, res: ServerResponse) => void {
  return async (req, res) => {
    const started = performance.now();
    const method = req.method ?? "GET";
    const url = requestUrl(req.url);
    const path = url?.pathname ?? null;
    let reply: Reply;
    try {
      reply = url === null ? error(400, "BAD_REQUEST", "Ungültiges Anfrageziel.") : await dispatch(ctx, req, method, url);
    } catch (e) {
      reply = replyForError(e, ctx.log, `${method} ${path}`);
    }
    send(res, reply);
    ctx.log(`${method} ${path ?? "(ungültiges Ziel)"} ${reply.status} ${Math.round(performance.now() - started)} ms`);
  };
}
