/**
 * `$lib/host` in the server bundle (swapped in by `core-host-swap.ts`): the core's `host.call` goes
 * to the `zettel-host` process the server started, with the same command names and arguments as the
 * desktop app's Tauri commands.
 *
 * Unlike in the desktop app, a path in those arguments can come from another machine (a connected
 * desktop app, plan 5.1), so each must lie inside the folders the server gave out: the documents, the
 * uploads and the cache. Everything else (`/etc/…`, the database, the device tokens in `state/`) is
 * refused before `zettel-host` sees it.
 */
import { existsSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { host as desktopHost } from "$lib/host";
import type { HostProcess } from "./zettel-host";

/** Arguments that name a file or folder of the server. `core-host.test.ts` keeps every argument of `HOST_COMMAND_ARGS` classified. */
export const HOST_PATH_ARGS: ReadonlySet<string> = new Set(["archived", "files", "path", "paths", "pdfPath", "previous", "snapshotPath", "sourceZip", "srcPath", "target", "targetZip", "xmlPath"]);
/** Arguments that name a file inside a folder `zettel-host` picks: a bare name. */
export const HOST_NAME_ARGS: ReadonlySet<string> = new Set(["filename"]);

let connected: { process: HostProcess; roots: string[] } | null = null;

/** The real path of `path`, through its nearest existing ancestor for a file that is still to be written. */
function realPath(path: string): string {
  if (existsSync(path)) return realpathSync.native(path);
  const parent = dirname(path);
  return parent === path ? path : join(realPath(parent), basename(path));
}

/**
 * Connects the core to the server's `zettel-host`, with the folders paths may lie in; `null`
 * disconnects it on shutdown.
 */
export function useHostProcess(next: HostProcess | null, roots: string[] = []): void {
  connected = next && { process: next, roots: roots.map((root) => realPath(resolve(root))) };
}

function isInside(path: string, roots: string[]): boolean {
  if (!isAbsolute(path)) return false;
  const real = realPath(resolve(path));
  return roots.some((root) => {
    const rel = relative(root, real);
    return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
  });
}

const isBareName = (name: string) => name !== "" && name !== "." && name !== ".." && basename(name) === name && !/[\\/]/.test(name);

/** The message for an argument a client may not pass; null when it is fine. */
export function refusedArgument(name: string, value: unknown, roots: string[]): string | null {
  if (value === null || value === undefined) return null;
  if (HOST_PATH_ARGS.has(name)) {
    const paths = Array.isArray(value) ? value : [value];
    const outside = paths.find((path) => typeof path !== "string" || !isInside(path, roots));
    return outside === undefined ? null : `Der Pfad ${String(outside)} liegt nicht im Datenbestand des Servers.`;
  }
  if (HOST_NAME_ARGS.has(name) && (typeof value !== "string" || !isBareName(value))) return `${String(value)} ist kein Dateiname.`;
  return null;
}

export const host: typeof desktopHost = {
  call(command, ...args) {
    if (!connected) return Promise.reject(new Error("zettel-host läuft nicht."));
    const payload = (args[0] ?? {}) as Record<string, unknown>;
    for (const [name, value] of Object.entries(payload)) {
      const refused = refusedArgument(name, value, connected.roots);
      if (refused) return Promise.reject(new Error(refused));
    }
    return connected.process.call(command, payload) as never;
  },
};

/** The host is the server's own machine, so its paths join as Node joins them. */
export const joinHostPath = (...paths: string[]): Promise<string> => Promise.resolve(join(...paths));
