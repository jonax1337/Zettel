// A mock of the server's setup and admin API (plan 3.2 and 3.6) with realistic data, for looking at every screen and
// state of the web app without the backend. State lives in memory; a scenario resets it:
//
//   GET  /__mock/scenario?name=<name>            see SCENARIOS
//   POST /__mock/fail  { route, status, code, message, retryAfter? }   the next call of "METHOD /path" fails once
//
// The CSRF rule of the real server is mirrored: an unsafe admin call without the header is refused with 403.
import { randomBytes } from "node:crypto";
import { renderSVG } from "uqr";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const GB = 1024 ** 3;
const MB = 1024 ** 2;
const PASSWORD = "zettel-mock-pass";
const SETUP_TOKEN = "mock-token";
const FINGERPRINT = "9F:3A:1C:77:D2:48:AB:06:5E:91:C3:D4:7B:E0:28:6F:B1:55:0A:93:EC:12:64:8D:3F:A7:C9:20:BE:44:D1:7A";

export const SCENARIOS = [
  "setup", "setup-password-set", "setup-paired", "setup-public-url", "setup-proxy", "setup-used", "setup-expired", "setup-closed",
  "admin", "admin-update", "admin-empty",
  // The self-update: the updater beats and an update is available; a run in progress; its end, rolled back; its end, failed.
  "admin-update-agent", "admin-update-running", "admin-update-rolled-back", "admin-update-failed",
  // The updater went away in the middle of a run; the updater refused the last request (an override file next to the compose file).
  "admin-update-updater-missing", "admin-update-override",
  // A request the updater has not taken up yet; a run that ended well a moment ago (what the sign-in after the switch leads back to).
  "admin-update-pending", "admin-update-done", "admin-no-password", "admin-blocked", "admin-rate-limited", "admin-error",
  // The setup finds the password gone at the server step; the login is accepted but its cookie is not kept.
  "setup-password-lost", "admin-cookie-dropped",
];

const iso = (ms) => new Date(ms).toISOString();

function devices(now) {
  return [
    { id: "d1", name: "Jonas' Pixel 9", role: "phone", platform: "Android 16", created: iso(now - 30 * DAY), lastSeen: iso(now - 4 * 60_000), locked: false },
    { id: "d2", name: "Büro-PC", role: "desktop", platform: "Windows 11", created: iso(now - 61 * DAY), lastSeen: iso(now - 3 * HOUR), locked: false },
    { id: "d3", name: "iPhone von Sabine", role: "phone", platform: "iOS 26", created: iso(now - 12 * DAY), lastSeen: iso(now - 9 * DAY), locked: true },
    { id: "d4", name: "Laptop-mit-einem-sehr-langen-Namen-der-nicht-umbricht-Steuerberatung", role: "desktop", platform: "macOS 26", created: iso(now - 4 * DAY), lastSeen: null, locked: false },
  ];
}

function backups(now) {
  return [
    { name: "auto-2026-12-08.zip", kind: "auto", size: 412 * MB, modified: iso(now - 6 * HOUR) },
    { name: "manual-2026-12-05.zip", kind: "manual", size: 409 * MB, modified: iso(now - 3 * DAY) },
    { name: "pre-restore-2026-11-20.zip", kind: "pre-restore", size: 388 * MB, modified: iso(now - 18 * DAY) },
    { name: "import-2026-11-02.zip", kind: "import", size: 1.4 * GB, modified: iso(now - 36 * DAY) },
    { name: "alt.zip", kind: "other", size: 12 * MB, modified: iso(now - 80 * DAY) },
  ];
}

