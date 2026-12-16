import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { MAX_EVENTS } from "./admin-web/events";
import { MAX_SESSIONS, SESSION_ABSOLUTE_MS, SESSION_COOKIE, SESSION_IDLE_MS } from "./admin-web/sessions";
import { FAILURE_WINDOW_MS, MAX_FAILURES } from "./attempts";
import { MAX_BACKUP_UPLOAD_BYTES } from "./backup-upload";
import { routeAccess } from "./http";
import { startServer } from "./server";
import { type CallOptions, PUBLIC_URL, type Session } from "./testing/admin-http";
import { useServer } from "./testing/admin-server";
import { backupWith, customerNamesIn, ZIP_MAGIC } from "./testing/backup-fixture";
import { fakeZettelHost } from "./testing/fake-host";
import { ADMIN_HTML, SCRIPT, TEST_PASSWORD_PARAMS, TEST_WEB } from "./testing/web-fixture";
import { ADMIN_API_HEADERS, ASSET_HEADERS, PAGE_HEADERS } from "./web-headers";

/**
 * The web administration over HTTP (plan 3.2 to 3.8 and the wiring notes): servers behind a proxy that names the client
 * in X-Forwarded-For, scrypt turned down, and a clock the tests move.
 */

const MINUTE = 60_000;
const NEW_PASSWORD = "ein ganz anderes Passwort 2026";
const REFUSALS = ["SESSION_REQUIRED", "CSRF_REJECTED", "ORIGIN_REJECTED", "CROSS_SITE", "UNSUPPORTED_MEDIA_TYPE", "ADMIN_NOT_FROM_HERE"];

/** One request to every route of the administration, as the page sends it. `:id` is the device the tests paired. */
type Case = { method: string; path: string; access: "admin" | "admin-entry"; body?: unknown; raw?: Buffer; contentType?: string };
const CASES: Case[] = [
  { method: "GET", path: "/admin", access: "admin-entry" },
  { method: "GET", path: "/api/admin/state", access: "admin-entry" },
  { method: "POST", path: "/api/admin/login", access: "admin-entry", body: { password: "x" } },
  { method: "POST", path: "/api/admin/logout", access: "admin", body: {} },
  { method: "POST", path: "/api/admin/sessions/revoke", access: "admin", body: {} },
  { method: "PUT", path: "/api/admin/password", access: "admin", body: { current: "a", next: "b" } },
  { method: "GET", path: "/api/admin/overview", access: "admin" },
  { method: "GET", path: "/api/admin/devices", access: "admin" },
  { method: "PATCH", path: "/api/admin/devices/:id", access: "admin", body: { name: "Umbenannt" } },
  { method: "DELETE", path: "/api/admin/devices/:id", access: "admin" },
  { method: "POST", path: "/api/admin/devices/:id/lock", access: "admin", body: {} },
  { method: "POST", path: "/api/admin/devices/:id/unlock", access: "admin", body: {} },
  { method: "POST", path: "/api/admin/codes", access: "admin", body: { role: "phone" } },
  { method: "GET", path: "/api/admin/setup", access: "admin" },
  { method: "PUT", path: "/api/admin/setup", access: "admin", body: { name: "Umbenannter Server" } },
  { method: "GET", path: "/api/admin/backups", access: "admin" },
  { method: "POST", path: "/api/admin/backups", access: "admin", body: {} },
  { method: "GET", path: "/api/admin/backups/x.zip/download", access: "admin" },
  { method: "POST", path: "/api/admin/backups/upload", access: "admin", raw: Buffer.concat([ZIP_MAGIC, Buffer.from("x")]), contentType: "application/zip" },
  { method: "POST", path: "/api/admin/restore", access: "admin", body: { name: "x.zip", adminPassword: "x" } },
  { method: "GET", path: "/api/admin/updates", access: "admin" },
  { method: "POST", path: "/api/admin/updates/install", access: "admin", body: { version: "0.99.0", adminPassword: "x" } },
  { method: "GET", path: "/api/admin/updates/run", access: "admin" },
  { method: "PUT", path: "/api/admin/updates/settings", access: "admin", body: { check: false } },
  { method: "POST", path: "/api/admin/updates/check", access: "admin", body: {} },
  { method: "GET", path: "/api/admin/events", access: "admin" },
];
const ADMIN_CASES = CASES.filter((c) => c.access === "admin");
const isUnsafe = (c: Case) => c.method !== "GET";
const withId = (c: Case, id: string) => c.path.replace(":id", id);
const bodyOptions = (c: Case): CallOptions => ({ body: c.body, raw: c.raw, contentType: c.contentType });
const label = (c: Case) => `${c.method} ${c.path}`;

