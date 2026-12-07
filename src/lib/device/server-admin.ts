/**
 * The server on this PC, from the app (plan 6.7): Rust reads `state/admin.json` of the server set up here and
 * talks to its admin API on 127.0.0.1; the admin key never reaches the webview. Windows only like the setup
 * (`server-setup.ts`): other systems answer that they are not supported.
 */
import { device } from "./commands";
import type { ServerLocalPairing, ServerPairingCode, ServerRestoreReport, ServerSetupChange, ServerSetupInfo } from "./server-setup";

export function readServerSetup(): Promise<ServerSetupInfo> {
  return device.call("server_admin_setup");
}

/** Changes the name or the address of the server; answers the setup as it is then. */
export function changeServerSetup(change: ServerSetupChange): Promise<ServerSetupInfo> {
  return device.call("server_admin_change_setup", { change });
}

/** Ends the setup: the link of the server's start stops working. */
export function finishServerSetup(): Promise<ServerSetupInfo> {
  return device.call("server_admin_finish_setup");
}

/**
 * Restores the server's data set from the backup file at `path` (a full path on this PC; `password` for an
 * encrypted one). The server keeps its earlier state as a backup first.
 */
export function restoreServerFromFile(path: string, password: string | null): Promise<ServerRestoreReport> {
  return device.call("server_admin_restore", { path, password });
}

/** A one-time code for a phone, with the QR code to scan. */
export function issuePhoneCode(): Promise<ServerPairingCode> {
  return device.call("server_admin_phone_code");
}

/**
 * Pairs this app with the server on this PC as a desktop, over 127.0.0.1: a new address of the PC in the Wi-Fi does not
 * disconnect it. An existing pairing stays: to this server's it answers `alreadyPaired`, another server's it refuses. Does not
 * choose the connected mode (`setConnectionMode`).
 */
export function pairThisAppWithLocalServer(deviceName: string): Promise<ServerLocalPairing> {
  return device.call("server_admin_pair_this_app", { deviceName });
}
