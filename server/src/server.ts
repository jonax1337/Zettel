import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { join } from "node:path";
import { host } from "$lib/host";
import { setDbDriver } from "$lib/db/client";
import { createCallQueue, nodeDriver, openNodeDatabase, type NodeDatabase } from "$lib/db/driver-node";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { version } from "../package.json";
import { guessNetworkAddress } from "./addresses";
import { startAdmin } from "./admin";
import { FailureLimiter } from "./attempts";
import { useHostProcess } from "./core-host";
import { prepareDataDir } from "./data-dir";
import { DeviceStore } from "./devices";
import { createApi, type ApiContext } from "./http";
import type { Log } from "./log";
import { PairingCodes } from "./pairing";
import { loadCertificate } from "./tls";
import { HostProcess, migrateDatabase, type HostLauncher } from "./zettel-host";

/** Where the server listens behind a reverse proxy: plain HTTP never reaches the network (plan, "TLS immer"). */
export const LOOPBACK = "127.0.0.1";

/**
 * How the server is reached: HTTPS with its own certificate on `listen`, or plain HTTP on the
 * loopback address for a reverse proxy that holds a real certificate.
 */
export type Transport = { kind: "tls"; listen: string } | { kind: "proxy" };

export type ServerOptions = {
  dataDir: string;
  port: number;
  transport: Transport;
  /** Port of the admin listener on 127.0.0.1. */
  adminPort: number;
  /** The https address devices use: required behind a proxy, otherwise taken from the listen address. */
  publicUrl?: string;
  zettelHost: HostLauncher;
  log: Log;
  /** The clock for code validity, failure windows and "zuletzt gesehen"; the tests move it. */
  now?: () => number;
};

export type RunningServer = {
  port: number;
  adminPort: number;
  /** The address that goes into pairing links. */
  address: string;
  /** Of the own certificate; null behind a proxy. */
  fingerprint: string | null;
  close(): Promise<void>;
};

function schemaVersion(db: NodeDatabase): number {
  const [row] = db.prepare("PRAGMA user_version").all() as { user_version: number }[];
  return row.user_version;
}

function journalMode(db: NodeDatabase): string {
  const [row] = db.prepare("PRAGMA journal_mode").all() as { journal_mode: string }[];
  return row.journal_mode;
}

/** Opens the migrated database and refuses one whose schema is not the one this server's core expects. */
function openCurrentDatabase(path: string): NodeDatabase {
  const db = openNodeDatabase(path);
  const version = schemaVersion(db);
  if (version !== CURRENT_DB_SCHEMA_VERSION) {
    db.close();
    throw new Error(
      `Die Datenbank hat Schema ${version}, dieser Server erwartet ${CURRENT_DB_SCHEMA_VERSION}. ` +
        "Server und zettel-host müssen aus demselben Release stammen.",
    );
  }
  return db;
}

