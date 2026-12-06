/**
 * `zettel-server serve --data <dir> …` runs the Zettel Server on a data directory (created if
 * missing): HTTPS with its own certificate, or plain HTTP on 127.0.0.1 behind a reverse proxy.
 * `zettel-server pair --data <dir>` prints a pairing code as QR code, `zettel-server devices --data <dir>`
 * the paired devices (and locks or unlocks one), `zettel-server admin --data <dir>` the address of the
 * admin page; all ask the running server. `zettel-host` defaults to the file
 * next to the server's executable, where the release puts it.
 */
import { dirname, join } from "node:path";
import { version } from "../package.json";
import { adminPageUrl, readAdminAccess } from "./admin";
import { parseCommand, type ServeArgs } from "./args";
import { dataDirAt } from "./data-dir";
import { stdoutLog } from "./log";
import { changeDeviceLock, formatDevices, formatPairing, listDevices, requestPairingCode } from "./admin-client";
import { startServer } from "./server";

function defaultZettelHost(): string {
  return join(dirname(process.execPath), process.platform === "win32" ? "zettel-host.exe" : "zettel-host");
}

async function serve(args: ServeArgs): Promise<void> {
  stdoutLog(`Zettel Server ${version}`);
  const server = await startServer({
    dataDir: args.dataDir,
    port: args.port,
    adminPort: args.adminPort,
    transport: args.transport,
    publicUrl: args.publicUrl,
    zettelHost: { command: args.zettelHost ?? defaultZettelHost() },
    desktop: args.desktop,
    log: stdoutLog,
  });
  const stop = () => {
    stdoutLog("Wird beendet.");
    server.close().then(() => process.exit(0));
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

async function main(): Promise<void> {
  const args = parseCommand(process.argv.slice(2));
  if (args.command === "serve") return serve(args);
  // Only asks the running server, which prepared the directory; creates nothing (no documents/ in companion mode).
  const { state } = dataDirAt(args.dataDir);
  if (args.command === "pair") console.log(formatPairing(await requestPairingCode(state, args.role)));
  else if (args.command === "devices") {
    if (args.lock) {
      const device = await changeDeviceLock(state, args.lock.id, args.lock.locked);
      console.log(`${device.locked ? "Gesperrt" : "Entsperrt"}: ${device.name} (${device.id})\n`);
    }
    console.log(formatDevices(await listDevices(state)));
  } else console.log(adminPageUrl(readAdminAccess(state)));
}

main().catch((e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  if (process.argv[2] === "serve") stdoutLog(`Start fehlgeschlagen: ${message}`);
  else console.error(message);
  process.exit(1);
});