function events(now) {
  const rows = [
    ["login", {}, "192.168.1.20", "web", 20 * 60_000],
    ["login-failed", { count: 4, since: iso(now - 3 * HOUR) }, "192.168.1.77", "web", 55 * 60_000],
    ["backup-created", { name: "manual-2026-12-05.zip" }, "192.168.1.20", "web", 3 * DAY],
    ["restore", { result: "ok", name: "auto-2026-12-01.zip" }, "192.168.1.20", "web", 4 * DAY],
    ["restore", { result: "failed", name: "alt.zip" }, "192.168.1.20", "web", 4 * DAY + 600_000],
    ["device-locked", { id: "d3", name: "iPhone von Sabine" }, "192.168.1.20", "web", 9 * DAY],
    ["device-renamed", { id: "d2", name: "Büro-PC" }, "192.168.1.20", "web", 10 * DAY],
    ["code-issued", { role: "phone" }, "192.168.1.20", "web", 12 * DAY],
    ["setup-changed", { fields: "name,address" }, "192.168.1.20", "web", 14 * DAY],
    ["sessions-revoked", { count: 3 }, "192.168.1.20", "web", 20 * DAY],
    ["password-reset", {}, "", "cli", 30 * DAY],
    ["setup-done", {}, "192.168.1.20", "setup", 61 * DAY],
  ];
  return rows.map(([action, detail, address, via, ago]) => ({ at: iso(now - ago), action, detail, address, via }));
}

const AGENT = (now) => ({ protocol: 1, composeRevision: 2, version: "0.31.0", at: iso(now - 12_000), alive: true, compatible: true });
const runOf = (phase, now, patch = {}) => ({
  runId: "a1".repeat(16), phase, from: "0.31.0", to: "0.32.0", step: null, error: null, startedAt: iso(now - 6 * 60_000), updatedAt: iso(now - 20_000), ...patch,
});
const RUN_STEPS = ["requested", "pulled", "draining", "switching", "verifying", "done"];

/** The updater and its run per scenario: "admin-update" has none (the self-update is off), the others have a heartbeat. */
function updateRunFor(scenario, now) {
  const run = {
    "admin-update-running": runOf("switching", now),
    "admin-update-rolled-back": runOf("rolled-back", now, { error: "Der neue Server wurde nicht gesund: Die Datenbank ließ sich nicht öffnen." }),
    "admin-update-failed": runOf("failed", now, { step: "data", error: "Die Kopie von Datenbank und state/ ließ sich nicht zurückspielen." }),
    "admin-update-updater-missing": runOf("switching", now),
    "admin-update-done": runOf("done", now, { startedAt: iso(now - 4 * 60_000), updatedAt: iso(now - 90_000) }),
  }[scenario] ?? null;
  const missing = scenario === "admin-update-updater-missing";
  const rejected = scenario === "admin-update-override"
    ? { runId: "b2".repeat(16), reason: "Im Projektordner liegt compose.override.yml. Der Updater arbeitet nur mit compose.yml und würde ihren Inhalt weglassen: Übernimm ihn in die compose.yml oder entferne die Datei, dann geht das Update.", at: iso(now - 90_000) }
    : null;
  const agent = scenario === "admin-update" || !scenario.startsWith("admin-update") ? null : missing ? { ...AGENT(now), at: iso(now - 20 * 60_000), alive: false } : AGENT(now);
  const pending = scenario === "admin-update-pending" ? { runId: "c3".repeat(16), version: "0.32.0", requestedAt: iso(now - 20_000) } : null;
  return { enabled: true, agent, run, rejected, pending, needsConfirmation: scenario === "admin-update-failed", updaterMissing: missing };
}

export function createWorld(scenario) {
  const now = Date.now();
  const admin = scenario.startsWith("admin");
  const empty = scenario === "admin-empty";
  const searching = scenario.startsWith("admin-update");
  const world = {
    scenario, now, latency: 120, fails: new Map(), sessions: new Map(), failedLogins: 0,
    password: scenario === "setup" || scenario === "admin-no-password" ? null : PASSWORD,
    setupOpen: scenario.startsWith("setup") && scenario !== "setup-closed",
    closed: scenario === "setup-closed",
    name: "Zettel Server",
    address: scenario === "setup" || scenario === "setup-password-set" || scenario === "setup-proxy" ? null : "https://192.168.1.10:8420",
    publicUrl: scenario === "setup-public-url" ? "https://zettel.example.org" : null,
    proxy: scenario === "setup-proxy",
    devices: empty || !admin && scenario !== "setup-paired" ? [] : scenario === "setup-paired" ? devices(now).slice(0, 1) : devices(now),
    backups: empty ? [] : backups(now),
    events: empty ? [] : events(now),
    tokenState: scenario === "setup-used" ? "used" : scenario === "setup-expired" ? "expired" : "ok",
    started: now - (3 * DAY + 4 * HOUR + 12 * 60_000),
    uploads: 0,
    // The search for newer releases: on in the scenario that shows one, off otherwise (as on a fresh server).
    updates: { check: searching, channel: "stable", lastCheck: searching ? { at: iso(now - 5 * HOUR), ok: true } : null, latest: searching ? FEED : null },
    installed: scenario === "admin-update-done" ? "0.32.0" : "0.31.0",
    updateRun: updateRunFor(scenario, now),
    // The run an install started: it moves one step with every look at it, as the updater's journal would.
    install: null,
  };
  if (scenario === "admin-no-password") world.name = "NAS im Keller";
  return world;
}

