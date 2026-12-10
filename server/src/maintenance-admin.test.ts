import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { STATE_WRITES } from "./admin";
import { isAdminAccess } from "./api-kit";
import { routeAccess } from "./http";
import type { Session } from "./testing/admin-http";
import { useServer } from "./testing/admin-server";

/**
 * What the administration and the control channel do while the server is held for an update. A rollback puts `state/` back
 * as the update's snapshot had it, so a lock, a new password or a renamed device written meanwhile would be gone
 * unseen: every route that writes `state/` answers 503 UPDATING, the others stay open.
 */

const ADMIN_ROUTES = routeAccess().filter((route) => isAdminAccess(route.access));
const keyOf = (route: { method: string; path: string }) => `${route.method} ${route.path}`;

/** The administration's routes that write state/, each with a request that would succeed without the maintenance mode. */
const STATE_WRITING: Record<string, { path: string; body?: unknown }> = {
  "PATCH ^\\/api\\/admin\\/devices\\/([\\w-]+)$": { path: "/api/admin/devices/:id", body: { name: "Umbenannt" } },
  "DELETE ^\\/api\\/admin\\/devices\\/([\\w-]+)$": { path: "/api/admin/devices/:id" },
  "POST ^\\/api\\/admin\\/devices\\/([\\w-]+)\\/lock$": { path: "/api/admin/devices/:id/lock", body: {} },
  "POST ^\\/api\\/admin\\/devices\\/([\\w-]+)\\/unlock$": { path: "/api/admin/devices/:id/unlock", body: {} },
  "PUT ^\\/api\\/admin\\/password$": { path: "/api/admin/password", body: { current: "irgendwas", next: "ein ganz neues Passwort 2026" } },
  "PUT ^\\/api\\/admin\\/setup$": { path: "/api/admin/setup", body: { name: "Anderer Name" } },
  // A restore and an update both end in a rollback or a replaced state/: neither may start while a run waits for its confirmation.
  "POST ^\\/api\\/admin\\/restore$": { path: "/api/admin/restore", body: {} },
  "POST ^\\/api\\/admin\\/updates\\/install$": { path: "/api/admin/updates/install", body: { version: "0.99.0", adminPassword: "egal" } },
  // The settings and the result of the search live in state/updates.json, which a rollback puts back.
  "PUT ^\\/api\\/admin\\/updates\\/settings$": { path: "/api/admin/updates/settings", body: { check: false } },
  "POST ^\\/api\\/admin\\/updates\\/check$": { path: "/api/admin/updates/check", body: {} },
};

/** The routes that change something and stay open, and why: nothing of them reaches state/. */
const OPEN_WRITES: Record<string, string> = {
  "POST ^\\/api\\/admin\\/login$": "a session lives in memory",
  "POST ^\\/api\\/admin\\/logout$": "a session lives in memory",
  "POST ^\\/api\\/admin\\/sessions\\/revoke$": "sessions live in memory",
  "POST ^\\/api\\/admin\\/codes$": "pairing codes live in memory",
  "POST ^\\/api\\/admin\\/backups$": "the database refuses the call itself while it is held",
  "POST ^\\/api\\/admin\\/backups\\/upload$": "a file in the backup folder, no state/",
};

/** Control-channel requests, one for each entry of STATE_WRITES. */
const CHANNEL_WRITES = ["/api/devices/abc/lock", "/api/devices/abc/unlock", "/api/admin-password/reset", "/api/restore", "/api/update/install"];

