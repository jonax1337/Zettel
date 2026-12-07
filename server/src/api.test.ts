import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encode } from "$lib/core/codec";
import { version } from "../package.json";
import { ADMIN_HEADER, adminAccessFile, readAdminAccess } from "./admin";
import { FAILURE_WINDOW_MS, MAX_FAILURES } from "./attempts";
import { MAX_BODY_BYTES, routeAccess } from "./http";
import { CODE_VALIDITY_MS } from "./pairing";
import { changeDeviceLock, formatDevices, formatPairing, listDevices, requestPairingCode } from "./admin-client";
import { LOOPBACK, startServer, type RunningServer } from "./server";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";

const PUBLIC_URL = "https://zettel.example.test";
const T0 = Date.UTC(2026, 11, 5, 12);
let clock: number;
let dataDir: string;
let server: RunningServer;
const state = () => join(dataDir, "state");

beforeEach(async () => {
  clock = T0;
  dataDir = join(mkdtempSync(join(tmpdir(), "zettel-api-")), "daten");
  server = await startServer({
    dataDir,
    port: 0,
    adminPort: 0,
    transport: { kind: "proxy" },
    publicUrl: PUBLIC_URL,
    zettelHost: fakeZettelHost(),
    log: () => {},
    now: () => clock,
  });
});

afterEach(async () => {
  await server.close();
  rmSync(join(dataDir, ".."), { recursive: true, force: true });
});

const { call, admin, newCode, pairDevice } = apiClient(() => server, state);

function seedCustomer(): void {
  const db = new DatabaseSync(join(dataDir, "zettel.db"));
  db.exec("INSERT INTO customers (id, customer_number, name) VALUES (1, 'K-0001', 'Acme GmbH')");
  db.close();
}

type ConcreteCall = { method: string; path: string; body?: unknown };

/** A concrete request for every route of the desktop app only. */
const DESKTOP_CALLS: Record<string, ConcreteCall> = {
  "GET ^\\/api\\/v1\\/devices$": { method: "GET", path: "/api/v1/devices" },
  "POST ^\\/api\\/v1\\/devices\\/([\\w-]+)\\/(lock|unlock)$": { method: "POST", path: "/api/v1/devices/some-id/lock" },
  "POST ^\\/api\\/v1\\/pairing-codes$": { method: "POST", path: "/api/v1/pairing-codes", body: { role: "phone" } },
  "POST ^\\/api\\/desktop\\/uploads$": { method: "POST", path: "/api/desktop/uploads?purpose=document&name=a.pdf", body: "%PDF-1.7 Beleg" },
  "POST ^\\/api\\/core\\/calls$": {
    method: "POST",
    path: "/api/core/calls",
    body: { version, calls: [{ module: "db/queries", name: "listCustomers", args: encode([]) }] },
  },
  "POST ^\\/api\\/core\\/files$": { method: "POST", path: "/api/core/files", body: { path: "some-file" } },
  // Without a cursor the poll answers at once.
  "GET ^\\/api\\/core\\/events$": { method: "GET", path: "/api/core/events" },
};
/** …and for every route of the Mobile API. Customer 1 is seeded in the role test. */
const MOBILE_CALLS: Record<string, ConcreteCall> = {
  "GET ^\\/api\\/v1\\/overview$": { method: "GET", path: "/api/v1/overview" },
  "GET ^\\/api\\/v1\\/projects$": { method: "GET", path: "/api/v1/projects" },
  "GET ^\\/api\\/v1\\/customers$": { method: "GET", path: "/api/v1/customers" },
  "GET ^\\/api\\/v1\\/customers\\/(\\d+)$": { method: "GET", path: "/api/v1/customers/1" },
  "GET ^\\/api\\/v1\\/invoices$": { method: "GET", path: "/api/v1/invoices?filter=overdue" },
  "GET ^\\/api\\/v1\\/time-entries$": { method: "GET", path: "/api/v1/time-entries?from=2026-12-01&to=2026-12-07" },
  "GET ^\\/api\\/v1\\/timer$": { method: "GET", path: "/api/v1/timer" },
  "POST ^\\/api\\/v1\\/ops$": { method: "POST", path: "/api/v1/ops", body: JSON.stringify({ opId: "some-op", kind: "time.delete", payload: { id: 999 } }) },
  "POST ^\\/api\\/v1\\/receipts$": { method: "POST", path: "/api/v1/receipts?opId=some-op", body: "%PDF-1.7 Beleg" },
};
/** The test below checks that none is missing. */
const PROTECTED_CALLS = { ...DESKTOP_CALLS, ...MOBILE_CALLS };
/** The routes that need a device; the setup routes (plan 6.2) have their own tests. */
const protectedRoutes = routeAccess().filter((r) => Array.isArray(r.access));

