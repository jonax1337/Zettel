import { parseArgs } from "node:util";
import { DEFAULT_ADMIN_PORT } from "./admin";
import type { DesktopFiles } from "./data-dir";
import { isRole, type Role } from "./devices";
import type { Transport } from "./server";

export const DEFAULT_PORT = 8420;
/** All interfaces: with its own certificate the server is meant to be reached from the network. */
export const DEFAULT_LISTEN = "0.0.0.0";

export const USAGE = [
  "Aufruf:",
  "  zettel-server serve --data <Verzeichnis> [--port <Port>] [--listen <Adresse> | --behind-proxy --public-url <https-Adresse>]",
  "                      [--public-url <https-Adresse>] [--admin-port <Port>] [--zettel-host <Pfad>]",
  "                      [--resources <Ordner mit sidecar, kosit-validator und jre>] [--log-file <Datei>]",
  "                      [--db <zettel.db der Desktop-App> --documents <Dokumente-Ordner der Desktop-App>]  (Begleitbetrieb, Vorschau)",
  "                      [--no-auto-backup]",
  "  zettel-server pair --data <Verzeichnis> [--role phone|desktop]",
  "  zettel-server devices --data <Verzeichnis> [--lock <Kennung> | --unlock <Kennung>]",
  "  zettel-server admin --data <Verzeichnis>",
  "  zettel-server backups --data <Verzeichnis>",
  "  zettel-server backup --data <Verzeichnis>",
  "  zettel-server restore --data <Verzeichnis> --file <Backup aus dem Backup-Ordner | Pfad>   (Passwort: Umgebungsvariable ZETTEL_BACKUP_PASSWORD)",
  "  zettel-server stop --data <Verzeichnis> | --setup-file <server-setup.json>",
  "  zettel-server start --setup-file <server-setup.json>   (startet die Aufgabe der Aufgabenplanung, Windows)",
].join("\n");

export type ServeArgs = {
  command: "serve";
  dataDir: string;
  port: number;
  adminPort: number;
  transport: Transport;
  publicUrl: string | undefined;
  zettelHost: string | undefined;
  /** The folder with `sidecar/`, `kosit-validator/` and `jre/` that `zettel-host` uses; left out, the one `zettel-host` lies in. */
  resources: string | undefined;
  /** Where the log goes instead of stdout. */
  logFile: string | undefined;
  /** Companion mode: the files of a desktop app on this machine. */
  desktop: DesktopFiles | undefined;
  /** The automatic backup (plan 5.6); off with `--no-auto-backup`. */
  autoBackup: boolean;
};
export type PairArgs = { command: "pair"; dataDir: string; role: Role };
export type AdminArgs = { command: "admin"; dataDir: string };
export type BackupsArgs = { command: "backups"; dataDir: string };
export type BackupArgs = { command: "backup"; dataDir: string };
export type RestoreArgs = { command: "restore"; dataDir: string; file: string };
/** The running server to end: by its data directory, or by the `server-setup.json` the Windows assistant wrote. */
export type StopArgs = { command: "stop"; target: { dataDir: string } | { setupFile: string } };
/** The task of the Task Scheduler that the Windows assistant set up, to start (the installer does after an update). */
export type StartArgs = { command: "start"; setupFile: string };
export type DevicesArgs = { command: "devices"; dataDir: string; lock: { id: string; locked: boolean } | undefined };

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Ungültiger Port: ${value}`);
  return port;
}

/**
 * The `--log-file` of a `serve` command line, found without checking the rest of it: an error in the other
 * arguments has to reach the log file too, and `parseCommand` has thrown by then. Not `serve`, or no value: none.
 */
export function logFileOf(argv: string[]): string | undefined {
  const { positionals, values } = parseArgs({ args: argv, allowPositionals: true, strict: false, options: { "log-file": { type: "string" } } });
  const logFile = values["log-file"];
  return positionals[0] === "serve" && typeof logFile === "string" ? logFile : undefined;
}

function stopArgs(dataDir: string | undefined, setupFile: string | undefined): StopArgs {
  if (dataDir !== undefined && setupFile !== undefined) throw new Error("--data und --setup-file schließen sich aus.");
  if (dataDir !== undefined) return { command: "stop", target: { dataDir } };
  if (setupFile !== undefined) return { command: "stop", target: { setupFile } };
  throw new Error("stop braucht --data <Verzeichnis> oder --setup-file <server-setup.json>.");
}

/** One of the commands with its options; behind a proxy the address is fixed to 127.0.0.1. */
export function parseCommand(argv: string[]): ServeArgs | PairArgs | AdminArgs | DevicesArgs | BackupsArgs | BackupArgs | RestoreArgs | StopArgs | StartArgs {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      data: { type: "string" },
      port: { type: "string" },
      listen: { type: "string" },
      "behind-proxy": { type: "boolean" },
      "public-url": { type: "string" },
      "admin-port": { type: "string" },
      "zettel-host": { type: "string" },
      resources: { type: "string" },
      "log-file": { type: "string" },
      db: { type: "string" },
      documents: { type: "string" },
      role: { type: "string" },
      lock: { type: "string" },
      unlock: { type: "string" },
      file: { type: "string" },
      "setup-file": { type: "string" },
      "no-auto-backup": { type: "boolean" },
    },
  });
  const [command] = positionals;
  if (positionals.length !== 1) throw new Error(USAGE);
  if (command === "stop") return stopArgs(values.data, values["setup-file"]);
  if (command === "start") {
    if (values["setup-file"] === undefined) throw new Error("start braucht --setup-file <server-setup.json>.");
    return { command, setupFile: values["setup-file"] };
  }
  if (!values.data) throw new Error(USAGE);
  if (command === "pair") {
    const role = values.role ?? "phone";
    if (!isRole(role)) throw new Error(`Unbekannte Rolle: ${role} (phone oder desktop)`);
    return { command, dataDir: values.data, role };
  }
  if (command === "admin" || command === "backups" || command === "backup") return { command, dataDir: values.data };
  if (command === "restore") {
    if (!values.file) throw new Error("restore braucht --file: den Namen eines Backups aus dem Backup-Ordner (zettel-server backups) oder einen Pfad.");
    return { command, dataDir: values.data, file: values.file };
  }
  if (command === "devices") {
    if (values.lock !== undefined && values.unlock !== undefined) throw new Error("--lock und --unlock schließen sich aus.");
    const id = values.lock ?? values.unlock;
    return { command, dataDir: values.data, lock: id === undefined ? undefined : { id, locked: values.lock !== undefined } };
  }
  if (command !== "serve") throw new Error(USAGE);
  if (values["behind-proxy"] && values.listen !== undefined) {
    throw new Error("--listen und --behind-proxy schließen sich aus: hinter einem Proxy hört der Server nur auf 127.0.0.1.");
  }
  if ((values.db === undefined) !== (values.documents === undefined)) {
    throw new Error("--db und --documents gehören zusammen: Datenbank und Dokumente-Ordner derselben Desktop-App.");
  }
  return {
    command,
    dataDir: values.data,
    port: parsePort(values.port, DEFAULT_PORT),
    adminPort: parsePort(values["admin-port"], DEFAULT_ADMIN_PORT),
    transport: values["behind-proxy"] ? { kind: "proxy" } : { kind: "tls", listen: values.listen ?? DEFAULT_LISTEN },
    publicUrl: values["public-url"],
    zettelHost: values["zettel-host"],
    resources: values.resources,
    logFile: values["log-file"],
    desktop: values.db === undefined ? undefined : { database: values.db, documents: values.documents! },
    autoBackup: !values["no-auto-backup"],
  };
}