describe("the routes of the administration", () => {
  const s = useServer();
  let deviceId: string;
  beforeAll(async () => {
    deviceId = (await s.pairDevice("phone", "Handy von Test")).id;
  });
  const request = (c: Case, extra: CallOptions = {}) => s.call(c.method, withId(c, deviceId), { ...bodyOptions(c), ...extra });

  const admins = () => routeAccess().filter((route) => /^\^\\\/(?:api\\\/)?admin(?:\$|\\\/)/.test(route.path));

  it("are of the two kinds of the administration, and only the page, the state and the login are open to a visitor", () => {
    expect(admins().filter((route) => route.access === "admin-entry").map((route) => `${route.method} ${route.path}`).sort()).toEqual([
      "GET ^\\/admin$",
      "GET ^\\/api\\/admin\\/state$",
      "POST ^\\/api\\/admin\\/login$",
    ]);
    expect(admins().filter((route) => route.access !== "admin-entry").every((route) => route.access === "admin")).toBe(true);
  });

  it("are all covered by the cases of this file, so that none escapes the refusals below", () => {
    for (const route of admins()) {
      const matching = CASES.filter((c) => c.method === route.method && new RegExp(route.path).test(c.path.replace(":id", "d1")));
      expect(matching, `${route.method} ${route.path}`).toHaveLength(1);
      expect(matching[0].access).toBe(route.access);
    }
    expect(admins()).toHaveLength(CASES.length);
  });

  it("refuse a request without a session and one with a cookie nobody issued", async () => {
    for (const c of ADMIN_CASES) {
      expect((await request(c, { csrf: null })).body, label(c)).toMatchObject({ error: { code: "SESSION_REQUIRED" } });
      const answer = await request(c, { cookie: "A".repeat(43), csrf: "x" });
      expect([answer.status, answer.body.error?.code], label(c)).toEqual([401, "SESSION_REQUIRED"]);
    }
  });

  it("refuse a device token: it is no session", async () => {
    const { token } = await s.pairDevice("desktop", "Desktop von Test");
    for (const c of ADMIN_CASES) {
      const answer = await request(c, { headers: { authorization: `Bearer ${token}` }, csrf: null });
      expect([answer.status, answer.body.error?.code], label(c)).toEqual([401, "SESSION_REQUIRED"]);
    }
  });

  it("refuse a session whose CSRF header is missing, wrong, the login's fixed value or another session's", async () => {
    const session = await s.signIn();
    const other = await s.signIn();
    for (const c of ADMIN_CASES.filter(isUnsafe)) {
      for (const csrf of [null, "falsch", "1", other.csrf, session.csrf.slice(0, -1)]) {
        expect((await request(c, { session, csrf })).body, `${label(c)} with ${csrf}`).toMatchObject({ error: { code: "CSRF_REJECTED" } });
      }
    }
  });

  it("refuse an Origin that is not the server's, null and the plain-http one included", async () => {
    const session = await s.signIn();
    for (const c of ADMIN_CASES.filter(isUnsafe)) {
      for (const origin of ["https://evil.example", "null", "http://zettel.example.test", "https://zettel.example.test.evil.example"]) {
        expect((await request(c, { session, origin })).body, `${label(c)} from ${origin}`).toMatchObject({ error: { code: "ORIGIN_REJECTED" } });
      }
    }
  });

  it("refuse what a browser marks as from another site, a GET too", async () => {
    const session = await s.signIn();
    for (const c of CASES) {
      for (const site of ["cross-site", "same-site"]) {
        const answer = await request(c, { session, headers: { "sec-fetch-site": site } });
        expect([answer.status, answer.body.error?.code], `${label(c)} ${site}`).toEqual([403, "CROSS_SITE"]);
      }
    }
  });

  it("refuse a body that is not of the kind the route reads: 415, JSON or ZIP, with the type parameters allowed", async () => {
    const session = await s.signIn();
    for (const c of ADMIN_CASES.filter((c) => isUnsafe(c) && c.method !== "DELETE")) {
      const wrong = c.contentType === "application/zip" ? "application/json" : "application/zip";
      for (const contentType of [wrong, "text/plain", "application/jsonp", "application/json-seq"].filter((type) => type !== c.contentType)) {
        const answer = await request(c, { session, contentType });
        expect([answer.status, answer.body.error?.code], `${label(c)} as ${contentType}`).toEqual([415, "UNSUPPORTED_MEDIA_TYPE"]);
      }
    }
  });

  it("did nothing when they were refused: no device changed, no code, no backup, no event of an action", async () => {
    const devices = await s.call("GET", "/api/admin/devices", { session: await s.signIn() });
    expect(devices.body.devices.find((d: { id: string }) => d.id === deviceId)).toMatchObject({ name: "Handy von Test", locked: false });
    expect(s.eventsFile().filter((event) => event.via === "web" && !["login", "login-failed"].includes(event.action))).toEqual([]);
    expect(existsSync(join(s.h.dataDir, "documents", "Backups")) ? readdirSync(join(s.h.dataDir, "documents", "Backups")) : []).toEqual([]);
  });

  it("are reached with a session, the CSRF token of that session and the server's origin", async () => {
    for (const c of CASES.filter((c) => c.method !== "DELETE" && c.path !== "/api/admin/login")) {
      // A fresh session each: logout and 'sign out everywhere' end the one they are asked with.
      const session = await s.signIn();
      const answer = await request(c, { session: c.access === "admin" ? session : null, headers: { "sec-fetch-site": "same-origin" }, csrf: c.access === "admin" ? undefined : null });
      expect(REFUSALS, `${label(c)}: ${answer.text.slice(0, 200)}`).not.toContain(answer.body.error?.code);
      expect(answer.status, label(c)).toBeLessThan(500);
    }
  });

  it("answer a path of the administration that does not exist, or with a method it does not know, with the same refusals", async () => {
    const session = await s.signIn();
    expect((await s.call("GET", "/api/admin/nothing", { session })).status).toBe(404);
    expect((await s.call("GET", "/api/admin/overview/x", { session })).status).toBe(404);
    expect((await s.call("PATCH", "/api/admin/overview", { session, body: {} })).status).toBe(405);
  });
});

describe("the login", () => {
  const s = useServer();
  const login = (password: string, from: string, options: CallOptions = {}) => s.call("POST", "/api/admin/login", { body: { password }, from, ...options });

  it("answers 204 with a cookie of the __Host- kind that scripts cannot read, and a state that then holds the CSRF token", async () => {
    const from = s.freshAddress();
    const answer = await login(s.h.password, from);

    expect(answer.status).toBe(204);
    const cookie = s.cookieOf(answer)!;
    expect(cookie.header).toMatch(new RegExp(`^${SESSION_COOKIE}=[\\w-]{43}; `));
    for (const attribute of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) expect(cookie.header).toContain(attribute);
    expect(cookie.header).not.toMatch(/Domain=/i);
    const state = await s.call("GET", "/api/admin/state", { cookie: cookie.id, from });
    expect(state.body).toEqual({ passwordSet: true, signedIn: true, csrf: expect.stringMatching(/^[\w-]{43}$/) });
  });

  it("tells a visitor only that nobody is signed in", async () => {
    expect((await s.call("GET", "/api/admin/state")).body).toEqual({ passwordSet: true, signedIn: false });
  });

  it("answers a wrong password 401 LOGIN_FAILED with no cookie, and records it without the password", async () => {
    const answer = await login("das ist nicht das Passwort", s.freshAddress());

    expect([answer.status, answer.body.error.code, s.cookieOf(answer)]).toEqual([401, "LOGIN_FAILED", null]);
    expect(s.eventsFile().at(-1)).toMatchObject({ action: "login-failed", via: "web", detail: { count: 1 } });
    expect(JSON.stringify(s.eventsFile())).not.toContain("das ist nicht");
  });

  it("gives a new session id each time and ends the one the request carried: a fixed id is never taken over", async () => {
    const from = s.freshAddress();
    const first = await s.signIn(from);

    const again = await login(s.h.password, from, { cookie: first.id });

    expect(again.status).toBe(204);
    const second = s.cookieOf(again)!.id;
    expect(second).not.toBe(first.id);
    expect((await s.call("GET", "/api/admin/state", { cookie: first.id, from })).body.signedIn).toBe(false);
    expect((await s.call("GET", "/api/admin/state", { cookie: second, from })).body.signedIn).toBe(true);
  });

  it("does not create a session for an id the visitor made up", async () => {
    const answer = await login(s.h.password, s.freshAddress(), { cookie: "B".repeat(43) });

    expect(s.cookieOf(answer)!.id).not.toBe("B".repeat(43));
  });

  it("checks the limit before it hashes: the eleventh attempt is 429 even with the right password, and the right one works after the window", async () => {
    const from = s.freshAddress();
    for (let attempt = 1; attempt <= MAX_FAILURES; attempt++) expect((await login("falsch ${attempt}".replace("${attempt}", String(attempt)), from)).status, String(attempt)).toBe(401);

    const blocked = await login(s.h.password, from);

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("TOO_MANY_ATTEMPTS");
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(s.cookieOf(blocked)).toBeNull();
    // The limit is asked before the headers are looked at: a blocked address learns nothing about what else was wrong.
    expect((await login(s.h.password, from, { csrf: null })).status).toBe(429);
    s.h.clock += FAILURE_WINDOW_MS + 1000;
    expect((await login(s.h.password, from)).status).toBe(204);
  });

  it("counts the hashes that are still running: parallel attempts cannot get past the limit before the first has failed", async () => {
    const from = s.freshAddress();

    const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => login(`falsch ${i}`, from)));

    const statuses = answers.map((a) => a.status);
    expect(statuses.filter((status) => status === 401).length).toBeLessThanOrEqual(MAX_FAILURES);
    expect(new Set(statuses)).toEqual(expect.any(Set));
    for (const status of statuses) expect([401, 429, 503]).toContain(status);
    for (const busy of answers.filter((a) => a.status === 503)) expect(Number(busy.headers["retry-after"])).toBeGreaterThan(0);
    expect(statuses.filter((status) => status === 429).length + statuses.filter((status) => status === 503).length).toBeGreaterThan(0);
  });

  it("counts a wrong password of the password change and of the restore against the same limit", async () => {
    const from = s.freshAddress();
    const session = await s.signIn(from);
    for (let attempt = 0; attempt < MAX_FAILURES / 2; attempt++) {
      expect((await s.call("PUT", "/api/admin/password", { session, body: { current: "falsch", next: NEW_PASSWORD } })).status).toBe(401);
      expect((await s.call("POST", "/api/admin/restore", { session, body: { name: "x.zip", adminPassword: "falsch" } })).status).toBe(401);
    }

    expect((await login(s.h.password, from)).status).toBe(429);
    expect((await s.call("PUT", "/api/admin/password", { session, body: { current: s.h.password, next: NEW_PASSWORD } })).status).toBe(429);
    expect((await s.call("POST", "/api/admin/restore", { session, body: { name: "x.zip", adminPassword: s.h.password } })).status).toBe(429);
  });

  it("keeps the failures of one address from locking out another", async () => {
    const blocked = s.freshAddress();
    for (let attempt = 0; attempt < MAX_FAILURES; attempt++) await login("falsch", blocked);

    expect((await login(s.h.password, blocked)).status).toBe(429);
    expect((await login(s.h.password, s.freshAddress())).status).toBe(204);
  });

  it("reads the body only after the headers were checked, and refuses what is no password", async () => {
    const from = s.freshAddress();
    expect((await login(s.h.password, from, { csrf: null })).body.error.code).toBe("CSRF_REJECTED");
    expect((await login(s.h.password, from, { csrf: "2" })).body.error.code).toBe("CSRF_REJECTED");
    expect((await login(s.h.password, from, { origin: "https://evil.example" })).body.error.code).toBe("ORIGIN_REJECTED");
    expect((await login(s.h.password, from, { contentType: "text/plain" })).body.error.code).toBe("UNSUPPORTED_MEDIA_TYPE");
    expect((await s.call("POST", "/api/admin/login", { from, raw: "{kaputt", contentType: "application/json" })).status).toBe(400);
    expect((await s.call("POST", "/api/admin/login", { from, body: { password: 7 } })).status).toBe(400);
    expect((await s.call("POST", "/api/admin/login", { from, body: {} })).status).toBe(400);
  });

  it("is not a failed attempt when the request was refused before the password was looked at", async () => {
    const from = s.freshAddress();
    for (let attempt = 0; attempt < MAX_FAILURES + 2; attempt++) await login(s.h.password, from, { csrf: null });

    expect((await login(s.h.password, from)).status).toBe(204);
  });
});

