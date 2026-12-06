/**
 * `$lib/host` in the server bundle (swapped in by `core-host-swap.ts`): the core's `host.call` goes
 * to the `zettel-host` process the server started, with the same command names and arguments as the
 * desktop app's Tauri commands.
 *
 * Unlike in the desktop app, a path in those arguments can come from another machine (a connected
 * desktop app, plan 5.1), so each must lie inside the folders the server gave out: the documents and
 * the cache, for the server's own calls also the uploads. Everything else (`/etc/…`, the database,
 * the device tokens in `state/`) is refused before `zettel-host` sees it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { host as desktopHost } from "$lib/host";
import type { HostProcess } from "./zettel-host";

/** Arguments that name a file or folder of the server. `core-host.test.ts` checks the three lists against `host-commands.json`. */
export const HOST_PATH_ARGS: ReadonlySet<string> = new Set(["archived", "files", "path", "paths", "pdfPath", "previous", "snapshotPath", "sourceZip", "srcPath", "target", "targetZip", "xmlPath"]);
/** Arguments that name a file inside a folder `zettel-host` picks: a bare name. */
export const HOST_NAME_ARGS: ReadonlySet<string> = new Set(["filename"]);
/**
 * Arguments without a path or file name. `payload` of the sidecar commands does hold paths (the
 * output file, the logo); zettel-host does not offer those commands yet, and 5.4 checks them here.
 */
export const HOST_VALUE_ARGS: ReadonlySet<string> = new Set(["currency", "dbSchemaVersion", "form", "format", "id", "invoiceCount", "kind", "password", "payload", "sections", "text", "texts", "vendorSlug", "year"]);

/** The folders of the server that host paths may lie in. */
export type HostFolders = { documents: string; uploads: string; cache: string };
type Root = { given: string; real: string };

let connected: { process: HostProcess; own: Root[]; remote: Root[] } | null = null;
const remoteCall = new AsyncLocalStorage<true>();

/** Runs `call` as a call from another machine: its host paths may not reach the phones' uploads. */
export const asRemoteCall = <T>(call: () => T): T => remoteCall.run(true, call);

/**
 * The real path of an absolute, normalized `path`; for a file still to be written, through its
 * nearest existing ancestor. Throws for a link that points nowhere, which a write would follow.
 */
function realPath(path: string): string {
  try {
    lstatSync(path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
  return realpathSync.native(path);
}

function root(path: string): Root {
  const given = resolve(path);
  return { given, real: realPath(given) };
}

/**
 * Connects the core to the server's `zettel-host` and the folders its paths may lie in; `null`
 * disconnects it on shutdown.
 */
export function useHostProcess(next: HostProcess | null, folders?: HostFolders): void {
  if (!next || !folders) {
    connected = null;
    return;
  }
  const [documents, uploads, cache] = [folders.documents, folders.uploads, folders.cache].map(root);
  connected = { process: next, own: [documents, uploads, cache], remote: [documents, cache] };
}

const below = (parent: string, path: string) => {
  const rel = relative(parent, path);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
};

/** `\\server\share`, `\\?\…` and `\\.\…` on Windows, `//…` elsewhere: never a folder of the data set. */
const NETWORK_OR_DEVICE = /^[\\/]{2}/;
/** A `.` or `..` segment: the text could name one folder and the file system, after a link, another. */
const DOT_SEGMENT = /(^|[\\/])\.{1,2}([\\/]|$)/;

function isInside(path: string, roots: Root[]): boolean {
  if (!isAbsolute(path) || NETWORK_OR_DEVICE.test(path) || DOT_SEGMENT.test(path)) return false;
  // The text first: a path that names no folder of the data set never reaches the file system.
  const resolved = resolve(path);
  if (!roots.some((r) => below(r.given, resolved) || below(r.real, resolved))) return false;
  try {
    const real = realPath(resolved);
    return roots.some((r) => below(r.real, real));
  } catch {
    return false;
  }
}

const isBareName = (name: string) => name !== "." && name !== ".." && /^[^\\/:]+$/.test(name);

/** The message for an argument a caller may not pass; null when it is fine. */
export function refusedArgument(name: string, value: unknown, roots: Root[]): string | null {
  if (HOST_VALUE_ARGS.has(name) || value === null || value === undefined) return null;
  if (HOST_PATH_ARGS.has(name)) {
    const paths = Array.isArray(value) ? value : [value];
    const outside = paths.find((path) => typeof path !== "string" || !isInside(path, roots));
    return outside === undefined ? null : `Der Pfad ${String(outside)} liegt nicht im Datenbestand des Servers.`;
  }
  if (HOST_NAME_ARGS.has(name)) return typeof value === "string" && isBareName(value) ? null : `${String(value)} ist kein Dateiname.`;
  return `Unbekanntes Argument eines Host-Befehls: ${name}`;
}

/** The roots of a test, as `useHostProcess` builds them. */
export const rootsOf = (...paths: string[]): Root[] => paths.map(root);

export const host: typeof desktopHost = {
  call(command, ...args) {
    if (!connected) return Promise.reject(new Error("zettel-host läuft nicht."));
    const payload = (args[0] ?? {}) as Record<string, unknown>;
    const roots = remoteCall.getStore() ? connected.remote : connected.own;
    for (const [name, value] of Object.entries(payload)) {
      const refused = refusedArgument(name, value, roots);
      if (refused) return Promise.reject(new Error(refused));
    }
    return connected.process.call(command, payload) as never;
  },
};

/** The host is the server's own machine, so its paths join as Node joins them. */
export const joinHostPath = (...paths: string[]): Promise<string> => Promise.resolve(join(...paths));
