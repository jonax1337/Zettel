import { describe, expect, it } from "vitest";
import { isAdminAccess, isSetupAccess } from "./api-kit";
import { routeAccess } from "./http";
import { adminHttp } from "./testing/admin-http";
import { useServerWithPhone } from "./testing/server-fixture";

/** A path the route's pattern matches: the only group any route has is a number. */
function concretePath(pattern: string): string {
  const path = pattern.replace(/^\^/, "").replace(/\$$/, "").replaceAll("\\/", "/").replace("(\\d+)", "1");
  if (/[\\()[\]?*+|]/.test(path)) throw new Error(`Die Route ${pattern} braucht in maintenance-routes.test.ts einen Beispielpfad.`);
  return path;
}

/** Every route a device (or anybody without an administration's session) can reach: all but the setup and the administration. */
const OPEN_ROUTES = routeAccess().filter((route) => !isSetupAccess(route.access) && !isAdminAccess(route.access));
const DEVICE_ROUTES = OPEN_ROUTES.filter((route) => !route.staysOpenInMaintenance);

describe("maintenance mode", () => {
  const api = useServerWithPhone((db) => db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')"));

  it("covers the device routes it is told of: the table is not empty, and holds the public ones and the desktop's", () => {
    const keys = DEVICE_ROUTES.map((route) => `${route.method} ${concretePath(route.path)}`);

    expect(keys).toEqual(expect.arrayContaining(["GET /api/v1/meta", "POST /api/v1/pair", "POST /api/core/calls", "GET /api/core/events", "POST /api/desktop/uploads", "POST /api/core/files", "POST /api/v1/receipts"]));
    expect(DEVICE_ROUTES.length).toBeGreaterThan(10);
  });

  it("leaves up only the assets the pages of the setup and the administration load", () => {
    expect(OPEN_ROUTES.filter((route) => route.staysOpenInMaintenance).map((route) => `${route.method} ${route.path}`)).toEqual(["GET ^\\/assets\\/([\\w.-]+)$"]);
  });

  it("serves those assets in maintenance", async () => {
    api.state.server.maintenance.enter();

    expect((await api.call("GET", "/assets/gibt-es-nicht.js")).status).toBe(404);
  });

  // The route table is the list: a route that is added later is held too, or this fails.
  it.each(DEVICE_ROUTES.map((route) => [`${route.method} ${concretePath(route.path)}`, route] as const))("answers %s 503 UPDATING with Retry-After, with a token and without", async (_key, route) => {
    const desktop = await api.pairDevice("desktop");
    api.state.server.maintenance.enter();
    const path = concretePath(route.path);

    for (const token of [desktop.token, api.state.token, undefined]) {
      const reply = await api.call(route.method, path, { token, body: route.method === "POST" ? {} : undefined });

      expect(reply.status, `${route.method} ${path}`).toBe(503);
      expect(reply.body).toEqual({ error: { code: "UPDATING", message: expect.stringContaining("aktualisiert") } });
      expect(reply.headers.get("retry-after")).toBe("30");
    }
  });

  it("leaves a path that no route has at 404, and a wrong method at 405", async () => {
    api.state.server.maintenance.enter();

    expect((await api.get("/api/v1/gibt-es-nicht")).status).toBe(404);
    expect((await api.post("/api/v1/overview", {})).status).toBe(405);
  });

  it("leaves the administration and the control channel reachable", async () => {
    api.state.server.maintenance.enter();

    expect((await adminHttp(() => api.state.server).call("GET", "/api/admin/state")).status).toBe(200);
    expect((await api.admin("GET", "/api/devices")).status).toBe(200);
    expect((await api.admin("GET", "/api/backups")).status).toBe(200);
  });

  it("serves the devices again once it is left", async () => {
    api.state.server.maintenance.enter();
    expect((await api.get("/api/v1/customers")).status).toBe(503);

    api.state.server.maintenance.leave();

    expect((await api.get("/api/v1/customers")).status).toBe(200);
  });
});
