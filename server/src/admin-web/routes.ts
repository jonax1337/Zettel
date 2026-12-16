import { DEFAULT_AUTO_BACKUP_DAYS, formatRestore } from "../backups";
import { loadSettings } from "$lib/db/queries";
import { isVersion } from "../update-prepare";
import type { UpdateChannel } from "../update-channel";
import { changeSetup, COMPANION_BACKUPS, describedSetup, finishSetupOrLog, issueCodeWithQr, requireRole, setDeviceLocked, uploadAccepted, type ApiContext, type Call, type Doer, type Route } from "../api-kit";
import type { BackupService } from "../backups";
import { error, HttpError, type Reply } from "../reply";
import { readJson } from "../request-body";
import { parseUpdateSettings } from "../update-check";
import { recordEvent } from "./audit";
import { AUTH_ROUTES, judgePassword } from "./auth-routes";
import { MAX_EVENTS } from "./events";

/** Who an action of the web administration is recorded for. */
const doer = ({ admin }: Call): Doer => ({ via: "web", address: admin!.address });

const noContent = (): Reply => ({ status: 204, body: null, text: "" });
const badRequest = (message: string) => error(400, "BAD_REQUEST", message);
const notFound = (what: string) => error(404, "NOT_FOUND", `${what} gibt es nicht.`);

/** The backups of the data set, or the 409 of a server that has none (companion mode). */
function backupsOf(ctx: ApiContext): BackupService {
  if (ctx.backups === null) throw new HttpError(error(409, "COMPANION", COMPANION_BACKUPS));
  return ctx.backups;
}

/** The self-update of this server; wired right after the context, so a request never meets none. */
const updatesOf = (ctx: ApiContext): UpdateChannel => ctx.updates!;

const decodeName = (raw: string): string | null => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
};

async function overview(ctx: ApiContext): Promise<Reply> {
  const { setup, devices, admin, backups } = ctx;
  const { addressOverridden } = describedSetup(ctx);
  const all = devices.list();
  const { autoBackupIntervalDays } = await ctx.core.read(() => loadSettings());
  const { available, latest } = ctx.updateCheck.status();
  return {
    status: 200,
    body: {
      name: setup.name,
      version: ctx.server.version,
      startedAt: new Date(admin.startedAt).toISOString(),
      effectiveAddress: ctx.pairing.address(),
      address: setup.address,
      addressOverridden,
      fingerprint: ctx.pairing.fingerprint,
      transport: admin.transport,
      companion: ctx.companion,
      setupState: setup.state,
      devices: { phone: all.filter((d) => d.role === "phone").length, desktop: all.filter((d) => d.role === "desktop").length, locked: all.filter((d) => d.locked).length },
      storage: await admin.storage(),
      lastBackup: backups?.list()[0] ?? null,
      autoBackup: { enabled: admin.autoBackup, intervalDays: autoBackupIntervalDays || DEFAULT_AUTO_BACKUP_DAYS },
      update: available ? { available, version: latest!.version } : null,
    },
  };
}

async function renameDevice(call: Call): Promise<Reply> {
  const { ctx, req, params: [id] } = call;
  const { name } = await readJson(req);
  if (!ctx.devices.list().some((device) => device.id === id)) return error(404, "DEVICE_NOT_FOUND", "Dieses Gerät gibt es nicht.");
  const device = ctx.devices.rename(id, name);
  if (!device) return badRequest("name muss ein Text mit Zeichen sein.");
  recordEvent(ctx, { action: "device-renamed", detail: { id: device.id, name: device.name }, ...doer(call) });
  return { status: 200, body: { device } };
}

async function lockDevice(call: Call, locked: boolean): Promise<Reply> {
  await readJson(call.req);
  return setDeviceLocked(call.ctx, call.params[0], locked, doer(call));
}

function removeDevice(call: Call): Reply {
  const device = call.ctx.devices.remove(call.params[0]);
  if (!device) return error(404, "DEVICE_NOT_FOUND", "Dieses Gerät gibt es nicht.");
  recordEvent(call.ctx, { action: "device-removed", detail: { id: device.id, name: device.name }, ...doer(call) });
  return noContent();
}