describe("pairing", () => {
  it("pairs a device with a code once; the second use is refused", async () => {
    const code = await newCode("phone");

    const first = await call("POST", "/api/v1/pair", { body: { code, deviceName: "Pixel 9", platform: "android" } });
    const second = await call("POST", "/api/v1/pair", { body: { code, deviceName: "Noch eins", platform: "android" } });

    expect(first).toMatchObject({ status: 201, body: { token: expect.stringMatching(/^[\w-]{43}$/), deviceId: expect.any(String), role: "phone" } });
    const desktop = await pairDevice("desktop");
    expect((await call("GET", "/api/v1/devices", { token: desktop.token })).body.devices[0]).toEqual({
      id: first.body.deviceId,
      name: "Pixel 9",
      role: "phone",
      platform: "android",
      created: new Date(T0).toISOString(),
      lastSeen: null,
      locked: false,
    });
    expect(second).toMatchObject({ status: 401, body: { error: { code: "PAIRING_FAILED" } } });
  });

  it("takes a code for ten minutes and not a moment longer", async () => {
    const expired = await newCode("phone");
    const inTime = await newCode("phone");
    clock = T0 + CODE_VALIDITY_MS;
    expect((await call("POST", "/api/v1/pair", { body: { code: expired, deviceName: "Zu spät" } })).status).toBe(401);

    clock = T0 + CODE_VALIDITY_MS - 1;
    expect((await call("POST", "/api/v1/pair", { body: { code: inTime, deviceName: "Pünktlich" } })).status).toBe(201);
  });

  it("gives the device the role of its code, which meta then reports with name, version and its own id", async () => {
    const { token, id } = await pairDevice("phone");

    const meta = await call("GET", "/api/v1/meta", { token });

    expect(meta.body).toEqual({
      apiVersions: [1],
      name: expect.any(String),
      version,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      role: "phone",
      deviceId: id,
    });
    expect((await call("GET", "/api/v1/meta")).body).toEqual({ apiVersions: [1] });
  });

  it("stores no token in devices.json", async () => {
    const { token } = await pairDevice("desktop");

    const file = readFileSync(join(state(), "devices.json"), "utf8");
    expect(file).not.toContain(token);
    expect(file).toContain('"tokenHash"');
  });

  it("puts address and code into the link, and no fingerprint behind a proxy", async () => {
    const issued = (await admin("POST", "/api/codes", { role: "phone" })).body;

    expect(issued.link).toBe(`zettel://pair?u=${encodeURIComponent(PUBLIC_URL)}&c=${issued.code.replace("-", "")}`);
    expect(issued).toMatchObject({ address: PUBLIC_URL, fingerprint: null, role: "phone", expiresAt: new Date(T0 + CODE_VALIDITY_MS).toISOString() });
    expect(issued.qrSvg).toMatch(/^<svg/);
  });

  it("lets a desktop device issue codes for further devices", async () => {
    const desktop = await pairDevice("desktop");

    const issued = await call("POST", "/api/v1/pairing-codes", { token: desktop.token, body: { role: "phone" } });
    const paired = await call("POST", "/api/v1/pair", { body: { code: issued.body.code, deviceName: "Zweites Handy" } });

    expect(issued.status).toBe(201);
    expect(paired.body.role).toBe("phone");
  });

  it("refuses a body over the limit that comes without Content-Length, and still answers", async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        { host: LOOPBACK, port: server.port, path: "/api/v1/pair", method: "POST", headers: { "content-type": "application/json" } },
        (res) => {
          res.resume();
          resolve(res.statusCode!);
        },
      ).on("error", reject);
      // Written in pieces, so Node sends it chunked and the server only learns the size while reading.
      req.write('{"code":"ABCDEFGH","deviceName":"');
      for (let i = 0; i <= MAX_BODY_BYTES / 1024; i++) req.write("x".repeat(1024));
      req.end('"}');
    });

    expect(status).toBe(413);
  });

  it("refuses a body over the limit and one that is not JSON", async () => {
    const big = await call("POST", "/api/v1/pair", { body: { code: "x", deviceName: "y".repeat(MAX_BODY_BYTES) } });
    const text = await call("POST", "/api/v1/pair", { body: "code=ABCD", headers: { "content-type": "text/plain" } });

    expect(big.status).toBe(413);
    expect(text.status).toBe(415);
  });
});

