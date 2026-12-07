/**
 * `zettel-server serve --data <dir> …` runs the Zettel Server on a data directory (created if
 * missing): HTTPS with its own certificate, or plain HTTP on 127.0.0.1 behind a reverse proxy.
 * `zettel-server pair --data <dir>` prints a pairing code as QR code, `zettel-server devices --data <dir>`
 * the paired devices (and locks or unlocks one), `zettel-server admin --data <dir>` the address of the
 * admin page, `zettel-server backups|backup|restore --data <dir>` the backups of the data set and
 * `zettel-server stop --data <dir>` (or `--setup-file <server-setup.json>`) ends it; all ask the
 * running server. `zettel-server start --setup-file <server-setup.json>` starts the task that the Windows
 * assistant set up. `zettel-host` defaults to the file next to the server's executable, where the release
 * puts it.
 */
import { dirname, join } from "node:path";
import { adminPageUrl, readAdminAccess } from "./admin";
import { logFileOf, parseCommand, type StartArgs, type StopArgs } from "./args";
import { dataDirAt } from "./data-dir";
import { fileLog, logFatalErrors, stdoutLog } from "./log";
import { backupFile, changeDeviceLock, createBackup, formatBackups, formatDevices, formatPairing, listBackups, listDevices, requestPairingCode, restoreBackup, stopServer } from "./admin-client";
import { formatRestore, restoreExitCode } from "./backups";
import { serve } from "./serve";
import { readServerSetupFile } from "./setup-file";
import { startTask } from "./task";

/**
 * The log file of `serve`, made before the arguments are parsed: a bad argument, an error on the way up and an error
 * that nothing catches are written to it too, because the server of the Windows installer has no console to show them.
 */
const logFile = logFileOf(process.argv.slice(2));
const fileOfServe = logFile === undefined ? undefined : fileLog(logFile);
if (fileOfServe) logFatalErrors(fileOfServe);

function defaultZettelHost(): string {
  return join(dirname(process.execPath), process.platform === "win32" ? "zettel-host.exe" : "zettel-host");
}

/** Asks the running server to end; without the `server-setup.json` there is nothing to end, which it says. */
async function stop({ target }: StopArgs): Promise<void> {
  let dataDir: string;
  if ("dataDir" in target) dataDir = target.dataDir;
  else {
    const setup = readServerSetupFile(target.setupFile);
    if (setup === null) {
      console.log(`Nichts zu beenden: ${target.setupFile} gibt es nicht, auf diesem Rechner wurde kein Server damit eingerichtet.`);
      return;
    }
    dataDir = setup.dataDir;
  }
  await stopServer(dataDirAt(dataDir).state);
  console.log("Der Server ist beendet.");
}

/** Starts the task of the Windows assistant, for the installer that has replaced the server; no setup file is no server to start. */
async function start({ setupFile }: StartArgs): Promise<void> {
  const setup = readServerSetupFile(setupFile);
  if (setup === null) {
    console.log(`Nichts zu starten: ${setupFile} gibt es nicht, auf diesem Rechner wurde kein Server damit eingerichtet.`);
    return;
  }
  if (setup.task === undefined) throw new Error(`${setupFile} nennt keine Aufgabe (task), die sich starten ließe.`);
  await startTask(setup.task);
  console.log(`Die Aufgabe ${setup.task} ist gestartet.`);
}

async function main(): Promise<void> {
  const args = parseCommand(process.argv.slice(2));
  if (args.command === "serve") {
    return serve(args, { command: args.zettelHost ?? defaultZettelHost() }, fileOfServe ?? stdoutLog);
  }
  if (args.command === "stop") return stop(args);
  if (args.command === "start") return start(args);
  // Only asks the running server, which prepared the directory; creates nothing (no documents/ in companion mode).
  const { state } = dataDirAt(args.dataDir);
  if (args.command === "pair") console.log(formatPairing(await requestPairingCode(state, args.role)));
  else if (args.command === "devices") {
    if (args.lock) {
      const device = await changeDeviceLock(state, args.lock.id, args.lock.locked);
      console.log(`${device.locked ? "Gesperrt" : "Entsperrt"}: ${device.name} (${device.id})\n`);
    }
    console.log(formatDevices(await listDevices(state)));
  } else if (args.command === "backups") console.log(formatBackups(await listBackups(state)));
  else if (args.command === "backup") console.log(`Backup gespeichert: ${(await createBackup(state)).name}`);
  else if (args.command === "restore") {
    const report = await restoreBackup(state, backupFile(args.file), process.env.ZETTEL_BACKUP_PASSWORD ?? null);
    console.log(formatRestore(report));
    process.exitCode = restoreExitCode(report);
  }
  else console.log(adminPageUrl(readAdminAccess(state)));
}

main().catch((e: unknown) => {
  const message = e instanceof Error ? e.message : String(e);
  if (fileOfServe) fileOfServe(`Start fehlgeschlagen: ${message}`);
  else console.error(message);
  process.exit(1);
});
