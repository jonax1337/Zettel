import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import { renderSVG } from "uqr";
import { MAX_CORE_BODY_BYTES } from "$lib/core/codec";
import type { CallQueue } from "$lib/db/driver-node";
import { PAGE_HEADERS } from "./admin-page";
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
import { describeSetup, parseSetupChange, type SetupStore } from "./setup";
import { lockedImport, MAX_BACKUP_UPLOAD_BYTES, refuseUnread, type SetupImport } from "./setup-import";
import { SETUP_SESSION_HEADER, SETUP_TOKEN_HEADER, type SetupLink } from "./setup-link";
import { SETUP_CSS, SETUP_JS, SETUP_PAGE } from "./setup-page";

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
  /** The link of this start while the setup is open (plan 6.2); null for a server that was set up before, and in companion mode. */
  setupLink: SetupLink | null;
  /** The backup upload of the setup page (plan 6.3); null in companion mode, where there is no setup link either. */
  setupImport: SetupImport | null;
  codes: PairingCodes;
  limiter: FailureLimiter;
  now: () => number;
  log: Log;
  /** How long a request may take to arrive as a whole, except the backup upload. */
  requestTimeoutMs: number;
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

/**
 * "public" needs no token; otherwise the roles that may call. A route lists its roles or nobody may. The two
 * setup kinds (plan 6.2) need no device and exist only while the setup is open: "setup-entry" is the page and the
 * exchange of the link's token, "setup" the rest, with the session key that exchange gave.
 */
type Access = "public" | "setup-entry" | "setup" | readonly Role[];
type SetupAccess = "setup-entry" | "setup";
const isSetupAccess = (access: Access): access is SetupAccess => access === "setup-entry" || access === "setup";
type Call = { req: IncomingMessage; params: string[]; query: URLSearchParams; device: Device | null; ctx: ApiContext };
type Route = { method: string; path: RegExp; access: Access; handle: (call: Call) => Reply | Promise<Reply> };

const DESKTOP: readonly Role[] = ["desktop"];
/** The Mobile API: for the phone, and a desktop app may read the same. */
const MOBILE: readonly Role[] = ["phone", "desktop"];

const companionMode = () =>
  error(409, "COMPANION_MODE", "Im Begleitbetrieb arbeitet die Desktop-App direkt auf der Datenbank; verbinden kann sie sich nicht.");

const tooManyAttempts = (wait: number) =>
  error(429, "TOO_MANY_ATTEMPTS", "Zu viele Fehlversuche. Später erneut versuchen.", { "retry-after": String(wait) });

/**
 * No device is paired while a backup arrives or is restored, and no code made: an import is only allowed without a
 * paired device (see `importOpen`), and a pairing inside that window would break the rule.
 */
function refuseWhileImporting(ctx: ApiContext, after: string): void {
  if (ctx.setupImport?.busy) throw new HttpError(error(409, "IMPORT_BUSY", `Ein Backup wird gerade hochgeladen oder eingespielt. ${after}`));
}

/** A new pairing code with everything the terminal, the admin page and a desktop app show for it. */
export function issueCode(ctx: ApiContext, role: Role) {
  refuseWhileImporting(ctx, "Danach lässt sich ein Code erzeugen.");
  const { code, expiresAt } = ctx.codes.issue(role, ctx.now());
  const address = ctx.pairing.address();
  const { fingerprint } = ctx.pairing;
  const link = `zettel://pair?u=${encodeURIComponent(address)}&c=${code}${fingerprint ? `&f=${fingerprint}` : ""}`;
  return { code: displayCode(code), role, expiresAt: new Date(expiresAt).toISOString(), address, fingerprint, link };
}

/** `issueCode` with the QR code of its link as SVG, for the pages that show it (admin and setup). */
export function issueCodeWithQr(ctx: ApiContext, role: Role) {
  const issued = issueCode(ctx, role);
  return { ...issued, qrSvg: renderSVG(issued.link, { ecc: "M", border: 2 }) };
}

/** The role of a pairing code asked for, or the 400 that says which there are. */
export function requireRole(role: unknown): Role {
  if (!isRole(role)) throw new HttpError(error(400, "BAD_REQUEST", 'Die Rolle muss "desktop" oder "phone" sein.'));
  return role;
}

/**
 * How long a request may take to arrive as a whole: Node's own default, which the server's `requestTimeout` no longer
 * applies (see `NODE_REQUEST_TIMEOUT_OFF` in `server.ts`). An accepted backup upload has no such limit.
 */
export const REQUEST_TIMEOUT_MS = 300_000;

/** The route of the backup upload, whose accepted requests are bounded by their idle time (`UPLOAD_IDLE_TIMEOUT_MS`) instead of `REQUEST_TIMEOUT_MS`. */
const BACKUP_UPLOAD = /^\/api\/setup\/backup$/;

/** Ends the setup, once; `reason` goes into the log. */
export function finishSetup(ctx: ApiContext, reason: string): void {
  if (ctx.setup.finish()) ctx.log(`Einrichtung abgeschlossen: ${reason}.`);
}