describe("the session", () => {
  const s = useServer();
  const state = (session: Session, from = session.address) => s.call("GET", "/api/admin/state", { cookie: session.id, from });

  it("ends after 30 minutes without a request, and every request moves that end", async () => {
    const session = await s.signIn();
    for (let step = 0; step < 4; step++) {
      s.h.clock += SESSION_IDLE_MS - MINUTE;
      expect((await state(session)).body.signedIn, `step ${step}`).toBe(true);
    }

    s.h.clock += SESSION_IDLE_MS + MINUTE;

    expect((await state(session)).body.signedIn).toBe(false);
    expect((await s.call("GET", "/api/admin/overview", { session })).body.error.code).toBe("SESSION_REQUIRED");
  });

  it("ends after 12 hours however busy it was", async () => {
    const session = await s.signIn();
    let elapsed = 0;
    while (elapsed + SESSION_IDLE_MS - MINUTE < SESSION_ABSOLUTE_MS) {
      s.h.clock += SESSION_IDLE_MS - MINUTE;
      elapsed += SESSION_IDLE_MS - MINUTE;
      expect((await state(session)).body.signedIn, `after ${elapsed / MINUTE} minutes`).toBe(true);
    }

    s.h.clock += SESSION_ABSOLUTE_MS - elapsed + MINUTE;

    expect((await state(session)).body.signedIn).toBe(false);
  });

  it("belongs to the address it was made for: the same cookie from another one is no session", async () => {
    const session = await s.signIn("192.168.1.30");

    expect((await state(session, "192.168.1.31")).body.signedIn).toBe(false);
    expect((await s.call("GET", "/api/admin/overview", { session: { ...session, address: "192.168.1.31" }, from: "192.168.1.31" })).status).toBe(401);
  });

  it("is limited to twenty at a time: the next sign-in ends the oldest", async () => {
    const all: Session[] = [];
    for (let i = 0; i < MAX_SESSIONS + 1; i++) all.push(await s.signIn());

    expect((await state(all[0])).body.signedIn).toBe(false);
    expect((await state(all[1])).body.signedIn).toBe(true);
    expect((await state(all.at(-1)!)).body.signedIn).toBe(true);
  });

  it("ends with the logout, which sends the cookie back expired", async () => {
    const session = await s.signIn();

    const answer = await s.call("POST", "/api/admin/logout", { session, body: {} });

    expect(answer.status).toBe(204);
    expect(s.cookieOf(answer)!.header).toMatch(/Max-Age=0/);
    expect(s.cookieOf(answer)!.id).toBe("");
    expect((await state(session)).body.signedIn).toBe(false);
    expect(s.actions()).toContain("logout");
  });

  it("is ended for everyone by 'sign out everywhere', own session included", async () => {
    const mine = await s.signIn();
    const other = await s.signIn();

    const answer = await s.call("POST", "/api/admin/sessions/revoke", { session: mine, body: {} });

    expect(answer.status).toBe(204);
    expect(s.cookieOf(answer)!.header).toMatch(/Max-Age=0/);
    expect((await state(mine)).body.signedIn).toBe(false);
    expect((await state(other)).body.signedIn).toBe(false);
    expect(s.eventsFile().findLast((event) => event.action === "sessions-revoked")!.detail.count).toBeGreaterThanOrEqual(2);
  });
});

