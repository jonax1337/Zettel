import type { IncomingMessage } from "node:http";
import { renderSVG } from "uqr";
import type { CallQueue } from "$lib/db/driver-node";
import type { FailureLimiter } from "./attempts";
import type { ChangeFeed } from "./changes";
import type { DesktopUploads } from "./desktop-upload";
import { isRole, type Device, type DeviceStore, type Role } from "./devices";
import type { Log } from "./log";
import type { ReceiptUploads } from "./mobile-write";
import { displayCode, type PairingCodes } from "./pairing";
import { error, HttpError, type Reply } from "./reply";
import type { SetupStore } from "./setup";
import type { SetupImport } from "./setup-import";
import type { SetupLink } from "./setup-link";

/** What the routes of the device API share: the context a request runs in, the shape of a route, and the steps several routes take. */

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
};

/**
 * "public" needs no token; otherwise the roles that may call. A route lists its roles or nobody may. The two
 * setup kinds (plan 6.2) need no device and exist only while the setup is open: "setup-entry" is the page and the
 * exchange of the link's token, "setup" the rest, with the session key that exchange gave.
 */
export type Access = "public" | "setup-entry" | "setup" | readonly Role[];
export type SetupAccess = "setup-entry" | "setup";
export const isSetupAccess = (access: Access): access is SetupAccess => access === "setup-entry" || access === "setup";
export type Call = { req: IncomingMessage; params: string[]; query: URLSearchParams; device: Device | null; ctx: ApiContext };
export type Route = { method: string; path: RegExp; access: Access; handle: (call: Call) => Reply | Promise<Reply> };

export const tooManyAttempts = (wait: number) =>
  error(429, "TOO_MANY_ATTEMPTS", "Zu viele Fehlversuche. Später erneut versuchen.", { "retry-after": String(wait) });

/**
 * No device is paired while a backup arrives or is restored, and no code made: an import is only allowed without a
 * paired device (see `importOpen`), and a pairing inside that window would break the rule.
 */
export function refuseWhileImporting(ctx: ApiContext, after: string): void {
  if (ctx.setupImport?.busy) throw new HttpError(error(409, "IMPORT_BUSY", `Ein Backup wird gerade hochgeladen oder eingespielt. ${after}`));
}

/** A new pairing code with everything the terminal, the setup page and a desktop app show for it. */
export function issueCode(ctx: ApiContext, role: Role) {
  refuseWhileImporting(ctx, "Danach lässt sich ein Code erzeugen.");
  const { code, expiresAt } = ctx.codes.issue(role, ctx.now());
  const address = ctx.pairing.address();
  const { fingerprint } = ctx.pairing;
  const link = `zettel://pair?u=${encodeURIComponent(address)}&c=${code}${fingerprint ? `&f=${fingerprint}` : ""}`;
  return { code: displayCode(code), role, expiresAt: new Date(expiresAt).toISOString(), address, fingerprint, link };
}

/** `issueCode` with the QR code of its link as SVG, for the setup page, which shows it. */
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

export function setDeviceLocked(ctx: ApiContext, id: string, locked: boolean): Reply {
  const device = ctx.devices.setLocked(id, locked);
  if (!device) return error(404, "DEVICE_NOT_FOUND", "Dieses Gerät gibt es nicht.");
  ctx.log(`Gerät ${locked ? "gesperrt" : "entsperrt"}: ${device.name} (${device.id})`);
  return { status: 200, body: { device } };
}

/** A header's value as the string it came in (a repeated header arrives joined, which no token or key matches); none when it is missing. */
export const singleHeader = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
};

/** The route of the backup upload, whose accepted requests are bounded by their idle time (`UPLOAD_IDLE_TIMEOUT_MS`) instead of `REQUEST_TIMEOUT_MS`. */
export const BACKUP_UPLOAD = /^\/api\/setup\/backup$/;

/** The way out of `limitArrival` for a request: used once an upload is accepted, which is bounded by its idle time instead. */
export const arrivalLimits = new WeakMap<IncomingMessage, () => void>();

/** The 100 that a client waits for with `Expect: 100-continue`, held back for the upload until it is accepted (see `createApi`). */
export const continuations = new WeakMap<IncomingMessage, () => void>();

