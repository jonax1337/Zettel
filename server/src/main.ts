/**
 * `zettel-server serve --data <dir> [--port <n>] [--listen <address> | --behind-proxy] [--zettel-host <path>]`
 *
 * Runs the Zettel Server on a data directory (created if missing): HTTPS with its own certificate on
 * all interfaces, or plain HTTP on 127.0.0.1 behind a reverse proxy. `zettel-host` defaults to the
 * file next to the server's executable, where the release puts it.
 */
import { dirname, join } from "node:path";
import { version } from "../package.json";
import { parseServeArgs } from "./args";
import { stdoutLog } from "./log";
import { startServer } from "./server";

function defaultZettelHost(): string {
  return join(dirname(process.execPath), process.platform === "win32" ? "zettel-host.exe" : "zettel-host");
}

async function main(): Promise<void> {
  const args = parseServeArgs(process.argv.slice(2));
  stdoutLog(`Zettel Server ${version}`);
  const server = await startServer({
    dataDir: args.dataDir,
    port: args.port,
    transport: args.transport,
    zettelHost: { command: args.zettelHost ?? defaultZettelHost() },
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
