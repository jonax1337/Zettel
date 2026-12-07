import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LOOPBACK, startServer, type RunningServer, type ServerOptions } from "./server";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";

const PUBLIC_URL = "https://zettel.example.test";
const STORED_ADDRESS = "https://192.168.1.10:8420";
let dataDir: string;
let server: RunningServer;
let logged: string[];
const setupFile = () => join(dataDir, "state", "setup.json");

beforeEach(() => {
  dataDir = join(mkdtempSync(join(tmpdir(), "zettel-setup-")), "daten");
  logged = [];
});

afterEach(async () => {
  await server.close();
  rmSync(join(dataDir, ".."), { recursive: true, force: true });
});

/** Behind a (pretend) proxy with --public-url, as the other tests start it; `options` replace that. */
const start = (options: Partial<ServerOptions> = {}) =>
  startServer({
    dataDir,
    port: 0,
    adminPort: 0,
    transport: { kind: "proxy" },
    publicUrl: PUBLIC_URL,
    zettelHost: fakeZettelHost(),
    log: (line) => logged.push(line),
    ...options,
  });

/** Own certificate on the loopback address and no --public-url: the address of a link then comes from the setup or the guess. */
const WITHOUT_PUBLIC_URL: Partial<ServerOptions> = { transport: { kind: "tls", listen: LOOPBACK }, publicUrl: undefined };

const { call, admin, pairDevice } = apiClient(() => server, () => join(dataDir, "state"));
const setupOf = async () => (await admin("GET", "/api/setup")).body;
const restart = async (options?: Partial<ServerOptions>) => {
  await server.close();
  server = await start(options);
};

describe("the state of a new server", () => {
  it("is open in a directory this start creates, named after the machine and without an address", async () => {
    server = await start();

    expect(await setupOf()).toEqual({
      name: hostname(),
      address: null,
      effectiveAddress: PUBLIC_URL,
      addressOverridden: false,
      state: "open",
      setupLink: { import: true, address: true },
    });
    expect(JSON.parse(readFileSync(setupFile(), "utf8"))).toEqual({ version: 1, name: hostname(), address: null, state: "open", imported: false });
  });

  it("is done in a directory with devices.json but no setup.json, which stays without one", async () => {
    mkdirSync(join(dataDir, "state"), { recursive: true });
    writeFileSync(join(dataDir, "state", "devices.json"), JSON.stringify({ version: 1, devices: [] }));

    server = await start();

    expect(await setupOf()).toMatchObject({ state: "done", setupLink: { import: false, address: false } });
    expect(existsSync(setupFile())).toBe(false);
  });

  it("is done in a directory with a database but no setup.json", async () => {
    server = await start();
    await server.close();
    rmSync(setupFile());

    server = await start();

    expect(await setupOf()).toMatchObject({ state: "done" });
    expect(existsSync(setupFile())).toBe(false);
  });

  it("stays open, with its name and address, over a restart; done stays done", async () => {
    server = await start();
    await admin("PUT", "/api/setup", { name: "Büro-Server", address: STORED_ADDRESS });
    await restart();
    expect(await setupOf()).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS, state: "open" });

    await admin("POST", "/api/setup/done", {});
    await restart();
    expect(await setupOf()).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS, state: "done" });
  });
});

describe("what a paired device does to the setup", () => {
  beforeEach(async () => {
    server = await start();
  });

  it("locks import and address for the setup link when a phone is paired, and leaves the setup open", async () => {
    await pairDevice("phone");

    expect(await setupOf()).toMatchObject({ state: "open", setupLink: { import: false, address: false } });
  });

  it("is closed by the first paired desktop app", async () => {
    await pairDevice("desktop");

    expect(await setupOf()).toMatchObject({ state: "done", setupLink: { import: false, address: false } });
    expect(logged).toContain("Einrichtung abgeschlossen: die erste Desktop-App ist gekoppelt.");
  });

  it("pairs a desktop app also when the setup cannot be written, and stays open in memory and on disk", async () => {
    // A directory where the temporary file goes: the write fails.
    mkdirSync(join(dataDir, "state", "setup.json.tmp"));

    await pairDevice("desktop");

    expect(logged.some((line) => line.startsWith("Die Einrichtung ließ sich nicht abschließen:"))).toBe(true);
    expect(await setupOf()).toMatchObject({ state: "open" });
    expect(JSON.parse(readFileSync(setupFile(), "utf8"))).toMatchObject({ state: "open" });
  });

  it("is closed by \"Fertig\" in the admin API, once", async () => {
    const first = await admin("POST", "/api/setup/done", {});
    const second = await admin("POST", "/api/setup/done", {});

    expect(first.body).toMatchObject({ state: "done", setupLink: { import: false, address: false } });
    expect(second.status).toBe(200);
    expect(logged.filter((line) => line.startsWith("Einrichtung abgeschlossen"))).toEqual(["Einrichtung abgeschlossen: über die Verwaltung."]);
  });
});

describe("the name", () => {
  it("is what meta tells a paired device, and what the admin API changed", async () => {
    server = await start();
    const { token } = await pairDevice("phone");
    const metaName = async () => (await call("GET", "/api/v1/meta", { token })).body.name;
    expect(await metaName()).toBe(hostname());

    await admin("PUT", "/api/setup", { name: "  Büro-Server " });

    expect(await metaName()).toBe("Büro-Server");
    await restart();
    expect(await metaName()).toBe("Büro-Server");
  });
});