describe("tokens", () => {
  it("covers every route that needs a token", () => {
    expect(protectedRoutes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(Object.keys(PROTECTED_CALLS).sort());
  });

  it("answers 401 without a token on every route that needs one", async () => {
    for (const { method, path, body } of Object.values(PROTECTED_CALLS)) {
      expect(await call(method, path, { body }), `${method} ${path}`).toMatchObject({ status: 401, body: { error: { code: "UNAUTHORIZED" } } });
    }
  });

  it("answers 401 to an unknown token, on meta as well", async () => {
    expect((await call("GET", "/api/v1/meta", { token: "A".repeat(43) })).status).toBe(401);
    expect((await call("GET", "/api/v1/devices", { token: "A".repeat(43) })).status).toBe(401);
  });

  it("answers 401 to a locked device until it is unlocked", async () => {
    const desktop = await pairDevice("desktop");
    const phone = await pairDevice("phone");
    expect((await call("GET", "/api/v1/meta", { token: phone.token })).status).toBe(200);

    expect((await call("POST", `/api/v1/devices/${phone.id}/lock`, { token: desktop.token })).status).toBe(200);
    expect(await call("GET", "/api/v1/meta", { token: phone.token })).toMatchObject({ status: 401, body: { error: { code: "DEVICE_LOCKED" } } });

    expect((await admin("POST", `/api/devices/${phone.id}/unlock`, {})).status).toBe(200);
    expect((await call("GET", "/api/v1/meta", { token: phone.token })).status).toBe(200);
  });

  it("does not let a device lock itself through the API", async () => {
    const desktop = await pairDevice("desktop");

    expect(await call("POST", `/api/v1/devices/${desktop.id}/lock`, { token: desktop.token })).toMatchObject({
      status: 409,
      body: { error: { code: "OWN_DEVICE" } },
    });
    expect((await call("GET", "/api/v1/devices", { token: desktop.token })).body.devices[0].locked).toBe(false);
  });
});

describe("roles", () => {
  it("keeps the phone inside the Mobile API, where the desktop gets through everywhere", async () => {
    seedCustomer();
    const document = join(dataDir, "documents", "RE-1.pdf");
    mkdirSync(join(dataDir, "documents"), { recursive: true });
    writeFileSync(document, "%PDF-1.7");
    const desktop = await pairDevice("desktop");
    const phone = await pairDevice("phone");
    // A fresh opId per call: the desktop repeating the phone's operation would be another device's opId.
    const concrete = (calls: Record<string, ConcreteCall>) =>
      Object.values(calls).map((c) => ({
        ...c,
        path: c.path.replace("some-id", phone.id).replace("some-op", randomUUID()),
        body:
          typeof c.body === "string"
            ? c.body.replace("some-op", randomUUID())
            : c.path === "/api/core/files"
              ? { path: document }
              : c.body,
      }));

    for (const { method, path, body } of concrete(DESKTOP_CALLS)) {
      expect(await call(method, path, { token: phone.token, body }), `phone ${method} ${path}`).toMatchObject({ status: 403 });
    }
    for (const { method, path, body } of concrete(MOBILE_CALLS)) {
      expect((await call(method, path, { token: phone.token, body })).status, `phone ${method} ${path}`).toBe(200);
    }
    // Afterwards, since the desktop's calls include locking the phone.
    for (const { method, path, body } of concrete(PROTECTED_CALLS)) {
      expect((await call(method, path, { token: desktop.token, body })).status, `desktop ${method} ${path}`).toBeLessThan(300);
    }
  });

  it("admits the phone to exactly the Mobile API, which writes only through the outbox and receipts", () => {
    const phoneRoutes = protectedRoutes.filter((r) => r.access.includes("phone"));

    expect(phoneRoutes.map((r) => `${r.method} ${r.path}`).sort()).toEqual(Object.keys(MOBILE_CALLS).sort());
    expect(phoneRoutes.filter((r) => r.method !== "GET").map((r) => r.path)).toEqual(["^\\/api\\/v1\\/ops$", "^\\/api\\/v1\\/receipts$"]);
  });
});

describe("failed attempts", () => {
  const failPairing = (headers: Record<string, string> = {}) => call("POST", "/api/v1/pair", { body: { code: "ZZZZZZZZ" }, headers });

  it("turns an address away after ten failures, even with a valid code, until the window has passed", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) expect((await failPairing()).status).toBe(401);
    const code = await newCode("phone");

    const refused = await call("POST", "/api/v1/pair", { body: { code, deviceName: "Pixel" } });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBe(FAILURE_WINDOW_MS / 1000);

    clock = T0 + FAILURE_WINDOW_MS;
    expect((await call("POST", "/api/v1/pair", { body: { code: await newCode("phone"), deviceName: "Pixel" } })).status).toBe(201);
  });

  it("lets a paired device through after ten failures from its address, but not a request without token", async () => {
    const desktop = await pairDevice("desktop");
    for (let i = 0; i < MAX_FAILURES; i++) await failPairing();

    expect((await call("GET", "/api/v1/devices", { token: desktop.token })).status).toBe(200);
    expect((await call("GET", "/api/v1/meta")).status).toBe(429);
    expect((await call("GET", "/api/v1/meta", { token: "C".repeat(43) })).status).toBe(429);
  });

  it("limits code guessing for a paired device as well, so a phone cannot guess its way to a desktop code", async () => {
    const phone = await pairDevice("phone");
    const guess = () => call("POST", "/api/v1/pair", { token: phone.token, body: { code: "ZZZZZZZZ" } });
    for (let i = 0; i < MAX_FAILURES; i++) expect((await guess()).status).toBe(401);
    const desktopCode = await newCode("desktop");

    expect((await call("POST", "/api/v1/pair", { token: phone.token, body: { code: desktopCode } })).status).toBe(429);
    expect((await call("GET", "/api/v1/meta", { token: phone.token })).status).toBe(200);
  });

  it("counts wrong tokens as failures", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await call("GET", "/api/v1/meta", { token: "B".repeat(43) });

    expect((await call("GET", "/api/v1/meta")).status).toBe(429);
  });

  it("behind a proxy counts per address the proxy forwards", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await failPairing({ "x-forwarded-for": "203.0.113.7" });

    expect((await failPairing({ "x-forwarded-for": "203.0.113.7" })).status).toBe(429);
    expect((await failPairing({ "x-forwarded-for": "198.51.100.1, 203.0.113.8" })).status).toBe(401);
  });
});

