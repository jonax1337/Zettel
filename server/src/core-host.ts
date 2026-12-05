/**
 * `$lib/host` in the server bundle (swapped in by `core-host-swap.ts`): the core's `host.call` goes
 * to the `zettel-host` process the server started, with the same command names and arguments as the
 * desktop app's Tauri commands.
 */
import { join } from "node:path";
import type { host as desktopHost } from "$lib/host";
import type { HostProcess } from "./zettel-host";

let connected: HostProcess | null = null;

/** Connects the core to the server's `zettel-host`; `null` disconnects it on shutdown. */
export function useHostProcess(next: HostProcess | null): void {
  connected = next;
}

export const host: typeof desktopHost = {
  call(command, ...args) {
    if (!connected) return Promise.reject(new Error("zettel-host läuft nicht."));
    return connected.call(command, args[0] ?? {}) as never;
  },
};

/** The host is the server's own machine, so its paths join as Node joins them. */
export const joinHostPath = (...paths: string[]): Promise<string> => Promise.resolve(join(...paths));
