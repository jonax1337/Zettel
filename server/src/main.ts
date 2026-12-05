/**
 * `zettel-server serve --data <dir> [--port <n>] [--zettel-host <path>]`
 *
 * Runs the Zettel Server on a data directory (created if missing). `zettel-host` defaults to the file
 * next to the server's executable, where the release puts it.
 */
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { version } from "../package.json";
import { stdoutLog } from "./log";
import { startServer } from "./server";

const DEFAULT_PORT = 8420;
const USAGE = "Aufruf: zettel-server serve --data <Verzeichnis> [--port <Port>] [--zettel-host <Pfad>]";

function defaultZettelHost(): string {
  return join(dirname(process.execPath), process.platform === "win32" ? "zettel-host.exe" : "zettel-host");
}

function parsePort(value: string | undefined): number {
  if (value === undefined) return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Ungültiger Port: ${value}`);
  return port;
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      data: { type: "string" },
      port: { type: "string" },
      "zettel-host": { type: "string" },
    },
  });
  if (positionals[0] !== "serve" || positionals.length !== 1 || !values.data) throw new Error(USAGE);

  stdoutLog(`Zettel Server ${version}`);
  const server = await startServer({
    dataDir: values.data,
    port: parsePort(values.port),
    zettelHost: { command: values["zettel-host"] ?? defaultZettelHost() },
    log: stdoutLog,
  });
  const stop = () => {
    stdoutLog("Wird beendet.");
    server.close().then(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

main().catch((e: unknown) => {
  stdoutLog(`Start fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