describe("the address", () => {
  const newLink = async () => (await admin("POST", "/api/codes", { role: "phone" })).body;

  it("is changed by the admin API after the setup is done, and new links carry it", async () => {
    server = await start(WITHOUT_PUBLIC_URL);
    await admin("POST", "/api/setup/done", {});

    const changed = await admin("PUT", "/api/setup", { address: STORED_ADDRESS });

    expect(changed).toMatchObject({ status: 200, body: { state: "done", address: STORED_ADDRESS, effectiveAddress: STORED_ADDRESS, addressOverridden: false } });
    const link = await newLink();
    expect(link.address).toBe(STORED_ADDRESS);
    expect(link.link).toContain(`u=${encodeURIComponent(STORED_ADDRESS)}&c=`);
    expect(server.address).toBe(STORED_ADDRESS);
  });

  it("is used by the links of the next start", async () => {
    server = await start(WITHOUT_PUBLIC_URL);
    await admin("PUT", "/api/setup", { address: STORED_ADDRESS });

    await restart(WITHOUT_PUBLIC_URL);

    expect((await newLink()).address).toBe(STORED_ADDRESS);
  });

  it("is not overridden by a --public-url that says the same", async () => {
    server = await start();

    await admin("PUT", "/api/setup", { address: PUBLIC_URL });

    expect(await setupOf()).toMatchObject({ address: PUBLIC_URL, effectiveAddress: PUBLIC_URL, addressOverridden: false });
  });

  it("falls back to the one the server listens on when it is removed", async () => {
    server = await start(WITHOUT_PUBLIC_URL);
    await admin("PUT", "/api/setup", { address: STORED_ADDRESS });

    await admin("PUT", "/api/setup", { address: null });

    expect((await newLink()).address).toBe(`https://${LOOPBACK}:${server.port}`);
  });

  it("loses against --public-url, at the start and when it is changed while the server runs", async () => {
    server = await start();
    await admin("PUT", "/api/setup", { address: STORED_ADDRESS });
    expect(await setupOf()).toMatchObject({ address: STORED_ADDRESS, effectiveAddress: PUBLIC_URL, addressOverridden: true });
    expect((await newLink()).address).toBe(PUBLIC_URL);

    await restart();

    expect(await setupOf()).toMatchObject({ address: STORED_ADDRESS, effectiveAddress: PUBLIC_URL, addressOverridden: true });
    expect((await newLink()).address).toBe(PUBLIC_URL);
  });

  it.each([
    [{ address: "http://192.168.1.10:8420" }, "Adresse muss mit https:// beginnen"],
    [{ address: "https://192.168.1.10:8420/zettel" }, "Adresse ohne Pfad angeben"],
    [{ address: "keine Adresse" }, "Ungültige Adresse"],
    [{ address: 42 }, "address muss Text oder null sein."],
    [{ name: "  " }, "name muss ein Text mit Zeichen sein."],
    [{}, "name oder address fehlt."],
  ])("refuses %j", async (body, message) => {
    server = await start();

    const reply = await admin("PUT", "/api/setup", body);

    expect(reply.status).toBe(400);
    expect(reply.body.error.message).toContain(message);
    expect(await setupOf()).toMatchObject({ name: hostname(), address: null });
  });
});

describe("a server without setup.json", () => {
  it("writes it, as done, with its first change", async () => {
    server = await start();
    await server.close();
    rmSync(setupFile());
    server = await start();

    await admin("PUT", "/api/setup", { name: "Büro-Server" });

    expect(JSON.parse(readFileSync(setupFile(), "utf8"))).toEqual({ version: 1, name: "Büro-Server", address: null, state: "done", imported: false });
  });
});

/** "ended" when the promise settles within `ms`, else "running". */
const outcome = (promise: Promise<unknown>, ms: number) =>
  Promise.race([promise.then(() => "ended"), new Promise((resolve) => setTimeout(() => resolve("running"), ms))]);

describe("the admin API without its key", () => {
  it.each([
    ["POST", "/api/stop", {}],
    ["PUT", "/api/setup", { name: "Fremd" }],
    ["POST", "/api/setup/done", {}],
  ])("answers %s %s with 401 and changes nothing", async (method, path, body) => {
    server = await start();

    for (const headers of [{}, { "x-zettel-admin": "falscher-schluessel" }]) {
      const res = await fetch(`http://${LOOPBACK}:${server.adminPort}${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(401);
    }

    expect(await setupOf()).toMatchObject({ name: hostname(), state: "open" });
    expect(await outcome(server.stopRequested, 300)).toBe("running");
  });
});

describe("POST /api/stop", () => {
  it("answers, and then asks the process to end", async () => {
    server = await start();
    expect(await outcome(server.stopRequested, 300)).toBe("running");

    const reply = await admin("POST", "/api/stop", {});

    expect(reply).toEqual({ status: 200, body: { stopping: true } });
    expect(await outcome(server.stopRequested, 2000)).toBe("ended");
    expect(logged).toContain("Beenden über die Verwaltung angefordert.");
  });
});