describe("the password", () => {
  const s = useServer();

  it("is changed after the current one was checked: other sessions end, the own one gets a new id and token", async () => {
    const from = s.freshAddress();
    const mine = await s.signIn(from);
    const other = await s.signIn(from);

    const answer = await s.call("PUT", "/api/admin/password", { session: mine, body: { current: s.h.password, next: NEW_PASSWORD } });

    expect(answer.status).toBe(204);
    const rotated = s.cookieOf(answer)!.id;
    expect(rotated).not.toBe(mine.id);
    expect((await s.call("GET", "/api/admin/state", { cookie: mine.id, from })).body.signedIn).toBe(false);
    expect((await s.call("GET", "/api/admin/state", { cookie: other.id, from })).body.signedIn).toBe(false);
    const state = await s.call("GET", "/api/admin/state", { cookie: rotated, from });
    expect(state.body.signedIn).toBe(true);
    expect(state.body.csrf).not.toBe(mine.csrf);
    expect((await s.call("POST", "/api/admin/login", { from: s.freshAddress(), body: { password: s.h.password } })).status).toBe(401);
    expect((await s.call("POST", "/api/admin/login", { from: s.freshAddress(), body: { password: NEW_PASSWORD } })).status).toBe(204);
    expect(s.eventsFile().findLast((event) => event.action === "password-changed")).toMatchObject({ via: "web", detail: {} });
    s.h.password = NEW_PASSWORD;
  });

  it("is not changed by a wrong current password, which is a failed attempt like at the login", async () => {
    const session = await s.signIn();

    const answer = await s.call("PUT", "/api/admin/password", { session, body: { current: "falsch", next: "noch ein Passwort 2027!" } });

    expect([answer.status, answer.body.error.code]).toEqual([401, "LOGIN_FAILED"]);
    expect((await s.call("GET", "/api/admin/state", { cookie: session.id, from: session.address })).body.signedIn).toBe(true);
    expect((await s.call("POST", "/api/admin/login", { from: s.freshAddress(), body: { password: s.h.password } })).status).toBe(204);
  });

  it("must keep to the rules: too short is 400 PASSWORD_POLICY, and the sessions stay", async () => {
    const session = await s.signIn();

    const answer = await s.call("PUT", "/api/admin/password", { session, body: { current: s.h.password, next: "kurz" } });

    expect([answer.status, answer.body.error.code]).toEqual([400, "PASSWORD_POLICY"]);
    expect((await s.call("GET", "/api/admin/state", { cookie: session.id, from: session.address })).body.signedIn).toBe(true);
    expect((await s.call("PUT", "/api/admin/password", { session, body: { current: 5, next: NEW_PASSWORD } })).status).toBe(400);
  });

  it("is reset through the control channel: every session ends, the limit is cleared, and the new password works", async () => {
    const from = s.freshAddress();
    const session = await s.signIn(from);
    for (let attempt = 0; attempt < MAX_FAILURES; attempt++) await s.call("POST", "/api/admin/login", { from, body: { password: "falsch" } });
    expect((await s.call("POST", "/api/admin/login", { from, body: { password: s.h.password } })).status).toBe(429);
    const before = s.h.password;

    const fresh = await s.resetPassword();

    expect(fresh).not.toBe(before);
    expect((await s.call("GET", "/api/admin/state", { cookie: session.id, from })).body.signedIn).toBe(false);
    expect((await s.call("POST", "/api/admin/login", { from, body: { password: before } })).status).toBe(401);
    expect((await s.call("POST", "/api/admin/login", { from: s.freshAddress(), body: { password: fresh } })).status).toBe(204);
    const event = s.eventsFile().findLast((e) => e.action === "password-reset");
    expect(event).toMatchObject({ via: "cli", detail: {} });
    expect(s.h.logged.join("\n")).not.toContain(fresh);
  });

  it("is reset only on the control channel: no route of the web does it", async () => {
    const session = await s.signIn();
    for (const path of ["/api/admin-password/reset", "/api/admin/password/reset"]) {
      expect((await s.call("POST", path, { session, body: {} })).status, path).toBe(404);
    }
  });
});

describe("a server without a password", () => {
  const s = useServer({}, { reset: false });

  it("has no login: 409 ADMIN_PASSWORD_MISSING, and the state says so", async () => {
    const answer = await s.call("POST", "/api/admin/login", { body: { password: "irgendwas langes" } });

    expect([answer.status, answer.body.error.code]).toEqual([409, "ADMIN_PASSWORD_MISSING"]);
    expect((await s.call("GET", "/api/admin/state")).body).toEqual({ passwordSet: false, signedIn: false });
    expect(s.cookieOf(answer)).toBeNull();
  });

  it("answers the rest of the administration as it does without a session", async () => {
    for (const c of ADMIN_CASES) expect((await s.call(c.method, c.path.replace(":id", "d1"), { ...bodyOptions(c), csrf: null })).status, label(c)).toBe(401);
  });

  it("is set a password by the control channel, and then the login works", async () => {
    const password = await s.resetPassword();

    expect((await s.call("POST", "/api/admin/login", { body: { password } })).status).toBe(204);
    expect((await s.call("GET", "/api/admin/state")).body.passwordSet).toBe(true);
  });
});

describe("a finished server that has no password (one from before the web administration)", () => {
  const s = useServer({}, {
    reset: false,
    prepare: (dataDir) => {
      mkdirSync(join(dataDir, "state"), { recursive: true });
      writeFileSync(join(dataDir, "state", "devices.json"), JSON.stringify({ version: 1, devices: [] }));
    },
  });

  it("offers no way to set one over HTTP: the setup is closed, the page and its routes are 404", async () => {
    expect((await s.call("GET", "/setup")).status).toBe(404);
    for (const [method, path] of [["PUT", "/api/setup/password"], ["GET", "/api/setup"], ["POST", "/api/setup/session"], ["PUT", "/api/setup"], ["POST", "/api/setup/done"]] as const) {
      expect((await s.call(method, path, { body: { password: "ein sehr langes Passwort" }, headers: { "x-zettel-setup": "x", "x-zettel-setup-session": "x" } })).status, `${method} ${path}`).toBe(404);
    }
    expect((await s.call("PUT", "/api/admin/password", { body: { current: "", next: "ein sehr langes Passwort" } })).status).toBe(401);
    expect((await s.call("POST", "/api/admin/login", { body: { password: "ein sehr langes Passwort" } })).body.error.code).toBe("ADMIN_PASSWORD_MISSING");
    expect(s.h.logged.some((line) => line.includes("#token="))).toBe(false);
  });

  it("says in its log how to set one, without offering a link", () => {
    expect(s.h.logged.join("\n")).toContain("zettel-server admin-password --data");
  });
});