describe("admin listener", () => {
  /** A request with a Host header of our choosing, which fetch would not send. */
  function withHost(host: string, key?: string): Promise<number> {
    const { port } = readAdminAccess(state());
    return new Promise((resolve, reject) => {
      request({ host: LOOPBACK, port, path: "/api/devices", headers: { host, ...(key ? { [ADMIN_HEADER]: key } : {}) } }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      })
        .on("error", reject)
        .end();
    });
  }

  it("answers only requests addressed to 127.0.0.1 or localhost", async () => {
    const { port, key } = readAdminAccess(state());

    expect(await withHost(`evil.example:${port}`, key)).toBe(403);
    expect(await withHost(`127.0.0.1:${port}`, key)).toBe(200);
    expect(await withHost(`localhost:${port}`, key)).toBe(200);
  });

  it("serves the page to anyone on the machine, the API only with the key", async () => {
    const { port } = readAdminAccess(state());

    const page = await fetch(`http://${LOOPBACK}:${port}/`);
    const withoutKey = await fetch(`http://${LOOPBACK}:${port}/api/devices`);
    const wrongKey = await fetch(`http://${LOOPBACK}:${port}/api/devices`, { headers: { [ADMIN_HEADER]: "falsch" } });

    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(await page.text()).toContain("Gerät koppeln");
    expect([withoutKey.status, wrongKey.status]).toEqual([401, 401]);
  });

  it("is not reachable through the device port", async () => {
    expect((await call("GET", "/api/devices")).status).toBe(404);
    expect((await call("POST", "/api/codes", { body: { role: "desktop" } })).status).toBe(404);
  });

  it("removes its access file when the server stops", async () => {
    expect(existsSync(adminAccessFile(state()))).toBe(true);
    await server.close();
    expect(existsSync(adminAccessFile(state()))).toBe(false);
    server = { ...server, close: async () => {} };
  });
});

