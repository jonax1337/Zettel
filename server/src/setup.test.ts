import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HttpError } from "./reply";
import { LOOPBACK, startServer, type RunningServer, type ServerOptions } from "./server";
import { describeSetup, parseSetupChange, SetupStore } from "./setup";
import { apiClient } from "./testing/api-client";
import { fakeZettelHost } from "./testing/fake-host";
import { setupClient } from "./testing/setup-client";
import { setupOnDisk } from "./testing/setup-on-disk";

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
  await server?.close();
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
const setupLink = setupClient(() => server, () => logged);
/** The setup as the setup link shows it. */
const setupOverLink = async () => {
  await setupLink.openSession();
  return (await setupLink.call("GET", "/api/setup")).body;
};
const restart = async (options?: Partial<ServerOptions>) => {
  await server.close();
  server = await start(options);
};
/** Changes the stored setup of a data directory while no server runs on it. */
const changeStoredSetup = (change: Parameters<SetupStore["update"]>[0]) => SetupStore.open(setupFile()).update(change);
const newLink = async () => (await admin("POST", "/api/codes", { role: "phone" })).body;

describe("the setup file", () => {
  const path = () => join(dataDir, "setup.json");
  beforeEach(() => mkdirSync(dataDir, { recursive: true }));

  it("is made open, named after the machine and without an address, by the start of a new directory", () => {
    const store = SetupStore.create(path());

    expect([store.name, store.address, store.state]).toEqual([hostname(), null, "open"]);
    expect(JSON.parse(readFileSync(path(), "utf8"))).toEqual({ version: 1, name: hostname(), address: null, state: "open", imported: false });
  });

  it("counts as done without the file, and writes it, as done, with the first change", () => {
    const store = SetupStore.open(path());
    expect([store.name, store.address, store.state]).toEqual([hostname(), null, "done"]);
    expect(existsSync(path())).toBe(false);

    store.update({ name: "Büro-Server" });

    expect(JSON.parse(readFileSync(path(), "utf8"))).toEqual({ version: 1, name: "Büro-Server", address: null, state: "done", imported: false });
  });

  it("keeps name, address and state over a reopen; done stays done and ends once", () => {
    const store = SetupStore.create(path());
    store.update({ name: "Büro-Server", address: STORED_ADDRESS });
    expect(SetupStore.open(path())).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS, state: "open" });

    expect([store.finish(), store.finish()]).toEqual([true, false]);

    expect(SetupStore.open(path())).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS, state: "done" });
  });

  it("leaves memory as it was when the file cannot be written", () => {
    const store = SetupStore.create(path());
    // A directory where the temporary file goes: the write fails.
    mkdirSync(`${path()}.tmp`);

    expect(() => store.update({ name: "Neu" })).toThrow();
    expect(() => store.finish()).toThrow();

    expect([store.name, store.state]).toEqual([hostname(), "open"]);
  });

  it("gives import and address to the setup link only while it is open and no device is paired", () => {
    const store = SetupStore.create(path());
    expect(store.linkRights(0)).toEqual({ import: true, address: true });
    expect(store.linkRights(1)).toEqual({ import: false, address: false });

    store.finish();

    expect(store.linkRights(0)).toEqual({ import: false, address: false });
  });
});

describe("describeSetup", () => {
  const described = (address: string | null, link: { address: string; publicUrl: string | null }) => {
    mkdirSync(dataDir, { recursive: true });
    const store = SetupStore.create(join(dataDir, "setup.json"));
    store.update({ address });
    return describeSetup(store, 0, { address: () => link.address, publicUrl: link.publicUrl });
  };

  it("is not overridden by a --public-url that says the same, or by none", () => {
    expect(described(PUBLIC_URL, { address: PUBLIC_URL, publicUrl: PUBLIC_URL })).toMatchObject({ address: PUBLIC_URL, effectiveAddress: PUBLIC_URL, addressOverridden: false });
    expect(described(STORED_ADDRESS, { address: STORED_ADDRESS, publicUrl: null })).toMatchObject({ addressOverridden: false });
    expect(described(null, { address: PUBLIC_URL, publicUrl: PUBLIC_URL })).toMatchObject({ address: null, addressOverridden: false });
  });

  it("says that --public-url wins against a stored address that differs", () => {
    expect(described(STORED_ADDRESS, { address: PUBLIC_URL, publicUrl: PUBLIC_URL })).toMatchObject({
      address: STORED_ADDRESS,
      effectiveAddress: PUBLIC_URL,
      addressOverridden: true,
    });
  });
});

