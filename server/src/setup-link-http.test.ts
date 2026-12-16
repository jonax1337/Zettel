import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { request as httpRequest, type IncomingHttpHeaders, type RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_FAILURES } from "./attempts";
import { routeAccess } from "./http";
import { LOOPBACK, startServer, type RunningServer, type ServerOptions } from "./server";
import { MAX_BACKUP_UPLOAD_BYTES } from "./backup-upload";
import { SETUP_LINK_VALIDITY_MS } from "./setup-link";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";
import { setupClient, SETUP_TEST_PASSWORD } from "./testing/setup-client";
import { blockSetupFile, setupOnDisk } from "./testing/setup-on-disk";
import { SETUP_HTML, TEST_PASSWORD_PARAMS, TEST_WEB } from "./testing/web-fixture";
import { PAGE_HEADERS } from "./web-headers";

/** The setup link (plan 6.2) over both ways the server is reached: behind a proxy and with its own certificate. */

const PUBLIC_URL = "https://zettel.example.test";
const STORED_ADDRESS = "https://192.168.1.10:8420";
const LINK_PREFIX = "Einrichtung im Browser: ";
const T0 = Date.UTC(2026, 11, 7, 12);
const SETUP_ROUTES = routeAccess().filter((r) => r.access === "setup" || r.access === "setup-entry");

type Mode = { transport: ServerOptions["transport"]; publicUrl: string | undefined };
const MODES: [string, Mode][] = [
  ["behind a proxy", { transport: { kind: "proxy" }, publicUrl: PUBLIC_URL }],
  ["with its own certificate", { transport: { kind: "tls", listen: LOOPBACK }, publicUrl: undefined }],
];

type Answer = { status: number; headers: IncomingHttpHeaders; text: string; body: Record<string, any> };