function listen(server: Server, port: number, address: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, address, () => {
      server.off("error", reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

const urlHost = (address: string) => (address.includes(":") ? `[${address}]` : address);

/** `publicUrl` checked, or null when the address is to be taken from the listen address. */
function checkedPublicUrl(options: ServerOptions): string | null {
  if (options.publicUrl === undefined) {
    if (options.transport.kind === "proxy") {
      throw new Error("Hinter einem Proxy braucht der Server --public-url, die https-Adresse, unter der Geräte den Proxy erreichen.");
    }
    return null;
  }
  let url: URL;
  try {
    url = new URL(options.publicUrl);
  } catch {
    throw new Error(`Ungültige --public-url: ${options.publicUrl}`);
  }
  if (url.protocol !== "https:") throw new Error(`--public-url muss mit https:// beginnen: ${options.publicUrl}`);
  // The apps put /api/v1/… right behind it; a path would silently be dropped.
  if (url.pathname !== "/" || url.search || url.hash) throw new Error(`--public-url ohne Pfad angeben: ${options.publicUrl}`);
  return url.origin;
}

/** `https://<listen>:<port>`; on all interfaces a guess among this machine's addresses, with the candidates. */
function listenAddressUrl(listen: string, port: number): { url: string; candidates: string[] | null } {
  if (listen !== "0.0.0.0" && listen !== "::") return { url: `https://${urlHost(listen)}:${port}`, candidates: null };
  const candidates = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a!.address);
  return { url: `https://${guessNetworkAddress(candidates) ?? LOOPBACK}:${port}`, candidates };
}

/**
 * The address failed attempts count against. Behind a proxy every connection comes from 127.0.0.1,
 * so there it is the last X-Forwarded-For entry, the one the proxy added; with TLS that header is
 * the client's own word and ignored.
 */
function clientAddressFor(transport: Transport): (req: IncomingMessage) => string {
  return (req) => {
    if (transport.kind === "proxy") {
      const forwarded = req.headers["x-forwarded-for"];
      const last = (Array.isArray(forwarded) ? forwarded.join(",") : forwarded)?.split(",").at(-1)?.trim();
      if (last) return last;
    }
    return req.socket.remoteAddress ?? "unbekannt";
  };
}

type Listener = { server: Server; address: string; url: (port: number) => string; fingerprint: string | null };

/** The HTTPS server with the own certificate (created on the first start), or HTTP for a proxy. */
async function createListener(options: ServerOptions, tlsDir: string, handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<Listener> {
  const { transport, log } = options;
  if (transport.kind === "proxy") {
    return { server: createHttpServer(handler), address: LOOPBACK, url: (port) => `http://${LOOPBACK}:${port} (hinter einem Reverse Proxy)`, fingerprint: null };
  }
  const { certificate, created } = await loadCertificate(options.zettelHost, tlsDir);
  if (created) log(`Zertifikat erzeugt: ${tlsDir}`);
  log(`Zertifikat (SHA-256): ${certificate.fingerprint}`);
  return {
    server: createHttpsServer({ cert: certificate.cert, key: certificate.key }, handler),
    address: transport.listen,
    url: (port) => `https://${urlHost(transport.listen)}:${port}`,
    fingerprint: certificate.fingerprint,
  };
}

/**
 * Starts the server on its data directory: migrates the database through `zettel-host` (the journal
 * mode stays what the file has; a new file comes out as `wal`), checks the schema, connects the core
 * to it, starts `zettel-host serve` for the host commands and listens, with TLS or behind a proxy.
 */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { log } = options;
  const now = options.now ?? Date.now;
  const dir = prepareDataDir(options.dataDir);
  const publicUrl = checkedPublicUrl(options);

  const { applied, latest } = await migrateDatabase(options.zettelHost, dir.database);
  log(applied.length > 0 ? `Datenbank auf Schema ${latest} gebracht (${applied.length} Migrationen).` : `Datenbank aktuell (Schema ${latest}).`);
  const db = openCurrentDatabase(dir.database);
  log(`Datenbank: ${dir.database} (Journal ${journalMode(db)})`);
  setDbDriver(nodeDriver(db));
  const closeDatabase = () => {
    setDbDriver(null);
    db.close();
  };

  let hostProcess: HostProcess | null = null;
  try {
    const pairing = { address: "", fingerprint: null as string | null };
    const ctx: ApiContext = {
      core: createCallQueue(db),
      uploads: { dir: dir.uploads, inFlight: new Set() },
      devices: DeviceStore.open(join(dir.state, "devices.json")),
      codes: new PairingCodes(),
      limiter: new FailureLimiter(),
      now,
      log,
      server: { name: hostname(), version },
      pairing,
      clientAddress: clientAddressFor(options.transport),
    };
    const listener = await createListener(options, dir.tls, createApi(ctx));
    const { server } = listener;
    pairing.fingerprint = listener.fingerprint;

    hostProcess = HostProcess.start(options.zettelHost, dir.root);
    useHostProcess(hostProcess);
    log(`Dokumente: ${await host.call("get_documents_root")}`);
    const port = await listen(server, options.port, listener.address);
    const listening = publicUrl === null ? listenAddressUrl(listener.address, port) : { url: publicUrl, candidates: null };
    pairing.address = listening.url;
    const admin = await startAdmin(ctx, options.adminPort, dir.state).catch(async (e: unknown) => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw e;
    });
    log(`Bereit auf ${listener.url(port)}`);
    log(
      listening.candidates
        ? `Adresse für Geräte: ${pairing.address} (geraten aus ${listening.candidates.join(", ") || "keiner Netzwerkadresse"}; festlegen mit --public-url)`
        : `Adresse für Geräte: ${pairing.address}`,
    );
    log(`Verwaltung auf http://127.0.0.1:${admin.port} (Adresse mit Schlüssel: zettel-server admin --data <Verzeichnis>)`);
    const running = hostProcess;
    return {
      port,
      adminPort: admin.port,
      address: pairing.address,
      fingerprint: listener.fingerprint,
      async close() {
        await admin.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        useHostProcess(null);
        await running.stop();
        closeDatabase();
      },
    };
  } catch (e) {
    useHostProcess(null);
    await hostProcess?.stop();
    closeDatabase();
    throw e;
  }
}
