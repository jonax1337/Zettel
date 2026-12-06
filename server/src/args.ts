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
  "                      [--db <zettel.db der Desktop-App> --documents <Dokumente-Ordner der Desktop-App>]  (Begleitbetrieb, Vorschau)",
  "  zettel-server pair --data <Verzeichnis> [--role phone|desktop]",
  "  zettel-server devices --data <Verzeichnis> [--lock <Kennung> | --unlock <Kennung>]",
  "  zettel-server admin --data <Verzeichnis>",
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
};
export type PairArgs = { command: "pair"; dataDir: string; role: Role };
export type AdminArgs = { command: "admin"; dataDir: string };
export type DevicesArgs = { command: "devices"; dataDir: string; lock: { id: string; locked: boolean } | undefined };

function parsePort(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Ungültiger Port: ${value}`);
  return port;
}

/** One of the commands with its options; behind a proxy the address is fixed to 127.0.0.1. */
export function parseCommand(argv: string[]): ServeArgs | PairArgs | AdminArgs | DevicesArgs {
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
    },
  });
  const [command] = positionals;
  if (positionals.length !== 1 || !values.data) throw new Error(USAGE);
  if (command === "pair") {
    const role = values.role ?? "phone";
    if (!isRole(role)) throw new Error(`Unbekannte Rolle: ${role} (phone oder desktop)`);
    return { command, dataDir: values.data, role };
  }
  if (command === "admin") return { command, dataDir: values.data };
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
  };
}
