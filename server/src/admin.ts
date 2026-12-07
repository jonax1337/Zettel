import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { renderSVG } from "uqr";
import { ADMIN_CSS, ADMIN_JS, ADMIN_PAGE } from "./admin-page";
import type { BackupService } from "./backups";
import { isRole } from "./devices";
import { finishSetup, issueCode, readJson, replyForError, requestPath, send, setDeviceLocked, type ApiContext } from "./http";
import { error, type Reply } from "./reply";
import { describeSetup, parseSetupChange } from "./setup";

/** Loopback only: the admin listener is never reachable from the network, and a proxy must not forward its port. */
export const ADMIN_ADDRESS = "127.0.0.1";
export const DEFAULT_ADMIN_PORT = 8421;
/** Header that carries the admin key; a custom header also makes every cross-site request a preflight, which is never granted. */
export const ADMIN_HEADER = "x-zettel-admin";

/**
 * `state/admin.json`: where the running server's admin listener is, its key and its process id (`stop` waits for
 * the process to be gone), readable by the server's user only.
 */
export type AdminAccess = { port: number; key: string; pid: number };
export const adminAccessFile = (stateDir: string) => join(stateDir, "admin.json");

export function readAdminAccess(stateDir: string): AdminAccess {
  try {
    return JSON.parse(readFileSync(adminAccessFile(stateDir), "utf8")) as AdminAccess;
  } catch {
    throw new Error(`Der Server läuft nicht auf diesem Datenverzeichnis (${adminAccessFile(stateDir)} fehlt).`);
  }
}

const digest = (value: string) => createHash("sha256").update(value).digest();

const STATIC: Record<string, { type: string; body: string }> = {
  "/": { type: "text/html; charset=utf-8", body: ADMIN_PAGE },
  "/admin.js": { type: "text/javascript; charset=utf-8", body: ADMIN_JS },
  "/admin.css": { type: "text/css; charset=utf-8", body: ADMIN_CSS },
};

const PAGE_HEADERS = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

const COMPANION_BACKUPS = "Im Begleitbetrieb gehören Datenbank und Dokumente der Desktop-App; Backups macht und stellt die App wieder her.";

/** Backups and restore (plan 5.6): the list, a backup now, and a full restore from one. */
async function backupCall(backups: BackupService | null, req: IncomingMessage, method: string, path: string): Promise<Reply | null> {
  if (path !== "/api/backups" && path !== "/api/restore") return null;
  if (backups === null) return error(409, "COMPANION", COMPANION_BACKUPS);
  if (method === "GET" && path === "/api/backups") return { status: 200, body: { backups: backups.list() } };
  if (method === "POST" && path === "/api/backups") return { status: 201, body: { backup: await backups.create() } };
  if (method === "POST" && path === "/api/restore") {
    const { file, password } = await readJson(req);
    if (typeof file !== "string" || file === "") return error(400, "BAD_REQUEST", "file fehlt: der Name eines Backups aus dem Backup-Ordner oder ein absoluter Pfad.");
    if (password !== undefined && password !== null && typeof password !== "string") return error(400, "BAD_REQUEST", "password muss Text sein.");
    return { status: 200, body: await backups.restore(file, password ?? null) };
  }
  return null;
}

/** Name, address and state of the setup (plan 6.1); the admin may change the address also after the setup is done. */
async function setupCall(ctx: ApiContext, req: IncomingMessage, method: string, path: string): Promise<Reply | null> {
  const described = (): Reply => ({ status: 200, body: describeSetup(ctx.setup, ctx.devices.list().length, ctx.pairing) });
  if (path === "/api/setup" && method === "GET") return described();
  if (path === "/api/setup" && method === "PUT") {
    ctx.setup.update(parseSetupChange(await readJson(req)));
    ctx.log("Name oder Adresse des Servers geändert.");
    return described();
  }
  if (path === "/api/setup/done" && method === "POST") {
    await readJson(req);
    finishSetup(ctx, "über die Verwaltung");
    return described();
  }
  return null;
}

async function adminCall(ctx: ApiContext, backups: BackupService | null, req: IncomingMessage, method: string, path: string): Promise<Reply> {
  const backupReply = await backupCall(backups, req, method, path);
  if (backupReply) return backupReply;
  const setupReply = await setupCall(ctx, req, method, path);
  if (setupReply) return setupReply;
  if (method === "POST" && path === "/api/stop") {
    await readJson(req);
    ctx.log("Beenden über die Verwaltung angefordert.");
    // Not before the reply is out: closing the admin listener waits for this connection.
    setImmediate(ctx.stop);
    return { status: 200, body: { stopping: true } };
  }
  if (method === "GET" && path === "/api/devices") return { status: 200, body: { devices: ctx.devices.list() } };
  const lock = /^\/api\/devices\/([\w-]+)\/(lock|unlock)$/.exec(path);
  if (method === "POST" && lock) {
    await readJson(req);
    return setDeviceLocked(ctx, lock[1], lock[2] === "lock");
  }
  if (method === "POST" && path === "/api/codes") {
    const { role } = await readJson(req);
    if (!isRole(role)) return error(400, "BAD_REQUEST", 'Die Rolle muss "desktop" oder "phone" sein.');
    const issued = issueCode(ctx, role);
    return { status: 201, body: { ...issued, qrSvg: renderSVG(issued.link, { ecc: "M", border: 2 }) } };
  }
  return error(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
}

export type RunningAdmin = { port: number; close(): Promise<void> };

/**
 * The admin page and its API on `127.0.0.1`: devices, locking and pairing codes, the same as
 * `zettel-server pair`, the backups of the data set (`zettel-server backups`, `backup`, `restore`), the setup
 * (name, address, done) and stopping the server (`zettel-server stop`). Loopback alone is no login (another local user, a web page doing DNS
 * rebinding): the Host header must name this listener and the API wants the key from
 * `state/admin.json`, new on every start, in its own header.
 */
export async function startAdmin(ctx: ApiContext, backups: BackupService | null, port: number, stateDir: string): Promise<RunningAdmin> {
  const key = randomBytes(32).toString("base64url");
  const expected = digest(key);
  let hosts: string[] = [];

  const server: Server = createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const path = requestPath(req.url);
    if (!hosts.includes(req.headers.host ?? "")) {
      send(res, error(403, "WRONG_HOST", "Die Verwaltung ist nur über 127.0.0.1 erreichbar."));
      return;
    }
    const page = path !== null && method === "GET" ? STATIC[path] : undefined;
    if (page) {
      res.writeHead(200, { "content-type": page.type, ...PAGE_HEADERS });
      res.end(page.body);
      return;
    }
    const given = req.headers[ADMIN_HEADER];
    if (typeof given !== "string" || !timingSafeEqual(digest(given), expected)) {
      send(res, error(401, "UNAUTHORIZED", "Der Verwaltungsschlüssel fehlt oder ist falsch."));
      return;
    }
    let reply: Reply;
    try {
      reply = path === null ? error(400, "BAD_REQUEST", "Ungültiges Anfrageziel.") : await adminCall(ctx, backups, req, method, path);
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
  writeFileSync(file, JSON.stringify({ port: actual, key, pid: process.pid } satisfies AdminAccess), { mode: 0o600 });
  return {
    port: actual,
    async close() {
      rmSync(file, { force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** The admin page's address with the key in the fragment, which the browser never sends. */
export const adminPageUrl = (access: AdminAccess) => `http://${ADMIN_ADDRESS}:${access.port}/#key=${access.key}`;