/**
 * Ends the setup where a failed write must not undo what happened (a pairing, a restore, the start): the device is
 * added and its code used, the data is replaced, and an app that gets a 500 would retry in vain. The failure is logged.
 */
export function finishSetupOrLog(ctx: Pick<ApiContext, "setup" | "log">, reason: string): void {
  try {
    if (ctx.setup.finish()) ctx.log(`Einrichtung abgeschlossen: ${reason}.`);
  } catch (e) {
    ctx.log(`Die Einrichtung ließ sich nicht abschließen: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** What the admin API and the setup page show of the setup: see `describeSetup`. */
export const describedSetup = (ctx: ApiContext) => describeSetup(ctx.setup, ctx.devices.list().length, ctx.pairing);

/** Applies the name and address a PUT asks for. */
export function changeSetup(ctx: ApiContext, body: Record<string, unknown>): void {
  ctx.setup.update(parseSetupChange(body));
  ctx.log("Name oder Adresse des Servers geändert.");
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

async function newCode({ req, ctx }: Call): Promise<Reply> {
  return { status: 201, body: issueCode(ctx, requireRole((await readJson(req)).role)) };
}

/** A desktop app that is paired ends the setup, also where writing that down failed: the file is not the truth then. */
const setupOpen = (ctx: ApiContext) => ctx.setupLink !== null && ctx.setup.state === "open" && !ctx.devices.hasRole("desktop");

/** A header's value as the string it came in (a repeated header arrives joined, which no token or key matches); none when it is missing. */
const singleHeader = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
};

/**
 * Turns away a request whose setup credential is missing, wrong or out of date. A wrong one counts as a failed
 * attempt and an address with too many gets 429 (a right credential never reaches this, like a device token).
 */
function setupCredentialRefused(ctx: ApiContext, req: IncomingMessage, wrong: boolean, refusal: Reply): Reply {
  const address = ctx.clientAddress(req);
  const wait = ctx.limiter.retryAfter(address, ctx.now());
  if (wait > 0) return tooManyAttempts(wait);
  if (wrong) ctx.limiter.fail(address, ctx.now());
  return refusal;
}

const setupExpired = () =>
  error(401, "SETUP_EXPIRED", "Der Einrichtungslink ist abgelaufen. Den Server neu starten, dann steht ein neuer Link im Protokoll.");

/** The reply that turns a request without a valid session of the setup away, or null for one that has it. */
function setupSessionRefused(ctx: ApiContext, req: IncomingMessage): Reply | null {
  const given = singleHeader(req, SETUP_SESSION_HEADER);
  const check = given === undefined ? "missing" : ctx.setupLink!.checkSession(given, ctx.now());
  if (check === "ok") return null;
  if (check === "expired") return setupExpired();
  // Not counted: a key of 256 bits is not guessed, and a stale tab that keeps asking must not lock its address out of pairing a phone.
  return error(401, "SETUP_SESSION_INVALID", "Die Sitzung der Einrichtung fehlt oder ist ungültig. Den Link aus dem Protokoll des Servers öffnen.");
}

/** The first use of the link's token gives the page its session key; the token is not good for anything else. */
async function exchangeSetupToken({ req, ctx }: Call): Promise<Reply> {
  await readJson(req);
  const given = singleHeader(req, SETUP_TOKEN_HEADER);
  const exchange = given === undefined ? ({ result: "wrong" } as const) : ctx.setupLink!.exchange(given, ctx.now());
  switch (exchange.result) {
    case "ok":
      ctx.log(`Einrichtungslink eingelöst von ${ctx.clientAddress(req)}.`);
      return { status: 201, body: { sessionKey: exchange.sessionKey, expiresAt: new Date(exchange.expiresAt).toISOString() } };
    case "used":
      return error(409, "SETUP_LINK_USED", "Der Einrichtungslink ist schon verwendet worden, ein zweiter Browser kommt damit nicht hinein. Den Server neu starten für einen neuen Link.");
    case "expired":
      return setupExpired();
    case "wrong":
      return setupCredentialRefused(ctx, req, given !== undefined, error(401, "SETUP_TOKEN_INVALID", "Der Einrichtungslink ist ungültig. Den Link aus dem Protokoll des Servers öffnen."));
  }
}

/** What the setup page shows: what the admin API shows, the certificate's fingerprint, the fixed address and what a backup upload may be. */
const setupInfo = async (ctx: ApiContext): Promise<Reply> => ({
  status: 200,
  body: {
    ...describedSetup(ctx),
    publicUrl: ctx.pairing.publicUrl,
    fingerprint: ctx.pairing.fingerprint,
    backupMaxBytes: MAX_BACKUP_UPLOAD_BYTES,
    ...(await ctx.setupImport!.room()),
  },
});

async function changeSetupOverLink({ req, ctx }: Call): Promise<Reply> {
  const body = await readJson(req);
  if (body.address !== undefined && !ctx.setup.linkRights(ctx.devices.list().length).address) {
    return error(409, "SETUP_LOCKED", "Ein Gerät ist schon gekoppelt: Die Adresse lässt sich hier nicht mehr ändern, nur in der Verwaltung des Servers.");
  }
  changeSetup(ctx, body);
  return setupInfo(ctx);
}

/** Whether the setup link may still import: no device is paired and the setup is open. */
export const importOpen = (ctx: ApiContext) => ctx.setup.linkRights(ctx.devices.list().length).import;

/** The backup as body; see `SetupImport.upload`. The refusal of a locked import comes before anything of the body is read. */
async function uploadBackupOverLink({ req, ctx }: Call): Promise<Reply> {
  if (!importOpen(ctx)) refuseUnread(req, lockedImport());
  // Only here, past route, method, session and the refusals from the headers, the upload leaves the short time for its idle time.
  return ctx.setupImport!.upload(req, () => {
    arrivalLimits.get(req)?.();
    continuations.get(req)?.();
  });
}

/** The 100 that a client waits for with `Expect: 100-continue`, held back for the upload until it is accepted (see `createApi`). */
const continuations = new WeakMap<IncomingMessage, () => void>();

/**
 * Unlike a restore through the admin API this leaves the running setup open: the server has no device after it (they
 * are not part of a backup), and the page's last step is the codes that pair the first ones. A restart then gives no
 * link any more (`SetupStore.imported`). The lock is checked inside `SetupImport.restore`, under its busy flag.
 */
async function restoreBackupOverLink({ req, ctx }: Call): Promise<Reply> {
  const { name, password } = await readJson(req);
  if (typeof name !== "string" || name === "") return error(400, "BAD_REQUEST", "name fehlt: der Name, unter dem der Server das Backup abgelegt hat.");
  if (password !== undefined && password !== null && typeof password !== "string") return error(400, "BAD_REQUEST", "password muss Text sein.");
  return ctx.setupImport!.restore(name, password ?? null);
}

/** One log line per code, with its role and never the code: the log is the trail of who got into the setup. */
async function issueCodeOverLink({ req, ctx }: Call): Promise<Reply> {
  const role = requireRole((await readJson(req)).role);
  const issued = issueCodeWithQr(ctx, role);
  ctx.log(`Kopplungscode über den Einrichtungslink erzeugt (${role}).`);
  return { status: 201, body: issued };
}

async function finishSetupOverLink({ req, ctx }: Call): Promise<Reply> {
  await readJson(req);
  finishSetup(ctx, "über den Einrichtungslink");
  return setupInfo(ctx);
}

/** A file of the setup page, with the headers of the admin page. */
const setupAsset = (path: RegExp, type: string, text: string): Route => ({
  method: "GET",
  path,
  access: "setup-entry",
  handle: () => ({ status: 200, body: null, text, headers: { ...PAGE_HEADERS, "content-type": type } }),
});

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
  setupAsset(/^\/setup$/, "text/html; charset=utf-8", SETUP_PAGE),
  setupAsset(/^\/setup\.js$/, "text/javascript; charset=utf-8", SETUP_JS),
  setupAsset(/^\/setup\.css$/, "text/css; charset=utf-8", SETUP_CSS),
  { method: "POST", path: /^\/api\/setup\/session$/, access: "setup-entry", handle: exchangeSetupToken },
  { method: "GET", path: /^\/api\/setup$/, access: "setup", handle: async ({ ctx }) => setupInfo(ctx) },
  { method: "PUT", path: /^\/api\/setup$/, access: "setup", handle: changeSetupOverLink },
  { method: "POST", path: /^\/api\/setup\/codes$/, access: "setup", handle: issueCodeOverLink },
  { method: "POST", path: /^\/api\/setup\/done$/, access: "setup", handle: finishSetupOverLink },
  { method: "POST", path: BACKUP_UPLOAD, access: "setup", handle: uploadBackupOverLink },
  { method: "POST", path: /^\/api\/setup\/restore$/, access: "setup", handle: restoreBackupOverLink },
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
    const refused = route.access === "setup" ? setupSessionRefused(ctx, req) : null;
    return refused ?? route.handle({ req, params, query: url.searchParams, device: null, ctx });
  }
  const auth = authenticate(ctx, req);
  if ("reply" in auth) return auth.reply;
  const { device } = auth;
  if (route.access !== "public") {
    if (!device) return error(401, "UNAUTHORIZED", "Dafür braucht es ein gekoppeltes Gerät.", { "www-authenticate": "Bearer" });
    if (!route.access.includes(device.role)) return error(403, "FORBIDDEN", "Das darf ein Gerät dieser Rolle nicht.");
  }
  if (device) ctx.devices.seen(device, ctx.now());
  return route.handle({ req, params, query: url.searchParams, device, ctx });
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
  else res.end(reply.text ?? JSON.stringify(reply.body));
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

/** The way out of `limitArrival` for a request: used once an upload is accepted, which is bounded by its idle time instead. */
const arrivalLimits = new WeakMap<IncomingMessage, () => void>();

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
