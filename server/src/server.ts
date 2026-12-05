import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { host } from "$lib/host";
import { openNodeDatabase, type NodeDatabase } from "$lib/db/driver-node";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { useHostProcess } from "./core-host";
import { prepareDataDir } from "./data-dir";
import { handleRequest } from "./http";
import type { Log } from "./log";
import { HostProcess, migrateDatabase, type HostLauncher } from "./zettel-host";

/**
 * The only address the server listens on until it speaks TLS (3.2): the plan rules out plain HTTP
 * over the network.
 */
export const LISTEN_ADDRESS = "127.0.0.1";

export type ServerOptions = {
  dataDir: string;
  port: number;
  zettelHost: HostLauncher;
  log: Log;
};

export type RunningServer = {
  port: number;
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

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, LISTEN_ADDRESS, () => {
      server.off("error", reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

/**
 * Starts the server on its data directory: migrates the database through `zettel-host` (the journal
 * mode stays what the file has; a new file comes out as `wal`), checks the schema, starts
 * `zettel-host serve` for the host commands and listens for HTTP.
 */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { log } = options;
  const dir = prepareDataDir(options.dataDir);

  const { applied, latest } = await migrateDatabase(options.zettelHost, dir.database);
  log(applied.length > 0 ? `Datenbank auf Schema ${latest} gebracht (${applied.length} Migrationen).` : `Datenbank aktuell (Schema ${latest}).`);
  const db = openCurrentDatabase(dir.database);
  log(`Datenbank: ${dir.database} (Journal ${journalMode(db)})`);

  const hostProcess = HostProcess.start(options.zettelHost, dir.root);
  useHostProcess(hostProcess);
  const server = createServer((req, res) => handleRequest(req, res, log));
  try {
    log(`Dokumente: ${await host.call("get_documents_root")}`);
    const port = await listen(server, options.port);
    log(`Bereit auf http://${LISTEN_ADDRESS}:${port}`);
    return {
      port,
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