describe("zettel-server devices", () => {
  it("lists the paired devices and locks one, whose token then stops working", async () => {
    const phone = await pairDevice("phone", "Handy von Jonas");

    const locked = await changeDeviceLock(state(), phone.id, true);
    const printed = formatDevices(await listDevices(state()));

    expect(locked).toMatchObject({ id: phone.id, locked: true });
    expect(printed.split("\n")[0]).toMatch(/^Name +Rolle +Plattform +Gekoppelt +Zuletzt gesehen +Zustand +Kennung$/);
    expect(printed).toMatch(new RegExp(`Handy von Jonas +Handy +android +.+ +gesperrt +${phone.id}`));
    expect(await call("GET", "/api/v1/overview", { token: phone.token })).toMatchObject({ status: 401, body: { error: { code: "DEVICE_LOCKED" } } });

    await changeDeviceLock(state(), phone.id, false);
    expect((await call("GET", "/api/v1/meta", { token: phone.token })).body.role).toBe("phone");
  });

  it("names an unknown device and an empty list", async () => {
    await expect(changeDeviceLock(state(), "gibt-es-nicht", true)).rejects.toThrow("Dieses Gerät gibt es nicht.");
    expect(formatDevices([])).toBe("Noch kein Gerät gekoppelt.");
  });
});

describe("zettel-server pair", () => {
  it("prints a QR code and a code that pairs a device", async () => {
    const issued = await requestPairingCode(state(), "phone");
    const printed = formatPairing(issued);

    expect(printed).toContain(`Code           ${issued.code}`);
    expect(printed).toContain(`Adresse        ${PUBLIC_URL}`);
    expect(printed).toMatch(/[▀▄█]/);
    expect((await call("POST", "/api/v1/pair", { body: { code: issued.code, deviceName: "Aus dem Terminal" } })).status).toBe(201);
  });

  it("says so when no server runs on the data directory", async () => {
    await server.close();
    server = { ...server, close: async () => {} };

    await expect(requestPairingCode(state(), "phone")).rejects.toThrow("Der Server läuft nicht auf diesem Datenverzeichnis");
  });
});
