import { parseArgs } from "node:util";
import { DEFAULT_ADMIN_PORT } from "./admin";
import type { DesktopFiles } from "./data-dir";
import { isRole, type Role } from "./devices";
import type { Transport } from "./server";
import { PROJECT_DIR } from "./update-agent/protocol";

export const DEFAULT_PORT = 8420;
/** All interfaces: with its own certificate the server is meant to be reached from the network. */
export const DEFAULT_LISTEN = "0.0.0.0";

export const USAGE = [
  "Aufruf:",
  "  zettel-server serve --data <Verzeichnis> [--port <Port>] [--listen <Adresse> | --behind-proxy --public-url <https-Adresse>]",
  "                      [--public-url <https-Adresse>] [--admin-port <Port>] [--zettel-host <Pfad>]",
  "                      [--db <zettel.db der Desktop-App> --documents <Dokumente-Ordner der Desktop-App>]  (Begleitbetrieb, Vorschau)",
  "                      [--no-auto-backup] [--admin-from-anywhere]",
  "  zettel-server pair --data <Verzeichnis> [--role phone|desktop]",
  "  zettel-server admin-password --data <Verzeichnis>   (setzt ein neues Passwort der Verwaltung und zeigt es einmal an)",
  "  zettel-server devices --data <Verzeichnis> [--lock <Kennung> | --unlock <Kennung>]",
  "  zettel-server backups --data <Verzeichnis>",
  "  zettel-server backup --data <Verzeichnis>",
  "  zettel-server restore --data <Verzeichnis> --file <Backup aus dem Backup-Ordner | Pfad>   (Passwort: Umgebungsvariable ZETTEL_BACKUP_PASSWORD)",
  "  zettel-server update-prepare --data <Verzeichnis> --to <Version>   (Wartungsmodus, Backup und Kopie der Daten vor einem Update)",
  "  zettel-server update-rollback --data <Verzeichnis>   (bei gestopptem Server: stellt die Kopie vor dem Update wieder her)",
  "  zettel-server health --data <Verzeichnis>   (Exit 0 nur, wenn der laufende Server bereit ist)",
  "  zettel-server update --data <Verzeichnis> --to <Version> [--feed <server.json>] [--confirm-failed]   (bittet den Updater um ein Selbst-Update; --feed: der signierte Feed daneben als .sig)",
  "  zettel-server update-status --data <Verzeichnis>   (Updater und Stand des letzten Updates)",
  "  zettel-server update-agent [--project <Ordner der Compose-Datei, im Container /projekt>]   (der Updater des Compose-Profils selbst-update; update-agent handoff löst ihn ab)",
].join("\n");

export type ServeArgs = {
  command: "serve";
  dataDir: string;
  port: number;
  adminPort: number;
  transport: Transport;
  publicUrl: string | undefined;
  zettelHost: string | undefined;
  /** Companion mode: the files of a desktop app on this machine. */
  desktop: DesktopFiles | undefined;
  /** The automatic backup (plan 5.6); off with `--no-auto-backup`. */
  autoBackup: boolean;
  /** The web administration answers clients of any address, not only of the own network (plan 3.7). */
  adminFromAnywhere: boolean;
};
export type PairArgs = { command: "pair"; dataDir: string; role: Role };
export type AdminPasswordArgs = { command: "admin-password"; dataDir: string };
export type BackupsArgs = { command: "backups"; dataDir: string };
export type BackupArgs = { command: "backup"; dataDir: string };
export type RestoreArgs = { command: "restore"; dataDir: string; file: string };
export type UpdatePrepareArgs = { command: "update-prepare"; dataDir: string; to: string };
export type UpdateRollbackArgs = { command: "update-rollback"; dataDir: string };
export type HealthArgs = { command: "health"; dataDir: string };
export type UpdateArgs = { command: "update"; dataDir: string; to: string; feed: string | undefined; confirmFailed: boolean };
export type UpdateStatusArgs = { command: "update-status"; dataDir: string };
/** The updater (`update-agent/`): no data directory, it works on the Docker of its host and the project folder. */
export type UpdateAgentArgs = { command: "update-agent"; project: string; handoff: boolean };
export type DevicesArgs = { command: "devices"; dataDir: string; lock: { id: string; locked: boolean } | undefined };

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Ungültiger Port: ${value}`);
  return port;
}

/** One of the commands with its options; behind a proxy the address is fixed to 127.0.0.1. */
export function parseCommand(
  argv: string[],
):
  | ServeArgs
  | PairArgs
  | AdminPasswordArgs
  | DevicesArgs
  | BackupsArgs
  | BackupArgs
  | RestoreArgs
  | UpdatePrepareArgs
  | UpdateRollbackArgs
  | HealthArgs
  | UpdateArgs
  | UpdateStatusArgs
  | UpdateAgentArgs {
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
      db: { type: "string" },
      documents: { type: "string" },
      role: { type: "string" },
      lock: { type: "string" },
      unlock: { type: "string" },
      file: { type: "string" },
      to: { type: "string" },
      feed: { type: "string" },
      project: { type: "string" },
      "confirm-failed": { type: "boolean" },
      "no-auto-backup": { type: "boolean" },
      "admin-from-anywhere": { type: "boolean" },
    },
  });
  const [command, subcommand] = positionals;
  if (command === "update-agent") {
    if (positionals.length > 2 || (subcommand !== undefined && subcommand !== "handoff")) throw new Error(USAGE);
    return { command, project: values.project ?? PROJECT_DIR, handoff: subcommand === "handoff" };
  }
  if (positionals.length !== 1) throw new Error(USAGE);
  if (!values.data) throw new Error(USAGE);
  if (command === "pair") {
    const role = values.role ?? "phone";
    if (!isRole(role)) throw new Error(`Unbekannte Rolle: ${role} (phone oder desktop)`);
    return { command, dataDir: values.data, role };
  }
  if (command === "backups" || command === "backup" || command === "admin-password" || command === "update-rollback" || command === "health" || command === "update-status") {
    return { command, dataDir: values.data };
  }
  if (command === "update-prepare") {
    if (!values.to) throw new Error("update-prepare braucht --to: die Version, auf die aktualisiert wird, etwa 0.33.0.");
    return { command, dataDir: values.data, to: values.to };
  }
  if (command === "update") {
    if (!values.to) throw new Error("update braucht --to: die Version, auf die aktualisiert wird, etwa 0.33.0.");
    return { command, dataDir: values.data, to: values.to, feed: values.feed, confirmFailed: values["confirm-failed"] ?? false };
  }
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
    desktop: values.db === undefined ? undefined : { database: values.db, documents: values.documents! },
    autoBackup: !values["no-auto-backup"],
    adminFromAnywhere: values["admin-from-anywhere"] ?? false,
  };
}
