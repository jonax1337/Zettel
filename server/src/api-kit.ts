import type { IncomingMessage } from "node:http";
import { renderSVG } from "uqr";
import type { CallQueue } from "$lib/db/driver-node";
import type { AdminRequest, AdminWeb } from "./admin-web/context";
import type { WebPages } from "./admin-web/web-pages";
import type { BackupService } from "./backups";
import type { BodyKind } from "./admin-web/csrf";
import type { FailureLimiter } from "./attempts";
import type { ChangeFeed } from "./changes";
import type { DesktopUploads } from "./desktop-upload";
import type { Maintenance } from "./maintenance";
import type { UpdateChannel } from "./update-channel";
import { isRole, type Device, type DeviceStore, type Role } from "./devices";
import type { Log } from "./log";
import type { ReceiptUploads } from "./mobile-write";
import { displayCode, type PairingCodes } from "./pairing";
import { error, HttpError, type Reply } from "./reply";
import { recordEvent } from "./admin-web/audit";
import type { AdminVia } from "./admin-web/events";
import { describeSetup, parseSetupChange, type SetupStore } from "./setup";
import type { BackupUpload } from "./backup-upload";
import type { SetupLink } from "./setup-link";
import type { UpdateChecker } from "./update-check";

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
  /** The backups of the data set; null in companion mode, where the desktop app makes them. */
  backups: BackupService | null;
  /** The backup upload of the setup page (plan 6.3) and of the administration (plan 3.2); null in companion mode. */
  backupUpload: BackupUpload | null;
  /** The search for newer server releases: off until the owner switches it on (plan: docs/server-updates.md, 2). */
  updateCheck: UpdateChecker;
  /** The web administration (plan 3.2): the password, the sessions, the event log and what the pages show. */
  admin: AdminWeb;
  /** The setup and administration pages and their assets, as built (plan 4.3). */
  web: WebPages;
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
  /** On while the server is prepared for an update, or the new version waits for the updater's confirmation: the device API answers 503 `UPDATING`. */
  maintenance: Maintenance;
  /** The self-update (`update-channel.ts`); null until the server has wired it, and its requests are refused in companion mode. */
  updates: UpdateChannel | null;
  /** How long a poll for changes waits when nothing changed. */
  changeHoldMs: number;
};

/**
 * "public" needs no token; otherwise the roles that may call. A route lists its roles or nobody may. The two
 * setup kinds (plan 6.2) need no device and exist only while the setup is open: "setup-entry" is the page and the
 * exchange of the link's token, "setup" the rest, with the session key that exchange gave. The two administration
 * kinds (plan 3.2) are for the browser and never for a device: "admin-entry" is open to anybody who may reach the
 * administration (the page, the state, the login), "admin" needs a signed-in session.
 */
export type Access = "public" | "setup-entry" | "setup" | "admin-entry" | "admin" | readonly Role[];
export type SetupAccess = "setup-entry" | "setup";
export const isSetupAccess = (access: Access): access is SetupAccess => access === "setup-entry" || access === "setup";
export type AdminAccess = "admin-entry" | "admin";
export const isAdminAccess = (access: Access): access is AdminAccess => access === "admin-entry" || access === "admin";
export type Call = {
  req: IncomingMessage;
  params: string[];
  query: URLSearchParams;
  device: Device | null;
  /** Who is asking the administration; null for every route that is not one of it. */
  admin: AdminRequest | null;
  ctx: ApiContext;
};
export type Route = {
  method: string;
  path: RegExp;
  access: Access;
  /** A setup route that works before the administration's password exists; every other one answers 409 until it does (plan 3.6). */
  beforePassword?: true;
  /** An administration route that judges a password: the address's failures are checked before anything else is. */
  judgesPassword?: true;
  /** What the body of an administration route is; without it JSON for a method that sends one, none otherwise. */
  body?: BodyKind;
  /** A route of the device API that the maintenance mode of an update leaves up: the assets of the setup and administration pages, which a browser loads. */
  staysOpenInMaintenance?: true;
  /**
   * An administration route that writes `state/` or the data set (devices, password, setup, a restore) or starts an update: refused in the
   * maintenance mode, because a rollback would take the change back unseen. The data set is open while a new version waits for the
   * updater's confirmation, so a restore is refused there by this flag and not by the database.
   */
  changesState?: true;
  handle: (call: Call) => Reply | Promise<Reply>;
};

export const COMPANION_BACKUPS = "Im Begleitbetrieb gehören Datenbank und Dokumente der Desktop-App; Backups macht und stellt die App wieder her.";

export const tooManyAttempts = (wait: number) =>
  error(429, "TOO_MANY_ATTEMPTS", "Zu viele Fehlversuche. Später erneut versuchen.", { "retry-after": String(wait) });

/**
 * No device is paired while a backup arrives or is restored, and no code made: an import is only allowed without a
 * paired device (see `importOpen`), and a pairing inside that window would break the rule.
 */
export function refuseWhileImporting(ctx: ApiContext, after: string): void {
  if (ctx.backupUpload?.busy) throw new HttpError(error(409, "IMPORT_BUSY", `Ein Backup wird gerade hochgeladen oder eingespielt. ${after}`));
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

/** Who did something the administration records: the way it came in and, for the web, the address. */
export type Doer = { via: AdminVia; address: string };

export function setDeviceLocked(ctx: ApiContext, id: string, locked: boolean, doer: Doer): Reply {
  const device = ctx.devices.setLocked(id, locked);
  if (!device) return error(404, "DEVICE_NOT_FOUND", "Dieses Gerät gibt es nicht.");
  recordEvent(ctx, { action: locked ? "device-locked" : "device-unlocked", detail: { id: device.id, name: device.name }, ...doer });
  return { status: 200, body: { device } };
}

/** What the setup page and the administration show of the setup: see `describeSetup`. */
export const describedSetup = (ctx: ApiContext) => describeSetup(ctx.setup, ctx.devices.list().length, ctx.pairing);

/** Applies the name and address a PUT asks for; the names of the fields it changed, as the event log records them. */
export function changeSetup(ctx: ApiContext, body: Record<string, unknown>): string {
  const change = parseSetupChange(body);
  ctx.setup.update(change);
  ctx.log("Name oder Adresse des Servers geändert.");
  return Object.keys(change).join(",");
}

/** A header's value as the string it came in (a repeated header arrives joined, which no token or key matches); none when it is missing. */
export const singleHeader = (req: IncomingMessage, name: string): string | undefined => {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
};

/** The routes of the backup upload (setup and administration), whose accepted requests are bounded by their idle time (`UPLOAD_IDLE_TIMEOUT_MS`) instead of `REQUEST_TIMEOUT_MS`. */
export const BACKUP_UPLOAD = /^\/api\/(?:setup\/backup|admin\/backups\/upload)$/;

/** The way out of `limitArrival` for a request: used once an upload is accepted, which is bounded by its idle time instead. */
export const arrivalLimits = new WeakMap<IncomingMessage, () => void>();

/** Once an upload is accepted, nothing of its headers is left to refuse: it leaves the short time for its idle time and gets its 100. */
export function uploadAccepted(req: IncomingMessage): void {
  arrivalLimits.get(req)?.();
  continuations.get(req)?.();
}

/** The 100 that a client waits for with `Expect: 100-continue`, held back for the upload until it is accepted (see `createApi`). */
export const continuations = new WeakMap<IncomingMessage, () => void>();

