import { randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import type { BackupService } from "./backups";
import { digestOf, matchesDigest } from "./constant-time";
import { recordEvent } from "./admin-web/audit";
import { resetAdminPassword } from "./admin-web/reset";
import { COMPANION_BACKUPS, finishSetupOrLog, issueCodeWithQr, requireRole, setDeviceLocked, type ApiContext, type Doer } from "./api-kit";
import { replyForError, requestPath, send } from "./http";
import { readJson } from "./request-body";
import { error, type Reply } from "./reply";
import { updatingReply } from "./database";
import { isVersion, type UpdatePreparer } from "./update-prepare";

/** Loopback only: the admin listener is never reachable from the network, and a proxy must not forward its port. */
export const ADMIN_ADDRESS = "127.0.0.1";
export const DEFAULT_ADMIN_PORT = 8421;
/** Header that carries the admin key; a custom header also makes every cross-site request a preflight, which is never granted. */
export const ADMIN_HEADER = "x-zettel-admin";

/** `state/admin.json`: where the running server's admin listener is and its key, readable by the server's user only. */
export type AdminAccess = { port: number; key: string };
export const adminAccessFile = (stateDir: string) => join(stateDir, "admin.json");

export function readAdminAccess(stateDir: string): AdminAccess {
  try {
    return JSON.parse(readFileSync(adminAccessFile(stateDir), "utf8")) as AdminAccess;
  } catch {
    throw new Error(`Der Server läuft nicht auf diesem Datenverzeichnis (${adminAccessFile(stateDir)} fehlt).`);
  }
}

/** What the control channel records: the command line, at the machine of the server. */
const CLI: Doer = { via: "cli", address: ADMIN_ADDRESS };

/** Backups and restore (plan 5.6): the list, a backup now, and a full restore from one. */
async function backupCall(ctx: ApiContext, backups: BackupService | null, req: IncomingMessage, method: string, path: string): Promise<Reply | null> {
  if (path !== "/api/backups" && path !== "/api/restore") return null;
  if (backups === null) return error(409, "COMPANION", COMPANION_BACKUPS);
  if (method === "GET" && path === "/api/backups") return { status: 200, body: { backups: backups.list() } };
  if (method === "POST" && path === "/api/backups") {
    const backup = await backups.create();
    recordEvent(ctx, { action: "backup-created", detail: { name: backup.name }, ...CLI });
    return { status: 201, body: { backup } };
  }
  if (method === "POST" && path === "/api/restore") {
    const { file, password } = await readJson(req);
    if (typeof file !== "string" || file === "") return error(400, "BAD_REQUEST", "file fehlt: der Name eines Backups aus dem Backup-Ordner oder ein absoluter Pfad.");
    if (password !== undefined && password !== null && typeof password !== "string") return error(400, "BAD_REQUEST", "password muss Text sein.");
    const report = await backups.restore(file, password ?? null).catch((e: unknown) => {
      recordEvent(ctx, { action: "restore", detail: { result: "error", name: file }, ...CLI });
      throw e;
    });
    recordEvent(ctx, { action: "restore", detail: { result: "ok", name: file }, ...CLI });
    // A server that was filled from a backup is set up: the link of its start must not stay a way to a second restore.
    finishSetupOrLog(ctx, "ein Backup wurde über die Verwaltung wiederhergestellt");
    return { status: 200, body: report };
  }
  return null;
}

/**
 * The control channel's routes that write `state/`. They are refused in the maintenance mode of an update, like their
 * twins in the web administration (`Route.changesState`): a rollback puts `state/` back as the update's snapshot had it
 * and would take a lock or a new password back unseen.
 */
export const STATE_WRITES: readonly { method: string; path: RegExp }[] = [
  { method: "POST", path: /^\/api\/devices\/[\w-]+\/(?:lock|unlock)$/ },
  { method: "POST", path: /^\/api\/admin-password\/reset$/ },
  // The data set is open while a new version waits for the updater, and a rollback would take the restored one back.
  { method: "POST", path: /^\/api\/restore$/ },
  { method: "POST", path: /^\/api\/update\/install$/ },
];

/** What the control channel needs of the running server beyond its context. */
export type AdminServices = {
  backups: BackupService | null;
  update: UpdatePreparer;
  /** Resolves when the server listens and its database is open (or is being replaced); rejects with the reason otherwise. */
  health: () => void;
};

/** Prepares the server for the update to the version in the body (`zettel-server update-prepare`). */
async function prepareUpdate(update: UpdatePreparer, req: IncomingMessage): Promise<Reply> {
  const { to } = await readJson(req);
  if (!isVersion(to)) return error(400, "BAD_REQUEST", "to fehlt: die Version, auf die aktualisiert wird, etwa 0.33.0.");
  return { status: 200, body: await update.prepare(to, CLI) };
}

/**
 * Asks the updater for the update to the version in the body (`zettel-server update`). The command line may hand over the signed feed
 * itself (`feedJson`, `feedSignature`): for a server that cannot reach the feed, and for tests. It is checked like any other.
 */
async function installUpdate(ctx: ApiContext, req: IncomingMessage): Promise<Reply> {
  const { version, feedJson, feedSignature, confirmFailed } = await readJson(req);
  if (!isVersion(version)) return error(400, "BAD_REQUEST", "version fehlt: die Version, auf die aktualisiert wird, etwa 0.33.0.");
  if ((feedJson === undefined) !== (feedSignature === undefined) || [feedJson, feedSignature].some((part) => part !== undefined && typeof part !== "string")) {
    return error(400, "BAD_REQUEST", "feedJson und feedSignature gehören zusammen und sind Text.");
  }
  if (confirmFailed !== undefined && typeof confirmFailed !== "boolean") return error(400, "BAD_REQUEST", "confirmFailed muss wahr oder falsch sein.");
  const feed = typeof feedJson === "string" ? { json: Buffer.from(feedJson, "utf8"), signature: feedSignature as string } : undefined;
  return { status: 202, body: await ctx.updates!.install({ version, doer: CLI, confirmFailed, feed }) };
}

function checkHealth(health: () => void): Reply {
  try {
    health();
  } catch (e) {
    return error(503, "UNHEALTHY", e instanceof Error ? e.message : String(e));
  }
  return { status: 200, body: { ok: true } };
}

async function adminCall(ctx: ApiContext, services: AdminServices, req: IncomingMessage, method: string, path: string): Promise<Reply> {
  if (ctx.maintenance.active && STATE_WRITES.some((write) => write.method === method && write.path.test(path))) return updatingReply();
  const backupReply = await backupCall(ctx, services.backups, req, method, path);
  if (backupReply) return backupReply;
  if (method === "POST" && path === "/api/update/prepare") return prepareUpdate(services.update, req);
  if (method === "POST" && path === "/api/update/install") return installUpdate(ctx, req);
  if (method === "GET" && path === "/api/update/run") return { status: 200, body: ctx.updates!.describe() };
  if (method === "GET" && path === "/api/update/status") return { status: 200, body: services.update.status() };
  if (method === "GET" && path === "/api/health") return checkHealth(services.health);
  if (method === "GET" && path === "/api/devices") return { status: 200, body: { devices: ctx.devices.list() } };
  const lock = /^\/api\/devices\/([\w-]+)\/(lock|unlock)$/.exec(path);
  if (method === "POST" && lock) {
    await readJson(req);
    return setDeviceLocked(ctx, lock[1], lock[2] === "lock", CLI);
  }
  if (method === "POST" && path === "/api/codes") {
    const role = requireRole((await readJson(req)).role);
    const issued = issueCodeWithQr(ctx, role);
    recordEvent(ctx, { action: "code-issued", detail: { role }, ...CLI });
    return { status: 201, body: issued };
  }
  if (method === "POST" && path === "/api/admin-password/reset") {
    await readJson(req);
    return { status: 200, body: { password: await resetAdminPassword(ctx, ADMIN_ADDRESS) } };
  }
  return error(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
}

export type RunningAdmin = { port: number; close(): Promise<void> };

/**
 * The control channel of the exec CLI on `127.0.0.1`, API only: devices, locking and pairing codes, the same as
 * `zettel-server pair`, the backups of the data set (`zettel-server backups`, `backup`, `restore`), the new
 * password of the web administration (`zettel-server admin-password`), the preparation for an update
 * (`update-prepare`, and `GET /api/update/status`, which says whether the server is held), the request for a self-update (`update`, `update-status`) and the health check of the container (`health`). What it does the event log records as `cli`. Loopback
 * alone is no login (another local user, a web page doing DNS rebinding): the Host header must name this listener
 * and the API wants the key from `state/admin.json`, new on every start, in its own header.
 */
export async function startAdmin(ctx: ApiContext, services: AdminServices, port: number, stateDir: string): Promise<RunningAdmin> {
  const key = randomBytes(32).toString("base64url");
  const expected = digestOf(key);
  let hosts: string[] = [];

  const server: Server = createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const path = requestPath(req.url);
    if (!hosts.includes(req.headers.host ?? "")) {
      send(res, error(403, "WRONG_HOST", "Die Verwaltung ist nur über 127.0.0.1 erreichbar."));
      return;
    }
    const given = req.headers[ADMIN_HEADER];
    if (typeof given !== "string" || !matchesDigest(given, expected)) {
      send(res, error(401, "UNAUTHORIZED", "Der Verwaltungsschlüssel fehlt oder ist falsch."));
      return;
    }
    let reply: Reply;
    try {
      reply = path === null ? error(400, "BAD_REQUEST", "Ungültiges Anfrageziel.") : await adminCall(ctx, services, req, method, path);
    } catch (e) {
      reply = replyForError(e, ctx.log, `Verwaltung ${method} ${path}`);
    }
    send(res, reply);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, ADMIN_ADDRESS, () => resolve());
  });
  const actual = (server.address() as AddressInfo).port;
  hosts = [`${ADMIN_ADDRESS}:${actual}`, `localhost:${actual}`];
  const file = adminAccessFile(stateDir);
  writeFileSync(file, JSON.stringify({ port: actual, key } satisfies AdminAccess), { mode: 0o600 });
  return {
    port: actual,
    async close() {
      rmSync(file, { force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