describe("the address the administration is reached from", () => {
  const s = useServer();
  const admin = (from: string | null, path = "/api/admin/state") => s.call("GET", path, { from });

  it.each(["192.168.1.20", "10.0.0.5", "172.16.4.4", "127.0.0.1", "169.254.1.1", "fd12:3456:789a::1", "fe80::1", "::1", "::ffff:192.168.1.5"])("lets %s in", async (from) => {
    expect((await admin(from)).status).toBe(200);
    expect((await admin(from, "/admin")).status).toBe(200);
  });

  it.each(["8.8.8.8", "93.184.216.34", "2001:db8::1", "::ffff:8.8.8.8"])("turns %s away with 403, the page and the API alike, and a path that does not exist too", async (from) => {
    for (const path of ["/admin", "/api/admin/state", "/api/admin/overview", "/api/admin/nothing", "/admin/anything"]) {
      const answer = await admin(from, path);
      expect([answer.status, answer.body.error?.code], path).toEqual([403, "ADMIN_NOT_FROM_HERE"]);
    }
    expect((await s.call("POST", "/api/admin/login", { from, body: { password: s.h.password } })).status).toBe(403);
  });

  it("refuses a request that names no client: behind a proxy, the proxy's own address would pass everyone", async () => {
    for (const path of ["/admin", "/api/admin/state"]) expect((await admin(null, path)).status, path).toBe(403);
  });

  it("refuses a forwarded address that is no address, and takes the one the proxy appended when the header holds a chain", async () => {
    expect((await admin("nicht-eine-adresse")).status).toBe(403);
    expect((await admin("192.168.1.20, 8.8.8.8")).status).toBe(403);
    expect((await admin("8.8.8.8, 192.168.1.20")).status).toBe(200);
  });

  it("does not look at the address for what is not the administration: the pages of the setup and the assets have their own rules", async () => {
    expect((await s.call("GET", "/assets/admin-abc123.js", { from: "8.8.8.8" })).status).toBe(200);
    expect((await s.call("GET", "/api/v1/overview", { from: "8.8.8.8" })).status).toBe(401);
  });

  it("is the same for the first request after a failure: a public address is turned away before the limit is asked", async () => {
    const answer = await s.call("POST", "/api/admin/login", { from: "8.8.4.4", body: { password: "falsch" } });

    expect(answer.status).toBe(403);
    expect(s.eventsFile().filter((event) => event.address === "8.8.4.4")).toEqual([]);
  });

  describe("with --admin-from-anywhere", () => {
    const anywhere = useServer({ adminFromAnywhere: true });

    it("lifts the restriction for a public address, and the login still needs the password and the checks", async () => {
      const from = "8.8.8.8";
      expect((await anywhere.call("GET", "/api/admin/state", { from })).status).toBe(200);
      expect((await anywhere.call("POST", "/api/admin/login", { from, body: { password: "falsch" } })).status).toBe(401);
      expect((await anywhere.call("POST", "/api/admin/login", { from, body: { password: anywhere.h.password }, csrf: null })).status).toBe(403);
      expect((await anywhere.call("GET", "/api/admin/overview", { from })).status).toBe(401);
      expect((await anywhere.call("POST", "/api/admin/login", { from, body: { password: anywhere.h.password } })).status).toBe(204);
    });

    it("still counts the failures per address", async () => {
      const from = "93.184.216.34";
      for (let attempt = 0; attempt < MAX_FAILURES; attempt++) await anywhere.call("POST", "/api/admin/login", { from, body: { password: "falsch" } });

      expect((await anywhere.call("POST", "/api/admin/login", { from, body: { password: anywhere.h.password } })).status).toBe(429);
    });
  });
});

