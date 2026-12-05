import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { host } from "$lib/host";
import { openNodeDatabase, type NodeDatabase } from "$lib/db/driver-node";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { useHostProcess } from "./core-host";
import { prepareDataDir } from "./data-dir";
import { handleRequest } from "./http";
import type { Log } from "./log";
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
  zettelHost: HostLauncher;
  log: Log;
};

export type RunningServer = {
  port: number;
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
 * mode stays what the file has; a new file comes out as `wal`), checks the schema, starts
 * `zettel-host serve` for the host commands and listens, with TLS or behind a proxy.
 */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { log } = options;
  const dir = prepareDataDir(options.dataDir);
  const listener = await createListener(options, dir.tls, (req, res) => handleRequest(req, res, log));
  const { server } = listener;

  const { applied, latest } = await migrateDatabase(options.zettelHost, dir.database);
  log(applied.length > 0 ? `Datenbank auf Schema ${latest} gebracht (${applied.length} Migrationen).` : `Datenbank aktuell (Schema ${latest}).`);
  const db = openCurrentDatabase(dir.database);
  log(`Datenbank: ${dir.database} (Journal ${journalMode(db)})`);

  const hostProcess = HostProcess.start(options.zettelHost, dir.root);
  useHostProcess(hostProcess);
  try {
    log(`Dokumente: ${await host.call("get_documents_root")}`);
    const port = await listen(server, options.port, listener.address);
    log(`Bereit auf ${listener.url(port)}`);
    return {
      port,
      fingerprint: listener.fingerprint,
      async close() {
        await new Promise<void>((resolve) => server.close(() => resolve()));
        useHostProcess(null);
        await hostProcess.stop();
        db.close();
      },
    };
  } catch (e) {
    useHostProcess(null);
    await hostProcess.stop();
    db.close();
    throw e;
  }
}