async function issueCode(call: Call): Promise<Reply> {
  const role = requireRole((await readJson(call.req)).role);
  const issued = issueCodeWithQr(call.ctx, role);
  recordEvent(call.ctx, { action: "code-issued", detail: { role }, ...doer(call) });
  return { status: 201, body: issued };
}

async function changeServerSetup(call: Call): Promise<Reply> {
  const fields = changeSetup(call.ctx, await readJson(call.req));
  recordEvent(call.ctx, { action: "setup-changed", detail: { fields }, ...doer(call) });
  return { status: 200, body: describedSetup(call.ctx) };
}

async function changeUpdateSettings(call: Call): Promise<Reply> {
  const change = parseUpdateSettings(await readJson(call.req));
  call.ctx.updateCheck.configure(change);
  recordEvent(call.ctx, { action: "update-settings-changed", detail: { fields: Object.keys(change).join(",") }, ...doer(call) });
  return { status: 200, body: call.ctx.updateCheck.status() };
}

async function createBackup(call: Call): Promise<Reply> {
  const backup = await backupsOf(call.ctx).create();
  recordEvent(call.ctx, { action: "backup-created", detail: { name: backup.name }, ...doer(call) });
  return { status: 201, body: { backup } };
}

/** The name as a download shows it: plain ASCII in `filename`, the real name in `filename*` (RFC 6266). */
const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\;%]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`;

async function downloadBackup(call: Call): Promise<Reply> {
  const name = decodeName(call.params[0]);
  const file = name === null ? null : await backupsOf(call.ctx).openListed(name);
  if (name === null || file === null) return notFound("Dieses Backup");
  recordEvent(call.ctx, { action: "backup-downloaded", detail: { name }, ...doer(call) });
  return { status: 200, body: null, file, headers: { "content-type": "application/zip", "content-disposition": attachment(name), "cache-control": "no-store" } };
}

async function uploadBackup(call: Call): Promise<Reply> {
  const { ctx, req } = call;
  backupsOf(ctx);
  const reply = await ctx.backupUpload!.upload(req, () => uploadAccepted(req));
  if (reply.status === 201) recordEvent(ctx, { action: "backup-uploaded", detail: { name: (reply.body as { name: string }).name }, ...doer(call) });
  return reply;
}

/** Restoring replaces the whole data set: the password of the administration is asked for again, whoever holds the session. */
async function restoreBackup(call: Call): Promise<Reply> {
  const { ctx, req } = call;
  const body = await readJson(req);
  const { name, password, adminPassword } = body;
  backupsOf(ctx);
  if (typeof name !== "string" || name === "") return badRequest("name fehlt: der Name eines Backups.");
  if (password !== undefined && password !== null && typeof password !== "string") return badRequest("password muss Text sein.");
  if (typeof adminPassword !== "string") return badRequest("adminPassword fehlt: das Passwort der Verwaltung.");
  const refused = await judgePassword(ctx, doer(call).address, adminPassword);
  // Nothing was touched: an uploaded file waits for the next try, which the page learns from `removed: false`.
  if (refused) return { ...refused, body: { error: { ...(refused.body as { error: object }).error, removed: false } } };
  const upload = ctx.backupUpload!;
  let reply: Reply;
  try {
    reply = await (upload.isWaiting(name) ? upload.restoreUploaded(name, password ?? null) : upload.restoreListed(name, password ?? null));
  } catch (e) {
    recordEvent(ctx, { action: "restore", detail: { result: "error", name }, ...doer(call) });
    throw e;
  }
  const done = reply.status === 200;
  recordEvent(ctx, { action: "restore", detail: { result: done ? "ok" : "error", name }, ...doer(call) });
  // A server that was filled from a backup is set up: the link of its start must not stay a way to a second restore.
  if (done) finishSetupOrLog(ctx, "ein Backup wurde über die Verwaltung wiederhergestellt");
  return reply;
}

/** Asks the updater for the update to a version: it replaces the server, so the password of the administration is asked for again, as for a restore. */
async function installUpdate(call: Call): Promise<Reply> {
  const { ctx, req } = call;
  const { version, adminPassword, confirmFailed } = await readJson(req);
  if (!isVersion(version)) return badRequest("version fehlt: die Version, auf die aktualisiert wird, etwa 0.33.0.");
  if (typeof adminPassword !== "string") return badRequest("adminPassword fehlt: das Passwort der Verwaltung.");
  if (confirmFailed !== undefined && typeof confirmFailed !== "boolean") return badRequest("confirmFailed muss wahr oder falsch sein.");
  const refused = await judgePassword(ctx, doer(call).address, adminPassword);
  if (refused) return refused;
  return { status: 202, body: await updatesOf(ctx).install({ version, doer: doer(call), confirmFailed }) };
}

function events({ ctx, query }: Call): Reply {
  const asked = query.get("limit");
  const limit = asked !== null && /^\d+$/.test(asked) ? Math.min(Math.max(Number(asked), 1), MAX_EVENTS) : MAX_EVENTS;
  return { status: 200, body: { events: ctx.admin.events.list(limit) } };
}

export const ADMIN_ROUTES: Route[] = [
  { method: "GET", path: /^\/admin$/, access: "admin-entry", handle: ({ ctx }) => ctx.web.page("/admin") },
  { method: "GET", path: /^\/assets\/([\w.-]+)$/, access: "public", staysOpenInMaintenance: true, handle: ({ ctx, params: [name] }) => ctx.web.asset(name) },
  ...AUTH_ROUTES,
  { method: "GET", path: /^\/api\/admin\/overview$/, access: "admin", handle: ({ ctx }) => overview(ctx) },
  { method: "GET", path: /^\/api\/admin\/devices$/, access: "admin", handle: ({ ctx }) => ({ status: 200, body: { devices: ctx.devices.list() } }) },
  { method: "PATCH", path: /^\/api\/admin\/devices\/([\w-]+)$/, access: "admin", changesState: true, handle: renameDevice },
  { method: "DELETE", path: /^\/api\/admin\/devices\/([\w-]+)$/, access: "admin", changesState: true, handle: removeDevice },
  { method: "POST", path: /^\/api\/admin\/devices\/([\w-]+)\/lock$/, access: "admin", changesState: true, handle: (call) => lockDevice(call, true) },
  { method: "POST", path: /^\/api\/admin\/devices\/([\w-]+)\/unlock$/, access: "admin", changesState: true, handle: (call) => lockDevice(call, false) },
  { method: "POST", path: /^\/api\/admin\/codes$/, access: "admin", handle: issueCode },
  { method: "GET", path: /^\/api\/admin\/setup$/, access: "admin", handle: ({ ctx }) => ({ status: 200, body: describedSetup(ctx) }) },
  { method: "PUT", path: /^\/api\/admin\/setup$/, access: "admin", changesState: true, handle: changeServerSetup },
  { method: "GET", path: /^\/api\/admin\/backups$/, access: "admin", handle: ({ ctx }) => ({ status: 200, body: { backups: backupsOf(ctx).list() } }) },
  { method: "POST", path: /^\/api\/admin\/backups$/, access: "admin", handle: createBackup },
  { method: "GET", path: /^\/api\/admin\/backups\/([^/]+)\/download$/, access: "admin", handle: downloadBackup },
  { method: "POST", path: /^\/api\/admin\/backups\/upload$/, access: "admin", body: "zip", handle: uploadBackup },
  { method: "POST", path: /^\/api\/admin\/restore$/, access: "admin", judgesPassword: true, changesState: true, handle: restoreBackup },
  { method: "POST", path: /^\/api\/admin\/updates\/install$/, access: "admin", judgesPassword: true, changesState: true, handle: installUpdate },
  { method: "GET", path: /^\/api\/admin\/updates\/run$/, access: "admin", handle: ({ ctx }) => ({ status: 200, body: updatesOf(ctx).describe() }) },
  { method: "GET", path: /^\/api\/admin\/updates$/, access: "admin", handle: ({ ctx }) => ({ status: 200, body: ctx.updateCheck.status() }) },
  { method: "PUT", path: /^\/api\/admin\/updates\/settings$/, access: "admin", changesState: true, handle: changeUpdateSettings },
  { method: "POST", path: /^\/api\/admin\/updates\/check$/, access: "admin", changesState: true, handle: async ({ ctx }) => ({ status: 200, body: await ctx.updateCheck.checkNow() }) },
  { method: "GET", path: /^\/api\/admin\/events$/, access: "admin", handle: events },
];
