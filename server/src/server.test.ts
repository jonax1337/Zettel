import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { LISTEN_ADDRESS, startServer, type RunningServer } from "./server";
import { fakeZettelHost } from "./testing/fake-host";

let dataDir: string;
let server: RunningServer | null;
let logged: string[];

beforeEach(() => {
  dataDir = join(mkdtempSync(join(tmpdir(), "zettel-server-")), "daten");
  server = null;
  logged = [];
});

afterEach(async () => {
  await server?.close();
  rmSync(join(dataDir, ".."), { recursive: true, force: true });
});

function start(mode: Parameters<typeof fakeZettelHost>[0] = "ok") {
  return startServer({ dataDir, port: 0, zettelHost: fakeZettelHost(mode), log: (line) => logged.push(line) });
}

function userVersion(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true });
  const [row] = db.prepare("PRAGMA user_version").all() as { user_version: number }[];
  db.close();
  return row.user_version;
}

const get = (path: string, init?: RequestInit) => fetch(`http://${LISTEN_ADDRESS}:${server!.port}${path}`, init);

describe("startServer", () => {
  it("creates the data directory and a current database in an empty directory", async () => {
    server = await start();

    expect(userVersion(join(dataDir, "zettel.db"))).toBe(CURRENT_DB_SCHEMA_VERSION);
    for (const folder of ["documents", "state", "cache"]) expect(existsSync(join(dataDir, folder))).toBe(true);
    expect(logged).toContain(`Datenbank auf Schema ${CURRENT_DB_SCHEMA_VERSION} gebracht (${CURRENT_DB_SCHEMA_VERSION} Migrationen).`);
    expect(logged).toContain(`Dokumente: ${join(dataDir, "documents")}`);
  });

  it("finds nothing to migrate on the next start", async () => {
    await (await start()).close();
    logged = [];

    server = await start();

    expect(logged).toContain(`Datenbank aktuell (Schema ${CURRENT_DB_SCHEMA_VERSION}).`);
  });

  it("refuses a database whose schema is not the one of this server", async () => {
    await expect(start("stale")).rejects.toThrow(
      `Die Datenbank hat Schema ${CURRENT_DB_SCHEMA_VERSION - 1}, dieser Server erwartet ${CURRENT_DB_SCHEMA_VERSION}.`,
    );
  });

  it("stops with zettel-host's message when the migration fails", async () => {
    await expect(start("fail")).rejects.toThrow("Migration fehlgeschlagen: error returned from database: unable to open database file");
  });

  // An address of this machine on a network: the server must not answer there until it speaks TLS (3.2).
  const networkAddress = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === "IPv4" && !a.internal)?.address;

  it.skipIf(!networkAddress)("answers on the loopback address and not on the network", async () => {
    server = await start();

    expect((await get("/api/v1/meta")).status).toBe(200);
    // A firewall that drops instead of refusing leaves the connection hanging: unreachable as well.
    const fromNetwork = fetch(`http://${networkAddress}:${server.port}/api/v1/meta`, { signal: AbortSignal.timeout(3000) });
    await expect(fromNetwork).rejects.toThrow();
  });
});

describe("HTTP", () => {
  beforeEach(async () => {
    server = await start();
  });

  it("answers GET /api/v1/meta without a token with the supported API versions", async () => {
    const res = await get("/api/v1/meta");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await res.json()).toEqual({ apiVersions: [1] });
  });

  it("answers another method on /api/v1/meta with 405", async () => {
    const res = await get("/api/v1/meta", { method: "POST" });

    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET");
    expect(await res.json()).toEqual({ error: { code: "METHOD_NOT_ALLOWED", message: "Nur GET ist erlaubt." } });
  });

  it("answers an unknown path with 404 as JSON", async () => {
    const res = await get("/api/v2/meta");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Diesen Endpunkt gibt es nicht." } });
  });

  it("answers a request target it cannot parse with 400 and keeps running", async () => {
    // `//` is no valid path for new URL(); thrown in the handler it would end the process.
    const status = await new Promise<number>((resolve, reject) => {
      request({ host: LISTEN_ADDRESS, port: server!.port, path: "//" }, (res) => {
        res.resume();
        resolve(res.statusCode!);
      })
        .on("error", reject)
        .end();
    });

    expect(status).toBe(400);
    expect((await get("/api/v1/meta")).status).toBe(200);
  });

  it("logs method, path, status and duration, but not the query", async () => {
    await get("/api/v1/meta?token=geheim");

    expect(logged.at(-1)).toMatch(/^GET \/api\/v1\/meta 200 \d+ ms$/);
  });
});
