import type { IncomingMessage } from "node:http";
import { recordEvent } from "./admin-web/audit";
import { PasswordPolicyError } from "./admin-web/password";
import { changeSetup, describedSetup, issueCodeWithQr, requireRole, singleHeader, tooManyAttempts, uploadAccepted, type ApiContext, type Call, type Route } from "./api-kit";
import type { SetupLock } from "./backup-upload";
import { readJson } from "./request-body";
import { parseUpdateSettings } from "./update-check";
import { error, type Reply } from "./reply";
import { lockedImport, MAX_BACKUP_UPLOAD_BYTES, refuseUnread } from "./backup-upload";
import { SETUP_SESSION_HEADER, SETUP_TOKEN_HEADER } from "./setup-link";

/** Ends the setup, once; `reason` goes into the log. False when it was over already. */
function finishSetup(ctx: ApiContext, reason: string): boolean {
  const ended = ctx.setup.finish();
  if (ended) ctx.log(`Einrichtung abgeschlossen: ${reason}.`);
  return ended;
}

/** The setup link's own address in the event log: who used it is the address it came from. */
const linkDoer = (ctx: ApiContext, req: IncomingMessage) => ({ via: "setup", address: ctx.clientAddress(req) }) as const;

/** A desktop app that is paired ends the setup, also where writing that down failed: the file is not the truth then. */
export const setupOpen = (ctx: ApiContext) => ctx.setupLink !== null && ctx.setup.state === "open" && !ctx.devices.hasRole("desktop");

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
export function setupSessionRefused(ctx: ApiContext, req: IncomingMessage): Reply | null {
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
    adminPasswordSet: ctx.admin.password.isSet,
    pairedDevices: ctx.devices.list().length,
    publicUrl: ctx.pairing.publicUrl,
    fingerprint: ctx.pairing.fingerprint,
    backupMaxBytes: MAX_BACKUP_UPLOAD_BYTES,
    updateCheck: ctx.updateCheck.status().check,
    ...(await ctx.backupUpload!.room()),
  },
});

async function changeSetupOverLink({ req, ctx }: Call): Promise<Reply> {
  const body = await readJson(req);
  if (body.address !== undefined && !ctx.setup.linkRights(ctx.devices.list().length).address) {
    return error(409, "SETUP_LOCKED", "Ein Gerät ist schon gekoppelt: Die Adresse lässt sich hier nicht mehr ändern, nur in der Verwaltung des Servers.");
  }
  const fields = changeSetup(ctx, body);
  recordEvent(ctx, { action: "setup-changed", detail: { fields }, ...linkDoer(ctx, req) });
  return setupInfo(ctx);
}

/** The one question of the setup that sends something out later: whether the server may look for newer releases. */
async function changeUpdatesOverLink({ req, ctx }: Call): Promise<Reply> {
  const change = parseUpdateSettings(await readJson(req));
  ctx.updateCheck.configure(change);
  recordEvent(ctx, { action: "update-settings-changed", detail: { fields: Object.keys(change).join(",") }, ...linkDoer(ctx, req) });
  return setupInfo(ctx);
}

/** Whether the setup link may still import: no device is paired and the setup is open. */
export const importOpen = (ctx: ApiContext) => ctx.setup.linkRights(ctx.devices.list().length).import;

/** What only the setup link adds to an import: it ends with the first paired device. */
const setupLock = (ctx: ApiContext): SetupLock => ({ open: () => importOpen(ctx), setup: ctx.setup });

/** The backup as body; see `BackupUpload.upload`. The refusal of a locked import comes before anything of the body is read. */
async function uploadBackupOverLink({ req, ctx }: Call): Promise<Reply> {
  if (!importOpen(ctx)) refuseUnread(req, lockedImport());
  // Only here, past route, method, session and the refusals from the headers, the upload leaves the short time for its idle time.
  const reply = await ctx.backupUpload!.upload(req, () => uploadAccepted(req), setupLock(ctx));
  if (reply.status === 201) recordEvent(ctx, { action: "backup-uploaded", detail: { name: (reply.body as { name: string }).name }, ...linkDoer(ctx, req) });
  return reply;
}

