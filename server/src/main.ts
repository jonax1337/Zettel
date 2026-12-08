/**
 * `zettel-server serve --data <dir> …` runs the Zettel Server on a data directory (created if
 * missing): HTTPS with its own certificate, or plain HTTP on 127.0.0.1 behind a reverse proxy.
 * `zettel-server pair --data <dir>` prints a pairing code as QR code, `zettel-server devices --data <dir>`
 * the paired devices (and locks or unlocks one), `zettel-server backups|backup|restore --data <dir>` the
 * backups of the data set and `zettel-server admin-password --data <dir>` a new password of the web
 * administration; these ask the running server. `zettel-host` defaults to the file next to the
 * server's executable, where the release puts it.
 */
import { dirname, join } from "node:path";
import { parseCommand } from "./args";
import { dataDirAt } from "./data-dir";
import { stdoutLog } from "./log";
import { backupFile, changeDeviceLock, createBackup, formatBackups, formatDevices, formatPairing, formatResetPassword, listBackups, listDevices, requestPairingCode, resetAdminPassword, restoreBackup } from "./admin-client";
import { formatRestore, restoreExitCode } from "./backups";
import { serve } from "./serve";
import { EMPTY_WEB_ASSETS } from "./web-assets";

function defaultZettelHost(): string {
  return join(dirname(process.execPath), process.platform === "win32" ? "zettel-host.exe" : "zettel-host");
}

async function main(): Promise<void> {
  const args = parseCommand(process.argv.slice(2));
  if (args.command === "serve") return serve(args, { command: args.zettelHost ?? defaultZettelHost() }, EMPTY_WEB_ASSETS);
  // Only asks the running server, which prepared the directory; creates nothing (no documents/ in companion mode).
  const { state } = dataDirAt(args.dataDir);
  if (args.command === "pair") console.log(formatPairing(await requestPairingCode(state, args.role)));
  else if (args.command === "admin-password") console.log(formatResetPassword(await resetAdminPassword(state)));
  else if (args.command === "devices") {
    if (args.lock) {
      const device = await changeDeviceLock(state, args.lock.id, args.lock.locked);
      console.log(`${device.locked ? "Gesperrt" : "Entsperrt"}: ${device.name} (${device.id})\n`);
    }
    console.log(formatDevices(await listDevices(state)));
  } else if (args.command === "backups") console.log(formatBackups(await listBackups(state)));
  else if (args.command === "backup") console.log(`Backup gespeichert: ${(await createBackup(state)).name}`);
  else {
    const report = await restoreBackup(state, backupFile(args.file), process.env.ZETTEL_BACKUP_PASSWORD ?? null);
    console.log(formatRestore(report));
    process.exitCode = restoreExitCode(report);
  }
}

main().catch((e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  if (process.argv[2] === "serve") stdoutLog(`Start fehlgeschlagen: ${message}`);
  else console.error(message);
  process.exit(1);
});
