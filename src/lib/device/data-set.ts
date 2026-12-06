import { isConnected } from "$lib/core/transport";
import { device, type TenantEntry } from "./commands";
import { coreServerAddress } from "./core-server";

export type { TenantEntry };

// Must match a migration registration in lib.rs byte-for-byte.
export const PRODUCTION_DB_URL = "sqlite:zettel.db";
export const SANDBOX_DB_URL = "sqlite:zettel-sandbox.db";

let sandboxPromise: Promise<boolean> | null = null;

/** Whether this computer works on the sandbox data set; a connected app works on the server's data, which is none. */
export function isSandboxActive(): Promise<boolean> {
  if (isConnected()) return Promise.resolve(false);
  sandboxPromise ??= device.call("is_sandbox").catch(() => false);
  return sandboxPromise;
}

/** The database the desktop app opens: the active tenant's URL honors sandbox precedence; the sandbox flag is the fallback. */
export async function activeDbUrl(): Promise<string> {
  try {
    return await device.call("get_active_db_url");
  } catch (e) {
    console.warn("get_active_db_url fehlgeschlagen, falle auf Sandbox-Flag zurück:", e);
    return (await isSandboxActive()) ? SANDBOX_DB_URL : PRODUCTION_DB_URL;
  }
}

/**
 * Identifies the open data set (sandbox or one tenant) for what this computer remembers per data
 * set in `localStorage`: recent searches, the last DATEV export, the dismissed onboarding. A
 * connected app has the paired server's data, whatever database this computer would open.
 * Rejects when the app cannot tell; callers then keep nothing.
 */
export async function dataSetKey(): Promise<string> {
  if (!isConnected()) return device.call("get_active_db_url");
  const address = await coreServerAddress();
  if (address === null) throw new Error("Die Desktop-App ist mit keinem Zettel Server gekoppelt.");
  return `server:${address}`;
}

/** Reads the sandbox flag afresh; unlike `isSandboxActive` it reports a failure instead of assuming no sandbox. */
export function readSandboxFlag(): Promise<boolean> {
  return device.call("is_sandbox");
}

/** Takes effect after a restart (`relaunchApp`). */
export function setSandbox(enabled: boolean): Promise<void> {
  return device.call("set_sandbox", { enabled });
}

export function listTenants(): Promise<TenantEntry[]> {
  return device.call("list_tenants");
}

/** Registers an existing or new database file as a tenant; returns its id. */
export function addTenant(label: string, path: string): Promise<string> {
  return device.call("add_tenant", { label, path });
}

/** Takes effect after a restart (`relaunchApp`). */
export function setActiveTenant(id: string): Promise<void> {
  return device.call("set_active_tenant", { id });
}

/** Points the active tenant at a copy of its database at `path` (see `writeDatabaseCopy`). */
export function relocateActiveTenant(path: string, label: string): Promise<void> {
  return device.call("relocate_active_tenant", { path, label });
}

/** Forgets the tenant; its database file stays where it is. */
export function removeTenant(id: string): Promise<void> {
  return device.call("remove_tenant", { id });
}

/** Opens the Eingang folder of the open data set in the file manager; it is created on first use. */
export function openInboxFolder(): Promise<void> {
  return device.call("open_inbox_folder");
}