describe.each(MODES)("the setup link %s", (_name, mode) => {
  let dataDir: string;
  let server: RunningServer;
  let logged: string[];
  let clock: number;
  const { admin } = apiClient(() => server, () => join(dataDir, "state"));

  const start = (options: Partial<ServerOptions> = {}) =>
    startServer({
      dataDir,
      port: 0,
      adminPort: 0,
      ...mode,
      zettelHost: fakeZettelHost(),
      log: (line) => logged.push(line),
      now: () => clock,
      web: TEST_WEB,
      passwordParams: TEST_PASSWORD_PARAMS,
      ...options,
    });

  /** A request to the port for devices, which has a certificate nobody trusts in one of the modes. */
  function web(method: string, path: string, { headers = {}, body }: { headers?: Record<string, string>; body?: unknown } = {}): Promise<Answer> {
    const options = {
      host: LOOPBACK,
      port: server.port,
      path,
      method,
      rejectUnauthorized: false,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
    };
    return new Promise((resolve, reject) => {
      const send = mode.transport.kind === "tls" ? httpsRequest : httpRequest;
      const req = send(options as RequestOptions, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const isJson = String(res.headers["content-type"]).includes("json");
          resolve({ status: res.statusCode!, headers: res.headers, text, body: isJson ? JSON.parse(text) : {} });
        });
      });
      req.on("error", reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  const linkLines = () => logged.filter((line) => line.startsWith(LINK_PREFIX));
  const currentToken = () => /#token=([\w-]+)$/.exec(linkLines().at(-1)!)![1];
  const exchange = (token: string, headers: Record<string, string> = {}) => web("POST", "/api/setup/session", { body: {}, headers: { "x-zettel-setup": token, ...headers } });
  /** The link's token exchanged and the password set, so that the rest of the setup is open. */
  const openSession = async () => {
    const answer = await exchange(currentToken());
    expect(answer.status).toBe(201);
    const key = answer.body.sessionKey as string;
    expect((await web("PUT", "/api/setup/password", { headers: asSession(key), body: { password: SETUP_TEST_PASSWORD } })).status).toBe(204);
    return key;
  };
  const asSession = (key: string) => ({ "x-zettel-setup-session": key });
  const pair = async (role: "phone" | "desktop") => {
    const { code } = (await admin("POST", "/api/codes", { role })).body;
    const answer = await web("POST", "/api/v1/pair", { body: { code, deviceName: `Gerät ${role}`, platform: "android" } });
    expect(answer.status).toBe(201);
  };
  const failPairing = () => web("POST", "/api/v1/pair", { body: { code: "ZZZZZZZZ" } });
  const startedLines = () => logged.length;

  beforeEach(async () => {
    dataDir = join(mkdtempSync(join(tmpdir(), "zettel-setup-link-")), "daten");
    logged = [];
    clock = T0;
    server = await start();
  });

  afterEach(async () => {
    await server.close();
    rmSync(join(dataDir, ".."), { recursive: true, force: true });
  });

  describe("in the log", () => {
    it("appears once, on one line, with the address devices use", () => {
      const address = mode.publicUrl ?? `https://${LOOPBACK}:${server.port}`;

      expect(linkLines()).toHaveLength(1);
      expect(linkLines()[0]).toMatch(new RegExp(`^${LINK_PREFIX}${address}/setup#token=[\\w-]{43}$`));
    });

    it("has the line the container smoke test waits for after a restart right before the link lines", () => {
      // The workflow's started() ends the wait on this text; a link would follow it at once, so it must be a line of the start.
      const workflow = readFileSync(join(import.meta.dirname, "../../.github/workflows/server.yml"), "utf8");
      const marker = /started\(\) \{.*grep -qF '([^']+)'/.exec(workflow)?.[1];
      expect(marker).toBeDefined();

      const at = logged.findIndex((line) => line.includes(marker!));

      expect(at).toBeGreaterThanOrEqual(0);
      expect(logged[at + 1]).toMatch(new RegExp(`^${LINK_PREFIX}`));
    });

    it("comes with the fingerprint to compare where the server has a certificate of its own, and says nothing of one behind a proxy", () => {
      const withFingerprint = logged.filter((line) => line.startsWith("  Zertifikat (SHA-256), mit der Warnung des Browsers zu vergleichen: "));

      expect(withFingerprint).toEqual(server.fingerprint ? [`  Zertifikat (SHA-256), mit der Warnung des Browsers zu vergleichen: ${server.fingerprint}`] : []);
    });
  });

  describe("the page", () => {
    it("serves /setup as built, with the headers of the pages", async () => {
      const answer = await web("GET", "/setup");

      expect(answer.status).toBe(200);
      expect(answer.headers["content-type"]).toBe("text/html; charset=utf-8");
      for (const [name, value] of Object.entries(PAGE_HEADERS)) expect(answer.headers[name], name).toBe(value);
      expect(answer.text).toBe(SETUP_HTML);
      expect(answer.text).not.toContain(currentToken());
    });

    it("has no /setup.js and no /setup.css any more: the built page loads its files from /assets", async () => {
      for (const path of ["/setup.js", "/setup.css"]) expect((await web("GET", path)).status, path).toBe(404);
    });

    it("is not on the control channel of the CLI", async () => {
      for (const path of ["/setup", "/setup.js", "/setup.css"]) expect((await admin("GET", path)).status, path).toBe(404);
    });
  });

  describe("the token", () => {
    it("is logged with the address it was exchanged from, never with the token", async () => {
      const token = currentToken();

      await exchange(token, { "x-forwarded-for": "203.0.113.9" });

      const lines = logged.filter((line) => line.startsWith("Einrichtungslink eingelöst von "));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(mode.transport.kind === "proxy" ? /^Einrichtungslink eingelöst von 203\.0\.113\.9\.$/ : /^Einrichtungslink eingelöst von (::ffff:)?127\.0\.0\.1\.$/);
      expect(lines[0]).not.toContain(token);
    });

    it("is exchanged once for a session key; a second exchange is 409 and no failed attempt", async () => {
      const first = await exchange(currentToken());
      for (let i = 0; i < MAX_FAILURES; i++) expect((await exchange(currentToken())).status).toBe(409);

      expect(first).toMatchObject({ status: 201, body: { sessionKey: expect.stringMatching(/^[\w-]{43}$/), expiresAt: new Date(T0 + SETUP_LINK_VALIDITY_MS).toISOString() } });
      expect((await exchange(currentToken())).body).toMatchObject({ error: { code: "SETUP_LINK_USED" } });
      expect((await web("GET", "/api/v1/meta")).status).toBe(200);
    });

    it("is exchanged by exactly one of two requests that arrive at once; the other finds it used", async () => {
      const token = currentToken();

      const answers = await Promise.all([exchange(token), exchange(token)]);

      expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
    });

    it("turns a wrong token away with 401, and counts it as a failed attempt", async () => {
      const wrong = await exchange("W".repeat(43));

      expect(wrong).toMatchObject({ status: 401, body: { error: { code: "SETUP_TOKEN_INVALID" } } });
      // Nine failures that are none of the setup's, then the setup's: the tenth is the last that is answered.
      for (let i = 0; i < MAX_FAILURES - 2; i++) expect((await failPairing()).status).toBe(401);
      expect((await web("GET", "/api/v1/meta")).status).toBe(200);
      expect((await exchange("V".repeat(43))).status).toBe(401);
      expect((await web("GET", "/api/v1/meta")).status).toBe(429);
    });

    it("counts no request without a token", async () => {
      for (let i = 0; i < MAX_FAILURES - 1; i++) await failPairing();

      expect((await web("POST", "/api/setup/session", { body: {} })).status).toBe(401);
      expect((await web("POST", "/api/setup/session", { body: {} })).status).toBe(401);

      expect((await web("GET", "/api/v1/meta")).status).toBe(200);
    });

    it("is still good for the owner after an address has failed too often, and a wrong one then gets 429", async () => {
      for (let i = 0; i < MAX_FAILURES; i++) await exchange("W".repeat(43));

      expect((await exchange("W".repeat(43))).status).toBe(429);
      expect((await exchange(currentToken())).status).toBe(201);
    });

    it("is good for 24 hours from the start, not a moment longer", async () => {
      clock = T0 + SETUP_LINK_VALIDITY_MS;

      const late = await exchange(currentToken());

      expect(late).toMatchObject({ status: 401, body: { error: { code: "SETUP_EXPIRED" } } });
      for (let i = 0; i < MAX_FAILURES; i++) await exchange(currentToken());
      expect((await web("GET", "/api/v1/meta")).status).toBe(200);
    });

    it("gives a session that ends with the link", async () => {
      clock = T0 + SETUP_LINK_VALIDITY_MS - 1;
      const key = await openSession();
      expect((await web("GET", "/api/setup", { headers: asSession(key) })).status).toBe(200);

      clock = T0 + SETUP_LINK_VALIDITY_MS;

      expect(await web("GET", "/api/setup", { headers: asSession(key) })).toMatchObject({ status: 401, body: { error: { code: "SETUP_EXPIRED" } } });
    });

    it("dies with the process: a restart prints a new link, and neither the old token nor the old session works", async () => {
      const oldToken = currentToken();
      const oldKey = await openSession();

      await server.close();
      server = await start();

      expect(linkLines()).toHaveLength(2);
      expect(currentToken()).not.toBe(oldToken);
      expect((await exchange(oldToken)).status).toBe(401);
      expect(await web("GET", "/api/setup", { headers: asSession(oldKey) })).toMatchObject({ status: 401, body: { error: { code: "SETUP_SESSION_INVALID" } } });
      expect((await exchange(currentToken())).status).toBe(201);
    });
  });

  describe("the session", () => {
    /** One call per setup route that wants a session; the test below keeps the list whole. */
    const SESSION_CALLS: Record<string, { method: string; path: string; body?: unknown }> = {
      "GET ^\\/api\\/setup$": { method: "GET", path: "/api/setup" },
      "PUT ^\\/api\\/setup$": { method: "PUT", path: "/api/setup", body: { name: "Büro" } },
      "PUT ^\\/api\\/setup\\/password$": { method: "PUT", path: "/api/setup/password", body: { password: "ein sehr langes Passwort" } },
      "POST ^\\/api\\/setup\\/codes$": { method: "POST", path: "/api/setup/codes", body: { role: "phone" } },
      "POST ^\\/api\\/setup\\/done$": { method: "POST", path: "/api/setup/done", body: {} },
      "POST ^\\/api\\/setup\\/backup$": { method: "POST", path: "/api/setup/backup", body: {} },
      "POST ^\\/api\\/setup\\/restore$": { method: "POST", path: "/api/setup/restore", body: {} },
      "PUT ^\\/api\\/setup\\/updates$": { method: "PUT", path: "/api/setup/updates", body: { check: false } },
    };
    const ENTRY_CALLS = [
      { method: "GET", path: "/setup" },
      { method: "POST", path: "/api/setup/session", body: {} },
    ];

    it("is wanted by every setup route that is not the entry, and the list of them is whole", () => {
      const keyOf = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

      expect(SETUP_ROUTES.filter((r) => r.access === "setup").map(keyOf).sort()).toEqual(Object.keys(SESSION_CALLS).sort());
      expect(SETUP_ROUTES.filter((r) => r.access === "setup-entry")).toHaveLength(ENTRY_CALLS.length);
    });

    it("is missing: 401 on each, none of them counted", async () => {
      for (const { method, path, body } of Object.values(SESSION_CALLS)) {
        expect(await web(method, path, { body }), `${method} ${path}`).toMatchObject({ status: 401, body: { error: { code: "SETUP_SESSION_INVALID" } } });
      }
      expect((await web("GET", "/api/setup", { headers: asSession("") })).status).toBe(401);

      for (let i = 0; i < MAX_FAILURES; i++) await web("GET", "/api/setup");
      expect((await web("GET", "/api/v1/meta")).status).toBe(200);
    });

    it("is wrong, which is no session either, and is not counted: a stale tab does not lock out pairing a phone", async () => {
      await openSession();
      for (let i = 0; i < 2 * MAX_FAILURES; i++) {
        expect((await web("GET", "/api/setup", { headers: asSession("W".repeat(43)) })).status).toBe(401);
      }

      expect((await web("GET", "/api/v1/meta")).status).toBe(200);
      await pair("phone");
    });

    it("takes the token for no session, and the session key for no token", async () => {
      const token = currentToken();
      const key = await openSession();

      expect((await web("GET", "/api/setup", { headers: asSession(token) })).status).toBe(401);
      expect((await exchange(key)).status).toBe(401);
    });

    it("shows the setup to the page: name, state, what the link may do, and the fingerprint where there is one", async () => {
      const key = await openSession();

      const { status, body } = await web("GET", "/api/setup", { headers: asSession(key) });

      expect(status).toBe(200);
      expect(body).toEqual({
        name: hostname(),
        address: null,
        effectiveAddress: mode.publicUrl ?? `https://${LOOPBACK}:${server.port}`,
        addressOverridden: false,
        adminPasswordSet: true,
        pairedDevices: 0,
        updateCheck: false,
        state: "open",
        setupLink: { import: true, address: true },
        publicUrl: mode.publicUrl ?? null,
        fingerprint: server.fingerprint,
        backupMaxBytes: MAX_BACKUP_UPLOAD_BYTES,
        backupFreeBytes: expect.any(Number),
        backupFitsBytes: expect.any(Number),
      });
    });

    it("changes name and address, which the codes then carry, and refuses what is no name or address", async () => {
      const key = await openSession();

      const changed = await web("PUT", "/api/setup", { headers: asSession(key), body: { name: "Büro-Server", address: STORED_ADDRESS } });
      const code = await web("POST", "/api/setup/codes", { headers: asSession(key), body: { role: "phone" } });

      expect(changed).toMatchObject({ status: 200, body: { name: "Büro-Server", address: STORED_ADDRESS } });
      expect(setupOnDisk(dataDir)).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS });
      const carried = mode.publicUrl ?? STORED_ADDRESS;
      expect(code).toMatchObject({ status: 201, body: { role: "phone", address: carried, qrSvg: expect.stringMatching(/^<svg/), code: expect.any(String) } });
      expect(code.body.link).toBe(`zettel://pair?u=${encodeURIComponent(carried)}&c=${code.body.code.replace("-", "")}${server.fingerprint ? `&f=${server.fingerprint}` : ""}`);
      const refused = [
        await web("PUT", "/api/setup", { headers: asSession(key), body: { address: "http://192.168.1.10:8420" } }),
        await web("PUT", "/api/setup", { headers: asSession(key), body: {} }),
        await web("POST", "/api/setup/codes", { headers: asSession(key), body: { role: "admin" } }),
      ];
      expect(refused.map((r) => r.status)).toEqual([400, 400, 400]);
    });

    it("hands out a code for the desktop app as well", async () => {
      const key = await openSession();

      const code = await web("POST", "/api/setup/codes", { headers: asSession(key), body: { role: "desktop" } });

      expect(code).toMatchObject({ status: 201, body: { role: "desktop", link: expect.stringMatching(/^zettel:\/\/pair\?u=/) } });
    });

    it("logs every code it hands out with its role, and never the code", async () => {
      const key = await openSession();
      const codes = [await web("POST", "/api/setup/codes", { headers: asSession(key), body: { role: "phone" } }), await web("POST", "/api/setup/codes", { headers: asSession(key), body: { role: "desktop" } })];

      expect(logged.filter((line) => line.startsWith("Verwaltung: Kopplungscode")).map((line) => line.replace(/ von .*\.$/, " von <Adresse>."))).toEqual([
        "Verwaltung: Kopplungscode für phone erstellt von <Adresse>.",
        "Verwaltung: Kopplungscode für desktop erstellt von <Adresse>.",
      ]);
      for (const { body } of codes) expect(logged.filter((line) => line.includes(body.code) || line.includes(body.code.replace("-", "")))).toEqual([]);
    });
  });

  describe("once a phone is paired", () => {
    it("still gives codes and takes a new name, but no new address, and the link may no longer import", async () => {
      const key = await openSession();
      await web("PUT", "/api/setup", { headers: asSession(key), body: { address: STORED_ADDRESS } });
      await pair("phone");

      const code = await web("POST", "/api/setup/codes", { headers: asSession(key), body: { role: "desktop" } });
      const both = await web("PUT", "/api/setup", { headers: asSession(key), body: { name: "Neu", address: "https://zettel.example.net" } });
      const name = await web("PUT", "/api/setup", { headers: asSession(key), body: { name: "Neu" } });

      expect(code.status).toBe(201);
      expect(both).toMatchObject({ status: 409, body: { error: { code: "SETUP_LOCKED" } } });
      expect(name).toMatchObject({ status: 200, body: { name: "Neu", address: STORED_ADDRESS, state: "open", pairedDevices: 1, setupLink: { import: false, address: false } } });
    });
  });

  describe("at the next start", () => {
    it("gives no link once a phone is paired, though the setup is still open", async () => {
      await openSession();
      await pair("phone");
      expect(linkLines()).toHaveLength(1);

      await server.close();
      server = await start();

      expect(linkLines()).toHaveLength(1);
      expect((await web("GET", "/setup")).status).toBe(404);
      expect(setupOnDisk(dataDir)).toMatchObject({ state: "open" });
    });
  });

  describe("when the setup ends", () => {
    /** Every setup route, with the session that worked until then, and the wrong methods on their paths. */
    async function expectClosed(key: string) {
      const calls = [
        { method: "GET", path: "/setup" },
        { method: "GET", path: "/setup.js" },
        { method: "GET", path: "/setup.css" },
        { method: "POST", path: "/setup" },
        { method: "POST", path: "/api/setup/session", headers: { "x-zettel-setup": currentToken() } },
        { method: "GET", path: "/api/setup" },
        { method: "PUT", path: "/api/setup", body: { name: "Neu" } },
        { method: "DELETE", path: "/api/setup" },
        { method: "POST", path: "/api/setup/codes", body: { role: "phone" } },
        { method: "POST", path: "/api/setup/done", body: {} },
        { method: "POST", path: "/api/setup/backup", body: {} },
        { method: "POST", path: "/api/setup/restore", body: {} },
      ];
      for (const { method, path, body, headers } of calls) {
        const answer = await web(method, path, { body, headers: { ...asSession(key), ...headers } });
        expect(answer, `${method} ${path}`).toMatchObject({ status: 404, body: { error: { code: "NOT_FOUND" } } });
      }
    }

    it("is over with \"Fertig\", which answers once", async () => {
      const key = await openSession();

      const done = await web("POST", "/api/setup/done", { headers: asSession(key), body: {} });

      expect(done).toMatchObject({ status: 200, body: { state: "done" } });
      expect(logged).toContain("Einrichtung abgeschlossen: über den Einrichtungslink.");
      await expectClosed(key);
    });

    it("is over with the first desktop app, for the page and the whole API", async () => {
      const key = await openSession();

      await pair("desktop");

      await expectClosed(key);
    });

    it("is over with the first desktop app also where that cannot be written down: the file is not the truth then", async () => {
      const key = await openSession();
      const unblock = blockSetupFile(dataDir);

      await pair("desktop");

      unblock();
      expect(setupOnDisk(dataDir)).toMatchObject({ state: "open" });
      await expectClosed(key);
    });

    it("is over with a full restore through the admin API", async () => {
      const key = await openSession();
      const backup = (await admin("POST", "/api/backups")).body.backup.name as string;

      const restored = await admin("POST", "/api/restore", { file: backup });

      expect(restored.status).toBe(200);
      expect(logged).toContain("Einrichtung abgeschlossen: ein Backup wurde über die Verwaltung wiederhergestellt.");
      await expectClosed(key);
    });

    it("is not over with a restore that fails", async () => {
      const key = await openSession();

      const refused = await admin("POST", "/api/restore", { file: "gibt-es-nicht.zip" });

      expect(refused.status).toBeGreaterThanOrEqual(400);
      expect((await web("GET", "/api/setup", { headers: asSession(key) })).status).toBe(200);
    });

    it("is not over with a phone", async () => {
      const key = await openSession();

      await pair("phone");

      expect((await web("GET", "/api/setup", { headers: asSession(key) })).status).toBe(200);
      expect((await web("GET", "/setup")).status).toBe(200);
    });
  });

  describe("in the request log", () => {
    it("never appears: not the token, not the session key, not a wrong token, on no path through the setup", async () => {
      const wrong = "W".repeat(43);
      const before = startedLines();
      const token = currentToken();

      await exchange(wrong);
      await web("POST", "/api/setup/session", { body: {} });
      const key = await openSession();
      await exchange(token);
      await web("GET", "/setup");
      await web("GET", "/api/setup", { headers: asSession(wrong) });
      await web("GET", "/api/setup", { headers: asSession(key) });
      await web("PUT", "/api/setup", { headers: asSession(key), body: { name: "Büro", address: "nicht https" } });
      await web("PUT", "/api/setup", { headers: asSession(key), body: { name: "Büro" } });
      await web("POST", "/api/setup/codes", { headers: asSession(key), body: { role: "phone" } });
      await web("POST", "/api/setup/done", { headers: asSession(key), body: {} });
      await web("GET", "/api/setup", { headers: asSession(key) });

      const lines = logged.slice(before);
      expect(lines.filter((line) => line.startsWith("POST /api/setup/session"))).toHaveLength(4);
      expect(lines.length).toBeGreaterThan(10);
      for (const secret of [token, key, wrong]) expect(lines.filter((line) => line.includes(secret))).toEqual([]);
      expect(lines.filter((line) => /token=/.test(line))).toEqual([]);
    });
  });
});

