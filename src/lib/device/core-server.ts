/**
 * The desktop app's link to a Zettel Server (plan 5.2, 5.3). Rust pairs, keeps the token in the
 * system's key store and sends the core calls; the webview never sees the token.
 */
import type { CoreSend } from "$lib/core/transport";
import { device } from "./commands";

/** The paired server; name, version and time zone are what the server says about itself. */
export type ServerInfo = {
  address: string;
  name: string | null;
  version: string | null;
  timeZone: string | null;
  /** This app's own entry in the server's device list. */
  deviceId: string | null;
};

/**
 * How the paired server is doing. Only "unreachable" is worth asking again by itself; a locked or
 * unknown device ("unpaired") is turned away and counted against the address's failed attempts each time.
 */
export type ConnectionState =
  | { state: "connected"; info: ServerInfo }
  | { state: "unreachable" | "locked" | "unpaired" | "refused"; message: string };

/** A device of the server's list. */
export type ServerDevice = {
  id: string;
  name: string;
  role: "desktop" | "phone";
  platform: string;
  created: string;
  lastSeen: string | null;
  locked: boolean;
};

/** The transport of a connected app. */
export const sendCoreCalls: CoreSend = (calls) => device.call("core_calls", { calls });

/** Pairs with the server of a link from `zettel-server pair --role desktop`. */
export function pairCoreServer(link: string, deviceName: string): Promise<ServerInfo> {
  return device.call("pair_core_server", { link, deviceName });
}

/** The paired server's address from the key store, without asking the server; `null` when not paired. */
export function coreServerAddress(): Promise<string | null> {
  return device.call("core_server_address");
}

export function coreServerInfo(): Promise<ServerInfo> {
  return device.call("core_server_info");
}

export function coreServerState(): Promise<ConnectionState> {
  return device.call("core_server_state");
}

export function coreServerDevices(): Promise<ServerDevice[]> {
  return device.call("core_server_devices");
}

export function setServerDeviceLocked(id: string, locked: boolean): Promise<ServerDevice> {
  return device.call("core_server_set_device_locked", { id, locked });
}

export function unpairCoreServer(): Promise<void> {
  return device.call("unpair_core_server");
}

export const localTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * The core computes day boundaries (due dates, periods, "today") where it runs, so a connected app
 * follows the server's time zone; the notice when it differs from this computer's.
 */
export function timeZoneNotice(serverZone: string | null, localZone: string): string | null {
  if (!serverZone || serverZone === localZone) return null;
  return `Der Zettel Server rechnet in der Zeitzone ${serverZone}, dieser Rechner in ${localZone}. Tagesgrenzen wie Fälligkeiten und Zeiträume richten sich nach dem Server.`;
}
