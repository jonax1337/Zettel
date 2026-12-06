import { useCoreTransport } from "$lib/core/transport";
import { guardCoreSend, requireUsableLink } from "$lib/device/connection-state";
import { connectionWatch } from "$lib/device/connection-watch.svelte";
import { sendCoreCalls } from "$lib/device/core-server";
import { followServerChanges } from "$lib/device/server-changes";
import type { ConnectionMode } from "$lib/device/connection-mode";
import { useUploadGate } from "$lib/device/upload";
import { setDbDriver } from "./client";
import { tauriDriver } from "./driver-tauri";

/**
 * Locally the db layer runs on this computer's SQLite. Connected, the core calls go to the server
 * (while the link is usable) and no database driver is installed, so a call that misses its wrapper
 * fails instead of reaching the local database; the app follows what other devices change there.
 */
export function installDataSource(mode: ConnectionMode): void {
  if (mode === "connected") {
    useCoreTransport(guardCoreSend(sendCoreCalls, connectionWatch));
    useUploadGate(() => requireUsableLink(connectionWatch));
    followServerChanges(connectionWatch).catch((e) => console.error("Following the server's changes failed", e));
    connectionWatch.start();
  } else {
    setDbDriver(tauriDriver);
  }
}