describe("the setup link with its own certificate", () => {
  let dataDir: string;
  let server: RunningServer;
  let logged: string[];

  beforeEach(() => {
    dataDir = join(mkdtempSync(join(tmpdir(), "zettel-setup-link-")), "daten");
    logged = [];
  });

  afterEach(async () => {
    await server.close();
    rmSync(join(dataDir, ".."), { recursive: true, force: true });
  });

  const start = (listen: string) =>
    startServer({ dataDir, port: 0, adminPort: 0, transport: { kind: "tls", listen }, zettelHost: fakeZettelHost(), log: (line) => logged.push(line) });

  it("says to put in the host's address when the server listens on all addresses and has to guess its own", async () => {
    server = await start("0.0.0.0");

    expect(logged.filter((line) => line.startsWith("  Im Container die Adresse und den Port des Hosts einsetzen statt "))).toHaveLength(1);
  });

  it("says nothing of the sort when it listens on one address, which is then the one devices use", async () => {
    server = await start(LOOPBACK);

    expect(logged.filter((line) => line.startsWith("  Im Container"))).toEqual([]);
  });

  it("counts failed attempts by the address of the connection and ignores X-Forwarded-For", async () => {
    server = await start(LOOPBACK);
    const attempt = (forwarded: string) =>
      new Promise<number>((resolve, reject) => {
        const req = httpsRequest(
          { host: LOOPBACK, port: server.port, path: "/api/setup/session", method: "POST", rejectUnauthorized: false, headers: { "content-type": "application/json", "x-zettel-setup": "W".repeat(43), "x-forwarded-for": forwarded } },
          (res) => {
            res.resume();
            resolve(res.statusCode!);
          },
        );
        req.on("error", reject);
        req.end("{}");
      });

    for (let i = 0; i < MAX_FAILURES; i++) await attempt(`203.0.113.${i}`);

    expect(await attempt("198.51.100.1")).toBe(429);
  });
});