const json = (status, body, headers) => ({ status, body, headers });
const err = (status, code, message, headers) => json(status, { error: { code, message } }, headers);
const noContent = (headers) => ({ status: 204, body: undefined, headers });

function cookieOf(req) {
  return /mock-session=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? null;
}

export async function handle(world, req, url, readBody) {
  const key = `${req.method} ${url.pathname}`;
  const fail = world.fails.get(key);
  if (fail) {
    world.fails.delete(key);
    return err(fail.status, fail.code, fail.message, fail.retryAfter ? { "retry-after": String(fail.retryAfter) } : undefined);
  }
  await new Promise((resolve) => setTimeout(resolve, world.latency));
  const path = url.pathname;
  if (path.startsWith("/api/setup")) return setup(world, req, path, readBody);
  if (path.startsWith("/api/admin")) return adminApi(world, req, url, readBody);
  return err(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
}

function describeSetup(world) {
  const effective = world.publicUrl ?? world.address ?? "https://127.0.0.1:8420";
  return {
    name: world.name, address: world.address, effectiveAddress: effective,
    addressOverridden: world.publicUrl !== null && world.address !== null && world.address !== world.publicUrl,
    state: world.setupOpen ? "open" : "done",
    setupLink: { import: world.setupOpen && world.devices.length === 0, address: world.setupOpen && world.devices.length === 0 },
  };
}

const setupInfo = (world) => ({
  ...describeSetup(world), publicUrl: world.publicUrl, fingerprint: world.proxy ? null : FINGERPRINT,
  backupMaxBytes: 8 * GB, backupFitsBytes: 40 * GB, backupFreeBytes: 96 * GB, adminPasswordSet: world.password !== null, pairedDevices: world.devices.length,
  updateCheck: world.updates.check,
});

async function setup(world, req, path, readBody) {
  if (world.closed || !world.setupOpen) return err(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
  if (path === "/api/setup/session") {
    if (world.tokenState === "used") return err(409, "SETUP_LINK_USED", "Der Einrichtungslink ist schon verwendet worden.");
    if (world.tokenState === "expired") return err(401, "SETUP_EXPIRED", "Der Einrichtungslink ist abgelaufen. Den Server neu starten, dann steht ein neuer Link im Protokoll.");
    if (req.headers["x-zettel-setup"] !== SETUP_TOKEN) return err(401, "SETUP_TOKEN_INVALID", "Der Einrichtungslink ist ungültig. Den Link aus dem Protokoll des Servers öffnen.");
    world.setupSession = randomBytes(16).toString("hex");
    return json(201, { sessionKey: world.setupSession, expiresAt: iso(Date.now() + 4 * HOUR) });
  }
  if (!world.setupSession || req.headers["x-zettel-setup-session"] !== world.setupSession) {
    return err(401, "SETUP_SESSION_INVALID", "Die Sitzung der Einrichtung fehlt oder ist ungültig.");
  }
  const route = `${req.method} ${path}`;
  if (route === "GET /api/setup") return json(200, setupInfo(world));
  if (route === "PUT /api/setup/password") {
    const { password } = await readBody();
    world.password = password;
    return noContent();
  }
  if (world.password === null) return err(409, "ADMIN_PASSWORD_MISSING", "Lege zuerst das Passwort für die Verwaltung fest.");
  if (route === "PUT /api/setup") {
    if (world.scenario === "setup-password-lost") {
      world.password = null;
      return err(409, "ADMIN_PASSWORD_MISSING", "Lege zuerst das Passwort für die Verwaltung fest.");
    }
    const body = await readBody();
    if (body.name !== undefined) world.name = body.name;
    if (body.address !== undefined) world.address = body.address;
    return json(200, setupInfo(world));
  }
  if (route === "POST /api/setup/backup") {
    if (!describeSetup(world).setupLink.import) return err(409, "SETUP_LOCKED", "Ein Gerät ist schon gekoppelt.");
    await readBody({ raw: true });
    return json(201, { name: "import-upload.zip" });
  }
  if (route === "POST /api/setup/restore") {
    const { password } = await readBody();
    if (password === "falsch") return json(422, { error: { code: "BACKUP_PASSWORD_WRONG", message: "Das Passwort des Backups stimmt nicht.", removed: true } });
    return json(200, restoreReport());
  }
  if (route === "PUT /api/setup/updates") {
    world.updates.check = (await readBody()).check === true;
    return json(200, setupInfo(world));
  }
  if (route === "POST /api/setup/codes") return json(201, issue((await readBody()).role, world));
  if (route === "POST /api/setup/done") {
    world.setupOpen = false;
    return json(200, setupInfo(world));
  }
  return err(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
}

function restoreReport() {
  return {
    restored: "import-upload.zip", kept: "import-upload.zip", safetyBackup: "pre-restore-2026-12-08.zip",
    schema: { backup: 41, current: 42 }, warnings: [],
    text: "Das Backup import-upload.zip ist eingespielt (Schema 41, auf 42 gebracht).\nDer vorherige Datenbestand liegt als pre-restore-2026-12-08.zip im Ordner Backups.\nPrüfung der Rechnungskette: ohne Befund.",
  };
}

function issue(role, world) {
  const address = world.publicUrl ?? world.address ?? "https://192.168.1.10:8420";
  const code = Array.from({ length: 8 }, () => "23456789ABCDEFGHJKMNPQRSTUVWXYZ"[Math.floor(Math.random() * 31)]).join("");
  const link = `zettel://pair?u=${encodeURIComponent(address)}&c=${code}&f=${FINGERPRINT.replaceAll(":", "")}`;
  return {
    code: `${code.slice(0, 4)}-${code.slice(4)}`, role, expiresAt: iso(Date.now() + 10 * 60_000), address, fingerprint: FINGERPRINT, link,
    qrSvg: renderSVG(link, { ecc: "M", border: 2 }),
  };
}

function session(world, req) {
  const id = cookieOf(req);
  return id && world.sessions.has(id) ? { id, ...world.sessions.get(id) } : null;
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

async function adminApi(world, req, url, readBody) {
  const path = url.pathname;
  const route = `${req.method} ${path}`;
  if (world.scenario === "admin-blocked") {
    return err(403, "ADMIN_NOT_FROM_HERE", "Die Verwaltung ist von dieser Adresse aus gesperrt. Starte den Server mit --admin-from-anywhere, wenn du sie von überall erreichen willst.");
  }
  if (route === "GET /api/admin/state") {
    const current = session(world, req);
    return json(200, { passwordSet: world.password !== null, signedIn: current !== null, ...(current ? { csrf: current.csrf } : {}) });
  }
  if (route === "POST /api/admin/login") {
    if (req.headers["x-zettel-admin-csrf"] !== "1") return err(403, "CSRF", "Die Anfrage kommt nicht von der Verwaltung.");
    if (world.password === null) return err(409, "ADMIN_PASSWORD_MISSING", "Für diesen Server ist kein Passwort gesetzt.");
    if (world.scenario === "admin-rate-limited") return err(429, "TOO_MANY_ATTEMPTS", "Zu viele Fehlversuche. Später erneut versuchen.", { "retry-after": "540" });
    const { password } = await readBody();
    if (password !== world.password) return err(401, "LOGIN_FAILED", "Das Passwort stimmt nicht.");
    const id = randomBytes(16).toString("hex");
    world.sessions.set(id, { csrf: randomBytes(12).toString("hex") });
    // A browser that drops the cookie (http against a Secure cookie, a proxy) never sends the session back.
    return noContent(world.scenario === "admin-cookie-dropped" ? {} : { "set-cookie": `mock-session=${id}; Path=/; HttpOnly; SameSite=Strict` });
  }
  const current = session(world, req);
  if (!current) return err(401, "UNAUTHORIZED", "Melde dich an.");
  if (UNSAFE.has(req.method) && req.headers["x-zettel-admin-csrf"] !== current.csrf) return err(403, "CSRF", "Die Anfrage kommt nicht von der Verwaltung.");
  if (world.scenario === "admin-error" && route === "GET /api/admin/overview") return err(500, "INTERNAL", "Interner Fehler: Die Datenbank ließ sich nicht lesen.");
  return signedIn(world, req, url, route, readBody, current);
}

const FEED = {
  version: "0.32.0", image: "ghcr.io/jonax1337/zettel-server", digest: "sha256:" + "ab".repeat(32), composeRevision: 2, minSelfUpdateFrom: "0.32.0",
  notes: "https://github.com/jonax1337/zettel/releases/tag/v0.32.0", pubDate: "2026-12-09T09:00:00.000Z",
};

const updateStatus = (world) => ({ installed: world.installed, ...world.updates, available: world.updates.latest !== null && world.updates.latest.version !== world.installed });

/** Each look at a run that an install started takes it one step on; a step later it is done and the server runs the new version. */
function lookAtRun(world) {
  const { install } = world;
  if (install !== null && install.step < RUN_STEPS.length - 1) {
    install.step += 1;
    world.updateRun.run = runOf(RUN_STEPS[install.step], Date.now(), { runId: install.runId, startedAt: install.startedAt });
    if (RUN_STEPS[install.step] === "done") world.installed = world.updateRun.run.to;
  }
  return world.updateRun;
}

async function installUpdate(world, readBody) {
  const { version, adminPassword, confirmFailed } = await readBody();
  if (adminPassword !== world.password) return err(401, "LOGIN_FAILED", "Das Passwort der Verwaltung stimmt nicht.");
  const { agent, run, needsConfirmation } = world.updateRun;
  if (agent === null) return err(409, "UPDATER_MISSING", "Der Updater läuft nicht (kein aktueller Herzschlag).");
  if (run && !["done", "rolled-back", "failed", "aborted"].includes(run.phase)) return err(409, "UPDATE_RUNNING", "Der Server ist schon für ein Update vorbereitet oder wartet auf dessen Abschluss.");
  if (needsConfirmation && confirmFailed !== true) return err(409, "UPDATE_BLOCKED", "Das letzte Update ist fehlgeschlagen: Es muss erst bestätigt werden.");
  if (version !== world.updates.latest?.version) return err(409, "UPDATE_REJECTED", "Die Version stimmt nicht mit dem Feed überein.");
  const runId = randomBytes(16).toString("hex");
  world.install = { step: 0, runId, startedAt: iso(Date.now()) };
  world.updateRun.needsConfirmation = false;
  world.updateRun.rejected = null;
  world.updateRun.run = runOf("requested", Date.now(), { runId, startedAt: world.install.startedAt, updatedAt: world.install.startedAt });
  return json(202, { runId, from: world.installed, to: version });
}

function overview(world) {
  const dev = world.devices;
  const last = [...world.backups].sort((a, b) => b.modified.localeCompare(a.modified))[0] ?? null;
  return {
    name: world.name, version: world.installed, startedAt: iso(world.started), effectiveAddress: world.publicUrl ?? world.address ?? "https://192.168.1.10:8420",
    address: world.address, addressOverridden: false, fingerprint: world.proxy ? null : FINGERPRINT, transport: world.proxy ? "proxy" : "tls", companion: false,
    setupState: "done",
    devices: { phone: dev.filter((d) => d.role === "phone").length, desktop: dev.filter((d) => d.role === "desktop").length, locked: dev.filter((d) => d.locked).length },
    storage: { database: 188 * MB, documents: world.scenario === "admin-empty" ? 0 : 1.1 * GB, backups: world.backups.reduce((sum, b) => sum + b.size, 0), free: 96.4 * GB },
    lastBackup: last, autoBackup: { enabled: true, intervalDays: 1 },
    update: updateStatus(world).available ? { available: true, version: world.updates.latest.version } : null,
  };
}

async function signedIn(world, req, url, route, readBody, current) {
  const device = /^(?:PATCH|POST|DELETE) \/api\/admin\/devices\/([\w-]+)(?:\/(lock|unlock))?$/.exec(route);
  if (device) {
    const found = world.devices.find((d) => d.id === device[1]);
    if (!found) return err(404, "DEVICE_NOT_FOUND", "Dieses Gerät gibt es nicht.");
    if (req.method === "DELETE") world.devices = world.devices.filter((d) => d !== found);
    else if (req.method === "PATCH") found.name = (await readBody()).name;
    else found.locked = device[2] === "lock";
    return req.method === "DELETE" ? noContent() : json(200, { device: found });
  }
  const download = /^GET \/api\/admin\/backups\/([^/]+)\/download$/.exec(route);
  if (download) {
    if (!world.backups.some((b) => b.name === decodeURIComponent(download[1]))) return err(404, "NOT_FOUND", "Dieses Backup gibt es nicht.");
    return { status: 200, raw: Buffer.from("PK\u0003\u0004mock"), headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${download[1]}"` } };
  }
  switch (route) {
    case "POST /api/admin/logout":
      world.sessions.delete(current.id);
      return noContent({ "set-cookie": "mock-session=; Path=/; Max-Age=0" });
    case "POST /api/admin/sessions/revoke":
      world.sessions.clear();
      return noContent({ "set-cookie": "mock-session=; Path=/; Max-Age=0" });
    case "PUT /api/admin/password": {
      const { current: given, next } = await readBody();
      if (given !== world.password) return err(401, "LOGIN_FAILED", "Das aktuelle Passwort stimmt nicht.");
      world.password = next;
      world.sessions.clear();
      const id = randomBytes(16).toString("hex");
      world.sessions.set(id, { csrf: randomBytes(12).toString("hex") });
      return noContent({ "set-cookie": `mock-session=${id}; Path=/; HttpOnly; SameSite=Strict` });
    }
    case "GET /api/admin/overview": return json(200, overview(world));
    case "GET /api/admin/devices": return json(200, { devices: world.devices });
    case "POST /api/admin/codes": return json(201, issue((await readBody()).role, world));
    case "GET /api/admin/setup": return json(200, describeSetup(world));
    case "PUT /api/admin/setup": {
      const body = await readBody();
      if (body.name !== undefined) world.name = body.name;
      if (body.address !== undefined) world.address = body.address;
      return json(200, describeSetup(world));
    }
    case "GET /api/admin/backups": return json(200, { backups: world.backups });
    case "POST /api/admin/backups": {
      const backup = { name: `manual-${new Date().toISOString().slice(0, 10)}-${world.backups.length}.zip`, kind: "manual", size: 415 * MB, modified: iso(Date.now()) };
      world.backups.unshift(backup);
      return json(201, { backup });
    }
    case "POST /api/admin/backups/upload": {
      await readBody({ raw: true });
      const name = `import-upload-${++world.uploads}.zip`;
      world.backups.unshift({ name, kind: "other", size: 300 * MB, modified: iso(Date.now()) });
      return json(201, { name });
    }
    case "POST /api/admin/restore": {
      const body = await readBody();
      if (body.adminPassword !== world.password) return err(401, "LOGIN_FAILED", "Das Passwort der Verwaltung stimmt nicht.");
      return json(200, restoreReport());
    }
    case "GET /api/admin/updates": return json(200, updateStatus(world));
    case "PUT /api/admin/updates/settings": {
      const change = await readBody();
      if (typeof change.check === "boolean") world.updates.check = change.check;
      if (change.channel === "stable" || change.channel === "beta") world.updates.channel = change.channel;
      if (!world.updates.check) Object.assign(world.updates, { latest: null, lastCheck: null });
      return json(200, updateStatus(world));
    }
    case "POST /api/admin/updates/check": {
      if (!world.updates.check) return err(409, "UPDATE_CHECK_OFF", "Die Update-Suche ist ausgeschaltet.");
      Object.assign(world.updates, { lastCheck: { at: iso(Date.now()), ok: true }, latest: FEED });
      return json(200, updateStatus(world));
    }
    case "GET /api/admin/updates/run": return json(200, lookAtRun(world));
    case "POST /api/admin/updates/install": return installUpdate(world, readBody);
    case "GET /api/admin/events": return json(200, { events: world.events });
    default: return err(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
  }
}

export { PASSWORD, SETUP_TOKEN };