describe("the administration while the server is held for an update", () => {
  const s = useServer();
  let session: Session;
  let deviceId: string;
  const maintenance = () => s.h.server.maintenance;
  const stateFile = (name: string) => readFileSync(join(s.stateDir(), name), "utf8");
  const path = (template: string) => template.replace(":id", deviceId);

  beforeAll(async () => {
    session = await s.signIn();
    deviceId = (await s.pairDevice("phone", "Handy von Test")).id;
  });
  afterEach(() => maintenance().leave());

  it("flags exactly the routes that write state/, and names a reason for every other one that changes something", () => {
    const flagged = ADMIN_ROUTES.filter((route) => route.changesState).map(keyOf);
    const changing = ADMIN_ROUTES.filter((route) => route.method !== "GET" && !route.changesState).map(keyOf);

    expect(flagged.sort()).toEqual(Object.keys(STATE_WRITING).sort());
    expect(changing.sort()).toEqual(Object.keys(OPEN_WRITES).sort());
  });

  it.each(Object.entries(STATE_WRITING))("answers %s 503 UPDATING and leaves state/ as it is", async (route, request) => {
    const before = ["devices.json", "admin-password.json", "setup.json"].map(stateFile);
    maintenance().enter();

    const reply = await s.call(route.split(" ")[0], path(request.path), { session, body: request.body });

    expect(reply.status).toBe(503);
    expect(reply.body).toEqual({ error: { code: "UPDATING", message: expect.stringContaining("aktualisiert") } });
    expect(reply.headers["retry-after"]).toBe("30");
    expect(["devices.json", "admin-password.json", "setup.json"].map(stateFile)).toEqual(before);
  });

  it("works as before once the maintenance mode is left", async () => {
    maintenance().enter();
    maintenance().leave();

    expect((await s.call("PATCH", path("/api/admin/devices/:id"), { session, body: { name: "Wieder erreichbar" } })).status).toBe(200);
    expect((await s.call("PUT", "/api/admin/setup", { session, body: { name: "Wieder erreichbar" } })).status).toBe(200);
  });

  it("refuses the session first: an unknown browser is no better off for a held server", async () => {
    maintenance().enter();

    expect((await s.call("PATCH", path("/api/admin/devices/:id"), { body: { name: "x" } })).body.error.code).toBe("SESSION_REQUIRED");
  });

  it.each(["/api/admin/state", "/api/admin/overview", "/api/admin/devices", "/api/admin/setup", "/api/admin/backups", "/api/admin/events"])("keeps reading %s open", async (target) => {
    maintenance().enter();

    expect((await s.call("GET", target, { session })).status).toBe(200);
  });

  it("keeps the login and the logout open", async () => {
    maintenance().enter();

    const own = await s.signIn();
    const out = await s.call("POST", "/api/admin/logout", { session: own, body: {} });

    expect(out.status).toBe(204);
  });
});

describe("the control channel while the server is held for an update", () => {
  const s = useServer();
  afterEach(() => s.h.server.maintenance.leave());

  it("has a request for each route of STATE_WRITES, and each request matches exactly one", () => {
    for (const target of CHANNEL_WRITES) expect(STATE_WRITES.filter((write) => write.method === "POST" && write.path.test(target)), target).toHaveLength(1);
    for (const write of STATE_WRITES) expect(CHANNEL_WRITES.some((target) => write.path.test(target)), String(write.path)).toBe(true);
  });

  it.each(CHANNEL_WRITES)("answers POST %s 503 UPDATING", async (target) => {
    s.h.server.maintenance.enter();

    const reply = await s.admin("POST", target, {});

    expect(reply).toEqual({ status: 503, body: { error: { code: "UPDATING", message: expect.stringContaining("aktualisiert") } } });
  });

  it("changes nothing of state/ on the way: no new password is made", async () => {
    const before = readFileSync(join(s.stateDir(), "admin-password.json"), "utf8");
    s.h.server.maintenance.enter();

    await s.admin("POST", "/api/admin-password/reset", {});

    expect(readFileSync(join(s.stateDir(), "admin-password.json"), "utf8")).toBe(before);
  });

  it("keeps reading and the codes, which live in memory, open", async () => {
    s.h.server.maintenance.enter();

    expect((await s.admin("GET", "/api/devices")).status).toBe(200);
    expect((await s.admin("GET", "/api/backups")).status).toBe(200);
    expect((await s.admin("GET", "/api/update/status")).status).toBe(200);
    expect((await s.admin("POST", "/api/codes", { role: "phone" })).status).toBe(201);
  });

  it("works as before once the maintenance mode is left", async () => {
    s.h.server.maintenance.enter();
    s.h.server.maintenance.leave();

    expect((await s.admin("POST", "/api/admin-password/reset", {})).status).toBe(200);
  });
});
