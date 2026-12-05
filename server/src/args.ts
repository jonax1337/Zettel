import { parseArgs } from "node:util";
import type { Transport } from "./server";

export const DEFAULT_PORT = 8420;
/** All interfaces: with its own certificate the server is meant to be reached from the network. */
export const DEFAULT_LISTEN = "0.0.0.0";

export const USAGE =
  "Aufruf: zettel-server serve --data <Verzeichnis> [--port <Port>] [--listen <Adresse> | --behind-proxy] [--zettel-host <Pfad>]";

export type ServeArgs = { dataDir: string; port: number; transport: Transport; zettelHost: string | undefined };

function parsePort(value: string | undefined): number {
  if (value === undefined) return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Ungültiger Port: ${value}`);
  return port;
}

/** `serve` and its options; behind a proxy the address is fixed to the loopback address. */
export function parseServeArgs(argv: string[]): ServeArgs {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      data: { type: "string" },
      port: { type: "string" },
      listen: { type: "string" },
      "behind-proxy": { type: "boolean" },
      "zettel-host": { type: "string" },
    },
  });
  if (positionals[0] !== "serve" || positionals.length !== 1 || !values.data) throw new Error(USAGE);
  if (values["behind-proxy"] && values.listen !== undefined) {
    throw new Error("--listen und --behind-proxy schließen sich aus: hinter einem Proxy hört der Server nur auf 127.0.0.1.");
  }
  return {
    dataDir: values.data,
    port: parsePort(values.port),
    transport: values["behind-proxy"] ? { kind: "proxy" } : { kind: "tls", listen: values.listen ?? DEFAULT_LISTEN },
    zettelHost: values["zettel-host"],
  };
}
