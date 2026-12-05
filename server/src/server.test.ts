import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { request as httpsRequest } from "node:https";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import type { TLSSocket } from "node:tls";
import { MAX_FAILURES } from "./attempts";
import { LOOPBACK, startServer, type RunningServer, type Transport } from "./server";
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

const BEHIND_PROXY: Transport = { kind: "proxy" };
/** TLS on the loopback address: the tests reach it without opening the machine to the network. */
const OWN_CERTIFICATE: Transport = { kind: "tls", listen: LOOPBACK };

function start(mode: Parameters<typeof fakeZettelHost>[0] = "ok", transport: Transport = BEHIND_PROXY) {
  return startServer({
    dataDir,
    port: 0,
    adminPort: 0,
    transport,
    publicUrl: transport.kind === "proxy" ? "https://zettel.example.test" : undefined,
    zettelHost: fakeZettelHost(mode),
    log: (line) => logged.push(line),
  });
}

function userVersion(path: string): number {
  const db = new DatabaseSync(path, { readOnly: true });
  const [row] = db.prepare("PRAGMA user_version").all() as { user_version: number }[];
  db.close();
  return row.user_version;
}

const get = (path: string, init?: RequestInit) => fetch(`http://${LOOPBACK}:${server!.port}${path}`, init);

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

  it("refuses a public address that is not https or has a path", async () => {
    const withPublicUrl = (publicUrl: string) =>
      startServer({ dataDir, port: 0, adminPort: 0, transport: BEHIND_PROXY, publicUrl, zettelHost: fakeZettelHost(), log: () => {} });

    await expect(withPublicUrl("http://zettel.example.test")).rejects.toThrow("--public-url muss mit https:// beginnen");
    await expect(withPublicUrl("https://example.test/zettel")).rejects.toThrow("--public-url ohne Pfad angeben");
    await expect(startServer({ dataDir, port: 0, adminPort: 0, transport: BEHIND_PROXY, zettelHost: fakeZettelHost(), log: () => {} })).rejects.toThrow(
      "Hinter einem Proxy braucht der Server --public-url",
    );
  });

  it("stops with zettel-host's message when the migration fails", async () => {
    await expect(start("fail")).rejects.toThrow("Migration fehlgeschlagen: error returned from database: unable to open database file");
  });

  // An address of this machine on a network: plain HTTP must never be answered there.
  const networkAddress = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && a.family === "IPv4" && !a.internal)?.address;

  it.skipIf(!networkAddress)("behind a proxy answers on the loopback address and not on the network", async () => {
    server = await start("ok", BEHIND_PROXY);

    expect((await get("/api/v1/meta")).status).toBe(200);
    // A firewall that drops instead of refusing leaves the connection hanging: unreachable as well.
    const fromNetwork = fetch(`http://${networkAddress}:${server.port}/api/v1/meta`, { signal: AbortSignal.timeout(3000) });
    await expect(fromNetwork).rejects.toThrow();
  });
});

/** GET over HTTPS that accepts any certificate and reports the one it saw, as Node computes its fingerprint. */
function getPinned(path: string): Promise<{ status: number; fingerprint: string }> {
  return new Promise((resolve, reject) => {
    httpsRequest({ host: LOOPBACK, port: server!.port, path, rejectUnauthorized: false }, (res) => {
      const seen = (res.socket as TLSSocket).getPeerCertificate().fingerprint256;
      res.resume();
      resolve({ status: res.statusCode!, fingerprint: seen.replaceAll(":", "").toLowerCase() });
    })
      .on("error", reject)
      .end();
  });
}

describe("TLS", () => {
  it("creates its certificate on the first start and answers HTTPS with it", async () => {
    server = await start("ok", OWN_CERTIFICATE);

    expect(server.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(logged).toContain(`Zertifikat erzeugt: ${join(dataDir, "state", "tls")}`);
    expect(logged).toContain(`Zertifikat (SHA-256): ${server.fingerprint}`);
    expect(logged).toContain(`Bereit auf https://${LOOPBACK}:${server.port}`);
    expect(await getPinned("/api/v1/meta")).toEqual({ status: 200, fingerprint: server.fingerprint });
  });

  it("keeps its certificate on the next start", async () => {
    const first = await start("ok", OWN_CERTIFICATE);
    await first.close();
    logged = [];

    // zettel-host refuses to write over an existing certificate, so a second attempt would fail the start.
    server = await start("ok", OWN_CERTIFICATE);

    expect(server.fingerprint).toBe(first.fingerprint);
    expect(logged.some((line) => line.startsWith("Zertifikat erzeugt"))).toBe(false);
  });

  it("does not answer plain HTTP", async () => {
    server = await start("ok", OWN_CERTIFICATE);

    await expect(fetch(`http://${LOOPBACK}:${server.port}/api/v1/meta`, { signal: AbortSignal.timeout(3000) })).rejects.toThrow();
  });

  it("counts failed attempts against the connection, whatever X-Forwarded-For claims", async () => {
    server = await start("ok", OWN_CERTIFICATE);
    const failPairing = (forwardedFor: string) =>
      new Promise<number>((resolve, reject) => {
        const body = JSON.stringify({ code: "ZZZZZZZZ" });
        httpsRequest(
          {
            host: LOOPBACK,
            port: server!.port,
            path: "/api/v1/pair",
            method: "POST",
            rejectUnauthorized: false,
            headers: { "content-type": "application/json", "x-forwarded-for": forwardedFor },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode!);
          },
        )
          .on("error", reject)
          .end(body);
      });

    for (let i = 0; i < MAX_FAILURES; i++) expect(await failPairing(`203.0.113.${i}`)).toBe(401);
    expect(await failPairing("198.51.100.1")).toBe(429);
  });

  it("refuses to start when the certificate is there without its key", async () => {
    const tls = join(dataDir, "state", "tls");
    mkdirSync(tls, { recursive: true });
    writeFileSync(join(tls, "cert.pem"), "kept");

    await expect(start("ok", OWN_CERTIFICATE)).rejects.toThrow(`Zertifikat unvollständig: ${join(tls, "key.pem")} fehlt.`);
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
    expect(await res.json()).toEqual({ error: { code: "METHOD_NOT_ALLOWED", message: "Erlaubt ist GET." } });
  });

  it("answers an unknown path with 404 as JSON", async () => {
    const res = await get("/api/v2/meta");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "NOT_FOUND", message: "Diesen Endpunkt gibt es nicht." } });
  });

  it("answers a request target it cannot parse with 400 and keeps running", async () => {
    // `//` is no valid path for new URL(); thrown in the handler it would end the process.
    const status = await new Promise<number>((resolve, reject) => {
      request({ host: LOOPBACK, port: server!.port, path: "//" }, (res) => {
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