describe("parseSetupChange", () => {
  it("trims the name and takes an https address without a path, or null to remove it", () => {
    expect(parseSetupChange({ name: "  Büro-Server " })).toEqual({ name: "Büro-Server" });
    expect(parseSetupChange({ address: STORED_ADDRESS })).toEqual({ address: STORED_ADDRESS });
    expect(parseSetupChange({ address: null })).toEqual({ address: null });
  });

  it.each([
    [{ address: "http://192.168.1.10:8420" }, "Adresse muss mit https:// beginnen"],
    [{ address: "https://192.168.1.10:8420/zettel" }, "Adresse ohne Pfad angeben"],
    [{ address: "keine Adresse" }, "Ungültige Adresse"],
    [{ address: 42 }, "address muss Text oder null sein."],
    [{ name: "  " }, "name muss ein Text mit Zeichen sein."],
    [{}, "name oder address fehlt."],
  ])("refuses %j", (body, message) => {
    let refused: unknown;
    try {
      parseSetupChange(body);
    } catch (e) {
      refused = e;
    }

    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as HttpError).reply).toMatchObject({ status: 400, body: { error: { message: expect.stringContaining(message) } } });
  });
});

describe("the state of a new server", () => {
  it("is open in a directory this start creates, named after the machine and without an address", async () => {
    server = await start();

    expect(await setupOverLink()).toMatchObject({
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

    expect(logged.filter((line) => line.startsWith("Einrichtung im Browser"))).toEqual([]);
    expect((await call("GET", "/api/setup")).status).toBe(404);
    expect(existsSync(setupFile())).toBe(false);
  });

  it("is done in a directory with a database but no setup.json", async () => {
    server = await start();
    await server.close();
    rmSync(setupFile());
    logged = [];

    server = await start();

    expect(logged.filter((line) => line.startsWith("Einrichtung im Browser"))).toEqual([]);
    expect((await call("GET", "/api/setup")).status).toBe(404);
    expect(existsSync(setupFile())).toBe(false);
  });

  it("stays open, with its name and address, over a restart; done stays done", async () => {
    server = await start();
    await setupOverLink();
    expect((await setupLink.call("PUT", "/api/setup", { name: "Büro-Server", address: STORED_ADDRESS })).status).toBe(200);
    await restart();
    expect(setupOnDisk(dataDir)).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS, state: "open" });
    expect(await setupOverLink()).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS, state: "open" });

    await pairDevice("desktop");
    await restart();

    expect(setupOnDisk(dataDir)).toMatchObject({ name: "Büro-Server", address: STORED_ADDRESS, state: "done" });
  });
});

describe("what a paired device does to the setup", () => {
  beforeEach(async () => {
    server = await start();
  });

  it("locks import and address for the setup link when a phone is paired, and leaves the setup open", async () => {
    await setupLink.openSession();

    await pairDevice("phone");

    expect((await setupLink.call("GET", "/api/setup")).body).toMatchObject({ state: "open", setupLink: { import: false, address: false } });
  });

  it("is closed by the first paired desktop app", async () => {
    await pairDevice("desktop");

    expect(setupOnDisk(dataDir)).toMatchObject({ state: "done" });
    expect(logged).toContain("Einrichtung abgeschlossen: die erste Desktop-App ist gekoppelt.");
  });

  it("pairs a desktop app also when the setup cannot be written, and stays open on disk", async () => {
    // A directory where the temporary file goes: the write fails.
    mkdirSync(join(dataDir, "state", "setup.json.tmp"));

    const { token } = await pairDevice("desktop");

    expect((await call("GET", "/api/v1/meta", { token })).status).toBe(200);
    expect(logged.some((line) => line.startsWith("Die Einrichtung ließ sich nicht abschließen:"))).toBe(true);
    expect(setupOnDisk(dataDir)).toMatchObject({ state: "open" });
  });
});