/**
 * Unlike a restore through the admin API this leaves the running setup open: the server has no device after it (they
 * are not part of a backup), and the page's last step is the codes that pair the first ones. A restart then gives no
 * link any more (`SetupStore.imported`). The lock is checked inside `BackupUpload.restoreUploaded`, under its busy flag.
 */
async function restoreBackupOverLink({ req, ctx }: Call): Promise<Reply> {
  const { name, password } = await readJson(req);
  if (typeof name !== "string" || name === "") return error(400, "BAD_REQUEST", "name fehlt: der Name, unter dem der Server das Backup abgelegt hat.");
  if (password !== undefined && password !== null && typeof password !== "string") return error(400, "BAD_REQUEST", "password muss Text sein.");
  const reply = await ctx.backupUpload!.restoreUploaded(name, password ?? null, setupLock(ctx)).catch((e: unknown) => {
    recordEvent(ctx, { action: "restore", detail: { result: "error", name }, ...linkDoer(ctx, req) });
    throw e;
  });
  recordEvent(ctx, { action: "restore", detail: { result: reply.status === 200 ? "ok" : "error", name }, ...linkDoer(ctx, req) });
  return reply;
}

/** One log line per code, with its role and never the code: the log is the trail of who got into the setup. */
async function issueCodeOverLink({ req, ctx }: Call): Promise<Reply> {
  const role = requireRole((await readJson(req)).role);
  const issued = issueCodeWithQr(ctx, role);
  recordEvent(ctx, { action: "code-issued", detail: { role }, ...linkDoer(ctx, req) });
  return { status: 201, body: issued };
}

async function finishSetupOverLink({ req, ctx }: Call): Promise<Reply> {
  await readJson(req);
  if (finishSetup(ctx, "über den Einrichtungslink")) recordEvent(ctx, { action: "setup-done", ...linkDoer(ctx, req) });
  return setupInfo(ctx);
}

/** Sets or replaces the password of the administration while the setup is open (plan 3.6); the one step every other setup route waits for. */
async function setPasswordOverLink({ req, ctx }: Call): Promise<Reply> {
  const { password } = await readJson(req);
  if (typeof password !== "string") return error(400, "BAD_REQUEST", "password muss Text sein.");
  try {
    await ctx.admin.password.set(password, ctx.setup.name, ctx.now());
  } catch (e) {
    if (e instanceof PasswordPolicyError) return error(400, "PASSWORD_POLICY", e.message);
    throw e;
  }
  // A password that replaces one ends the sessions of the old: whoever held them does not hold the new password.
  ctx.admin.sessions.revokeAll();
  recordEvent(ctx, { action: "password-set", ...linkDoer(ctx, req) });
  return { status: 204, body: null, text: "" };
}

export const SETUP_ROUTES: Route[] = [
  { method: "GET", path: /^\/setup$/, access: "setup-entry", handle: ({ ctx }) => ctx.web.page("/setup") },
  { method: "POST", path: /^\/api\/setup\/session$/, access: "setup-entry", handle: exchangeSetupToken },
  { method: "GET", path: /^\/api\/setup$/, access: "setup", beforePassword: true, handle: async ({ ctx }) => setupInfo(ctx) },
  { method: "PUT", path: /^\/api\/setup\/password$/, access: "setup", beforePassword: true, handle: setPasswordOverLink },
  { method: "PUT", path: /^\/api\/setup$/, access: "setup", handle: changeSetupOverLink },
  { method: "PUT", path: /^\/api\/setup\/updates$/, access: "setup", handle: changeUpdatesOverLink },
  { method: "POST", path: /^\/api\/setup\/codes$/, access: "setup", handle: issueCodeOverLink },
  { method: "POST", path: /^\/api\/setup\/done$/, access: "setup", handle: finishSetupOverLink },
  { method: "POST", path: /^\/api\/setup\/backup$/, access: "setup", handle: uploadBackupOverLink },
  { method: "POST", path: /^\/api\/setup\/restore$/, access: "setup", handle: restoreBackupOverLink },
];