describe("the setup link behind a proxy", () => {
  let dataDir: string;
  let server: RunningServer;

  beforeEach(async () => {
    dataDir = join(mkdtempSync(join(tmpdir(), "zettel-setup-link-")), "daten");
    server = await startServer({ dataDir, port: 0, adminPort: 0, transport: { kind: "proxy" }, publicUrl: PUBLIC_URL, zettelHost: fakeZettelHost(), log: () => {} });
  });

  afterEach(async () => {
    await server.close();
    rmSync(join(dataDir, ".."), { recursive: true, force: true });
  });

  it("counts failed attempts per address the proxy forwards", async () => {
    const attempt = async (forwarded: string) =>
      (await fetch(`http://${LOOPBACK}:${server.port}/api/setup/session`, { method: "POST", headers: { "content-type": "application/json", "x-zettel-setup": "W".repeat(43), "x-forwarded-for": forwarded }, body: "{}" })).status;

    for (let i = 0; i < MAX_FAILURES; i++) await attempt("203.0.113.7");

    expect(await attempt("203.0.113.7")).toBe(429);
    expect(await attempt("198.51.100.1, 203.0.113.8")).toBe(401);
  });
});

describe("a server that has no setup open", () => {
  let dataDir: string;
  let server: RunningServer;
  let logged: string[];

  beforeEach(() => {
    dataDir = join(mkdtempSync(join(tmpdir(), "zettel-setup-link-")), "daten");
    logged = [];
  });

  afterEach(async () => {
    await server.close();
    rmSync(join(dataDir, ".."), { recursive: true, force: true });
  });

  const start = () =>
    startServer({ dataDir, port: 0, adminPort: 0, transport: { kind: "proxy" }, publicUrl: PUBLIC_URL, zettelHost: fakeZettelHost(), log: (line) => logged.push(line) });
  const get = (path: string) => fetch(`http://${LOOPBACK}:${server.port}${path}`);
  const noLink = () => expect(logged.filter((line) => line.startsWith(LINK_PREFIX))).toEqual([]);

  it("gives no link and no page when it was set up before: a directory with devices.json and no setup.json", async () => {
    mkdirSync(join(dataDir, "state"), { recursive: true });
    writeFileSync(join(dataDir, "state", "devices.json"), JSON.stringify({ version: 1, devices: [] }));

    server = await start();

    noLink();
    expect((await get("/setup")).status).toBe(404);
    expect((await get("/api/setup")).status).toBe(404);
  });

  /** A directory whose setup was left open, with one paired device: what a server that was paired before this start looks like. */
  function seedPaired(role: "phone" | "desktop") {
    mkdirSync(join(dataDir, "state"), { recursive: true });
    const device = { id: "d1", name: "Gerät", role, platform: "android", created: "2026-12-07T12:00:00.000Z", lastSeen: null, tokenHash: "0".repeat(64), locked: false };
    writeFileSync(join(dataDir, "state", "devices.json"), JSON.stringify({ version: 1, devices: [device] }));
    writeFileSync(join(dataDir, "state", "setup.json"), JSON.stringify({ version: 1, name: "Alt", address: null, state: "open" }));
  }

  it("gives no link and ends the setup when a desktop app is paired, though its file says open", async () => {
    seedPaired("desktop");

    server = await start();

    noLink();
    expect((await get("/setup")).status).toBe(404);
    expect((await get("/api/setup")).status).toBe(404);
    expect(setupOnDisk(dataDir)).toMatchObject({ state: "done" });
    expect(logged).toContain("Einrichtung abgeschlossen: eine Desktop-App ist schon gekoppelt.");
  });

  it("gives no link when a phone is paired, and leaves the setup open", async () => {
    seedPaired("phone");

    server = await start();

    noLink();
    expect((await get("/setup")).status).toBe(404);
    expect(setupOnDisk(dataDir)).toMatchObject({ state: "open" });
  });

  it("gives none after it was set up with \"Fertig\", also after a restart", async () => {
    server = await start();
    const setup = setupClient(() => server, () => logged);
    await setup.openSession();
    expect((await setup.call("POST", "/api/setup/done", {})).status).toBe(200);
    await server.close();
    logged = [];

    server = await start();

    noLink();
    expect((await get("/setup")).status).toBe(404);
    expect(existsSync(join(dataDir, "state", "setup.json"))).toBe(true);
  });
});
