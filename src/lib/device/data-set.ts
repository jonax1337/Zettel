import { isConnected } from "$lib/core/transport";
import { device, type DatabaseChoice, type TenantEntry } from "./commands";
import { coreServerAddress } from "./core-server";

export type { DatabaseChoice, TenantEntry };

let sandboxPromise: Promise<boolean> | null = null;

/** Whether this computer works on the sandbox data set; a connected app works on the server's data, which is none. */
export function isSandboxActive(): Promise<boolean> {
  if (isConnected()) return Promise.resolve(false);
  sandboxPromise ??= device.call("is_sandbox").catch(() => false);
  return sandboxPromise;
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

/** Whether this run works on the sandbox, asked afresh; unlike `isSandboxActive` it reports a failure instead of assuming no sandbox. */
export function readSandboxFlag(): Promise<boolean> {
  return device.call("is_sandbox");
}

/** Whether the next start works on the sandbox; it differs from this run's while a switch waits for the restart. */
export function readNextSandbox(): Promise<boolean> {
  return device.call("next_sandbox");
}

/** Takes effect after a restart (`relaunchApp`). */
export function setSandbox(enabled: boolean): Promise<void> {
  return device.call("set_sandbox", { enabled });
}

export function listTenants(): Promise<TenantEntry[]> {
  return device.call("list_tenants");
}

/**
 * Opens Rust's dialog for a tenant's database (a new file, with `fileName` suggested, or an existing database of
 * Zettel's) and returns the path the user chose, or null when the dialog was closed. `addTenant` and
 * `relocateActiveTenant` take only such a path, once.
 */
export function chooseTenantDatabase(choice: DatabaseChoice, fileName: string | null): Promise<string | null> {
  return device.call("choose_tenant_database", { choice, fileName });
}

/** Registers a database chosen with `chooseTenantDatabase` as a tenant; returns its id. */
export function addTenant(label: string, path: string): Promise<string> {
  return device.call("add_tenant", { label, path });
}

/** Takes effect after a restart (`relaunchApp`). */
export function setActiveTenant(id: string): Promise<void> {
  return device.call("set_active_tenant", { id });
}

/** Points the active tenant at a copy of its database at `path`, a new database chosen with `chooseTenantDatabase` (see `writeDatabaseCopy`). */
export function relocateActiveTenant(path: string, label: string): Promise<void> {
  return device.call("relocate_active_tenant", { path, label });
}

/** Forgets the tenant; its database file stays where it is. Rust refuses the open tenant and the one of the next start. */
export function removeTenant(id: string): Promise<void> {
  return device.call("remove_tenant", { id });
}

/** Opens the Eingang folder of the open data set in the file manager; it is created on first use. */
export function openInboxFolder(): Promise<void> {
  return device.call("open_inbox_folder");
}