describe("the name", () => {
  it("is what meta tells a paired device, and what the setup link changed", async () => {
    server = await start();
    const { token } = await pairDevice("phone");
    const metaName = async () => (await call("GET", "/api/v1/meta", { token })).body.name;
    expect(await metaName()).toBe(hostname());

    await setupLink.openSession();
    await setupLink.call("PUT", "/api/setup", { name: "  Büro-Server " });

    expect(await metaName()).toBe("Büro-Server");
    await restart();
    expect(await metaName()).toBe("Büro-Server");
  });
});

describe("the address", () => {
  it("is used by the links of the next start, and by the server's own address", async () => {
    server = await start(WITHOUT_PUBLIC_URL);
    await server.close();
    changeStoredSetup({ address: STORED_ADDRESS });

    server = await start(WITHOUT_PUBLIC_URL);

    const link = await newLink();
    expect(link.address).toBe(STORED_ADDRESS);
    expect(link.link).toContain(`u=${encodeURIComponent(STORED_ADDRESS)}&c=`);
    expect(server.address).toBe(STORED_ADDRESS);
  });

  it("falls back to the one the server listens on when it is removed", async () => {
    server = await start(WITHOUT_PUBLIC_URL);
    await server.close();
    changeStoredSetup({ address: STORED_ADDRESS });
    changeStoredSetup({ address: null });

    server = await start(WITHOUT_PUBLIC_URL);

    expect((await newLink()).address).toBe(`https://${LOOPBACK}:${server.port}`);
  });

  it("loses against --public-url, which the setup link says too", async () => {
    server = await start();
    await server.close();
    changeStoredSetup({ address: STORED_ADDRESS });

    server = await start();

    expect(await setupOverLink()).toMatchObject({ address: STORED_ADDRESS, effectiveAddress: PUBLIC_URL, addressOverridden: true });
    expect((await newLink()).address).toBe(PUBLIC_URL);
  });

  it("is not overridden by a --public-url that says the same", async () => {
    server = await start();
    await setupLink.openSession();

    await setupLink.call("PUT", "/api/setup", { address: PUBLIC_URL });

    expect((await setupLink.call("GET", "/api/setup")).body).toMatchObject({ address: PUBLIC_URL, effectiveAddress: PUBLIC_URL, addressOverridden: false });
  });
});

describe("the control channel of the CLI", () => {
  it("has no setup, stop or page routes any more", async () => {
    server = await start();

    for (const [method, path] of [
      ["GET", "/api/setup"],
      ["PUT", "/api/setup"],
      ["POST", "/api/setup/done"],
      ["POST", "/api/stop"],
      ["GET", "/"],
      ["GET", "/admin.js"],
    ]) {
      expect((await admin(method, path, method === "GET" ? undefined : {})).status, `${method} ${path}`).toBe(404);
    }
    expect(setupOnDisk(dataDir)).toMatchObject({ state: "open" });
    // The same key still opens what the CLI uses.
    expect((await admin("GET", "/api/devices")).status).toBe(200);
  });

  it("answers 401 without its key, whatever is asked", async () => {
    server = await start();

    for (const headers of [{}, { "x-zettel-admin": "falscher-schluessel" }]) {
      const res = await fetch(`http://${LOOPBACK}:${server.adminPort}/api/devices`, { headers });
      expect(res.status).toBe(401);
    }
  });
});