describe("the page, the assets and the headers", () => {
  const s = useServer();
  const entries = (headers: Record<string, string>) => Object.entries(headers);

  it("serves /admin as built, with the page headers", async () => {
    const answer = await s.call("GET", "/admin");

    expect(answer.status).toBe(200);
    expect(answer.text).toBe(ADMIN_HTML);
    expect(answer.headers["content-type"]).toBe("text/html; charset=utf-8");
    for (const [name, value] of entries(PAGE_HEADERS)) expect(answer.headers[name], name).toBe(value);
    expect(answer.headers["content-security-policy"]).toMatch(/default-src 'none'/);
    expect(answer.headers["cache-control"]).toBe("no-store");
  });

  it("serves the assets by their hashed names with a fixed type, immutable and with the headers of assets", async () => {
    const answer = await s.call("GET", "/assets/admin-abc123.js", { from: null });

    expect(answer.status).toBe(200);
    expect(answer.text).toBe(SCRIPT);
    expect(answer.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(answer.headers["cache-control"]).toMatch(/immutable/);
    for (const [name, value] of entries(ASSET_HEADERS)) expect(answer.headers[name], name).toBe(value);
    expect((await s.call("GET", "/assets/app-abc123.css")).headers["content-type"]).toBe("text/css; charset=utf-8");
    expect((await s.call("GET", "/assets/Nunito-abc123.ttf")).headers["content-type"]).toBe("font/ttf");
  });

  it("serves nothing that is no asset of the build: an SVG or a page under assets, a name that is not in the map, a path out of the folder", async () => {
    for (const path of ["/assets/logo-abc123.svg", "/assets/page-abc123.html", "/assets/nothing.js", "/assets/", "/assets/..%2Fadmin", "/assets/admin-abc123.js/", "/setup.js", "/setup.css", "/admin.js"]) {
      expect((await s.call("GET", path)).status, path).toBe(404);
    }
  });

  it("puts the API headers on every answer of the administration, errors, refusals and the 429 included", async () => {
    const session = await s.signIn();
    const from = s.freshAddress();
    for (let attempt = 0; attempt < MAX_FAILURES; attempt++) await s.call("POST", "/api/admin/login", { from, body: { password: "falsch" } });
    const answers = [
      await s.call("GET", "/api/admin/state"),
      await s.call("GET", "/api/admin/overview", { session }),
      await s.call("GET", "/api/admin/overview"),
      await s.call("GET", "/api/admin/nothing", { session }),
      await s.call("PATCH", "/api/admin/overview", { session, body: {} }),
      await s.call("POST", "/api/admin/codes", { session, body: {}, csrf: null }),
      await s.call("POST", "/api/admin/codes", { session, raw: "x", contentType: "text/plain" }),
      await s.call("POST", "/api/admin/login", { from, body: { password: s.h.password } }),
      await s.call("GET", "/api/admin/state", { from: "8.8.8.8" }),
      await s.call("GET", "/api/admin/backups/nicht-da.zip/download", { session }),
    ];
    expect(answers.map((a) => a.status)).toEqual([200, 200, 401, 404, 405, 403, 415, 429, 403, 404]);
    for (const answer of answers) for (const [name, value] of entries(ADMIN_API_HEADERS)) expect(answer.headers[name], `${answer.status} ${name}`).toBe(value);
  });

  it("sends no Access-Control header, on no route and for no origin, and a preflight reaches no handler", async () => {
    const session = await s.signIn();
    const before = s.eventsFile().length;
    const answers = [
      await s.call("OPTIONS", "/api/admin/codes", { session, headers: { "access-control-request-method": "POST", "sec-fetch-mode": "cors" }, origin: "https://evil.example" }),
      await s.call("OPTIONS", "/api/admin/state", { origin: "https://evil.example" }),
      await s.call("OPTIONS", "/admin"),
      await s.call("OPTIONS", "/api/admin/login", { origin: "https://evil.example" }),
      await s.call("GET", "/api/admin/state", { origin: "https://evil.example" }),
      await s.call("GET", "/admin", { origin: "https://evil.example" }),
      await s.call("GET", "/assets/admin-abc123.js", { origin: "https://evil.example" }),
      await s.call("GET", "/api/admin/devices", { session, origin: "https://evil.example" }),
    ];
    for (const answer of answers) expect(Object.keys(answer.headers).filter((name) => name.startsWith("access-control-")), String(answer.status)).toEqual([]);
    expect(answers.slice(0, 4).map((a) => a.status)).toEqual([405, 405, 405, 405]);
    expect(s.eventsFile().length).toBe(before);
  });

  it("answers HEAD on no side-effect route: 405, no body, nothing recorded", async () => {
    const session = await s.signIn();
    const before = s.eventsFile().length;
    for (const path of ["/api/admin/codes", "/api/admin/backups", "/api/admin/login", "/api/admin/logout", "/api/admin/restore"]) {
      const answer = await s.call("HEAD", path, { session });
      expect([answer.status, answer.text], path).toEqual([405, ""]);
    }
    expect(s.eventsFile().length).toBe(before);
    expect((await s.call("GET", "/api/admin/backups", { session })).body.backups).toEqual([]);
  });
});

describe("the devices", () => {
  const s = useServer();

  it("lists, renames, locks, unlocks and removes a device, each with its event, and a removed device's token stops working", async () => {
    const session = await s.signIn();
    const { id, token } = await s.pairDevice("phone", "Handy");
    const listed = await s.call("GET", "/api/admin/devices", { session });
    expect(listed.body.devices.find((d: { id: string }) => d.id === id)).toMatchObject({ id, name: "Handy", role: "phone", locked: false });
    expect(JSON.stringify(listed.body)).not.toContain(token);
    expect(JSON.stringify(listed.body)).not.toMatch(/tokenHash/);

    const renamed = await s.call("PATCH", `/api/admin/devices/${id}`, { session, body: { name: "  Büro-Handy  " } });
    expect([renamed.status, renamed.body.device.name]).toEqual([200, "Büro-Handy"]);
    expect((await s.call("POST", `/api/admin/devices/${id}/lock`, { session, body: {} })).body.device.locked).toBe(true);
    expect((await s.call("GET", "/api/v1/meta", { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    expect((await s.call("POST", `/api/admin/devices/${id}/unlock`, { session, body: {} })).body.device.locked).toBe(false);
    expect((await s.call("GET", "/api/v1/meta", { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    expect((await s.call("DELETE", `/api/admin/devices/${id}`, { session })).status).toBe(204);

    expect((await s.call("GET", "/api/v1/meta", { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    expect((await s.call("GET", "/api/admin/devices", { session })).body.devices.some((d: { id: string }) => d.id === id)).toBe(false);
    expect(s.eventsFile().filter((e) => e.detail.id === id).map((e) => e.action)).toEqual(["device-renamed", "device-locked", "device-unlocked", "device-removed"]);
    expect(JSON.parse(readFileSync(join(s.stateDir(), "devices.json"), "utf8")).devices.some((d: { id: string }) => d.id === id)).toBe(false);
  });

  it("refuses an unknown device and a name that is no name", async () => {
    const session = await s.signIn();
    const { id } = await s.pairDevice("phone", "Zweites");
    for (const [method, path, body] of [["PATCH", "/api/admin/devices/gibt-es-nicht", { name: "x" }], ["DELETE", "/api/admin/devices/gibt-es-nicht", undefined], ["POST", "/api/admin/devices/gibt-es-nicht/lock", {}]] as const) {
      expect([(await s.call(method, path, { session, body })).status], `${method} ${path}`).toEqual([404]);
    }
    for (const name of ["", "   ", 5, null, undefined]) expect((await s.call("PATCH", `/api/admin/devices/${id}`, { session, body: { name } })).status, String(name)).toBe(400);
    expect((await s.call("GET", "/api/admin/devices", { session })).body.devices.find((d: { id: string }) => d.id === id).name).toBe("Zweites");
  });

  it("issues a pairing code with its QR, records the role and never the code", async () => {
    const session = await s.signIn();

    const issued = await s.call("POST", "/api/admin/codes", { session, body: { role: "desktop" } });

    expect(issued).toMatchObject({ status: 201, body: { role: "desktop", code: expect.any(String), link: expect.stringMatching(/^zettel:\/\/pair\?/), qrSvg: expect.stringMatching(/^<svg/) } });
    expect(s.eventsFile().findLast((e) => e.action === "code-issued")!.detail).toEqual({ role: "desktop" });
    expect(JSON.stringify(s.eventsFile())).not.toContain(issued.body.code);
    expect(s.h.logged.join("\n")).not.toContain(issued.body.code);
    expect((await s.call("POST", "/api/admin/codes", { session, body: { role: "admin" } })).status).toBe(400);
  });

  it("shows the overview and the setup of the server, and changes the name and the address", async () => {
    const session = await s.signIn();

    const overview = await s.call("GET", "/api/admin/overview", { session });
    expect(overview).toMatchObject({ status: 200, body: { transport: "proxy", companion: false, devices: { phone: expect.any(Number), desktop: expect.any(Number), locked: expect.any(Number) }, storage: expect.any(Object), autoBackup: { enabled: expect.any(Boolean), intervalDays: expect.any(Number) } } });
    const changed = await s.call("PUT", "/api/admin/setup", { session, body: { name: "Büro-Server" } });
    expect([changed.status, changed.body.name]).toEqual([200, "Büro-Server"]);
    expect((await s.call("GET", "/api/admin/setup", { session })).body.name).toBe("Büro-Server");
    expect(s.eventsFile().findLast((e) => e.action === "setup-changed")!.detail).toEqual({ fields: "name" });
    expect((await s.call("PUT", "/api/admin/setup", { session, body: { name: "" } })).status).toBe(400);
  });
});

describe("the backups", () => {
  const s = useServer();
  let session: Session;
  beforeAll(async () => {
    session = await s.signIn();
  });
  const folder = () => join(s.h.dataDir, "documents", "Backups");

  it("creates a backup, lists it newest first and downloads it as a ZIP under its name", async () => {
    const created = await s.call("POST", "/api/admin/backups", { session, body: {} });
    expect(created.status).toBe(201);
    const name = created.body.backup.name as string;

    const listed = await s.call("GET", "/api/admin/backups", { session });
    expect(listed.body.backups.map((b: { name: string }) => b.name)).toContain(name);
    const file = await s.call("GET", `/api/admin/backups/${encodeURIComponent(name)}/download`, { session });

    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toBe("application/zip");
    expect(file.headers["content-disposition"]).toBe(`attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    expect(Number(file.headers["content-length"])).toBe(file.bytes.length);
    expect(file.bytes.length).toBeGreaterThan(0);
    expect(file.bytes).toEqual(readFileSync(join(folder(), name)));
    expect(s.eventsFile().filter((e) => e.action === "backup-created" || e.action === "backup-downloaded").map((e) => [e.action, e.detail.name])).toEqual([["backup-created", name], ["backup-downloaded", name]]);
  });

  it("downloads only what the list names: no path, no absolute name, no leftover, no unknown file", async () => {
    writeFileSync(join(folder(), "geheim.txt"), "nicht für den Download");
    writeFileSync(join(s.h.dataDir, "nebenan.zip"), "PK\x03\x04 daneben");
    const attempts = ["../../nebenan.zip", "..%2F..%2Fnebenan.zip", "..%5C..%5Cnebenan.zip", "%2e%2e%2f%2e%2e%2fnebenan.zip", encodeURIComponent(join(s.h.dataDir, "nebenan.zip")), "geheim.txt", "gibt-es-nicht.zip", "%00.zip", "%E0%A4%A.zip", "x.zip.upload", ".", ".."];
    for (const name of attempts) {
      const answer = await s.call("GET", `/api/admin/backups/${name}/download`, { session });
      expect([answer.status, answer.body.error?.code, answer.bytes.toString("latin1").includes("daneben")], name).toEqual([404, "NOT_FOUND", false]);
    }
    expect((await s.call("GET", "/api/admin/backups/x/y/download", { session })).status).toBe(404);
  });

  describe.each(["/api/admin/backups/upload"])("the upload at %s", (path) => {
    const begin = (headers: Record<string, string>) => s.begin("POST", path, session, { "content-type": "application/zip", ...headers });
    const refusedUnread = async (headers: Record<string, string>) => {
      const upload = begin(headers);
      const answer = await upload.answer;
      upload.req.destroy();
      return answer;
    };

    it("takes a ZIP, keeps it as an import waiting for its restore and records it", async () => {
      const body = Buffer.concat([ZIP_MAGIC, Buffer.from("ein Backup")]);
      const upload = begin({ "content-length": String(body.length) });
      upload.req.end(body);

      const answer = await upload.answer;

      expect(answer).toMatchObject({ status: 201, body: { name: expect.stringMatching(/^import-.*\.zip$/), size: body.length } });
      expect(readdirSync(folder())).toContain(`${answer.body.name}.upload`);
      expect(s.eventsFile().findLast((e) => e.action === "backup-uploaded")!.detail).toEqual({ name: answer.body.name });
    });

    it("is 413 for a file over the limit, with no byte read", async () => {
      const answer = await refusedUnread({ "content-length": String(MAX_BACKUP_UPLOAD_BYTES + 1) });

      expect([answer.status, answer.headers.connection]).toEqual([413, "close"]);
    });

    it("is 411 without a length: a body without Content-Length is refused before it is read", async () => {
      const answer = await refusedUnread({ "transfer-encoding": "chunked" });

      expect(answer.status).toBe(411);
    });

    it("is 415 for a body that claims to be something else than a ZIP, before a byte is read", async () => {
      expect((await refusedUnread({ "content-type": "application/json", "content-length": "10" })).status).toBe(415);
    });

    it("is 415 for a file whose first bytes are not those of a backup, and leaves nothing behind", async () => {
      // The upload that waited is deleted when the next one starts: the folder keeps no file of the new one.
      const before = readdirSync(folder()).filter((file) => !file.endsWith(".upload")).sort();
      const upload = begin({ "content-length": "12" });
      upload.req.end(Buffer.from("kein Backup!"));

      const answer = await upload.answer;

      expect(answer.status).toBe(415);
      expect(readdirSync(folder()).sort()).toEqual(before);
    });
  });
});

describe("the restore", () => {
  const s = useServer();
  let session: Session;
  beforeAll(async () => {
    session = await s.signIn();
  });
  const folder = () => join(s.h.dataDir, "documents", "Backups");
  const upload = async (body: Buffer) => {
    const sent = s.begin("POST", "/api/admin/backups/upload", session, { "content-type": "application/zip", "content-length": String(body.length) });
    sent.req.end(body);
    return sent.answer;
  };

  it("asks for the password of the administration again: a wrong one is 401 LOGIN_FAILED, counted, and the uploaded file stays", async () => {
    const uploaded = await upload(await backupWith(s.h.root, "Acme GmbH"));
    const name = uploaded.body.name as string;

    const refused = await s.call("POST", "/api/admin/restore", { session, body: { name, adminPassword: "falsch" } });

    expect([refused.status, refused.body.error.code, refused.body.error.removed]).toEqual([401, "LOGIN_FAILED", false]);
    expect(readdirSync(folder())).toContain(`${name}.upload`);
    expect(customerNamesIn(s.h.dataDir)).toEqual([]);
    expect(s.eventsFile().findLast((e) => e.action === "login-failed")).toBeDefined();
    expect(s.actions()).not.toContain("restore");
  });

  it("gives the right password the restore: the data are those of the backup, a backup of the old data was made, and the event says ok", async () => {
    const [{ name }] = [{ name: readdirSync(folder()).find((file) => file.endsWith(".upload"))!.replace(/\.upload$/, "") }];

    const restored = await s.call("POST", "/api/admin/restore", { session, body: { name, adminPassword: s.h.password } });

    expect(restored.status, restored.text).toBe(200);
    expect(customerNamesIn(s.h.dataDir)).toEqual(["Acme GmbH"]);
    expect((await s.call("GET", "/api/admin/backups", { session })).body.backups.map((b: { kind: string }) => b.kind)).toEqual(expect.arrayContaining(["pre-restore", "import"]));
    expect(s.eventsFile().findLast((e) => e.action === "restore")).toMatchObject({ via: "web", detail: { result: "ok", name } });
    expect((await s.call("GET", "/api/admin/state", { cookie: session.id, from: session.address })).body.signedIn).toBe(true);
  });

  it("restores a backup of the list by its name, with the password, and refuses a name that the list does not know", async () => {
    const listed = (await s.call("GET", "/api/admin/backups", { session })).body.backups.find((b: { kind: string }) => b.kind === "pre-restore");

    expect((await s.call("POST", "/api/admin/restore", { session, body: { name: listed.name, adminPassword: s.h.password } })).status).toBe(200);
    for (const name of ["../x.zip", "nicht-da.zip", "x.zip.upload"]) {
      expect((await s.call("POST", "/api/admin/restore", { session, body: { name, adminPassword: s.h.password } })).status, name).toBe(404);
    }
  });

  it("refuses a request without the name or without the password of the administration", async () => {
    expect((await s.call("POST", "/api/admin/restore", { session, body: { adminPassword: s.h.password } })).status).toBe(400);
    expect((await s.call("POST", "/api/admin/restore", { session, body: { name: "x.zip" } })).status).toBe(400);
  });
});

describe("the event log and the secrets", () => {
  const s = useServer();

  it("holds at most 200 events, the newest, and the page asks for as many as it wants within that", async () => {
    const session = await s.signIn();
    const { id } = await s.pairDevice("phone", "Zähler");
    for (let i = 0; i < MAX_EVENTS + 20; i++) expect((await s.call("PATCH", `/api/admin/devices/${id}`, { session, body: { name: `Name ${i}` } })).status).toBe(200);

    expect(s.eventsFile()).toHaveLength(MAX_EVENTS);
    const all = await s.call("GET", "/api/admin/events", { session });
    expect(all.body.events).toHaveLength(MAX_EVENTS);
    expect(all.body.events[0]).toMatchObject({ action: "device-renamed", detail: { name: `Name ${MAX_EVENTS + 19}` } });
    for (const [asked, count] of [["5", 5], ["0", 1], ["-3", MAX_EVENTS], ["9999", MAX_EVENTS], ["abc", MAX_EVENTS], ["2.5", MAX_EVENTS], ["", MAX_EVENTS]] as const) {
      expect((await s.call("GET", `/api/admin/events?limit=${asked}`, { session })).body.events, asked).toHaveLength(count);
    }
  });

  it("never holds, in the file or the log, a password, a cookie, a CSRF token, a pairing code or a setup token", async () => {
    const from = s.freshAddress();
    const session = await s.signIn(from);
    const secrets = [s.h.password, session.id, session.csrf];
    const link = s.h.logged.filter((line) => line.includes("#token="));
    const setupToken = /#token=([\w-]+)/.exec(link[0])![1];
    const typed = "ein falsch getipptes Passwort";
    await s.call("POST", "/api/admin/login", { from, body: { password: typed } });
    secrets.push(typed);
    secrets.push((await s.call("POST", "/api/admin/codes", { session, body: { role: "phone" } })).body.code);
    await s.call("PUT", "/api/admin/password", { session, body: { current: "ganz falsch gedacht", next: NEW_PASSWORD } });
    secrets.push("ganz falsch gedacht", NEW_PASSWORD);
    await s.call("PUT", "/api/admin/password", { session, body: { current: s.h.password, next: NEW_PASSWORD } });
    await s.resetPassword();
    secrets.push(s.h.password);

    const files = [join(s.stateDir(), "admin-events.json"), ...readdirSync(s.stateDir()).filter((file) => file.endsWith(".json") && file !== "admin-password.json").map((file) => join(s.stateDir(), file))];
    const text = [s.h.logged.join("\n"), ...files.map((file) => readFileSync(file, "utf8"))].join("\n");
    for (const secret of secrets) expect(text, secret.slice(0, 6)).not.toContain(secret);
    // The setup link is the one place the token is shown, once, on one line; nowhere else in the log and in no file.
    expect(link).toHaveLength(1);
    expect(text.split(setupToken)).toHaveLength(2);
    expect(files.map((file) => readFileSync(file, "utf8")).join("\n")).not.toContain(setupToken);
    expect(text).not.toMatch(/__Host-zettel-admin=/);
  });

  it("writes the password file as a hash only", () => {
    const file = readFileSync(join(s.stateDir(), "admin-password.json"), "utf8");

    expect(file).not.toContain(s.h.password);
    expect(JSON.parse(file)).toMatchObject({ version: 1 });
  });
});

describe("the failed logins in the event log", () => {
  const s = useServer();
  const wrong = (from: string) => s.call("POST", "/api/admin/login", { from, body: { password: "falsch" } });

  it("are one entry per address and window, with their count, and push no other event out of the log", async () => {
    const session = await s.signIn();
    const { id } = await s.pairDevice("phone", "Zähler");
    const room = MAX_EVENTS - 2 - s.eventsFile().length;
    for (let i = 0; i < room; i++) expect((await s.call("PATCH", `/api/admin/devices/${id}`, { session, body: { name: `Name ${i}` } })).status).toBe(200);
    const before = s.eventsFile();
    expect(before).toHaveLength(MAX_EVENTS - 2);
    const guesser = s.freshAddress();

    for (let i = 0; i < MAX_FAILURES - 1; i++) expect((await wrong(guesser)).status).toBe(401);

    const after = s.eventsFile();
    expect(after).toHaveLength(MAX_EVENTS - 1);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.at(-1)).toMatchObject({ action: "login-failed", address: guesser, detail: { count: MAX_FAILURES - 1 } });
    expect(typeof after.at(-1)!.detail.since).toBe("string");
  });

  it("start a new entry when the window of the first is over, and another address has its own", async () => {
    const guesser = s.freshAddress();
    const entries = () => s.eventsFile().filter((event) => event.action === "login-failed" && event.address === guesser);
    await wrong(guesser);
    await wrong(guesser);
    expect(entries().map((event) => event.detail.count)).toEqual([2]);

    s.h.clock += FAILURE_WINDOW_MS;
    await wrong(guesser);
    await wrong(s.freshAddress());

    expect(entries().map((event) => event.detail.count)).toEqual([2, 1]);
    expect(s.eventsFile().at(-1)).toMatchObject({ action: "login-failed", detail: { count: 1 } });
    expect(s.eventsFile().at(-1)!.address).not.toBe(guesser);
  });
});

describe("the limit of the administration's password", () => {
  const CAPACITY = 40;
  const s = useServer({ adminLimiterCapacity: CAPACITY });
  const wrong = (from: string, password = "falsch") => s.call("POST", "/api/admin/login", { from, body: { password } });
  const address = (i: number) => `10.200.0.${i}`;

  it("turns a new address away when its table is full of addresses inside their window, and takes it again after the window", async () => {
    const guesser = address(0);
    for (let i = 0; i < MAX_FAILURES; i++) await wrong(guesser);
    for (let i = 1; i < CAPACITY; i++) expect((await wrong(address(i))).status, address(i)).toBe(401);

    const refused = await wrong(address(CAPACITY), s.h.password);

    expect([refused.status, refused.body.error.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    expect((await wrong(guesser, s.h.password)).status).toBe(429);
    // An address the table holds keeps its count and may go on, a right password included.
    expect((await wrong(address(1), s.h.password)).status).toBe(204);
    s.h.clock += FAILURE_WINDOW_MS;
    expect((await wrong(address(CAPACITY), s.h.password)).status).toBe(204);
  });
});

describe("an upload for which the volume has no room", () => {
  const s = useServer({ freeBytes: async () => 0 });

  it("is 507 before a byte is read, at the limits of the setup's upload", async () => {
    const session = await s.signIn();
    const upload = s.begin("POST", "/api/admin/backups/upload", session, { "content-type": "application/zip", "content-length": "1000" });

    const answer = await upload.answer;
    upload.req.destroy();

    expect(answer.status).toBe(507);
  });

  it("takes a file of exactly the limit through the size check and refuses one byte more, as the setup's upload does", async () => {
    const session = await s.signIn();
    for (const [size, status] of [[MAX_BACKUP_UPLOAD_BYTES, 507], [MAX_BACKUP_UPLOAD_BYTES + 1, 413]] as const) {
      const upload = s.begin("POST", "/api/admin/backups/upload", session, { "content-type": "application/zip", "content-length": String(size) });
      expect((await upload.answer).status, String(size)).toBe(status);
      upload.req.destroy();
    }
  });
});

describe("a server whose files cannot be read", () => {
  const fails = (file: string) => async () => {
    const root = mkdtempSync(join(tmpdir(), "zettel-admin-start-"));
    try {
      const dataDir = join(root, "daten");
      mkdirSync(join(dataDir, "state"), { recursive: true });
      writeFileSync(join(dataDir, "state", file), "{kein json");
      await expect(startServer({ dataDir, port: 0, adminPort: 0, transport: { kind: "proxy" }, publicUrl: PUBLIC_URL, zettelHost: fakeZettelHost(), log: () => {}, web: TEST_WEB, passwordParams: TEST_PASSWORD_PARAMS })).rejects.toThrow();
      expect(readFileSync(join(dataDir, "state", file), "utf8")).toBe("{kein json");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it("does not start when the password file is broken, and does not replace it", fails("admin-password.json"));
  it("does not start when the event log is broken, and does not replace it", fails("admin-events.json"));
});
